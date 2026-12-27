import { containsPhrase, contentTokens } from "./text";

/**
 * Deterministic WhatsApp chatbot engine. NO LLM / AI of any kind.
 *
 * Pipeline, first match wins:
 *   1. CUSTOM_RULE: host-defined trigger phrases (lowest priority number wins,
 *      then the longest matching phrase), reply from the rule's template.
 *   2. INTENT: fixed, hand-written intents (meeting time, join link,
 *      reschedule, cancel, talk to a person, preparation, greeting, thanks).
 *   3. RETRIEVAL: knowledge sources scored by token overlap (candidates come
 *      from PostgreSQL full-text search in production). Below the confidence
 *      threshold it does not answer.
 *   4. FALLBACK: polite fixed reply; the thread is flagged for a human.
 * Same input always gives the same output.
 */

export type MatchStage = "CUSTOM_RULE" | "INTENT" | "RETRIEVAL" | "FALLBACK";

export const DEFAULT_MIN_CONFIDENCE = 0.35;

export const TEMPLATE_PLACEHOLDERS = [
  "inviteeName",
  "eventTitle",
  "meetingTime",
  "zoomJoinUrl",
  "zoomContext",
  "manageUrl",
] as const;
export type TemplatePlaceholder = (typeof TEMPLATE_PLACEHOLDERS)[number];

export interface ChatContext {
  inviteeName: string;
  eventTitle: string;
  /** Already formatted in the invitee's timezone, e.g. "Mon, 9 Mar 2026 at 10:00 AM (Asia/Kolkata)". */
  meetingTime: string;
  zoomJoinUrl: string | null;
  /** Short plain-text about/agenda for the call. */
  zoomContext: string;
  manageUrl: string;
  workspaceName: string;
}

export interface CustomRule {
  id: string;
  triggerKeywords: string[];
  responseTemplate: string;
  priority: number;
  /** null = whole workspace; set = only for bookings of that event type. */
  eventTypeId: string | null;
}

export interface KnowledgeDoc {
  id: string;
  title: string;
  content: string;
  eventTypeId: string | null;
}

export interface EngineInput {
  text: string;
  context: ChatContext;
  eventTypeId: string | null;
  rules: CustomRule[];
  docs: KnowledgeDoc[];
  minConfidence?: number;
}

export interface EngineResult {
  stage: MatchStage;
  reply: string;
  matchedIntent: string | null;
  matchedRuleId: string | null;
  retrievalScore: number | null;
  knowledgeSourceIds: string[];
  needsHuman: boolean;
}

/** Replaces only whitelisted {{placeholders}}; anything else is left as-is. */
export function renderTemplate(template: string, context: ChatContext): string {
  const values: Record<TemplatePlaceholder, string> = {
    inviteeName: context.inviteeName,
    eventTitle: context.eventTitle,
    meetingTime: context.meetingTime,
    zoomJoinUrl: context.zoomJoinUrl ?? "(the join link will be shared shortly)",
    zoomContext: context.zoomContext || "(no extra details)",
    manageUrl: context.manageUrl,
  };
  return template.replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (whole, key: string) =>
    (TEMPLATE_PLACEHOLDERS as readonly string[]).includes(key) ? values[key as TemplatePlaceholder] : whole,
  );
}

/** Returns placeholder names used in a template that are not allowed. */
export function unknownPlaceholders(template: string): string[] {
  const found = [...template.matchAll(/\{\{\s*([a-zA-Z]+)\s*\}\}/g)].map((m) => m[1]);
  return [...new Set(found.filter((k) => !(TEMPLATE_PLACEHOLDERS as readonly string[]).includes(k)))];
}

function appliesTo(itemEventTypeId: string | null, eventTypeId: string | null): boolean {
  return itemEventTypeId === null || itemEventTypeId === eventTypeId;
}

