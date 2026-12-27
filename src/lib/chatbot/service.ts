import { Prisma, type PrismaClient } from "@prisma/client";
import { DEFAULT_APP_BASE_URL } from "../env";
import { formatInZone } from "../time";
import type { WhatsAppSender } from "../whatsapp/client";
import { maskPhone } from "../whatsapp/e164";
import { runEngine, type ChatContext, type CustomRule, type EngineResult, type KnowledgeDoc } from "./engine";
import { contentTokens } from "./text";

/**
 * Database side of the chatbot: finds the sender's booking, loads the
 * workspace knowledge, runs the deterministic engine and stores the thread.
 */

/** Fixed reply when a number has no booking (shares no workspace data). */
export const UNKNOWN_SENDER_REPLY =
  "Hi! We couldn't find a booking for this WhatsApp number. Please book using the link you received, or reply from the number you used when booking.";

export type DbClient = PrismaClient | Prisma.TransactionClient;

const bookingSelect = {
  id: true,
  workspaceId: true,
  eventTypeId: true,
  manageToken: true,
  inviteeName: true,
  inviteeTimezone: true,
  startUtc: true,
  zoomJoinUrl: true,
  eventType: { select: { title: true, zoomContext: true } },
  workspace: { select: { name: true, chatbotMinConfidence: true } },
} satisfies Prisma.BookingSelect;

export type SenderBooking = Prisma.BookingGetPayload<{ select: typeof bookingSelect }>;

/**
 * One shared WhatsApp number serves every workspace, so the workspace comes
 * from the sender's booking: the soonest upcoming CONFIRMED booking for this
 * number (meetings that ended under 2 hours ago still count), otherwise the
 * most recent CONFIRMED one. null when the number has no confirmed booking.
 */
export async function resolveSenderBooking(db: DbClient, waNumber: string, now: Date): Promise<SenderBooking | null> {
  const upcoming = await db.booking.findFirst({
    where: { inviteeWhatsapp: waNumber, status: "CONFIRMED", endUtc: { gte: new Date(now.getTime() - 2 * 60 * 60_000) } },
    orderBy: { startUtc: "asc" },
    select: bookingSelect,
  });
  if (upcoming) return upcoming;
  return db.booking.findFirst({
    where: { inviteeWhatsapp: waNumber, status: "CONFIRMED" },
    orderBy: { startUtc: "desc" },
    select: bookingSelect,
  });
}

function zoomContextText(value: Prisma.JsonValue | null): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const r = value as Record<string, unknown>;
  return ["about", "agenda", "prepChecklist", "documentsToBring"]
    .map((k) => r[k])
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .join(" ")
    .slice(0, 600);
}

export function buildChatContext(booking: SenderBooking, baseUrl = DEFAULT_APP_BASE_URL): ChatContext {
  return {
    inviteeName: booking.inviteeName,
    eventTitle: booking.eventType.title,
    meetingTime: `${formatInZone(booking.startUtc, "EEE, d MMM yyyy 'at' h:mm a", booking.inviteeTimezone)} (${booking.inviteeTimezone})`,
    zoomJoinUrl: booking.zoomJoinUrl,
    zoomContext: zoomContextText(booking.eventType.zoomContext),
    manageUrl: `${baseUrl.replace(/\/$/, "")}/manage/${booking.manageToken}`,
    workspaceName: booking.workspace.name,
  };
}

export async function loadCustomRules(db: DbClient, workspaceId: string): Promise<CustomRule[]> {
  const rows = await db.knowledgeSource.findMany({
    where: { workspaceId, type: "CUSTOM_RULE", isActive: true },
    select: { id: true, triggerKeywords: true, responseTemplate: true, priority: true, eventTypeId: true },
    orderBy: [{ priority: "asc" }, { id: "asc" }],
  });
  return rows
    .filter((r) => r.responseTemplate && r.triggerKeywords.length > 0)
    .map((r) => ({ ...r, responseTemplate: r.responseTemplate as string }));
}

/**
 * Candidate documents for retrieval. Uses the PostgreSQL full-text index
 * (simple config, OR of the question's words) when the migration-plan column
 * exists; otherwise falls back to loading active entries and scoring in code.
 */
