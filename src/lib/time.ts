import { format, getDay } from "date-fns";
import { TZDate, tz } from "@date-fns/tz";

/** Validates an IANA timezone via Intl (no hand-rolled timezone rules). */
export function isValidIanaTimezone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Formats a UTC Date in the given IANA timezone using date-fns v4 `{ in: tz(...) }`. */
export function formatInZone(date: Date, pattern: string, timeZone: string): string {
  return format(date, pattern, { in: tz(timeZone) });
}

/** Returns yyyy-MM-dd for a UTC instant as seen in `timeZone`. */
export function zonedDateKey(date: Date, timeZone: string): string {
  return formatInZone(date, "yyyy-MM-dd", timeZone);
}

/** Returns the local day-of-week (0=Sunday ... 6=Saturday) in `timeZone`. */
export function zonedDayOfWeek(date: Date, timeZone: string): number {
  return getDay(date, { in: tz(timeZone) });
}

/**
 * Converts a wall-clock calendar date + minute-of-day in `timeZone` to a UTC Date.
 * DST gaps and overlaps are handled by @date-fns/tz's TZDate, not by custom logic.
 */
export function zonedWallClockToUtc(
  dateKey: string,
  minuteOfDay: number,
  timeZone: string,
): Date {
  const [year, month, day] = dateKey.split("-").map(Number);
  const hours = Math.floor(minuteOfDay / 60);
  const minutes = minuteOfDay % 60;
  // TZDate constructor signature verified in node_modules/@date-fns/tz/date/index.d.ts.
  // Normalise to a plain UTC Date: TZDate overrides toISOString()/toJSON() to
  // emit offset-local strings, which would corrupt UTC instants on serialisation.
  return new Date(new TZDate(year, month - 1, day, hours, minutes, 0, 0, timeZone).getTime());
}

/** Formats a UTC instant as ISO 8601 without milliseconds (yyyy-MM-ddTHH:mm:ssZ). */
export function toZoomStartIso(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}
