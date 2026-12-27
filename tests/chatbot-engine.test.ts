import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  matchCustomRule,
  renderTemplate,
  runEngine,
  scoreDoc,
  unknownPlaceholders,
  type ChatContext,
  type CustomRule,
  type KnowledgeDoc,
} from "../src/lib/chatbot/engine";
import { knowledgeInputSchema } from "../src/lib/chatbot/knowledge-schema";
import { containsPhrase, normalizeText } from "../src/lib/chatbot/text";

const context: ChatContext = {
  inviteeName: "Asha",
  eventTitle: "Discovery Call",
  meetingTime: "Mon, 9 Mar 2026 at 10:00 AM (Asia/Kolkata)",
  zoomJoinUrl: "https://mock.zoom.local/j/abc?mock=true",
  zoomContext: "Agenda: introductions, goals, next steps.",
  manageUrl: "https://app.example.com/manage/tok123",
  workspaceName: "MeetFlow Demo",
};

const DISCOVERY = "evt-discovery";
const rules: CustomRule[] = [
  { id: "r-pricing", triggerKeywords: ["pricing", "price", "cost", "fees"], responseTemplate: "Hi {{inviteeName}}, intro calls are free.", priority: 10, eventTypeId: null },
  { id: "r-hours", triggerKeywords: ["office hours", "working hours", "holiday"], responseTemplate: "We reply 9:30-17:30. Your {{eventTitle}} is {{meetingTime}}.", priority: 20, eventTypeId: DISCOVERY },
  { id: "r-low", triggerKeywords: ["price list"], responseTemplate: "Low priority rule", priority: 50, eventTypeId: null },
];
const docs: KnowledgeDoc[] = [
  { id: "d-prep", title: "What should I prepare before the call?", content: "For a Discovery Call, bring your questions and a short note on your goals. No documents are mandatory.", eventTypeId: null },
  { id: "d-policy", title: "Cancellation and rescheduling policy", content: "Please give at least 2 hours notice when possible so the slot can be offered to someone else.", eventTypeId: null },
  { id: "d-deep", title: "Technical Deep Dive context", content: "Covers architecture review, integration constraints, timeline and risks. Bring architecture diagrams.", eventTypeId: "evt-deep" },
];

const run = (text: string, eventTypeId: string | null = DISCOVERY) => runEngine({ text, context, eventTypeId, rules, docs });

test("text normalisation and whole-word phrase matching", () => {
  assert.equal(normalizeText("  What's the PRICE?!  "), "what s the price");
  assert.equal(containsPhrase("What are your office hours?", "office hours"), true);
  assert.equal(containsPhrase("this is priceless", "price"), false);
  assert.equal(containsPhrase("meeting kab hai", "when"), true); // Hinglish "kab" -> when
});

test("stage 1: custom rule wins, lowest priority number first", () => {
  const r = run("What is the price list?");
  assert.equal(r.stage, "CUSTOM_RULE");
  assert.equal(r.matchedRuleId, "r-pricing"); // priority 10 beats 50
  assert.equal(r.reply, "Hi Asha, intro calls are free.");
});

test("event-scoped rules only apply to bookings of that event type", () => {
  assert.equal(run("are you open on a holiday?").matchedRuleId, "r-hours");
  assert.equal(matchCustomRule("are you open on a holiday?", rules, "evt-deep"), null);
});

test("templates fill only whitelisted placeholders", () => {
  assert.equal(renderTemplate("{{inviteeName}} / {{eventTitle}} / {{ meetingTime }}", context), `Asha / Discovery Call / ${context.meetingTime}`);
  assert.equal(renderTemplate("{{secret}} {{zoomJoinUrl}}", context), `{{secret}} ${context.zoomJoinUrl}`);
  assert.deepEqual(unknownPlaceholders("Hi {{inviteeName}} {{password}} {{ apiKey }}"), ["password", "apiKey"]);
});

