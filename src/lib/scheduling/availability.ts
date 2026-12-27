import { addMinutes, addDays } from "date-fns";
import {
  formatInZone,
  isValidIanaTimezone,
  zonedDateKey,
  zonedDayOfWeek,
  zonedWallClockToUtc,
} from "../time";

export type RuleKind = "WEEKLY" | "DATE_OVERRIDE";

export interface AvailabilityRuleInput {
  userId?: string | null;
  eventTypeId?: string | null;
  kind: RuleKind;
  dayOfWeek?: number | null;
  startMinute?: number | null;
  endMinute?: number | null;
  /** Date-only semantics: UTC midnight for yyyy-MM-dd. */
  date?: Date | null;
  isUnavailable: boolean;
  timezone: string;
}

export interface AvailabilityEventInput {
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  minNoticeMinutes: number;
  dateRangeStart?: Date | null;
  dateRangeEnd?: Date | null;
  rollingDaysAhead?: number | null;
  /** Host timezone that defines the calendar day for generating slots. */
  timezone: string;
}

export interface BusyInterval {
  startUtc: Date;
  endUtc: Date;
}

export interface GenerateSlotsInput {
  now: Date;
  eventType: AvailabilityEventInput;
  rules: AvailabilityRuleInput[];
  busyIntervals: BusyInterval[];
  /** Invitee-selected IANA timezone used for rendering slot labels. */
  inviteeTimezone: string;
  /** Upper bound on generated calendar days (default 90). */
  maxDays?: number;
}

export interface GeneratedSlot {
  startUtc: Date;
  endUtc: Date;
  /** Formatted in the invitee's timezone. */
  startLocal: string;
  endLocal: string;
  inviteeTimezone: string;
}

const MAX_GENERATION_DAYS = 90;
const LOCAL_LABEL_PATTERN = "EEE, d MMM yyyy 'at' h:mm a";

function dateKeyFromOverride(date: Date): string {
  // Prisma @db.Date values come back at UTC midnight.
  return date.toISOString().slice(0, 10);
}

function overlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && aEnd > bStart;
}

/**
 * Pure, DB-independent slot generator.
 *
 * - Generates candidate slots from weekly windows and date overrides in the
 *   host's calendar timezone (using date-fns@4 + @date-fns/tz TZDate).
 * - Interprets each rule's startMinute/endMinute in that rule's own timezone.
 * - Applies event buffers on both the candidate slot and existing busy intervals.
 * - Enforces min notice and absolute/rolling date ranges.
 * - Renders every slot in the invitee's chosen IANA timezone.
 */
