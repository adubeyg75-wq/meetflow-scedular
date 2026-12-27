import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { z } from "zod";
import { createHostSession, setSessionCookie } from "@/lib/auth";
import { getPrisma } from "@/lib/db";
import { checkRateLimit, clientIpFromHeaders } from "@/lib/rate-limit";

const loginSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(200),
});

export async function POST(request: NextRequest) {
  const rate = checkRateLimit(`login:${clientIpFromHeaders(request.headers)}`, 10, 60_000);
  if (!rate.allowed) {
    return Response.json(
      { error: "Too many requests." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const parsed = loginSchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json({ error: "Invalid credentials payload." }, { status: 400 });
  }

  try {
    const user = await getPrisma().user.findUnique({
      where: { email: parsed.data.email.toLowerCase() },
      select: { id: true, passwordHash: true },
    });
    const valid = user
      ? await bcrypt.compare(parsed.data.password, user.passwordHash)
      : false;
    if (!user || !valid) {
      return Response.json({ error: "Invalid email or password." }, { status: 401 });
    }
    const session = await createHostSession(user.id);
    await setSessionCookie(session.cookieValue, session.expiresAt);
    return Response.json({ ok: true });
  } catch (error) {
    console.error("[auth/login] failed:", error instanceof Error ? error.message : "unknown");
    return Response.json({ error: "Unable to sign in." }, { status: 500 });
  }
}
