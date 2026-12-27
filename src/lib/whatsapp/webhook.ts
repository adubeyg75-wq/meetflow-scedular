import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { normalizeToE164 } from "./e164";

/**
 * Meta WhatsApp Cloud API webhook helpers (pure, no network).
 * - GET verification: hub.mode=subscribe + hub.verify_token must match.
 * - POST signature: X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(rawBody, appSecret).
 */

export function verifyWebhookChallenge(
  params: URLSearchParams,
  verifyToken: string | undefined,
): string | null {
  if (!verifyToken) return null;
  const mode = params.get("hub.mode");
  const token = params.get("hub.verify_token") ?? "";
  const challenge = params.get("hub.challenge");
  if (mode !== "subscribe" || !challenge) return null;
  const a = Buffer.from(token);
  const b = Buffer.from(verifyToken);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return challenge.slice(0, 200);
}

export function verifySignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header || !header.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  const provided = header.slice("sha256=".length);
  if (!/^[a-f0-9]{64}$/i.test(provided)) return false;
  return timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(provided, "hex"));
}

const messageSchema = z
  .object({
    from: z.string().min(5).max(20),
    id: z.string().min(1).max(200),
    timestamp: z.string().optional(),
    type: z.string(),
    text: z.object({ body: z.string().max(4096) }).optional(),
    button: z.object({ text: z.string().max(4096) }).optional(),
  })
  .passthrough();

export const webhookPayloadSchema = z
  .object({
    object: z.string(),
    entry: z.array(
      z
        .object({
          changes: z.array(
            z
              .object({
                field: z.string().optional(),
                value: z
                  .object({
                    messages: z.array(messageSchema).optional(),
                  })
                  .passthrough(),
              })
              .passthrough(),
          ),
        })
        .passthrough(),
    ),
  })
  .passthrough();

export interface InboundText {
  from: string; // E.164
  text: string;
  providerMessageId: string;
}

/**
 * Pulls inbound text (and quick-reply button) messages out of a webhook
 * payload. Status updates, media and malformed entries are ignored.
 */
export function extractInboundTexts(payload: unknown): InboundText[] {
  const parsed = webhookPayloadSchema.safeParse(payload);
  if (!parsed.success || parsed.data.object !== "whatsapp_business_account") return [];
  const out: InboundText[] = [];
  for (const entry of parsed.data.entry) {
    for (const change of entry.changes) {
      for (const message of change.value.messages ?? []) {
        const body = message.type === "text" ? message.text?.body : message.type === "button" ? message.button?.text : undefined;
        if (!body || !body.trim()) continue;
        const from = normalizeToE164(`+${message.from.replace(/^\+/, "")}`);
        if (!from) continue;
        out.push({ from, text: body.trim(), providerMessageId: message.id });
      }
    }
  }
  return out;
}
