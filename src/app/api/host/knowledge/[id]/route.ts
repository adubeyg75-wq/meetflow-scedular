import { z } from "zod";
import { getHostSession } from "@/lib/auth";
import { getPrisma } from "@/lib/db";
import { isSameOriginJsonRequest } from "@/lib/request-guard";
import { knowledgeInputSchema, toStoredKnowledge } from "@/lib/chatbot/knowledge-schema";

const paramsSchema = z.object({ id: z.string().min(1).max(100) });
type Ctx = { params: Promise<{ id: string }> };

async function findOwned(id: string, workspaceId: string) {
  return getPrisma().knowledgeSource.findFirst({ where: { id, workspaceId }, select: { id: true } });
}

/** Replace an entry (full update). Scoped to the host's workspace. */
export async function PUT(request: Request, context: Ctx) {
  if (!isSameOriginJsonRequest(request.headers)) {
    return Response.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const session = await getHostSession();
  if (!session) return Response.json({ error: "Authentication required." }, { status: 401 });
  const params = paramsSchema.safeParse(await context.params);
  if (!params.success) return Response.json({ error: "Invalid id." }, { status: 400 });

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
  if (!(await findOwned(params.data.id, session.workspace.id))) {
    return Response.json({ error: "Entry not found." }, { status: 404 });
  }
  if (parsed.data.eventTypeId) {
    const event = await getPrisma().eventType.findFirst({
      where: { id: parsed.data.eventTypeId, workspaceId: session.workspace.id },
      select: { id: true },
    });
    if (!event) return Response.json({ error: "Event type not found." }, { status: 404 });
  }
  await getPrisma().knowledgeSource.update({
    where: { id: params.data.id },
    data: toStoredKnowledge(parsed.data),
  });
  return Response.json({ ok: true });
}

export async function DELETE(request: Request, context: Ctx) {
  if (!isSameOriginJsonRequest(request.headers)) {
    return Response.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const session = await getHostSession();
  if (!session) return Response.json({ error: "Authentication required." }, { status: 401 });
  const params = paramsSchema.safeParse(await context.params);
  if (!params.success) return Response.json({ error: "Invalid id." }, { status: 400 });
  const result = await getPrisma().knowledgeSource.deleteMany({
    where: { id: params.data.id, workspaceId: session.workspace.id },
  });
  if (result.count === 0) return Response.json({ error: "Entry not found." }, { status: 404 });
  return Response.json({ ok: true });
}
