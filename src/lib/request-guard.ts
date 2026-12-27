/**
 * Extra CSRF guard for cookie-authenticated JSON writes.
 * Session cookies are SameSite=Lax already; this also rejects requests whose
 * Origin header names a different host, and requires a JSON content type
 * (which forces a CORS preflight for cross-site callers).
 */
export function isSameOriginJsonRequest(headers: Headers): boolean {
  const contentType = headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) return false;
  const origin = headers.get("origin");
  if (!origin) return true; // same-origin navigations/fetches may omit it
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
