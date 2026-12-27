import type { MessageKind, Prisma } from "@prisma/client";

/**
 * Plans the WhatsApp messages for a confirmed booking.
 * Pure function: no database, no clock (the caller passes `now`).
 *
 * - Nothing is planned unless the invitee explicitly opted in.
 * - CONFIRMATION is due immediately.
 * - Each reminder is planned only if its send time is still in the future.
 * - idempotencyKey = `${bookingId}:${kind}` is UNIQUE in the database, so
 *   planning the same booking twice can never create duplicates.
 */

export const REMINDER_OFFSETS_MINUTES: Record<Exclude<MessageKind, "CONFIRMATION">, number> = {
  REMINDER_24H: 24 * 60,
  REMINDER_1H: 60,
  REMINDER_10M: 10,
};

export interface PlannedMessage {
  bookingId: string;
  kind: MessageKind;
  sendAtUtc: Date;
  idempotencyKey: string;
}

export function idempotencyKeyFor(bookingId: string, kind: MessageKind): string {
  return `${bookingId}:${kind}`;
}

export function planBookingMessages(
  booking: { id: string; startUtc: Date; whatsappOptIn: boolean },
  now: Date,
): PlannedMessage[] {
  if (!booking.whatsappOptIn) return [];
  if (booking.startUtc.getTime() <= now.getTime()) return [];

  const planned: PlannedMessage[] = [
    {
      bookingId: booking.id,
      kind: "CONFIRMATION",
      sendAtUtc: now,
      idempotencyKey: idempotencyKeyFor(booking.id, "CONFIRMATION"),
    },
  ];
  for (const [kind, minutes] of Object.entries(REMINDER_OFFSETS_MINUTES) as Array<
    [Exclude<MessageKind, "CONFIRMATION">, number]
  >) {
    const sendAtUtc = new Date(booking.startUtc.getTime() - minutes * 60_000);
    if (sendAtUtc.getTime() > now.getTime()) {
      planned.push({ bookingId: booking.id, kind, sendAtUtc, idempotencyKey: idempotencyKeyFor(booking.id, kind) });
    }
  }
  return planned;
}

type MessageWriter = Pick<Prisma.TransactionClient, "scheduledMessage">;

/** Inserts the planned rows; duplicates (same idempotencyKey) are skipped. */
export async function scheduleBookingMessages(
  db: MessageWriter,
  booking: { id: string; startUtc: Date; whatsappOptIn: boolean },
  now: Date,
): Promise<number> {
  const planned = planBookingMessages(booking, now);
  if (planned.length === 0) return 0;
  const result = await db.scheduledMessage.createMany({ data: planned, skipDuplicates: true });
  return result.count;
}

/**
 * Cancel / reschedule: every still-PENDING message for the booking becomes
 * CANCELLED so the dispatcher never sends it. Messages already SENT are kept.
 */
export async function cancelPendingMessages(db: MessageWriter, bookingId: string): Promise<number> {
  const result = await db.scheduledMessage.updateMany({
    where: { bookingId, status: "PENDING" },
    data: { status: "CANCELLED", lockedAt: null, nextAttemptAt: null },
  });
  return result.count;
}
