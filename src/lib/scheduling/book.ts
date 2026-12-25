import { randomBytes } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { isValidIanaTimezone } from "../time";
import {
  createZoomMeeting,
  toPublicZoomInfo,
  type CreateZoomMeetingInput,
  type ZoomMeetingResult,
} from "../zoom/service";
import { getAvailableSlots } from "./slots";

export class BookingConflictError extends Error {
  constructor(message = "The requested slot is no longer available.") {
    super(message);
    this.name = "BookingConflictError";
  }
}

export class BookingNotFoundError extends Error {
  constructor(message = "Booking event type not found.") {
    super(message);
    this.name = "BookingNotFoundError";
  }
}

export interface CreateBookingInput {
  workspaceSlug: string;
  eventSlug: string;
  inviteeName: string;
  inviteeEmail: string;
  inviteeWhatsapp: string;
  whatsappOptIn: boolean;
  inviteeTimezone: string;
  startUtc: Date;
}

export interface PublicBookingConfirmation {
  bookingId: string;
  manageToken: string;
  manageUrl: string;
  workspaceSlug: string;
  eventSlug: string;
  eventTitle: string;
  hostName: string;
  startUtc: Date;
  endUtc: Date;
  inviteeTimezone: string;
  zoomJoinUrl: string | null;
  zoomStatus: "READY" | "FAILED";
  mockZoom: boolean;
}

export interface BookingDeps {
  now?: () => Date;
  zoomCreator?: (input: CreateZoomMeetingInput) => ZoomMeetingResult | Promise<ZoomMeetingResult>;
  appBaseUrl?: string;
}

function zoomAgenda(zoomContext: Prisma.JsonValue | null): string | null {
  if (!zoomContext || typeof zoomContext !== "object" || Array.isArray(zoomContext)) {
    return null;
  }
  const record = zoomContext as Record<string, unknown>;
  const about = typeof record.about === "string" ? record.about : "";
  const agenda = typeof record.agenda === "string" ? record.agenda : "";
  return [about, agenda].filter(Boolean).join("\n").slice(0, 2000) || null;
}

/**
 * Creates a CONFIRMED booking atomically:
 * - Advisory transaction lock keyed on the host serialises all slot checks
 *   for that host across concurrent requests/processes.
 * - Re-checks the requested start against freshly generated available slots
 *   excluding overlapping CONFIRMED bookings and their buffers.
 * - Generates an unguessable manageToken with Node's crypto.
 * - Creates the Zoom meeting after commit so an external failure never blocks
 *   the booking; Zoom errors are logged without secrets or start URLs.
 */
