import { getHostSession } from "@/lib/auth";
import { getPrisma } from "@/lib/db";
import { isSameOriginJsonRequest } from "@/lib/request-guard";
import { knowledgeInputSchema, toStoredKnowledge } from "@/lib/chatbot/knowledge-schema";

/** Create a knowledge base entry in the signed-in host's workspace. */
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
  const parsed = knowledgeInputSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid entry." }, { status: 400 });
  }

  const prisma = getPrisma();
  if (parsed.data.eventTypeId) {
    const event = await prisma.eventType.findFirst({
      where: { id: parsed.data.eventTypeId, workspaceId: session.workspace.id },
      select: { id: true },
    });
    if (!event) return Response.json({ error: "Event type not found." }, { status: 404 });
  }
  try {
    const created = await prisma.knowledgeSource.create({
      data: { ...toStoredKnowledge(parsed.data), workspaceId: session.workspace.id },
      select: { id: true },
    });
    return Response.json({ ok: true, id: created.id }, { status: 201 });
  } catch (error) {
    console.error("[host/knowledge] create failed:", error instanceof Error ? error.message : "unknown");
    return Response.json({ error: "Unable to save entry." }, { status: 500 });
  }
}
