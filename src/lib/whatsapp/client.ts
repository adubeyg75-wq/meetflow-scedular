import { createHash } from "node:crypto";
import { z } from "zod";
import { getWhatsAppConfig, type WhatsAppConfig } from "../env";
import { isValidE164, maskPhone } from "./e164";

/**
 * Meta WhatsApp Cloud API client with a deterministic mock adapter.
 *
 * Live mode calls POST https://graph.facebook.com/{version}/{phone-number-id}/messages
 * with a Bearer access token:
 * - template messages (business-initiated: confirmation and reminders), and
 * - free-form text replies (only inside the 24-hour customer service window,
 *   i.e. as a reply to an inbound message; used by the chatbot).
 * The templates must be created and approved in Meta Business Manager. Their
 * body must have exactly 4 variables, in this order:
 *   {{1}} invitee name, {{2}} event title, {{3}} meeting time, {{4}} Zoom join link.
 * Tokens and full phone numbers are never logged.
 */

export const WHATSAPP_HTTP_TIMEOUT_MS = 10_000;

export interface TemplateMessageInput {
  to: string;
  kind: "confirmation" | "reminder";
  /** Exactly 4 body parameters: name, event title, meeting time, join link. */
  bodyParams: [string, string, string, string];
}

export interface TextMessageInput {
  to: string;
  text: string;
}

export interface SendResult {
  providerMessageId: string;
  mock: boolean;
}

export interface WhatsAppSender {
  sendTemplate(input: TemplateMessageInput): Promise<SendResult>;
  sendText(input: TextMessageInput): Promise<SendResult>;
}

const sendResponseSchema = z.object({
  messages: z.array(z.object({ id: z.string().min(1) })).min(1),
});

/** Records what the mock adapter "sent" (in memory, per process). Tests read this. */
export const mockOutbox: Array<{ type: "template" | "text"; to: string; payload: unknown; id: string }> = [];

function mockId(parts: string): string {
  return `wamid.mock-${createHash("sha256").update(parts).digest("hex").slice(0, 16)}`;
}

function assertRecipient(to: string): void {
  if (!isValidE164(to)) throw new Error("WhatsApp recipient must be an E.164 number");
}

/** Meta rejects body parameters containing newlines/tabs or 4+ spaces. */
export function cleanTemplateParam(value: string): string {
  return value.replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim().slice(0, 1000) || "-";
}

export function createMockSender(): WhatsAppSender {
  return {
    async sendTemplate(input) {
      assertRecipient(input.to);
      const id = mockId(`t|${input.to}|${input.kind}|${input.bodyParams.join("|")}|${mockOutbox.length}`);
      mockOutbox.push({ type: "template", to: input.to, payload: input, id });
      return { providerMessageId: id, mock: true };
    },
    async sendText(input) {
      assertRecipient(input.to);
      const id = mockId(`x|${input.to}|${input.text}|${mockOutbox.length}`);
      mockOutbox.push({ type: "text", to: input.to, payload: input, id });
      return { providerMessageId: id, mock: true };
    },
  };
}

export function createLiveSender(config: Extract<WhatsAppConfig, { mock: false }>): WhatsAppSender {
  const url = `https://graph.facebook.com/${encodeURIComponent(config.apiVersion)}/${encodeURIComponent(config.phoneNumberId)}/messages`;

  async function post(body: unknown, to: string): Promise<SendResult> {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(WHATSAPP_HTTP_TIMEOUT_MS),
    });
    if (!response.ok) {
      // Error body may echo the number; log only status + masked number.
      throw new Error(`WhatsApp send to ${maskPhone(to)} failed with HTTP ${response.status}`);
    }
    const parsed = sendResponseSchema.safeParse(await response.json());
    if (!parsed.success) throw new Error("WhatsApp send response did not match expected schema");
    return { providerMessageId: parsed.data.messages[0].id, mock: false };
  }

  return {
    async sendTemplate(input) {
      assertRecipient(input.to);
      const name = input.kind === "confirmation" ? config.templateConfirmation : config.templateReminder;
      return post(
        {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: input.to.replace(/^\+/, ""),
          type: "template",
          template: {
            name,
            language: { code: config.templateLanguage },
            components: [
              {
                type: "body",
                parameters: input.bodyParams.map((text) => ({ type: "text", text: cleanTemplateParam(text) })),
              },
            ],
          },
        },
        input.to,
      );
    },
    async sendText(input) {
      assertRecipient(input.to);
      return post(
        {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: input.to.replace(/^\+/, ""),
          type: "text",
          text: { preview_url: false, body: input.text.slice(0, 4096) },
        },
        input.to,
      );
    },
  };
}

export function getWhatsAppSender(config: WhatsAppConfig = getWhatsAppConfig()): WhatsAppSender {
  return config.mock ? createMockSender() : createLiveSender(config);
}
