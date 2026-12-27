import { z } from "zod";
import { unknownPlaceholders } from "./engine";

/** Zod rules for knowledge base entries (used by the API and the editor). */

export const KNOWLEDGE_TYPES = ["WEBSITE_OVERVIEW", "FAQ", "EVENT_CONTEXT", "CUSTOM_RULE"] as const;

export const knowledgeInputSchema = z
  .object({
    type: z.enum(KNOWLEDGE_TYPES),
    title: z.string().trim().min(1, "Title is required.").max(200),
    content: z.string().trim().max(10_000).default(""),
    eventTypeId: z.string().min(1).max(100).nullable().default(null),
    triggerKeywords: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
    responseTemplate: z.string().trim().max(1500).nullable().default(null),
    priority: z.number().int().min(1).max(1000).default(100),
    isActive: z.boolean().default(true),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.type === "CUSTOM_RULE") {
      if (value.triggerKeywords.length === 0) {
        ctx.addIssue({ code: "custom", path: ["triggerKeywords"], message: "A custom rule needs at least one trigger phrase." });
      }
      if (!value.responseTemplate) {
        ctx.addIssue({ code: "custom", path: ["responseTemplate"], message: "A custom rule needs a reply template." });
      } else {
        const unknown = unknownPlaceholders(value.responseTemplate);
        if (unknown.length > 0) {
          ctx.addIssue({
            code: "custom",
            path: ["responseTemplate"],
            message: `Unknown placeholder(s): ${unknown.map((u) => `{{${u}}}`).join(", ")}`,
          });
        }
      }
    } else {
      if (value.content.length === 0) {
        ctx.addIssue({ code: "custom", path: ["content"], message: "Content is required." });
      }
      if (value.triggerKeywords.length > 0) {
        ctx.addIssue({ code: "custom", path: ["triggerKeywords"], message: "Only custom rules have trigger phrases." });
      }
      if (value.responseTemplate) {
        ctx.addIssue({ code: "custom", path: ["responseTemplate"], message: "Only custom rules have a reply template." });
      }
    }
    if (value.type === "EVENT_CONTEXT" && !value.eventTypeId) {
      ctx.addIssue({ code: "custom", path: ["eventTypeId"], message: "Event context must belong to an event type." });
    }
  });

export type KnowledgeInput = z.infer<typeof knowledgeInputSchema>;

/** Stored shape: rules keep their title as content so search still finds them. */
export function toStoredKnowledge(input: KnowledgeInput) {
  return {
    ...input,
    content: input.type === "CUSTOM_RULE" ? input.content || input.title : input.content,
    triggerKeywords: input.type === "CUSTOM_RULE" ? [...new Set(input.triggerKeywords.map((k) => k.toLowerCase()))] : [],
    responseTemplate: input.type === "CUSTOM_RULE" ? input.responseTemplate : null,
  };
}