export async function loadKnowledgeCandidates(
  db: DbClient,
  workspaceId: string,
  question: string,
): Promise<KnowledgeDoc[]> {
  const tokens = [...new Set(contentTokens(question))].slice(0, 20);
  if (tokens.length === 0) return [];
  // Tokens contain only letters/digits (see normalizeText), so this is valid tsquery syntax.
  const tsquery = tokens.join(" | ");
  try {
    return await db.$queryRaw<KnowledgeDoc[]>`
      SELECT "id", "title", "content", "eventTypeId"
      FROM "KnowledgeSource"
      WHERE "workspaceId" = ${workspaceId}
        AND "isActive" = true
        AND "type" <> 'CUSTOM_RULE'
        AND "searchable" @@ to_tsquery('simple', ${tsquery})
      ORDER BY ts_rank("searchable", to_tsquery('simple', ${tsquery})) DESC, "id" ASC
      LIMIT 20
    `;
  } catch {
    // Full-text column not migrated yet: score active entries in code instead.
    return db.knowledgeSource.findMany({
      where: { workspaceId, isActive: true, type: { not: "CUSTOM_RULE" } },
      select: { id: true, title: true, content: true, eventTypeId: true },
      orderBy: { id: "asc" },
      take: 200,
    });
  }
}

export async function answerForBooking(db: DbClient, booking: SenderBooking, text: string): Promise<EngineResult> {
  const [rules, docs] = await Promise.all([
    loadCustomRules(db, booking.workspaceId),
    loadKnowledgeCandidates(db, booking.workspaceId, text),
  ]);
  return runEngine({
    text,
    context: buildChatContext(booking),
    eventTypeId: booking.eventTypeId,
    rules,
    docs,
    minConfidence: booking.workspace.chatbotMinConfidence ?? undefined,
  });
}

export type InboundOutcome = "duplicate" | "unknown_sender" | "answered";

/** Handles one inbound WhatsApp text end to end. Safe to call twice for the same message. */
export async function handleInboundMessage(
  db: PrismaClient,
  sender: WhatsAppSender,
  input: { from: string; text: string; providerMessageId: string },
  now: Date = new Date(),
): Promise<InboundOutcome> {
  const existing = await db.chatMessage.findUnique({
    where: { providerMessageId: input.providerMessageId },
    select: { id: true },
  });
  if (existing) return "duplicate";

  const booking = await resolveSenderBooking(db, input.from, now);
  if (!booking) {
    await sender.sendText({ to: input.from, text: UNKNOWN_SENDER_REPLY });
    console.info(`[chatbot] no booking for ${maskPhone(input.from)}; sent fixed reply`);
    return "unknown_sender";
  }

  const thread = await db.chatThread.upsert({
    where: { workspaceId_waNumber: { workspaceId: booking.workspaceId, waNumber: input.from } },
    create: { workspaceId: booking.workspaceId, waNumber: input.from, bookingId: booking.id, lastInboundAt: now },
    update: { bookingId: booking.id, lastInboundAt: now },
    select: { id: true },
  });

  try {
    await db.chatMessage.create({
      data: { threadId: thread.id, direction: "INBOUND", body: input.text.slice(0, 4096), providerMessageId: input.providerMessageId },
    });
  } catch (error) {
    // Unique providerMessageId: Meta delivered the same message twice in parallel.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return "duplicate";
    throw error;
  }

  const result = await answerForBooking(db, booking, input.text);
  const sent = await sender.sendText({ to: input.from, text: result.reply });

  await db.$transaction([
    db.chatMessage.create({
      data: {
        threadId: thread.id,
        direction: "OUTBOUND",
        body: result.reply,
        providerMessageId: sent.providerMessageId,
        matchedStage: result.stage,
        matchedIntent: result.matchedIntent,
        matchedRuleId: result.matchedRuleId,
        retrievalScore: result.retrievalScore,
        knowledgeSourceIds: result.knowledgeSourceIds,
      },
    }),
    db.chatThread.update({
      where: { id: thread.id },
      data: result.needsHuman ? { needsHumanReply: true } : {},
    }),
  ]);
  return "answered";
}
