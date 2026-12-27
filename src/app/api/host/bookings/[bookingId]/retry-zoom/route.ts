import { z } from "zod";
import { getHostSession } from "@/lib/auth";
import { getPrisma } from "@/lib/db";
import {
  BookingNotFoundError,
  retryZoomMeeting,
  ZoomRetryNotAllowedError,
} from "@/lib/scheduling/book";

const paramsSchema = z.object({ bookingId: z.string().min(1).max(100) });

export async function POST(
  _request: Request,
  context: { params: Promise<{ bookingId: string }> },
) {
  const session = await getHostSession();
  if (!session) {
    return Response.json({ error: "Authentication required." }, { status: 401 });
  }

  const parsed = paramsSchema.safeParse(await context.params);
  if (!parsed.success) {
    return Response.json({ error: "Invalid booking ID." }, { status: 400 });
  }

  try {
    const result = await retryZoomMeeting(
      getPrisma(),
      session.workspace.id,
      parsed.data.bookingId,
    );
    // Return only the join URL; never expose startUrl to admin clients either.
    return Response.json({ ok: true, zoomMeetingId: result.meetingId, zoomJoinUrl: result.joinUrl });
  } catch (error) {
    if (error instanceof BookingNotFoundError) {
      return Response.json({ error: error.message }, { status: 404 });
    }
    if (error instanceof ZoomRetryNotAllowedError) {
      return Response.json({ error: error.message }, { status: 409 });
    }
    console.error("[host/retry-zoom] failed:", error instanceof Error ? error.message : "unknown");
    return Response.json({ error: "Unable to create Zoom meeting." }, { status: 502 });
  }
}
