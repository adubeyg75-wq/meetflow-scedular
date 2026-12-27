/**
 * Simple in-memory fixed-window rate limiter for public endpoints.
 * Single-instance only: behind multiple instances, replace with a shared
 * store (e.g. PostgreSQL or Redis) without changing callers.
 */

interface Bucket {
  count: number;
  resetAtMs: number;
}

const buckets = new Map<string, Bucket>();

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  nowMs: number = Date.now(),
): RateLimitResult {
  for (const [k, bucket] of buckets) {
    if (bucket.resetAtMs <= nowMs) buckets.delete(k);
  }

  const current = buckets.get(key);
  if (!current || current.resetAtMs <= nowMs) {
    buckets.set(key, { count: 1, resetAtMs: nowMs + windowMs });
    return { allowed: true, remaining: limit - 1, retryAfterSeconds: 0 };
  }

  if (current.count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((current.resetAtMs - nowMs) / 1000)),
    };
  }

  current.count += 1;
  return { allowed: true, remaining: limit - current.count, retryAfterSeconds: 0 };
}

/**
 * Best-effort client IP for rate limiting.
 * SECURITY: the first x-forwarded-for value is client-controlled and can be faked.
 * It is only trustworthy when the app runs behind a proxy that overwrites the
 * header (for example Vercel). Never use this value for authentication.
 */
export function clientIpFromHeaders(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return headers.get("x-real-ip")?.trim() || "unknown";
}
