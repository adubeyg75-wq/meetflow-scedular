import type { MessageKind, PrismaClient } from "@prisma/client";
import { formatInZone } from "../time";
import type { WhatsAppSender } from "./client";
import { maskPhone } from "./e164";

/**
 * Idempotent WhatsApp dispatcher for the ScheduledMessage queue.
 *
 * Safe to call as often as the cron likes, and from parallel workers:
 * 1. claimDue atomically moves due PENDING rows to PROCESSING (FOR UPDATE
 *    SKIP LOCKED), so two workers never claim the same row.
 * 2. Every later state change is conditional on the row still being
 *    PROCESSING with the same lockedAt, so a slow worker cannot overwrite a
 *    newer result.
 * 3. A SENT row is never picked again; the idempotencyKey keeps one row per
 *    booking + kind.
 * Rows stuck in PROCESSING longer than STALE_LOCK_MINUTES (crashed worker)
 * are reclaimed.
 */

export const MAX_ATTEMPTS = 5;
export const STALE_LOCK_MINUTES = 10;
/** Delay before attempt 2, 3, 4, 5 (minutes). */
export const RETRY_BACKOFF_MINUTES = [1, 5, 15, 60] as const;
/** Reminders sent later than this after their planned time are skipped as stale. */
export const STALE_REMINDER_GRACE_MINUTES: Record<MessageKind, number> = {
  CONFIRMATION: 24 * 60,
  REMINDER_24H: 6 * 60,
  REMINDER_1H: 30,
  REMINDER_10M: 9,
};

export interface ClaimedMessage {
  id: string;
  kind: MessageKind;
  sendAtUtc: Date;
  attempts: number; // already incremented by the claim
  lockedAt: Date;
}

export interface MessageBookingContext {
  status: string;
  whatsappOptIn: boolean;
  inviteeName: string;
  inviteeWhatsapp: string;
  inviteeTimezone: string;
  startUtc: Date;
  zoomJoinUrl: string | null;
  eventTitle: string;
}

export interface DispatchStore {
  claimDue(now: Date, limit: number): Promise<ClaimedMessage[]>;
  loadBooking(messageId: string): Promise<MessageBookingContext | null>;
  markSent(msg: ClaimedMessage, providerMessageId: string): Promise<boolean>;
  markRetry(msg: ClaimedMessage, nextAttemptAt: Date, error: string): Promise<boolean>;
  markFailed(msg: ClaimedMessage, error: string): Promise<boolean>;
  markSkipped(msg: ClaimedMessage, reason: string): Promise<boolean>;
}

export type SkipDecision = { skip: false } | { skip: true; reason: string };

/** Pure: should this claimed message be skipped instead of sent? */
export function decideSkip(
  msg: Pick<ClaimedMessage, "kind" | "sendAtUtc">,
  booking: MessageBookingContext | null,
  now: Date,
): SkipDecision {
  if (!booking) return { skip: true, reason: "Booking not found." };
  if (booking.status !== "CONFIRMED") return { skip: true, reason: `Booking is ${booking.status}.` };
  if (!booking.whatsappOptIn) return { skip: true, reason: "Invitee did not opt in to WhatsApp." };
  if (booking.startUtc.getTime() <= now.getTime()) return { skip: true, reason: "Meeting already started." };
  const lateMs = now.getTime() - msg.sendAtUtc.getTime();
  if (lateMs > STALE_REMINDER_GRACE_MINUTES[msg.kind] * 60_000) {
    return { skip: true, reason: "Too late to send this message." };
  }
  return { skip: false };
}

/** Pure: when to try again after a failure, or null to give up. */
export function nextRetryAt(attemptsSoFar: number, now: Date): Date | null {
  if (attemptsSoFar >= MAX_ATTEMPTS) return null;
  const minutes = RETRY_BACKOFF_MINUTES[Math.min(attemptsSoFar - 1, RETRY_BACKOFF_MINUTES.length - 1)];
  return new Date(now.getTime() + minutes * 60_000);
}

/** Pure: the 4 template body parameters (name, event, time, join link). */
export function templateParams(booking: MessageBookingContext): [string, string, string, string] {
  return [
    booking.inviteeName,
    booking.eventTitle,
    `${formatInZone(booking.startUtc, "EEE, d MMM yyyy 'at' h:mm a", booking.inviteeTimezone)} (${booking.inviteeTimezone})`,
    booking.zoomJoinUrl ?? "The join link will be shared shortly.",
  ];
}

export interface DispatchSummary {
  claimed: number;
  sent: number;
  skipped: number;
  retried: number;
  failed: number;
}

