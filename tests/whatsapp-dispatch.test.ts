import assert from "node:assert/strict";
import { test } from "node:test";
import type { MessageKind } from "@prisma/client";
import type { WhatsAppSender } from "../src/lib/whatsapp/client";
import { createMockSender, mockOutbox } from "../src/lib/whatsapp/client";
import {
  decideSkip,
  dispatchDueMessages,
  MAX_ATTEMPTS,
  nextRetryAt,
  templateParams,
  type ClaimedMessage,
  type DispatchStore,
  type MessageBookingContext,
} from "../src/lib/whatsapp/dispatch";

const NOW = new Date(Date.UTC(2026, 2, 6, 4, 0, 0));
const min = (m: number) => new Date(NOW.getTime() + m * 60_000);

const booking: MessageBookingContext = {
  status: "CONFIRMED",
  whatsappOptIn: true,
  inviteeName: "Asha",
  inviteeWhatsapp: "+919876543210",
  inviteeTimezone: "Asia/Kolkata",
  startUtc: min(24 * 60),
  zoomJoinUrl: "https://mock.zoom.local/j/abc?mock=true",
  eventTitle: "Discovery Call",
};

interface Row {
  id: string;
  kind: MessageKind;
  sendAtUtc: Date;
  status: string;
  attempts: number;
  lockedAt: Date | null;
  nextAttemptAt: Date | null;
  providerMessageId: string | null;
  lastError: string | null;
}

/** In-memory store with the same claim/conditional-update rules as the Prisma one. */
function memoryStore(rows: Row[], ctx: MessageBookingContext | null = booking): DispatchStore {
  const mine = (m: ClaimedMessage) => {
    const r = rows.find((x) => x.id === m.id);
    return r && r.status === "PROCESSING" && r.lockedAt?.getTime() === m.lockedAt.getTime() ? r : null;
  };
  return {
    async claimDue(now, limit) {
      const due = rows
        .filter(
          (r) =>
            (r.status === "PENDING" && r.sendAtUtc <= now && (!r.nextAttemptAt || r.nextAttemptAt <= now)) ||
            (r.status === "PROCESSING" && r.lockedAt !== null && r.lockedAt.getTime() < now.getTime() - 10 * 60_000),
        )
        .slice(0, limit);
      return due.map((r) => {
        r.status = "PROCESSING";
        r.lockedAt = now;
        r.attempts += 1;
        return { id: r.id, kind: r.kind, sendAtUtc: r.sendAtUtc, attempts: r.attempts, lockedAt: now };
      });
    },
    async loadBooking() {
      return ctx;
    },
    async markSent(m, id) {
      const r = mine(m);
      if (!r) return false;
      Object.assign(r, { status: "SENT", providerMessageId: id, lockedAt: null });
      return true;
    },
    async markRetry(m, at, err) {
      const r = mine(m);
      if (!r) return false;
      Object.assign(r, { status: "PENDING", nextAttemptAt: at, lastError: err, lockedAt: null });
      return true;
    },
    async markFailed(m, err) {
      const r = mine(m);
      if (!r) return false;
      Object.assign(r, { status: "FAILED", lastError: err, lockedAt: null });
      return true;
    },
    async markSkipped(m, reason) {
      const r = mine(m);
      if (!r) return false;
      Object.assign(r, { status: "SKIPPED", lastError: reason, lockedAt: null });
      return true;
    },
  };
}

function row(id: string, kind: MessageKind, sendAtUtc: Date): Row {
  return { id, kind, sendAtUtc, status: "PENDING", attempts: 0, lockedAt: null, nextAttemptAt: null, providerMessageId: null, lastError: null };
}

