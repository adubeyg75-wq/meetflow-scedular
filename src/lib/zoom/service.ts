import { createHash } from "node:crypto";
import { z } from "zod";
import { getZoomConfig, type ZoomConfig } from "../env";
import { toZoomStartIso } from "../time";

// Verified against Zoom official docs (developers.zoom.us/docs/integrations/oauth/
// and developers.zoom.us/docs/api/meetings/#create-a-meeting):
// - Token: POST https://zoom.us/oauth/token?grant_type=account_credentials&account_id=...
//   with HTTP Basic auth (clientId:clientSecret); response { access_token, expires_in }.
// - Meeting: POST https://api.zoom.us/v2/users/me/meetings with
//   { topic, type: 2, start_time (UTC yyyy-MM-ddTHH:mm:ssZ), duration, timezone, agenda };
//   201 response { id (int64), join_url, start_url }.

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string().optional(),
  expires_in: z.number().int().positive(),
});

const meetingResponseSchema = z.object({
  id: z.union([z.number(), z.string()]),
  join_url: z.url(),
  start_url: z.url(),
});

export interface CreateZoomMeetingInput {
  topic: string;
  agenda?: string | null;
  startUtc: Date;
  durationMinutes: number;
  timezone: string;
}

export interface ZoomMeetingResult {
  meetingId: string;
  joinUrl: string;
  startUrl: string;
  mock: boolean;
}

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

let cachedToken: CachedToken | undefined;

/** Hard timeout for every Zoom HTTP call. A timeout counts as a Zoom failure. */
export const ZOOM_HTTP_TIMEOUT_MS = 10_000;

export function clearZoomTokenCache(): void {
  cachedToken = undefined;
}

/** Deterministic mock meeting for ZOOM_MOCK_MODE=true. Never contacts Zoom. */
export function createMockZoomMeeting(input: CreateZoomMeetingInput): ZoomMeetingResult {
  const digest = createHash("sha256")
    .update(
      `${input.topic}|${input.startUtc.toISOString()}|${input.durationMinutes}|${input.timezone}`,
    )
    .digest("hex")
    .slice(0, 12);
  return {
    meetingId: `mock-${digest}`,
    joinUrl: `https://mock.zoom.local/j/${digest}?mock=true`,
    startUrl: `https://mock.zoom.local/s/${digest}?mock=true&host=true`,
    mock: true,
  };
}

async function getAccessToken(config: Extract<ZoomConfig, { mock: false }>): Promise<string> {
  const nowMs = Date.now();
  if (cachedToken && cachedToken.expiresAtMs - 60_000 > nowMs) {
    return cachedToken.accessToken;
  }

  const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64");
  const url = `https://zoom.us/oauth/token?grant_type=account_credentials&account_id=${encodeURIComponent(config.accountId)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Basic ${basic}` },
    signal: AbortSignal.timeout(ZOOM_HTTP_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Zoom token request failed with HTTP ${response.status}`);
  }
  const parsed = tokenResponseSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error("Zoom token response did not match expected schema");
  }
  cachedToken = {
    accessToken: parsed.data.access_token,
    expiresAtMs: nowMs + parsed.data.expires_in * 1000,
  };
  return parsed.data.access_token;
}

export async function createZoomMeeting(
  input: CreateZoomMeetingInput,
  config: ZoomConfig = getZoomConfig(),
): Promise<ZoomMeetingResult> {
  if (config.mock) {
    return createMockZoomMeeting(input);
  }

  const token = await getAccessToken(config);
  const body = {
    topic: input.topic,
    type: 2, // scheduled meeting
    start_time: toZoomStartIso(input.startUtc),
    duration: input.durationMinutes,
    timezone: input.timezone,
    agenda: (input.agenda ?? "").slice(0, 2000),
  };
  const response = await fetch("https://api.zoom.us/v2/users/me/meetings", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ZOOM_HTTP_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Zoom meeting creation failed with HTTP ${response.status}`);
  }
  const parsed = meetingResponseSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error("Zoom meeting response did not match expected schema");
  }
  return {
    meetingId: String(parsed.data.id),
    joinUrl: parsed.data.join_url,
    startUrl: parsed.data.start_url,
    mock: false,
  };
}

/** Public DTO: intentionally omits startUrl (host-only, never shown to invitees). */
export function toPublicZoomInfo(result: ZoomMeetingResult | null): {
  zoomJoinUrl: string | null;
  zoomStatus: "READY" | "FAILED";
  mock: boolean;
} {
  return {
    zoomJoinUrl: result?.joinUrl ?? null,
    zoomStatus: result ? "READY" : "FAILED",
    mock: result?.mock ?? true,
  };
}
