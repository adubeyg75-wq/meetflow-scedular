import { redirect } from "next/navigation";
import { getHostSession } from "@/lib/auth";
import { getPrisma } from "@/lib/db";
import { TEMPLATE_PLACEHOLDERS } from "@/lib/chatbot/engine";
import { HostNav } from "@/components/HostNav";
import { KnowledgeEditor } from "./KnowledgeEditor";

// Reads the signed-in host and live knowledge data at request time (Cache Components).
export const instant = false;

export default async function HostKnowledgePage() {
  const session = await getHostSession();
  if (!session) redirect("/host/login");

  const prisma = getPrisma();
  const [entries, eventTypes] = await Promise.all([
    prisma.knowledgeSource.findMany({
      where: { workspaceId: session.workspace.id },
      select: {
        id: true,
        type: true,
        title: true,
        content: true,
        eventTypeId: true,
        triggerKeywords: true,
        responseTemplate: true,
        priority: true,
        isActive: true,
      },
      orderBy: [{ type: "asc" }, { priority: "asc" }, { title: "asc" }],
    }),
    prisma.eventType.findMany({
      where: { workspaceId: session.workspace.id },
      select: { id: true, title: true },
      orderBy: { title: "asc" },
    }),
  ]);

  return (
    <main className="mf-shell p-4 sm:p-8">
      <div className="mx-auto max-w-6xl">
        <HostNav workspaceName={session.workspace.name} />
        <h1 className="text-2xl font-semibold">WhatsApp chatbot knowledge</h1>
        <p className="mt-1 max-w-3xl text-sm" style={{ color: "var(--mf-muted)" }}>
          The chatbot uses no AI. It answers in this order: your custom rules (trigger phrases), built-in
          questions (meeting time, join link, reschedule, cancel), then the closest knowledge entry. If
          nothing fits, it tells the guest a person will reply and flags the chat for you.
        </p>
        <KnowledgeEditor entries={entries} eventTypes={eventTypes} placeholders={[...TEMPLATE_PLACEHOLDERS]} />
      </div>
    </main>
  );
}
