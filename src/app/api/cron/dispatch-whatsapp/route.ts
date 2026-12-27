import { getPrisma } from "@/lib/db";
import { getCronSecret } from "@/lib/env";
import { safeEqualStrings } from "@/lib/secret-compare";
import { getWhatsAppSender } from "@/lib/whatsapp/client";
import { createPrismaDispatchStore, dispatchDueMessages } from "@/lib/whatsapp/dispatch";

/**
 * Sends due WhatsApp confirmations/reminders from the ScheduledMessage queue.
 * Auth: header `Authorization: Bearer <CRON_SECRET>`.
 * Idempotent: safe to call every minute, or several times at once.
 * POST is the documented method; GET is accepted too because Vercel Cron
 * calls GET with the same Bearer header.
 */
async function handle(request: Request): Promise<Response> {
  let secret: string;
  try {
    secret = getCronSecret();
  } catch {
    return Response.json({ error: "CRON_SECRET is not configured." }, { status: 503 });
  }
  const header = request.headers.get("authorization") ?? "";
  const provided = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!provided || !safeEqualStrings(provided, secret)) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const summary = await dispatchDueMessages(
      createPrismaDispatchStore(getPrisma()),
      getWhatsAppSender(),
    );
    return Response.json({ ok: true, ...summary });
  } catch (error) {
    console.error("[cron/dispatch-whatsapp] failed:", error instanceof Error ? error.message : "unknown");
    return Response.json({ error: "Dispatch failed." }, { status: 500 });
  }
}

export const POST = handle;
export const GET = handle;
