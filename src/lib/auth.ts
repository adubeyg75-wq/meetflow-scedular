import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { getPrisma } from "./db";
import { getAuthSecret } from "./env";

export const SESSION_COOKIE_NAME = "mf_session";
const SESSION_DAYS = 7;

function signToken(token: string): string {
  return createHmac("sha256", getAuthSecret()).update(token).digest("base64url");
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export async function createHostSession(userId: string): Promise<{
  cookieValue: string;
  expiresAt: Date;
}> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60_000);
  await getPrisma().session.create({
    data: { userId, tokenHash: hashToken(token), expiresAt },
  });
  return { cookieValue: `${token}.${signToken(token)}`, expiresAt };
}

/** Returns the raw token only when the cookie's HMAC signature is valid. */
export function verifiedSessionToken(cookieValue: string | undefined): string | null {
  if (!cookieValue) return null;
  const parts = cookieValue.split(".");
  if (parts.length !== 2) return null;
  const [token, signature] = parts;
  if (!token || !signature || !safeEqual(signature, signToken(token))) return null;
  return token;
}

export interface HostSessionContext {
  user: { id: string; name: string; email: string; role: "OWNER" | "MEMBER"; workspaceId: string };
  workspace: { id: string; name: string; slug: string; timezone: string };
}

/** Verifies HMAC signature first, then the hashed token in PostgreSQL. */
export async function verifySessionCookie(
  cookieValue: string | undefined,
): Promise<HostSessionContext | null> {
  const token = verifiedSessionToken(cookieValue);
  if (!token) return null;

  const session = await getPrisma().session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          workspaceId: true,
          workspace: { select: { id: true, name: true, slug: true, timezone: true } },
        },
      },
    },
  });
  if (!session || session.expiresAt <= new Date()) return null;
  return { user: session.user, workspace: session.user.workspace };
}

export async function getHostSession(): Promise<HostSessionContext | null> {
  const store = await cookies();
  return verifySessionCookie(store.get(SESSION_COOKIE_NAME)?.value);
}

export async function setSessionCookie(cookieValue: string, expiresAt: Date): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE_NAME, cookieValue, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE_NAME);
}
