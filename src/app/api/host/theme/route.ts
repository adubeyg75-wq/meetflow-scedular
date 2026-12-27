import { Prisma } from "@prisma/client";
import { z } from "zod";
import { getHostSession } from "@/lib/auth";
import { getPrisma } from "@/lib/db";
import { isSameOriginJsonRequest } from "@/lib/request-guard";
import { themeSchema } from "@/lib/theme/schema";

const bodySchema = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("workspace"), theme: themeSchema }).strict(),
  z
    .object({
      scope: z.literal("event"),
      eventTypeId: z.string().min(1).max(100),
      /** null removes the override so the event uses the workspace theme. */
      theme: themeSchema.nullable(),
    })
    .strict(),
]);

export async function PUT(request: Request) {
  if (!isSameOriginJsonRequest(request.headers)) {
    return Response.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const session = await getHostSession();
  if (!session) {
    return Response.json({ error: "Authentication required." }, { status: 401 });
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json({ error: "Invalid theme settings." }, { status: 400 });
  }

  const prisma = getPrisma();
  const data = parsed.data;
  try {
    if (data.scope === "workspace") {
      if (session.user.role !== "OWNER") {
        return Response.json(
          { error: "Only the workspace owner can change the workspace theme." },
          { status: 403 },
        );
      }
      await prisma.workspace.update({
        where: { id: session.workspace.id },
        data: { theme: data.theme },
      });
      return Response.json({ ok: true });
    }

    // Event override: scoped to this workspace; owner role or the event's own host.
    const eventType = await prisma.eventType.findFirst({
      where: { id: data.eventTypeId, workspaceId: session.workspace.id },
      select: { id: true, ownerId: true },
    });
    if (!eventType) {
      return Response.json({ error: "Event type not found." }, { status: 404 });
    }
    if (session.user.role !== "OWNER" && eventType.ownerId !== session.user.id) {
      return Response.json({ error: "You can only theme your own event types." }, { status: 403 });
    }
    await prisma.eventType.update({
      where: { id: eventType.id },
      data: { theme: data.theme === null ? Prisma.DbNull : data.theme },
    });
    return Response.json({ ok: true });
  } catch (error) {
    console.error("[host/theme] failed:", error instanceof Error ? error.message : "unknown");
    return Response.json({ error: "Unable to save theme." }, { status: 500 });
  }
}
