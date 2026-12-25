import { NextRequest } from "next/server";
import { z } from "zod";
import { getPrisma } from "@/lib/db";
import { DEFAULT_APP_BASE_URL } from "@/lib/env";
import { checkRateLimit, clientIpFromHeaders } from "@/lib/rate-limit";
import {
  BookingConflictError,
  BookingNotFoundError,
  createConfirmedBooking,
} from "@/lib/scheduling/book";
import { isValidIanaTimezone } from "@/lib/time";
import { maskPhone } from "@/lib/whatsapp/e164";

const bookingBodySchema = z.object({
  workspaceSlug: z.string().min(1).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  eventSlug: z.string().min(1).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  inviteeName: z.string().trim().min(1).max(120),
  inviteeEmail: z.email().max(254),
  inviteeWhatsapp: z
    .string()
    .trim()
    .regex(/^\+[1-9]\d{7,14}$/, "WhatsApp number must be in E.164 format"),
  whatsappOptIn: z.boolean(),
  inviteeTimezone: z
    .string()
    .max(100)
    .refine(isValidIanaTimezone, "Invalid IANA timezone"),
  startUtc: z.iso.datetime({ offset: true }),
});

export async function POST(request: NextRequest) {
  const rate = checkRateLimit(`book:${clientIpFromHeaders(request.headers)}`, 20, 60_000);
  if (!rate.allowed) {
    return Response.json(
      { error: "Too many requests." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = bookingBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json({ error: "Invalid booking details." }, { status: 400 });
  }

  const data = parsed.data;
  try {
    const confirmation = await createConfirmedBooking(getPrisma(), {
      ...data,
      startUtc: new Date(data.startUtc),
    }, { appBaseUrl: DEFAULT_APP_BASE_URL });
    // Never log full phone numbers or Zoom start URLs.
    console.info(`[booking] confirmed ${confirmation.bookingId} for ${maskPhone(data.inviteeWhatsapp)}`);
    return Response.json({ booking: confirmation }, { status: 201 });
  } catch (error) {
    if (error instanceof BookingConflictError) {
      return Response.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof BookingNotFoundError) {
      return Response.json({ error: error.message }, { status: 404 });
    }
    console.error("[booking] failed:", error instanceof Error ? error.message : "unknown");
    return Response.json({ error: "Unable to create booking." }, { status: 500 });
  }
}
