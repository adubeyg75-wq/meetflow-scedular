import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PrismaClient } from "@prisma/client";
import {
  BookingConflictError,
  createConfirmedBooking,
} from "../src/lib/scheduling/book";
import { createMockZoomMeeting } from "../src/lib/zoom/service";

const hasDatabase = Boolean(process.env.DATABASE_URL?.trim());

test(
  "concurrent bookings for the same host and slot produce exactly one confirmation (HTTP 409 conflicts)",
  { skip: hasDatabase ? false : "DATABASE_URL is empty: PostgreSQL integration test skipped." },
  async () => {
    const prisma = new PrismaClient();
    const suffix = randomUUID().slice(0, 8);
    const workspaceSlug = `test-ws-${suffix}`;
    const eventSlug = "test-event";
    const email = `host-${suffix}@example.test`;

    try {
      const workspace = await prisma.workspace.create({
        data: {
          name: "Concurrency Test Workspace",
          slug: workspaceSlug,
          timezone: "UTC",
        },
      });
      const host = await prisma.user.create({
        data: {
          workspaceId: workspace.id,
          name: "Test Host",
          email,
          passwordHash: "not-used-in-this-test",
          role: "OWNER",
        },
      });
      const eventType = await prisma.eventType.create({
        data: {
          workspaceId: workspace.id,
          ownerId: host.id,
          title: "Concurrent Slot Test",
          slug: eventSlug,
          durationMinutes: 30,
          bufferBeforeMinutes: 0,
          bufferAfterMinutes: 0,
          minNoticeMinutes: 0,
          rollingDaysAhead: 60,
          isActive: true,
        },
      });
      await prisma.availabilityRule.createMany({
        data: Array.from({ length: 7 }, (_, dayOfWeek) => ({
          userId: host.id,
          kind: "WEEKLY" as const,
          dayOfWeek,
          startMinute: 0,
          endMinute: 24 * 60,
          isUnavailable: false,
          timezone: "UTC",
        })),
      });

      const now = new Date();
      const startUtc = new Date(now.getTime() + 3 * 24 * 60 * 60_000);
      const sharedInput = {
        workspaceSlug,
        eventSlug,
        inviteeName: "Test Invitee",
        inviteeEmail: "invitee@example.test",
        inviteeWhatsapp: "+919876543210",
        whatsappOptIn: false,
        inviteeTimezone: "Asia/Kolkata",
        startUtc,
      };
      const deps = {
        now: () => now,
        zoomCreator: createMockZoomMeeting,
        appBaseUrl: "http://localhost:3000",
      };

      const attempts = await Promise.allSettled(
        Array.from({ length: 5 }, () => createConfirmedBooking(prisma, sharedInput, deps)),
      );

      const successes = attempts.filter(
        (result): result is PromiseFulfilledResult<Awaited<ReturnType<typeof createConfirmedBooking>>> =>
          result.status === "fulfilled",
      );
      const conflicts = attempts.filter(
        (result) =>
          result.status === "rejected" && result.reason instanceof BookingConflictError,
      );
      assert.equal(successes.length, 1, "exactly one booking should be confirmed");
      assert.equal(conflicts.length, 4, "all other attempts should be booking conflicts");
      assert.ok(successes[0]?.value.manageToken.length >= 32);
      assert.ok(successes[0]?.value.zoomJoinUrl);
      assert.doesNotMatch(JSON.stringify(successes[0]?.value), /mock\.zoom\.local\/s\//);

      const confirmed = await prisma.booking.findMany({
        where: { eventTypeId: eventType.id, status: "CONFIRMED" },
      });
      assert.equal(confirmed.length, 1);
    } finally {
      // Clean up in FK-safe order even if an assertion fails.
      await prisma.scheduledMessage.deleteMany({ where: { booking: { eventType: { workspace: { slug: workspaceSlug } } } } });
      await prisma.chatMessage.deleteMany({ where: { thread: { workspace: { slug: workspaceSlug } } } });
      await prisma.chatThread.deleteMany({ where: { workspace: { slug: workspaceSlug } } });
      await prisma.booking.deleteMany({ where: { workspace: { slug: workspaceSlug } } });
      await prisma.availabilityRule.deleteMany({ where: { eventType: { workspace: { slug: workspaceSlug } } } });
      await prisma.eventType.deleteMany({ where: { workspace: { slug: workspaceSlug } } });
      await prisma.session.deleteMany({ where: { user: { workspace: { slug: workspaceSlug } } } });
      await prisma.user.deleteMany({ where: { workspace: { slug: workspaceSlug } } });
      await prisma.workspace.deleteMany({ where: { slug: workspaceSlug } });
      await prisma.$disconnect();
    }
  },
);
