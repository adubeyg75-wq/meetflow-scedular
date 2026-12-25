import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createMockZoomMeeting,
  createZoomMeeting,
  toPublicZoomInfo,
} from "../src/lib/zoom/service";

const input = {
  topic: "Intro call",
  agenda: "Discuss goals",
  startUtc: new Date("2026-04-01T14:30:00.000Z"),
  durationMinutes: 30,
  timezone: "Asia/Kolkata",
};

test("mock Zoom adapter is deterministic, never calls the network, and uses mock URLs", async () => {
  const first = createMockZoomMeeting(input);
  const second = await createZoomMeeting(input, { mock: true });
  assert.deepEqual(first, second);
  assert.equal(first.mock, true);
  assert.match(first.meetingId, /^mock-[a-f0-9]{12}$/);
  assert.equal(first.joinUrl, second.joinUrl);

  const different = createMockZoomMeeting({ ...input, startUtc: new Date(input.startUtc.getTime() + 60_000) });
  assert.notEqual(different.meetingId, first.meetingId);
});

test("public Zoom DTO exposes join URL only and never the host start URL", () => {
  const mock = createMockZoomMeeting(input);
  const publicInfo = toPublicZoomInfo(mock);
  assert.equal(publicInfo.zoomJoinUrl, mock.joinUrl);
  assert.equal(publicInfo.zoomStatus, "READY");
  assert.equal(publicInfo.mock, true);
  assert.equal("startUrl" in publicInfo, false);
  assert.doesNotMatch(JSON.stringify(publicInfo), /\/s\/|host=true/);

  const failed = toPublicZoomInfo(null);
  assert.equal(failed.zoomJoinUrl, null);
  assert.equal(failed.zoomStatus, "FAILED");
});
