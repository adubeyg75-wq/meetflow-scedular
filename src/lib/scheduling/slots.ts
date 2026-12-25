import type { Prisma } from "@prisma/client";
import {
  generateSlots,
  type GeneratedSlot,
  type GenerateSlotsInput,
} from "./availability";

type DbClient = Prisma.TransactionClient | import("@prisma/client").PrismaClient;

export interface EventWithRules {
  id: string;
  workspaceId: string;
  ownerId: string;
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  minNoticeMinutes: number;
  dateRangeStart: Date | null;
  dateRangeEnd: Date | null;
  rollingDaysAhead: number | null;
  isActive: boolean;
  workspace: { timezone: string };
}

/**
 * Loads workspace/host/event availability rules and confirmed booking intervals,
 * then generates slots. Must be called with the same `db` (transaction client)
 * that holds the host lock when used for conflict checking.
 */
export async function getAvailableSlots(
  db: DbClient,
  eventType: EventWithRules,
  inviteeTimezone: string,
  now: Date = new Date(),
): Promise<GeneratedSlot[]> {
  const hostZone = eventType.workspace.timezone;

  const [rules, confirmed] = await Promise.all([
    db.availabilityRule.findMany({
      where: {
        OR: [{ userId: eventType.ownerId }, { eventTypeId: eventType.id }],
      },
    }),
    db.booking.findMany({
      where: {
        hostId: eventType.ownerId,
        status: "CONFIRMED",
        endUtc: { gte: new Date(now.getTime() - 24 * 60 * 60_000) },
      },
      select: { startUtc: true, endUtc: true },
    }),
  ]);

  const input: GenerateSlotsInput = {
    now,
    eventType: {
      durationMinutes: eventType.durationMinutes,
      bufferBeforeMinutes: eventType.bufferBeforeMinutes,
      bufferAfterMinutes: eventType.bufferAfterMinutes,
      minNoticeMinutes: eventType.minNoticeMinutes,
      dateRangeStart: eventType.dateRangeStart,
      dateRangeEnd: eventType.dateRangeEnd,
      rollingDaysAhead: eventType.rollingDaysAhead,
      timezone: hostZone,
    },
    rules: rules.map((rule) => ({
      userId: rule.userId,
      eventTypeId: rule.eventTypeId,
      kind: rule.kind,
      dayOfWeek: rule.dayOfWeek,
      startMinute: rule.startMinute,
      endMinute: rule.endMinute,
      date: rule.date,
      isUnavailable: rule.isUnavailable,
      timezone: rule.timezone || hostZone,
    })),
    busyIntervals: confirmed.map((booking) => ({
      startUtc: booking.startUtc,
      endUtc: booking.endUtc,
    })),
    inviteeTimezone,
  };

  return generateSlots(input);
}