export function matchCustomRule(
  text: string,
  rules: CustomRule[],
  eventTypeId: string | null,
): { rule: CustomRule; phrase: string } | null {
  let best: { rule: CustomRule; phrase: string } | null = null;
  for (const rule of rules) {
    if (!appliesTo(rule.eventTypeId, eventTypeId)) continue;
    for (const phrase of rule.triggerKeywords) {
      if (!phrase.trim() || !containsPhrase(text, phrase)) continue;
      if (
        !best ||
        rule.priority < best.rule.priority ||
        (rule.priority === best.rule.priority && phrase.length > best.phrase.length) ||
        (rule.priority === best.rule.priority && phrase.length === best.phrase.length && rule.id < best.rule.id)
      ) {
        best = { rule, phrase };
      }
    }
  }
  return best;
}

interface IntentDef {
  name: string;
  phrases: string[];
  reply: (c: ChatContext) => string;
  needsHuman?: boolean;
}

/** Order matters: earlier intents win. Greeting/thanks are last on purpose. */
export const INTENTS: IntentDef[] = [
  {
    name: "talk_to_human",
    phrases: ["human", "real person", "agent", "representative", "talk to someone", "call me", "speak to", "insaan", "baat karni", "baat karna"],
    reply: (c) =>
      `Sure, ${c.inviteeName}. I've asked the ${c.workspaceName} team to reply to you here personally.`,
    needsHuman: true,
  },
  {
    name: "cancel",
    phrases: ["cancel", "nahi aa", "nahi aaunga", "nahi aaungi", "call off"],
    reply: (c) => `You can cancel your ${c.eventTitle} here: ${c.manageUrl}`,
  },
  {
    name: "reschedule",
    phrases: ["reschedule", "change time", "change the time", "another time", "different time", "postpone", "move my", "time change", "change"],
    reply: (c) => `You can pick a new time for your ${c.eventTitle} here: ${c.manageUrl}`,
  },
  {
    name: "join_link",
    phrases: ["link", "zoom", "join", "url", "meeting link"],
    reply: (c) =>
      c.zoomJoinUrl
        ? `Here's your Zoom link for ${c.eventTitle} on ${c.meetingTime}: ${c.zoomJoinUrl}`
        : `Your Zoom link for ${c.eventTitle} isn't ready yet. The team will share it before ${c.meetingTime}.`,
  },
  {
    name: "meeting_time",
    phrases: ["when", "time", "what time", "date", "which day", "schedule", "scheduled"],
    reply: (c) => `Your ${c.eventTitle} is on ${c.meetingTime}.`,
  },
  {
    name: "preparation",
    phrases: ["prepare", "preparation", "bring", "agenda", "documents", "ready"],
    reply: (c) =>
      c.zoomContext
        ? `For your ${c.eventTitle}: ${c.zoomContext}`
        : `Nothing special is needed for your ${c.eventTitle}. Just join on time.`,
  },
  {
    name: "thanks",
    phrases: ["thanks", "thank you", "great", "ok thanks", "perfect"],
    reply: (c) => `You're welcome, ${c.inviteeName}! See you on ${c.meetingTime}.`,
  },
  {
    name: "greeting",
    phrases: ["hi", "hello", "hey", "namaste", "namaskar", "good morning", "good evening", "good afternoon"],
    reply: (c) =>
      `Hi ${c.inviteeName}! Your ${c.eventTitle} is on ${c.meetingTime}. You can ask me for the join link, to reschedule, or anything about the call.`,
  },
];

export function matchIntent(text: string): IntentDef | null {
  for (const intent of INTENTS) {
    if (intent.phrases.some((p) => containsPhrase(text, p))) return intent;
  }
  return null;
}

/**
 * Deterministic relevance score in [0, 1]: the share of the question's
 * content tokens found in the document (title tokens count double).
 */
