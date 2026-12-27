import assert from "node:assert/strict";
import { test } from "node:test";
import { planBookingMessages } from "../src/lib/whatsapp/schedule";

const NOW = new Date(Date.UTC(2026, 2, 6, 4, 0, 0));
const hours = (h: number) => new Date(NOW.getTime() + h * 60 * 60_000);

test("no messages without explicit WhatsApp opt-in", () => {
  assert.deepEqual(planBookingMessages({ id: "b1", startUtc: hours(48), whatsappOptIn: false }, NOW), []);
});

test("booking 2 days out gets confirmation + 24h + 1h + 10m reminders with unique keys", () => {
  const plan = planBookingMessages({ id: "b1", startUtc: hours(48), whatsappOptIn: true }, NOW);
  assert.deepEqual(plan.map((p) => p.kind), ["CONFIRMATION", "REMINDER_24H", "REMINDER_1H", "REMINDER_10M"]);
  assert.equal(plan[0].sendAtUtc.getTime(), NOW.getTime());
  assert.equal(plan[1].sendAtUtc.getTime(), hours(24).getTime());
  assert.equal(plan[2].sendAtUtc.getTime(), hours(47).getTime());
  assert.equal(plan[3].sendAtUtc.getTime(), hours(48).getTime() - 10 * 60_000);
  assert.equal(new Set(plan.map((p) => p.idempotencyKey)).size, 4);
  assert.equal(plan[1].idempotencyKey, "b1:REMINDER_24H");
});

test("reminders already in the past are not planned", () => {
  const plan = planBookingMessages({ id: "b2", startUtc: hours(0.5), whatsappOptIn: true }, NOW);
  assert.deepEqual(plan.map((p) => p.kind), ["CONFIRMATION", "REMINDER_10M"]);
  assert.deepEqual(planBookingMessages({ id: "b3", startUtc: hours(-1), whatsappOptIn: true }, NOW), []);
});

test("planning is deterministic (same input, same output)", () => {
  const a = planBookingMessages({ id: "b1", startUtc: hours(30), whatsappOptIn: true }, NOW);
  const b = planBookingMessages({ id: "b1", startUtc: hours(30), whatsappOptIn: true }, NOW);
  assert.deepEqual(a, b);
});
