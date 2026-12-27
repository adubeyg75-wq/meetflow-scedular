import { z } from "zod";
import { getHostSession } from "@/lib/auth";
import { getPrisma } from "@/lib/db";
import { DEFAULT_APP_BASE_URL } from "@/lib/env";
import { formatInZone } from "@/lib/time";
import { runEngine } from "@/lib/chatbot/engine";
import { loadCustomRules, loadKnowledgeCandidates } from "@/lib/chatbot/service";
import { isSameOriginJsonRequest } from "@/lib/request-guard";

const bodySchema = z
  .object({
    text: z.string().trim().min(1).max(2000),
    eventTypeId: z.string().min(1).max(100).nullable(),
  })
  .strict();

/**
 * Sandbox tester: runs the real deterministic engine against this workspace's
 * knowledge with a sample booking. Sends nothing and stores nothing.
 */
export async function POST(request: Request) {
  if (!isSameOriginJsonRequest(request.headers)) {
    return Response.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const session = await getHostSession();
  if (!session) return Response.json({ error: "Authentication required." }, { status: 401 });

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return Response.json({ error: "Enter a test message." }, { status: 400 });

  const prisma = getPrisma();
  const workspaceId = session.workspace.id;
  const event = parsed.data.eventTypeId
    ? await prisma.eventType.findFirst({
        where: { id: parsed.data.eventTypeId, workspaceId },
        select: { id: true, title: true, zoomContext: true },
      })
    : null;
  if (parsed.data.eventTypeId && !event) {
    return Response.json({ error: "Event type not found." }, { status: 404 });
  }
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { name: true, timezone: true, chatbotMinConfidence: true },
  });
  if (!workspace) return Response.json({ error: "Workspace not found." }, { status: 404 });

  const sampleStart = new Date(Date.now() + 24 * 60 * 60_000);
  const zc = event?.zoomContext;
  const zoomContext =
    zc && typeof zc === "object" && !Array.isArray(zc)
      ? Object.values(zc as Record<string, unknown>).filter((v): v is string => typeof v === "string").join(" ")
      : "";

  const [rules, docs] = await Promise.all([
    loadCustomRules(prisma, workspaceId),
    loadKnowledgeCandidates(prisma, workspaceId, parsed.data.text),
  ]);
  const result = runEngine({
    text: parsed.data.text,
    eventTypeId: event?.id ?? null,
    rules,
    docs,
    minConfidence: workspace.chatbotMinConfidence ?? undefined,
    context: {
      inviteeName: "Test Guest",
      eventTitle: event?.title ?? "Sample meeting",
      meetingTime: `${formatInZone(sampleStart, "EEE, d MMM yyyy 'at' h:mm a", workspace.timezone)} (${workspace.timezone})`,
      zoomJoinUrl: "https://mock.zoom.local/j/sandbox?mock=true",
      zoomContext: zoomContext.slice(0, 600),
      manageUrl: `${DEFAULT_APP_BASE_URL.replace(/\/$/, "")}/manage/sandbox-example-token`,
      workspaceName: workspace.name,
    },
  });
  return Response.json({ ok: true, result });
}