export async function dispatchDueMessages(
  store: DispatchStore,
  sender: WhatsAppSender,
  options: { now?: Date; limit?: number } = {},
): Promise<DispatchSummary> {
  const now = options.now ?? new Date();
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const summary: DispatchSummary = { claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0 };

  const claimed = await store.claimDue(now, limit);
  summary.claimed = claimed.length;

  for (const msg of claimed) {
    const booking = await store.loadBooking(msg.id);
    const decision = decideSkip(msg, booking, now);
    if (decision.skip || !booking) {
      await store.markSkipped(msg, decision.skip ? decision.reason : "Booking not found.");
      summary.skipped += 1;
      continue;
    }
    try {
      const result = await sender.sendTemplate({
        to: booking.inviteeWhatsapp,
        kind: msg.kind === "CONFIRMATION" ? "confirmation" : "reminder",
        bodyParams: templateParams(booking),
      });
      await store.markSent(msg, result.providerMessageId);
      summary.sent += 1;
    } catch (error) {
      const reason = (error instanceof Error ? error.message : "unknown error").slice(0, 500);
      const retryAt = nextRetryAt(msg.attempts, now);
      if (retryAt) {
        await store.markRetry(msg, retryAt, reason);
        summary.retried += 1;
      } else {
        await store.markFailed(msg, reason);
        summary.failed += 1;
      }
      console.error(`[whatsapp] ${msg.kind} to ${maskPhone(booking.inviteeWhatsapp)} failed: ${reason}`);
    }
  }
  return summary;
}

/** PostgreSQL implementation of the dispatch store. */
export function createPrismaDispatchStore(db: PrismaClient): DispatchStore {
  const stillMine = (msg: ClaimedMessage) => ({ id: msg.id, status: "PROCESSING" as const, lockedAt: msg.lockedAt });

  return {
    async claimDue(now, limit) {
      const staleBefore = new Date(now.getTime() - STALE_LOCK_MINUTES * 60_000);
      const rows = await db.$queryRaw<
        Array<{ id: string; kind: MessageKind; sendAtUtc: Date; attempts: number; lockedAt: Date }>
      >`
        UPDATE "ScheduledMessage" AS m
        SET "status" = 'PROCESSING', "lockedAt" = ${now}, "attempts" = m."attempts" + 1, "updatedAt" = ${now}
        WHERE m."id" IN (
          SELECT "id" FROM "ScheduledMessage"
          WHERE (
              "status" = 'PENDING'
              AND "sendAtUtc" <= ${now}
              AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= ${now})
            ) OR (
              "status" = 'PROCESSING' AND "lockedAt" < ${staleBefore}
            )
          ORDER BY "sendAtUtc" ASC
          LIMIT ${limit}
          FOR UPDATE SKIP LOCKED
        )
        RETURNING m."id", m."kind", m."sendAtUtc", m."attempts", m."lockedAt"
      `;
      return rows;
    },
    async loadBooking(messageId) {
      const row = await db.scheduledMessage.findUnique({
        where: { id: messageId },
        select: {
          booking: {
            select: {
              status: true,
              whatsappOptIn: true,
              inviteeName: true,
              inviteeWhatsapp: true,
              inviteeTimezone: true,
              startUtc: true,
              zoomJoinUrl: true,
              eventType: { select: { title: true } },
            },
          },
        },
      });
      if (!row) return null;
      const { eventType, ...booking } = row.booking;
      return { ...booking, eventTitle: eventType.title };
    },
    async markSent(msg, providerMessageId) {
      const r = await db.scheduledMessage.updateMany({
        where: stillMine(msg),
        data: { status: "SENT", providerMessageId, lockedAt: null, lastError: null, nextAttemptAt: null },
      });
      return r.count === 1;
    },
    async markRetry(msg, nextAttemptAt, error) {
      const r = await db.scheduledMessage.updateMany({
        where: stillMine(msg),
        data: { status: "PENDING", nextAttemptAt, lastError: error, lockedAt: null },
      });
      return r.count === 1;
    },
    async markFailed(msg, error) {
      const r = await db.scheduledMessage.updateMany({
        where: stillMine(msg),
        data: { status: "FAILED", lastError: error, lockedAt: null, nextAttemptAt: null },
      });
      return r.count === 1;
    },
    async markSkipped(msg, reason) {
      const r = await db.scheduledMessage.updateMany({
        where: stillMine(msg),
        data: { status: "SKIPPED", lastError: reason, lockedAt: null, nextAttemptAt: null },
      });
      return r.count === 1;
    },
  };
}