export function scoreDoc(question: string, doc: Pick<KnowledgeDoc, "title" | "content">): number {
  const q = [...new Set(contentTokens(question))];
  if (q.length === 0) return 0;
  const title = new Set(contentTokens(doc.title));
  const body = new Set(contentTokens(doc.content));
  let hits = 0;
  for (const token of q) {
    if (title.has(token)) hits += 1;
    else if (body.has(token)) hits += 0.75;
    else if (token.length >= 5 && [...body, ...title].some((w) => w.startsWith(token.slice(0, 5)))) hits += 0.5;
  }
  return Math.min(1, hits / q.length);
}

/** First sentences of a document, capped for WhatsApp readability. */
export function snippet(content: string, maxChars = 600): string {
  const clean = content.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  const cut = clean.slice(0, maxChars);
  const end = cut.lastIndexOf(". ");
  return end > 80 ? cut.slice(0, end + 1) : `${cut.trimEnd()}...`;
}

export function retrieve(
  text: string,
  docs: KnowledgeDoc[],
  eventTypeId: string | null,
): { doc: KnowledgeDoc; score: number } | null {
  let best: { doc: KnowledgeDoc; score: number } | null = null;
  for (const doc of docs) {
    if (!appliesTo(doc.eventTypeId, eventTypeId)) continue;
    let score = scoreDoc(text, doc);
    // Prefer event-specific knowledge on a tie.
    if (doc.eventTypeId !== null) score += 0.0001;
    if (!best || score > best.score || (score === best.score && doc.id < best.doc.id)) {
      best = { doc, score };
    }
  }
  return best;
}

export const FALLBACK_REPLY = (c: ChatContext) =>
  `Thanks, ${c.inviteeName}. I don't have an answer for that yet, so I've passed your message to the ${c.workspaceName} team. They'll reply here soon.`;

export function runEngine(input: EngineInput): EngineResult {
  const text = input.text.slice(0, 2000);
  const minConfidence = input.minConfidence ?? DEFAULT_MIN_CONFIDENCE;

  const rule = matchCustomRule(text, input.rules, input.eventTypeId);
  if (rule) {
    return {
      stage: "CUSTOM_RULE",
      reply: renderTemplate(rule.rule.responseTemplate, input.context),
      matchedIntent: null,
      matchedRuleId: rule.rule.id,
      retrievalScore: null,
      knowledgeSourceIds: [rule.rule.id],
      needsHuman: false,
    };
  }

  const intent = matchIntent(text);
  // Greeting/thanks only answer when the message is short; a longer message
  // that merely starts with "hi" should still reach retrieval.
  const isSmallTalk = intent && (intent.name === "greeting" || intent.name === "thanks");
  if (intent && !(isSmallTalk && contentTokens(text).length > 2)) {
    return {
      stage: "INTENT",
      reply: intent.reply(input.context),
      matchedIntent: intent.name,
      matchedRuleId: null,
      retrievalScore: null,
      knowledgeSourceIds: [],
      needsHuman: intent.needsHuman ?? false,
    };
  }

  const hit = retrieve(text, input.docs, input.eventTypeId);
  if (hit && hit.score >= minConfidence) {
    return {
      stage: "RETRIEVAL",
      reply: snippet(hit.doc.content),
      matchedIntent: null,
      matchedRuleId: null,
      retrievalScore: Math.round(hit.score * 1000) / 1000,
      knowledgeSourceIds: [hit.doc.id],
      needsHuman: false,
    };
  }

  if (intent) {
    return {
      stage: "INTENT",
      reply: intent.reply(input.context),
      matchedIntent: intent.name,
      matchedRuleId: null,
      retrievalScore: null,
      knowledgeSourceIds: [],
      needsHuman: false,
    };
  }

  return {
    stage: "FALLBACK",
    reply: FALLBACK_REPLY(input.context),
    matchedIntent: null,
    matchedRuleId: null,
    retrievalScore: hit ? Math.round(hit.score * 1000) / 1000 : null,
    knowledgeSourceIds: [],
    needsHuman: true,
  };
}
