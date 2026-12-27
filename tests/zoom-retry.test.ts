import assert from "node:assert/strict";
import { test } from "node:test";
import type { PrismaClient } from "@prisma/client";
import {
  retryZoomMeeting,
  zoomRetryBlockReason,
  ZoomRetryNotAllowedError,
} from "../src/lib/scheduling/book";
import { createMockZoomMeeting } from "../src/lib/zoom/service";

const NOW = new Date(Date.UTC(2026, 2, 6, 0, 0, 0));
const FUTURE_END = new Date(NOW.getTime() + 2 * 60 * 60_000);

test("zoom retry guard allows only confirmed, future bookings with no meeting", () => {
  assert.equal(zoomRetryBlockReason({ status: "CONFIRMED", endUtc: FUTURE_END, zoomJoinUrl: null }, NOW), null);
  assert.match(
    zoomRetryBlockReason({ status: "CONFIRMED", endUtc: FUTURE_END, zoomJoinUrl: "https://x" }, NOW) ?? "",
    /already has/,
  );
  assert.match(zoomRetryBlockReason({ status: "CANCELLED", endUtc: FUTURE_END, zoomJoinUrl: null }, NOW) ?? "", /confirmed/);
  assert.match(zoomRetryBlockReason({ status: "CONFIRMED", endUtc: NOW, zoomJoinUrl: null }, NOW) ?? "", /ended/);
});

function fakeDb(booking: Record<string, unknown> | null, updateCount = 1) {
  const calls = { updates: 0 };
  const db = {
    booking: {
      findFirst: async () => booking,
      updateMany: async () => {
        calls.updates += 1;
        return { count: updateCount };
      },
    },
  } as unknown as PrismaClient;
  return { db, calls };
}

const baseBooking = {
  id: "b1",
  status: "CONFIRMED",
  startUtc: new Date(NOW.getTime() + 60 * 60_000),
  endUtc: FUTURE_END,
  zoomJoinUrl: null,
  eventType: { title: "Discovery call", zoomContext: null },
  workspace: { timezone: "Asia/Kolkata" },
};

test("retryZoomMeeting creates a mock meeting using the host timezone", async () => {
  const { db, calls } = fakeDb(baseBooking);
  let seenTimezone = "";
  const result = await retryZoomMeeting(db, "w1", "b1", {
    now: () => NOW,
    zoomCreator: (input) => {
      seenTimezone = input.timezone;
      return createMockZoomMeeting(input);
    },
  });
  assert.equal(result.mock, true);
  assert.equal(seenTimezone, "Asia/Kolkata");
  assert.equal(calls.updates, 1);
});

test("retryZoomMeeting refuses a booking that already has a meeting (no Zoom call)", async () => {
  const { db, calls } = fakeDb({ ...baseBooking, zoomJoinUrl: "https://mock.zoom.local/j/x" });
  let zoomCalls = 0;
  await assert.rejects(
    retryZoomMeeting(db, "w1", "b1", {
      now: () => NOW,
      zoomCreator: (input) => {
        zoomCalls += 1;
        return createMockZoomMeeting(input);
      },
    }),
    ZoomRetryNotAllowedError,
  );
  assert.equal(zoomCalls, 0);
  assert.equal(calls.updates, 0);
});

test("retryZoomMeeting reports a lost race when another retry filled the meeting first", async () => {
  const { db } = fakeDb(baseBooking, 0);
  await assert.rejects(
    retryZoomMeeting(db, "w1", "b1", { now: () => NOW, zoomCreator: createMockZoomMeeting }),
    ZoomRetryNotAllowedError,
  );
});