test("stage 2: built-in intents in English and Hinglish", () => {
  assert.equal(run("meeting kab hai?").matchedIntent, "meeting_time");
  assert.equal(run("pls send the zoom link").matchedIntent, "join_link");
  assert.match(run("pls send the zoom link").reply, /mock\.zoom\.local/);
  assert.equal(run("I need to reschedule").matchedIntent, "reschedule");
  assert.match(run("I need to reschedule").reply, /manage\/tok123/);
  assert.equal(run("please cancel my booking").matchedIntent, "cancel");
  const human = run("can I talk to a real person");
  assert.equal(human.matchedIntent, "talk_to_human");
  assert.equal(human.needsHuman, true);
  assert.equal(run("namaste").matchedIntent, "greeting");
  assert.equal(run("thank you").matchedIntent, "thanks");
});

test("join link intent is honest when Zoom is not ready", () => {
  const r = runEngine({ text: "zoom link?", context: { ...context, zoomJoinUrl: null }, eventTypeId: DISCOVERY, rules, docs });
  assert.doesNotMatch(r.reply, /https?:/);
});

test("stage 3: retrieval answers from the closest knowledge entry above the threshold", () => {
  const r = run("is a short note on my goals mandatory?");
  assert.equal(r.stage, "RETRIEVAL");
  assert.deepEqual(r.knowledgeSourceIds, ["d-prep"]);
  assert.ok((r.retrievalScore ?? 0) >= 0.35);
  assert.ok(scoreDoc("architecture diagrams", docs[2]) > scoreDoc("architecture diagrams", docs[0]));
});

test("event-scoped knowledge is never used for another event's guests", () => {
  const r = run("architecture diagrams integration constraints", DISCOVERY);
  assert.notDeepEqual(r.knowledgeSourceIds, ["d-deep"]);
});

test("stage 4: fallback flags the chat for a person", () => {
  const r = run("do you sell blue bicycles in Pune?");
  assert.equal(r.stage, "FALLBACK");
  assert.equal(r.needsHuman, true);
  assert.match(r.reply, /MeetFlow Demo team/);
});

test("engine is deterministic: same input gives the same output", () => {
  for (const text of ["meeting kab hai", "price?", "what should I prepare", "random words xyz"]) {
    assert.deepEqual(run(text), run(text));
  }
});

test("knowledge entry validation", () => {
  assert.equal(knowledgeInputSchema.safeParse({ type: "FAQ", title: "Q", content: "A" }).success, true);
  assert.equal(knowledgeInputSchema.safeParse({ type: "CUSTOM_RULE", title: "R", triggerKeywords: [], responseTemplate: "x" }).success, false);
  assert.equal(knowledgeInputSchema.safeParse({ type: "CUSTOM_RULE", title: "R", triggerKeywords: ["a"], responseTemplate: "{{password}}" }).success, false);
  assert.equal(knowledgeInputSchema.safeParse({ type: "CUSTOM_RULE", title: "R", triggerKeywords: ["a"], responseTemplate: "Hi {{inviteeName}}" }).success, true);
  assert.equal(knowledgeInputSchema.safeParse({ type: "FAQ", title: "Q", content: "A", triggerKeywords: ["x"] }).success, false);
  assert.equal(knowledgeInputSchema.safeParse({ type: "EVENT_CONTEXT", title: "E", content: "C" }).success, false);
});

test("zero AI: no LLM / AI packages and no AI env vars", () => {
  const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  const banned = /^(openai|@openai\/|ai$|@ai-sdk\/|langchain|@langchain\/|@anthropic-ai\/|@google\/generative-ai|cohere|@huggingface\/|ollama|llamaindex|@pinecone-database\/|chromadb|@xenova\/|@tensorflow\/)/;
  assert.deepEqual(names.filter((n) => banned.test(n)), []);
  const envExample = readFileSync(join(process.cwd(), ".env.example"), "utf8");
  assert.doesNotMatch(envExample, /OPENAI|ANTHROPIC|LLM_|GEMINI|EMBEDDING|PINECONE|HUGGINGFACE/i);
});
