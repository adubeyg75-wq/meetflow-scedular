import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { clearSessionCookie, SESSION_COOKIE_NAME, verifiedSessionToken } from "@/lib/auth";
import { getPrisma } from "@/lib/db";

export async function POST() {
  const store = await cookies();
  const token = verifiedSessionToken(store.get(SESSION_COOKIE_NAME)?.value);
  if (token) {
    const tokenHash = createHash("sha256").update(token).digest("hex");
    await getPrisma().session.deleteMany({ where: { tokenHash } });
  }
  await clearSessionCookie();
  return Response.json({ ok: true });
}