export async function createConfirmedBooking(
  db: PrismaClient,
  input: CreateBookingInput,
  deps: BookingDeps = {},
): Promise<PublicBookingConfirmation> {
  if (!isValidIanaTimezone(input.inviteeTimezone)) {
    throw new Error("Invalid invitee timezone");
  }

  const now = deps.now ? deps.now() : new Date();
  const zoomCreator = deps.zoomCreator ?? createZoomMeeting;
  const baseUrl = (deps.appBaseUrl ?? "http://localhost:3000").replace(/\/$/, "");

  const booking = await db.$transaction(async (tx) => {
    const workspace = await tx.workspace.findUnique({
      where: { slug: input.workspaceSlug },
      select: { id: true, slug: true, timezone: true },
    });
    if (!workspace) throw new BookingNotFoundError("Workspace not found.");

    const eventType = await tx.eventType.findFirst({
      where: {
        workspaceId: workspace.id,
        slug: input.eventSlug,
        isActive: true,
      },
      include: {
        workspace: { select: { timezone: true } },
        owner: { select: { name: true } },
      },
    });
    if (!eventType) throw new BookingNotFoundError("Event type not found.");

    // Transaction-scoped advisory lock; released automatically on commit/rollback.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${workspace.id}:${eventType.ownerId}`}))`;

    const slots = await getAvailableSlots(tx, eventType, input.inviteeTimezone, now);
    const requestedMs = input.startUtc.getTime();
    const matched = slots.some((slot) => slot.startUtc.getTime() === requestedMs);
    if (!matched) throw new BookingConflictError();

    try {
      return await tx.booking.create({
        data: {
          workspaceId: workspace.id,
          eventTypeId: eventType.id,
          hostId: eventType.ownerId,
          inviteeName: input.inviteeName,
          inviteeEmail: input.inviteeEmail,
          inviteeWhatsapp: input.inviteeWhatsapp,
          whatsappOptIn: input.whatsappOptIn,
          whatsappOptInAt: input.whatsappOptIn ? now : null,
          inviteeTimezone: input.inviteeTimezone,
          startUtc: input.startUtc,
          endUtc: new Date(requestedMs + eventType.durationMinutes * 60_000),
          status: "CONFIRMED",
          manageToken: randomBytes(32).toString("base64url"),
        },
        include: {
          eventType: { select: { title: true, zoomContext: true } },
          host: { select: { name: true } },
        },
      });
    } catch (error) {
      // If the optional exclusion constraint from the migration plan is active,
      // SQLSTATE 23P01 maps to a conflict as well (P2002 covers manageToken).
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === "P2002" || error.code === "P2010")
      ) {
        throw new BookingConflictError();
      }
      throw error;
    }
  });

  let zoomResult: ZoomMeetingResult | null = null;
  try {
    zoomResult = await zoomCreator({
      topic: booking.eventType.title,
      agenda: zoomAgenda(booking.eventType.zoomContext),
      startUtc: booking.startUtc,
      durationMinutes: (booking.endUtc.getTime() - booking.startUtc.getTime()) / 60_000,
      timezone: input.inviteeTimezone,
    });
    await db.booking.update({
      where: { id: booking.id },
      data: {
        zoomMeetingId: zoomResult.meetingId,
        zoomJoinUrl: zoomResult.joinUrl,
        zoomStartUrl: zoomResult.startUrl,
      },
    });
  } catch (error) {
    // Keep the booking confirmed; never log the Zoom start URL or tokens.
    const reason = error instanceof Error ? error.message : "unknown error";
    console.error(`[zoom] failed for booking ${booking.id}: ${reason}`);
    zoomResult = null;
  }

  const publicZoom = toPublicZoomInfo(zoomResult);
  return {
    bookingId: booking.id,
    manageToken: booking.manageToken,
    manageUrl: `${baseUrl}/manage/${booking.manageToken}`,
    workspaceSlug: input.workspaceSlug,
    eventSlug: input.eventSlug,
    eventTitle: booking.eventType.title,
    hostName: booking.host.name,
    startUtc: booking.startUtc,
    endUtc: booking.endUtc,
    inviteeTimezone: input.inviteeTimezone,
    zoomJoinUrl: publicZoom.zoomJoinUrl,
    zoomStatus: publicZoom.zoomStatus,
    mockZoom: publicZoom.mock,
  };
}

/** Host-triggered retry after a Zoom failure. Scoped by workspaceId. */
export async function retryZoomMeeting(
  db: PrismaClient,
  workspaceId: string,
  bookingId: string,
): Promise<ZoomMeetingResult> {
  const booking = await db.booking.findFirst({
    where: { id: bookingId, workspaceId },
    include: {
      eventType: { select: { title: true, zoomContext: true } },
    },
  });
  if (!booking) throw new BookingNotFoundError("Booking not found in this workspace.");

  const result = await createZoomMeeting({
    topic: booking.eventType.title,
    agenda: zoomAgenda(booking.eventType.zoomContext),
    startUtc: booking.startUtc,
    durationMinutes: (booking.endUtc.getTime() - booking.startUtc.getTime()) / 60_000,
    timezone: booking.inviteeTimezone,
  });
  await db.booking.update({
    where: { id: booking.id },
    data: {
      zoomMeetingId: result.meetingId,
      zoomJoinUrl: result.joinUrl,
      zoomStartUrl: result.startUrl,
    },
  });
  return result;
}