export function generateSlots(input: GenerateSlotsInput): GeneratedSlot[] {
  const {
    now,
    eventType,
    rules,
    busyIntervals,
    inviteeTimezone,
    maxDays = MAX_GENERATION_DAYS,
  } = input;

  if (!isValidIanaTimezone(eventType.timezone)) {
    throw new Error(`Invalid host timezone: ${eventType.timezone}`);
  }
  if (!isValidIanaTimezone(inviteeTimezone)) {
    throw new Error(`Invalid invitee timezone: ${inviteeTimezone}`);
  }
  if (eventType.durationMinutes <= 0) {
    return [];
  }

  const earliest = addMinutes(now, eventType.minNoticeMinutes);
  let latest: Date;
  if (eventType.dateRangeEnd && eventType.rollingDaysAhead) {
    latest = new Date(
      Math.min(
        eventType.dateRangeEnd.getTime(),
        addDays(now, eventType.rollingDaysAhead).getTime(),
      ),
    );
  } else if (eventType.dateRangeEnd) {
    latest = eventType.dateRangeEnd;
  } else if (eventType.rollingDaysAhead) {
    latest = addDays(now, eventType.rollingDaysAhead);
  } else {
    latest = addDays(now, 30);
  }

  const effectiveEarliest = eventType.dateRangeStart
    ? new Date(Math.max(earliest.getTime(), eventType.dateRangeStart.getTime()))
    : earliest;

  if (effectiveEarliest >= latest || maxDays <= 0) {
    return [];
  }

  const hostZone = eventType.timezone;
  const bufferExpansion = eventType.bufferBeforeMinutes + eventType.bufferAfterMinutes;
  const busy = busyIntervals.map((interval) => ({
    start: interval.startUtc.getTime() - bufferExpansion * 60_000,
    end: interval.endUtc.getTime() + bufferExpansion * 60_000,
  }));

  const firstDateKey = zonedDateKey(effectiveEarliest, hostZone);
  const lastDateKey = zonedDateKey(latest, hostZone);
  const slots: GeneratedSlot[] = [];

  // Iterate pure UTC calendar dates (DST-free) and convert each to a host-zone
  // noon instant only for day-of-week lookup.
  let calendarCursor = new Date(`${firstDateKey}T00:00:00.000Z`);
  let daysChecked = 0;

  while (daysChecked < maxDays) {
    const dateKey = calendarCursor.toISOString().slice(0, 10);
    if (dateKey > lastDateKey) break;
    daysChecked += 1;

    const dayOfWeek = zonedDayOfWeek(
      zonedWallClockToUtc(dateKey, 12 * 60, hostZone),
      hostZone,
    );
    const dateOverrides = rules.filter(
      (rule) =>
        rule.kind === "DATE_OVERRIDE" &&
        rule.date &&
        dateKeyFromOverride(rule.date) === dateKey,
    );

    let windows: Array<{ startMinute: number; endMinute: number; timezone: string }> = [];

    if (dateOverrides.length > 0) {
      const unavailableAllDay = dateOverrides.some(
        (rule) => rule.isUnavailable && rule.startMinute == null && rule.endMinute == null,
      );
      if (!unavailableAllDay) {
        const positive = dateOverrides
          .filter((rule) => !rule.isUnavailable)
          .map((rule) => ({
            startMinute: rule.startMinute ?? 0,
            endMinute: rule.endMinute ?? 1440,
            timezone: rule.timezone,
          }));
        const negative = dateOverrides
          .filter((rule) => rule.isUnavailable)
          .map((rule) => ({
            startMinute: rule.startMinute ?? 0,
            endMinute: rule.endMinute ?? 1440,
          }));

        let base = positive;
        if (base.length === 0) {
          base = rules
            .filter(
              (rule) =>
                rule.kind === "WEEKLY" &&
                !rule.isUnavailable &&
                rule.dayOfWeek === dayOfWeek &&
                rule.startMinute != null &&
                rule.endMinute != null,
            )
            .map((rule) => ({
              startMinute: rule.startMinute as number,
              endMinute: rule.endMinute as number,
              timezone: rule.timezone,
            }));
        }

        windows = subtractWindows(base, negative);
      }
    } else {
      windows = rules
        .filter(
          (rule) =>
            rule.kind === "WEEKLY" &&
            !rule.isUnavailable &&
            rule.dayOfWeek === dayOfWeek &&
            rule.startMinute != null &&
            rule.endMinute != null,
        )
        .map((rule) => ({
          startMinute: rule.startMinute as number,
          endMinute: rule.endMinute as number,
          timezone: rule.timezone,
        }));
    }

    for (const window of windows) {
      const windowStartMinute = window.startMinute + eventType.bufferBeforeMinutes;
      const windowEndMinute = window.endMinute - eventType.bufferAfterMinutes;
      for (
        let startMinute = windowStartMinute;
        startMinute + eventType.durationMinutes <= windowEndMinute;
        startMinute += eventType.durationMinutes
      ) {
        const startUtc = zonedWallClockToUtc(dateKey, startMinute, window.timezone);
        const endUtc = addMinutes(startUtc, eventType.durationMinutes);
        const startMs = startUtc.getTime();
        const endMs = endUtc.getTime();

        if (startMs < effectiveEarliest.getTime()) continue;
        if (endMs > latest.getTime()) continue;
        if (
          busy.some((interval) =>
            overlap(
              startMs - bufferExpansion * 60_000,
              endMs + bufferExpansion * 60_000,
              interval.start,
              interval.end,
            ),
          )
        ) {
          continue;
        }

        slots.push({
          startUtc,
          endUtc,
          startLocal: formatInZone(startUtc, LOCAL_LABEL_PATTERN, inviteeTimezone),
          endLocal: formatInZone(endUtc, LOCAL_LABEL_PATTERN, inviteeTimezone),
          inviteeTimezone,
        });
      }
    }

    calendarCursor = addDays(calendarCursor, 1);
  }

  return slots.sort((a, b) => a.startUtc.getTime() - b.startUtc.getTime());
}

type MinuteWindow = { startMinute: number; endMinute: number; timezone: string };
type BlockedWindow = { startMinute: number; endMinute: number };

/** Subtracts a list of [start,end) minute windows from a list of available windows. */
function subtractWindows(base: MinuteWindow[], blocked: BlockedWindow[]): MinuteWindow[] {
  let result: MinuteWindow[] = base.map((w) => ({ ...w }));
  for (const block of blocked) {
    const next: MinuteWindow[] = [];
    for (const w of result) {
      if (block.endMinute <= w.startMinute || block.startMinute >= w.endMinute) {
        next.push(w);
        continue;
      }
      if (block.startMinute > w.startMinute) {
        next.push({ ...w, endMinute: block.startMinute });
      }
      if (block.endMinute < w.endMinute) {
        next.push({ ...w, startMinute: block.endMinute });
      }
    }
    result = next;
  }
  return result;
}
