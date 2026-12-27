import assert from "node:assert/strict";
import { test } from "node:test";
import {
  generateSlots,
  type AvailabilityEventInput,
  type AvailabilityRuleInput,
} from "../src/lib/scheduling/availability";
import { formatInZone } from "../src/lib/time";

function baseEvent(overrides: Partial<AvailabilityEventInput> = {}): AvailabilityEventInput {
  return {
    durationMinutes: 30,
    bufferBeforeMinutes: 0,
    bufferAfterMinutes: 0,
    minNoticeMinutes: 0,
    dateRangeStart: null,
    dateRangeEnd: null,
    rollingDaysAhead: 14,
    timezone: "Asia/Kolkata",
    ...overrides,
  };
}

function weeklyRule(
  dayOfWeek: number,
  startMinute: number,
  endMinute: number,
  timezone = "Asia/Kolkata",
): AvailabilityRuleInput {
  return {
    kind: "WEEKLY",
    dayOfWeek,
    startMinute,
    endMinute,
    isUnavailable: false,
    timezone,
  };
}

// 2026-03-06 is a Friday; 2026-03-08 is the US spring-forward DST transition.
const FRIDAY_NOW = new Date("2026-03-06T00:00:00.000Z");

test("Asia/Kolkata host + invitee renders slots in IST with correct UTC instants", () => {
  // Friday (dayOfWeek 5), 10:00-11:30 IST = 04:30-06:00 UTC.
  const slots = generateSlots({
    now: FRIDAY_NOW,
    eventType: baseEvent({ rollingDaysAhead: 2 }),
    rules: [weeklyRule(5, 10 * 60, 11 * 60 + 30)],
    busyIntervals: [],
    inviteeTimezone: "Asia/Kolkata",
  });

  assert.equal(slots.length, 3);
  assert.equal(slots[0]?.startUtc.toISOString(), "2026-03-06T04:30:00.000Z");
  assert.equal(slots[0]?.endUtc.toISOString(), "2026-03-06T05:00:00.000Z");
  assert.equal(slots[0]?.startLocal, "Fri, 6 Mar 2026 at 10:00 AM");
  assert.equal(slots[2]?.startUtc.toISOString(), "2026-03-06T05:30:00.000Z");
  assert.equal(slots[2]?.inviteeTimezone, "Asia/Kolkata");
});

test("DST-observing invitee timezone (America/New_York) shifts local label across spring forward", () => {
  // Host in Asia/Kolkata: daily 20:00-20:30 IST = 14:30-15:00 UTC every day.
  // In New York that is 09:30 EST before 2026-03-08 and 10:30 EDT after it.
  const rules = Array.from({ length: 7 }, (_, dayOfWeek) =>
    weeklyRule(dayOfWeek, 20 * 60, 20 * 60 + 30),
  );
  const slots = generateSlots({
    now: new Date("2026-03-06T00:00:00.000Z"),
    eventType: baseEvent({ rollingDaysAhead: 5 }),
    rules,
    busyIntervals: [],
    inviteeTimezone: "America/New_York",
  });

  const byDate = new Map<string, (typeof slots)[number]>();
  for (const slot of slots) {
    const key = formatInZone(slot.startUtc, "yyyy-MM-dd", "America/New_York");
    if (!byDate.has(key)) byDate.set(key, slot);
  }
  const beforeDst = byDate.get("2026-03-07");
  const afterDst = byDate.get("2026-03-09");

  assert.ok(beforeDst);
  assert.ok(afterDst);
  assert.equal(beforeDst.startUtc.toISOString(), "2026-03-07T14:30:00.000Z");
  assert.equal(afterDst.startUtc.toISOString(), "2026-03-09T14:30:00.000Z");
  // Same UTC clock time, different local wall-clock time because of DST.
  assert.match(beforeDst.startLocal, /9:30 AM/);
  assert.match(afterDst.startLocal, /10:30 AM/);
  assert.equal(beforeDst.inviteeTimezone, "America/New_York");
});