test("dispatch sends due messages once; running it again sends nothing (idempotent)", async () => {
  mockOutbox.length = 0;
  const rows = [row("m1", "CONFIRMATION", NOW), row("m2", "REMINDER_24H", min(60)), row("m3", "REMINDER_1H", min(23 * 60))];
  const store = memoryStore(rows);
  const sender = createMockSender();

  const first = await dispatchDueMessages(store, sender, { now: NOW });
  assert.deepEqual(first, { claimed: 1, sent: 1, skipped: 0, retried: 0, failed: 0 });
  const second = await dispatchDueMessages(store, sender, { now: NOW });
  assert.equal(second.claimed, 0);
  assert.equal(mockOutbox.length, 1);
  assert.equal(rows[0].status, "SENT");
  assert.match(rows[0].providerMessageId ?? "", /^wamid\.mock-/);
  assert.equal(rows[1].status, "PENDING");
});

test("two dispatch runs at the same moment never send the same message twice", async () => {
  mockOutbox.length = 0;
  const rows = [row("a", "CONFIRMATION", NOW), row("b", "CONFIRMATION", NOW)];
  const store = memoryStore(rows);
  const sender = createMockSender();
  await Promise.all([dispatchDueMessages(store, sender, { now: NOW }), dispatchDueMessages(store, sender, { now: NOW })]);
  assert.equal(mockOutbox.length, 2);
  assert.ok(rows.every((r) => r.status === "SENT"));
});

test("template params: name, event, time in invitee timezone, join link", () => {
  const [name, event, time, link] = templateParams(booking);
  assert.equal(name, "Asha");
  assert.equal(event, "Discovery Call");
  assert.match(time, /Asia\/Kolkata/);
  assert.match(time, /9:30 AM/); // 04:00 UTC = 09:30 IST
  assert.equal(link, booking.zoomJoinUrl);
});

test("cancelled, opted-out, started and stale messages are skipped, not sent", async () => {
  assert.equal(decideSkip({ kind: "REMINDER_1H", sendAtUtc: NOW }, { ...booking, status: "CANCELLED" }, NOW).skip, true);
  assert.equal(decideSkip({ kind: "REMINDER_1H", sendAtUtc: NOW }, { ...booking, whatsappOptIn: false }, NOW).skip, true);
  assert.equal(decideSkip({ kind: "REMINDER_1H", sendAtUtc: NOW }, { ...booking, startUtc: min(-1) }, NOW).skip, true);
  assert.equal(decideSkip({ kind: "REMINDER_10M", sendAtUtc: min(-20) }, booking, NOW).skip, true);
  assert.equal(decideSkip({ kind: "REMINDER_1H", sendAtUtc: min(-5) }, booking, NOW).skip, false);

  mockOutbox.length = 0;
  const rows = [row("c1", "REMINDER_1H", NOW)];
  const summary = await dispatchDueMessages(memoryStore(rows, { ...booking, status: "CANCELLED" }), createMockSender(), { now: NOW });
  assert.equal(summary.skipped, 1);
  assert.equal(rows[0].status, "SKIPPED");
  assert.equal(mockOutbox.length, 0);
});

test("failures retry with backoff, then stop as FAILED after the max attempts", async () => {
  assert.equal(nextRetryAt(1, NOW)?.getTime(), min(1).getTime());
  assert.equal(nextRetryAt(4, NOW)?.getTime(), min(60).getTime());
  assert.equal(nextRetryAt(MAX_ATTEMPTS, NOW), null);

  const failing: WhatsAppSender = {
    sendTemplate: async () => {
      throw new Error("HTTP 500");
    },
    sendText: async () => {
      throw new Error("HTTP 500");
    },
  };
  const rows = [row("f1", "CONFIRMATION", NOW)];
  const store = memoryStore(rows);
  const originalError = console.error;
  console.error = () => {};
  try {
    let clock = NOW;
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
      await dispatchDueMessages(store, failing, { now: clock });
      clock = new Date(clock.getTime() + 61 * 60_000);
      if (rows[0].status === "FAILED") break;
      // keep the booking in the future and the message fresh for this test
      rows[0].sendAtUtc = clock;
    }
  } finally {
    console.error = originalError;
  }
  assert.equal(rows[0].status, "FAILED");
  assert.equal(rows[0].attempts, MAX_ATTEMPTS);
  assert.match(rows[0].lastError ?? "", /HTTP 500/);
});
