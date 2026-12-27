import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { AvailabilityKind, KnowledgeSourceType, Prisma, Role } from "@prisma/client";
import { getPrisma } from "../src/lib/db";

const WORKSPACE_ID = "ws-meetflow-demo";
const WORKSPACE_SLUG = "meetflow-demo";
const HOST_ID = "usr-meetflow-host";
const HOST_EMAIL = "host@meetflow-scedular.test";
const DISCOVERY_EVENT_ID = "evt-discovery-call";
const DEEP_DIVE_EVENT_ID = "evt-technical-deep-dive";

const DEFAULT_THEME: Prisma.InputJsonValue = {
  primaryColor: "#2563eb",
  backgroundColor: "#f8fafc",
  surfaceColor: "#ffffff",
  textColor: "#0f172a",
  mutedTextColor: "#64748b",
  borderColor: "#e2e8f0",
  radius: "rounded",
  boxStyle: "elevated",
  fontFamily: "inherit",
  mode: "light",
};

async function main(): Promise<void> {
  const prisma = getPrisma();
  try {
    await seedData(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

async function seedData(prisma: ReturnType<typeof getPrisma>): Promise<void> {
  await prisma.workspace.upsert({
    where: { id: WORKSPACE_ID },
    update: {
      name: "MeetFlow Scedular Demo",
      slug: WORKSPACE_SLUG,
      timezone: "Asia/Kolkata",
      theme: DEFAULT_THEME,
    },
    create: {
      id: WORKSPACE_ID,
      name: "MeetFlow Scedular Demo",
      slug: WORKSPACE_SLUG,
      timezone: "Asia/Kolkata",
      theme: DEFAULT_THEME,
    },
  });

  const existingHost = await prisma.user.findUnique({ where: { email: HOST_EMAIL } });
  let generatedPassword: string | undefined;

  if (!existingHost) {
    // No credential is hardcoded anywhere: a fresh random password is created
    // at seed time, printed once, and only its bcrypt hash is stored.
    generatedPassword = randomBytes(24).toString("base64url");
  }

  await prisma.user.upsert({
    where: { email: HOST_EMAIL },
    update: {
      name: "Aarav Mehta",
      workspaceId: WORKSPACE_ID,
      role: Role.OWNER,
    },
    create: {
      id: HOST_ID,
      workspaceId: WORKSPACE_ID,
      name: "Aarav Mehta",
      email: HOST_EMAIL,
      passwordHash: bcrypt.hashSync(generatedPassword as string, 10),
      role: Role.OWNER,
    },
  });

  await prisma.eventType.upsert({
    where: { id: DISCOVERY_EVENT_ID },
    update: {
      workspaceId: WORKSPACE_ID,
      ownerId: HOST_ID,
      title: "Discovery Call",
      slug: "discovery-call",
      description: "A 30-minute intro call to understand your goals and see if we are a fit.",
      durationMinutes: 30,
      bufferBeforeMinutes: 5,
      bufferAfterMinutes: 5,
      minNoticeMinutes: 120,
      rollingDaysAhead: 30,
      zoomContext: {
        about: "Understand your requirements and outline a practical next step.",
        agenda: "Introductions, current workflow, goals, suggested plan, Q&A.",
        prepChecklist: "Have your calendar and key questions ready.",
        documentsToBring: "None required.",
      },
      isActive: true,
    },
    create: {
      id: DISCOVERY_EVENT_ID,
      workspaceId: WORKSPACE_ID,
      ownerId: HOST_ID,
      title: "Discovery Call",
      slug: "discovery-call",
      description: "A 30-minute intro call to understand your goals and see if we are a fit.",
      durationMinutes: 30,
      bufferBeforeMinutes: 5,
      bufferAfterMinutes: 5,
      minNoticeMinutes: 120,
      rollingDaysAhead: 30,
      zoomContext: {
        about: "Understand your requirements and outline a practical next step.",
        agenda: "Introductions, current workflow, goals, suggested plan, Q&A.",
        prepChecklist: "Have your calendar and key questions ready.",
        documentsToBring: "None required.",
      },
      isActive: true,
    },
  });

  await prisma.eventType.upsert({
    where: { id: DEEP_DIVE_EVENT_ID },
    update: {
      workspaceId: WORKSPACE_ID,
      ownerId: HOST_ID,
      title: "Technical Deep Dive",
      slug: "technical-deep-dive",
      description: "A 60-minute working session on architecture, integrations and rollout.",
      durationMinutes: 60,
      bufferBeforeMinutes: 10,
      bufferAfterMinutes: 10,
      minNoticeMinutes: 240,
      rollingDaysAhead: 60,
      zoomContext: {
        about: "Walk through your systems and design a concrete implementation plan.",
        agenda: "Architecture review, integration constraints, timeline, risks, action items.",
        prepChecklist: "Share relevant system notes before the call.",
        documentsToBring: "Architecture diagrams or API notes, if available.",
      },
      isActive: true,
    },
    create: {
      id: DEEP_DIVE_EVENT_ID,
      workspaceId: WORKSPACE_ID,
      ownerId: HOST_ID,
      title: "Technical Deep Dive",
      slug: "technical-deep-dive",
      description: "A 60-minute working session on architecture, integrations and rollout.",
      durationMinutes: 60,
      bufferBeforeMinutes: 10,
      bufferAfterMinutes: 10,
      minNoticeMinutes: 240,
      rollingDaysAhead: 60,
      zoomContext: {
        about: "Walk through your systems and design a concrete implementation plan.",
        agenda: "Architecture review, integration constraints, timeline, risks, action items.",
        prepChecklist: "Share relevant system notes before the call.",
        documentsToBring: "Architecture diagrams or API notes, if available.",
      },
      isActive: true,
    },
  });

  // Weekly availability: Monday (1) through Friday (5), 09:30-17:30 Asia/Kolkata.
  for (let dayOfWeek = 1; dayOfWeek <= 5; dayOfWeek += 1) {
    const ruleId = `avail-host-weekly-${dayOfWeek}`;
    await prisma.availabilityRule.upsert({
      where: { id: ruleId },
      update: {
        kind: AvailabilityKind.WEEKLY,
        dayOfWeek,
        startMinute: 570,
        endMinute: 1050,
        isUnavailable: false,
        timezone: "Asia/Kolkata",
      },
      create: {
        id: ruleId,
        userId: HOST_ID,
        kind: AvailabilityKind.WEEKLY,
        dayOfWeek,
        startMinute: 570,
        endMinute: 1050,
        isUnavailable: false,
        timezone: "Asia/Kolkata",
      },
    });
  }

  const knowledgeEntries: Array<Prisma.KnowledgeSourceCreateManyInput> = [
    {
      id: "ks-overview",
      workspaceId: WORKSPACE_ID,
      eventTypeId: null,
      type: KnowledgeSourceType.WEBSITE_OVERVIEW,
      title: "MeetFlow Scedular overview",
      content:
        "MeetFlow Scedular offers appointment scheduling, Zoom meetings and WhatsApp reminders for teams. " +
        "Services include discovery calls and technical deep dives. Pricing notes: introductory calls are complimentary; " +
        "paid working sessions are quoted after the discovery call. Policies: reschedule or cancel using your manage link. " +
        "Website: https://example.invalid/meetflow-scedular. Contact rules: our team replies during business hours, Monday to Friday, 09:30 to 17:30 Asia/Kolkata.",
      triggerKeywords: [],
      priority: 100,
      isActive: true,
    },
    {
      id: "ks-faq-prep",
      workspaceId: WORKSPACE_ID,
      eventTypeId: null,
      type: KnowledgeSourceType.FAQ,
      title: "What should I prepare before the call?",
      content:
        "For a Discovery Call, bring your questions and a short note on your goals. " +
        "For a Technical Deep Dive, bring architecture diagrams or API notes if available. No documents are mandatory for the Discovery Call.",
      triggerKeywords: [],
      priority: 100,
      isActive: true,
    },
    {
      id: "ks-faq-policy",
      workspaceId: WORKSPACE_ID,
      eventTypeId: null,
      type: KnowledgeSourceType.FAQ,
      title: "What is the cancellation and rescheduling policy?",
      content:
        "You can reschedule or cancel your booking at any time using the manage link sent with your confirmation. " +
        "Please give at least 2 hours notice when possible so the slot can be offered to someone else.",
      triggerKeywords: [],
      priority: 100,
      isActive: true,
    },
    {
      id: "ks-event-discovery",
      workspaceId: WORKSPACE_ID,
      eventTypeId: DISCOVERY_EVENT_ID,
      type: KnowledgeSourceType.EVENT_CONTEXT,
      title: "Discovery Call context",
      content:
        "The Discovery Call is about understanding your requirements and proposing a practical next step. " +
        "Agenda: introductions, current workflow, goals, suggested plan, Q&A. " +
        "Prep checklist: have your calendar and key questions ready. Documents to bring: none required.",
      triggerKeywords: [],
      priority: 100,
      isActive: true,
    },
    {
      id: "ks-event-deep-dive",
      workspaceId: WORKSPACE_ID,
      eventTypeId: DEEP_DIVE_EVENT_ID,
      type: KnowledgeSourceType.EVENT_CONTEXT,
      title: "Technical Deep Dive context",
      content:
        "The Technical Deep Dive covers architecture review, integration constraints, timeline, risks and action items. " +
        "Prep checklist: share relevant system notes before the call. Documents to bring: architecture diagrams or API notes, if available.",
      triggerKeywords: [],
      priority: 100,
      isActive: true,
    },
    {
      id: "ks-rule-pricing",
      workspaceId: WORKSPACE_ID,
      eventTypeId: null,
      type: KnowledgeSourceType.CUSTOM_RULE,
      title: "Pricing inquiry auto-reply",
      content: "Pricing inquiry auto-reply",
      triggerKeywords: ["pricing", "price", "cost", "rates", "fees"],
      responseTemplate:
        "Hi {{inviteeName}}, introductory calls are complimentary. Paid working sessions are quoted " +
        "after your {{eventTitle}} on {{meetingTime}}.",
      priority: 10,
      isActive: true,
    },
    {
      id: "ks-rule-office-hours",
      workspaceId: WORKSPACE_ID,
      eventTypeId: DISCOVERY_EVENT_ID,
      type: KnowledgeSourceType.CUSTOM_RULE,
      title: "Discovery Call office hours auto-reply",
      content: "Discovery Call office hours auto-reply",
      triggerKeywords: ["office hours", "holiday", "closed", "working hours"],
      responseTemplate:
        "Hi {{inviteeName}}, our team replies during business hours. " +
        "Your {{eventTitle}} is at {{meetingTime}} and the Zoom join link is {{zoomJoinUrl}}.",
      priority: 20,
      isActive: true,
    },
  ];

  for (const entry of knowledgeEntries) {
    await prisma.knowledgeSource.upsert({
      where: { id: entry.id },
      update: {
        workspaceId: entry.workspaceId,
        eventTypeId: entry.eventTypeId,
        type: entry.type,
        title: entry.title,
        content: entry.content,
        triggerKeywords: entry.triggerKeywords,
        responseTemplate: entry.responseTemplate ?? null,
        priority: entry.priority,
        isActive: entry.isActive,
      },
      create: entry,
    });
  }

  console.log("Seed complete: 1 workspace, 1 host, 2 event types, 5 weekly availability rules, 7 knowledge sources (including 2 CUSTOM_RULE entries).");
  if (generatedPassword) {
    console.log("New host account created. One-time generated password (not stored in plaintext):");
    console.log(`  ${generatedPassword}`);
    console.log("Store it safely or replace the host password hash before deploying.");
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Seed failed: ${message}`);
  process.exit(1);
});
