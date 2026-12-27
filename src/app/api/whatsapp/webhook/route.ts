import { getPrisma } from "@/lib/db";
import { env, WHATSAPP_MOCK_MODE } from "@/lib/env";
import { handleInboundMessage } from "@/lib/chatbot/service";
import { getWhatsAppSender } from "@/lib/whatsapp/client";
import { maskPhone } from "@/lib/whatsapp/e164";
import { extractInboundTexts, verifySignature, verifyWebhookChallenge } from "@/lib/whatsapp/webhook";

/** Meta webhook verification handshake. */
export async function GET(request: Request) {
  const challenge = verifyWebhookChallenge(new URL(request.url).searchParams, env.WHATSAPP_VERIFY_TOKEN || undefined);
  if (!challenge) return new Response("Forbidden", { status: 403 });
  return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
}

/**
 * Inbound messages. The signature is always checked when WHATSAPP_APP_SECRET
 * is set, and is required in live mode. In mock mode without a secret,
 * unsigned test payloads are accepted for local testing.
 */
export async function POST(request: Request) {
  const rawBody = await request.text();
  if (rawBody.length > 512 * 1024) return new Response("Payload too large", { status: 413 });

  const appSecret = env.WHATSAPP_APP_SECRET || "";
  if (appSecret) {
    if (!verifySignature(rawBody, request.headers.get("x-hub-signature-256"), appSecret)) {
      return new Response("Invalid signature", { status: 401 });
    }
  } else if (!WHATSAPP_MOCK_MODE) {
    return new Response("WHATSAPP_APP_SECRET is not configured", { status: 503 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  const messages = extractInboundTexts(payload);
  const sender = getWhatsAppSender();
  const db = getPrisma();
  for (const message of messages) {
    try {
      await handleInboundMessage(db, sender, message);
    } catch (error) {
      // Keep returning 200 so Meta does not retry endlessly; dedupe makes retries safe anyway.
      console.error(
        `[whatsapp/webhook] failed for ${maskPhone(message.from)}:`,
        error instanceof Error ? error.message : "unknown",
      );
    }
  }
  return Response.json({ ok: true, received: messages.length });
}
