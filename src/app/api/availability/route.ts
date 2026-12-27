import { NextRequest } from "next/server";
import { z } from "zod";
import { getPrisma } from "@/lib/db";
import { DEFAULT_TIMEZONE } from "@/lib/env";
import { checkRateLimit, clientIpFromHeaders } from "@/lib/rate-limit";
import { getAvailableSlots } from "@/lib/scheduling/slots";
import { isValidIanaTimezone } from "@/lib/time";

const querySchema = z.object({
  workspaceSlug: z.string().min(1).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  eventSlug: z.string().min(1).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  timezone: z
    .string()
    .max(100)
    .optional()
    .refine((value) => !value || isValidIanaTimezone(value), "Invalid IANA timezone"),
});

export async function GET(request: NextRequest) {
  const rate = checkRateLimit(`availability:${clientIpFromHeaders(request.headers)}`, 60, 60_000);
  if (!rate.allowed) {
    return Response.json(
      { error: "Too many requests." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const parsed = querySchema.safeParse({
    workspaceSlug: request.nextUrl.searchParams.get("workspaceSlug"),
    eventSlug: request.nextUrl.searchParams.get("eventSlug"),
    timezone: request.nextUrl.searchParams.get("timezone") ?? undefined,
  });
  if (!parsed.success) {
    return Response.json({ error: "Invalid query parameters." }, { status: 400 });
  }

  try {
    const prisma = getPrisma();
    const workspace = await prisma.workspace.findUnique({
      where: { slug: parsed.data.workspaceSlug },
      select: { id: true, timezone: true },
    });
    if (!workspace) return Response.json({ error: "Workspace not found." }, { status: 404 });

    const eventType = await prisma.eventType.findFirst({
      where: { workspaceId: workspace.id, slug: parsed.data.eventSlug, isActive: true },
      include: { workspace: { select: { timezone: true } } },
    });
    if (!eventType) return Response.json({ error: "Event type not found." }, { status: 404 });

    const inviteeTimezone = parsed.data.timezone || DEFAULT_TIMEZONE;
    const slots = await getAvailableSlots(prisma, eventType, inviteeTimezone);
    return Response.json({ inviteeTimezone, slots });
  } catch (error) {
    console.error("[availability] failed:", error instanceof Error ? error.message : "unknown");
    return Response.json({ error: "Unable to load availability." }, { status: 500 });
  }
}