test("DST-observing host timezone (America/New_York) keeps wall-clock slots across spring forward", () => {
  const rules = Array.from({ length: 7 }, (_, dayOfWeek) =>
    weeklyRule(dayOfWeek, 9 * 60, 10 * 60, "America/New_York"),
  );
  const slots = generateSlots({
    now: new Date("2026-03-06T00:00:00.000Z"),
    eventType: baseEvent({ timezone: "America/New_York", rollingDaysAhead: 5 }),
    rules,
    busyIntervals: [],
    inviteeTimezone: "UTC",
  });

  const byDate = new Map<string, (typeof slots)[number]>();
  for (const slot of slots) {
    const key = formatInZone(slot.startUtc, "yyyy-MM-dd", "America/New_York");
    if (!byDate.has(key)) byDate.set(key, slot);
  }
  assert.match(byDate.get("2026-03-07")?.startUtc.toISOString() ?? "", /^2026-03-07T14:00:00\.000Z$/);
  assert.match(byDate.get("2026-03-09")?.startUtc.toISOString() ?? "", /^2026-03-09T13:00:00\.000Z$/);
});

test("buffers, min notice and busy intervals remove overlapping slots", () => {
  const slots = generateSlots({
    now: new Date("2026-03-06T00:00:00.000Z"),
    eventType: baseEvent({
      bufferBeforeMinutes: 10,
      bufferAfterMinutes: 10,
      minNoticeMinutes: 300,
      rollingDaysAhead: 2,
    }),
    rules: [weeklyRule(5, 10 * 60, 12 * 60)], // 10:00, 10:30, 11:00, 11:30 base slots
    busyIntervals: [
      {
        startUtc: new Date("2026-03-06T05:00:00.000Z"), // 10:30 IST
        endUtc: new Date("2026-03-06T05:30:00.000Z"),
      },
    ],
    inviteeTimezone: "Asia/Kolkata",
  });

  // 10:00 needs bufferAfter 10 min -> overlaps busy expanded by 10 min before -> blocked.
  // 11:00 needs bufferBefore 10 min -> overlaps busy expanded by 10 min after -> blocked.
  // 11:30 + 30 min + 10 min after = 12:10 > window end 12:00 -> blocked.
  assert.equal(slots.length, 0);
});

test("date overrides can block a day or carve out a partial window", () => {
  const weekly = [
    weeklyRule(5, 10 * 60, 11 * 60), // Friday 10:00-11:00 IST
    weeklyRule(6, 10 * 60, 11 * 60), // Saturday 10:00-11:00 IST
  ];
  const allDayBlock = {
    kind: "DATE_OVERRIDE" as const,
    date: new Date("2026-03-06T00:00:00.000Z"),
    isUnavailable: true,
    timezone: "Asia/Kolkata",
  };
  const partialBlock = {
    kind: "DATE_OVERRIDE" as const,
    date: new Date("2026-03-07T00:00:00.000Z"),
    startMinute: 10 * 60,
    endMinute: 10 * 60 + 30,
    isUnavailable: true,
    timezone: "Asia/Kolkata",
  };

  const slots = generateSlots({
    now: FRIDAY_NOW,
    eventType: baseEvent({ rollingDaysAhead: 3 }),
    rules: [...weekly, allDayBlock, partialBlock],
    busyIntervals: [],
    inviteeTimezone: "Asia/Kolkata",
  });

  assert.equal(slots.length, 1);
  assert.equal(slots[0]?.startUtc.toISOString(), "2026-03-07T05:00:00.000Z"); // Sat 10:30 IST
});

test("min notice and absolute date range start/end are enforced", () => {
  const slots = generateSlots({
    now: new Date("2026-03-06T00:00:00.000Z"),
    eventType: baseEvent({
      minNoticeMinutes: 60 * 24,
      dateRangeStart: new Date("2026-03-07T00:00:00.000Z"),
      dateRangeEnd: new Date("2026-03-08T00:00:00.000Z"),
      rollingDaysAhead: null,
    }),
    rules: Array.from({ length: 7 }, (_, dayOfWeek) => weeklyRule(dayOfWeek, 10 * 60, 11 * 60)),
    busyIntervals: [],
    inviteeTimezone: "Asia/Kolkata",
  });

  assert.equal(slots.length, 2); // 10:00 and 10:30 IST on 7 March
  assert.equal(slots[0]?.startUtc.toISOString(), "2026-03-07T04:30:00.000Z");
  assert.equal(slots[1]?.startUtc.toISOString(), "2026-03-07T05:00:00.000Z");
});
