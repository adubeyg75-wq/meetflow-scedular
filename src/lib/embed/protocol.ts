/**
 * postMessage protocol between the booking iframe and /embed.js.
 *
 * The same rules are implemented in plain JavaScript in public/embed.js
 * (which cannot import TypeScript). tests/embed.test.ts runs both against the
 * same cases so they cannot drift apart.
 */

export const EMBED_SOURCE = "meetflow-scedular";
export const EMBED_MAX_HEIGHT = 10_000;

export type EmbedMessage =
  | { source: typeof EMBED_SOURCE; type: "resize"; height: number }
  | { source: typeof EMBED_SOURCE; type: "booked"; bookingId: string };

export function buildResizeMessage(height: number): EmbedMessage {
  return {
    source: EMBED_SOURCE,
    type: "resize",
    height: Math.min(EMBED_MAX_HEIGHT, Math.max(0, Math.ceil(height))),
  };
}

/** Only the booking id is shared with the parent page: no personal data. */
export function buildBookedMessage(bookingId: string): EmbedMessage {
  return { source: EMBED_SOURCE, type: "booked", bookingId };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parent-side check: accept a message only when it comes from the app's own
 * origin and has exactly the expected shape. Anything else returns null.
 */
export function parseEmbedMessage(
  data: unknown,
  eventOrigin: string,
  expectedOrigin: string,
): EmbedMessage | null {
  if (!eventOrigin || eventOrigin !== expectedOrigin) return null;
  if (!isPlainObject(data) || data.source !== EMBED_SOURCE) return null;

  if (data.type === "resize") {
    const keys = Object.keys(data).sort().join(",");
    if (keys !== "height,source,type") return null;
    const height = data.height;
    if (typeof height !== "number" || !Number.isFinite(height)) return null;
    if (height < 0 || height > EMBED_MAX_HEIGHT) return null;
    return { source: EMBED_SOURCE, type: "resize", height: Math.ceil(height) };
  }

  if (data.type === "booked") {
    const keys = Object.keys(data).sort().join(",");
    if (keys !== "bookingId,source,type") return null;
    const bookingId = data.bookingId;
    if (typeof bookingId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(bookingId)) return null;
    return { source: EMBED_SOURCE, type: "booked", bookingId };
  }

  return null;
}

/**
 * Iframe-side check of the ?parent= origin that embed.js passes in. Returns a
 * normalised origin (scheme://host[:port]) or null. Messages are posted only
 * to this exact origin, never to "*".
 */
export function normaliseParentOrigin(value: string | null | undefined): string | null {
  if (!value || value.length > 300) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.origin !== value.replace(/\/$/, "")) return null;
    return url.origin;
  } catch {
    return null;
  }
}
