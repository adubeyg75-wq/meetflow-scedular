import { z } from "zod";

/**
 * Typed environment loader for meetflow-scedular.
 *
 * Design rules:
 * - Eager parsing validates format only and never throws when values are empty,
 *   so `next build` succeeds with an empty .env.
 * - Runtime-required values are validated at the point of use with a clear,
 *   value-free error message (getDatabaseUrl, getAuthSecret, getCronSecret,
 *   getZoomConfig, getWhatsAppConfig).
 * - ZOOM_MOCK_MODE and WHATSAPP_MOCK_MODE default to true when unset/empty,
 *   so live provider keys are not required while either mock mode is on.
 * - No secrets or tokens are ever included in error messages or logs.
 */

const booleanFromEnv = z.preprocess((value) => {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value === "boolean") return value;
  const normalized = String(value).trim().toLowerCase();
  if (normalized === "true" || normalized === "1") return true;
  if (normalized === "false" || normalized === "0") return false;
  return normalized;
}, z.boolean().optional());

const optionalUrl = z
  .string()
  .trim()
  .optional()
  .refine((value) => !value || z.url().safeParse(value).success, {
    message: "must be a valid URL when set",
  });

const optionalIanaTimezone = z
  .string()
  .trim()
  .optional()
  .refine(
    (value) => {
      if (!value) return true;
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: value });
        return true;
      } catch {
        return false;
      }
    },
    { message: "must be a valid IANA timezone (e.g. Asia/Kolkata)" },
  );

const envSchema = z.object({
  DATABASE_URL: z.string().trim().optional(),
  APP_BASE_URL: optionalUrl,
  DEFAULT_TIMEZONE: optionalIanaTimezone,
  AUTH_SECRET: z.string().trim().optional(),
  AUTH_URL: optionalUrl,
  CRON_SECRET: z.string().trim().optional(),
  ZOOM_MOCK_MODE: booleanFromEnv,
  ZOOM_ACCOUNT_ID: z.string().trim().optional(),
  ZOOM_CLIENT_ID: z.string().trim().optional(),
  ZOOM_CLIENT_SECRET: z.string().trim().optional(),
  WHATSAPP_MOCK_MODE: booleanFromEnv,
  WHATSAPP_API_VERSION: z.string().trim().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().trim().optional(),
  WHATSAPP_ACCESS_TOKEN: z.string().trim().optional(),
  WHATSAPP_APP_SECRET: z.string().trim().optional(),
  WHATSAPP_VERIFY_TOKEN: z.string().trim().optional(),
  WHATSAPP_TEMPLATE_CONFIRMATION: z.string().trim().optional(),
  WHATSAPP_TEMPLATE_REMINDER: z.string().trim().optional(),
  WHATSAPP_TEMPLATE_LANGUAGE: z.string().trim().optional(),
});

export type RawEnv = z.infer<typeof envSchema>;

export function parseEnv(source: NodeJS.ProcessEnv = process.env): RawEnv {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return parsed.data;
}

/** Eagerly validated, build-safe environment values. */
export const env: RawEnv = parseEnv();

export const DEFAULT_TIMEZONE = env.DEFAULT_TIMEZONE || "Asia/Kolkata";
export const DEFAULT_APP_BASE_URL = env.APP_BASE_URL || "http://localhost:3000";
export const DEFAULT_WHATSAPP_API_VERSION = env.WHATSAPP_API_VERSION || "v21.0";
export const ZOOM_MOCK_MODE = env.ZOOM_MOCK_MODE ?? true;
export const WHATSAPP_MOCK_MODE = env.WHATSAPP_MOCK_MODE ?? true;

function requireNonEmpty(
  values: Partial<Record<string, string | undefined>>,
  keys: readonly string[],
  context: string,
): Record<string, string> {
  const missing = keys.filter((key) => !values[key]);
  if (missing.length > 0) {
    throw new Error(
      `${context}: missing required environment variable(s): ${missing.join(", ")}. ` +
        `Set them in .env (or enable mock mode where supported).`,
    );
  }
  const result: Record<string, string> = {};
  for (const key of keys) result[key] = values[key] as string;
  return result;
}

export function getDatabaseUrl(): string {
  return requireNonEmpty(
    { DATABASE_URL: env.DATABASE_URL },
    ["DATABASE_URL"],
    "Database configuration",
  ).DATABASE_URL;
}

export function getAuthSecret(): string {
  return requireNonEmpty(
    { AUTH_SECRET: env.AUTH_SECRET },
    ["AUTH_SECRET"],
    "Host session authentication",
  ).AUTH_SECRET;
}

export function getCronSecret(): string {
  return requireNonEmpty(
    { CRON_SECRET: env.CRON_SECRET },
    ["CRON_SECRET"],
    "WhatsApp dispatch endpoint",
  ).CRON_SECRET;
}

export type ZoomConfig =
  | { mock: true }
  | { mock: false; accountId: string; clientId: string; clientSecret: string };

export function getZoomConfig(): ZoomConfig {
  if (ZOOM_MOCK_MODE) return { mock: true };
  const required = requireNonEmpty(
    {
      ZOOM_ACCOUNT_ID: env.ZOOM_ACCOUNT_ID,
      ZOOM_CLIENT_ID: env.ZOOM_CLIENT_ID,
      ZOOM_CLIENT_SECRET: env.ZOOM_CLIENT_SECRET,
    },
    ["ZOOM_ACCOUNT_ID", "ZOOM_CLIENT_ID", "ZOOM_CLIENT_SECRET"],
    "Zoom live mode (ZOOM_MOCK_MODE=false)",
  );
  return {
    mock: false,
    accountId: required.ZOOM_ACCOUNT_ID,
    clientId: required.ZOOM_CLIENT_ID,
    clientSecret: required.ZOOM_CLIENT_SECRET,
  };
}

export type WhatsAppConfig =
  | { mock: true }
  | {
      mock: false;
      apiVersion: string;
      phoneNumberId: string;
      accessToken: string;
      appSecret: string;
      verifyToken: string;
      templateConfirmation: string;
      templateReminder: string;
      templateLanguage: string;
    };

export function getWhatsAppConfig(): WhatsAppConfig {
  if (WHATSAPP_MOCK_MODE) return { mock: true };
  const required = requireNonEmpty(
    {
      WHATSAPP_PHONE_NUMBER_ID: env.WHATSAPP_PHONE_NUMBER_ID,
      WHATSAPP_ACCESS_TOKEN: env.WHATSAPP_ACCESS_TOKEN,
      WHATSAPP_APP_SECRET: env.WHATSAPP_APP_SECRET,
      WHATSAPP_VERIFY_TOKEN: env.WHATSAPP_VERIFY_TOKEN,
      WHATSAPP_TEMPLATE_CONFIRMATION: env.WHATSAPP_TEMPLATE_CONFIRMATION,
      WHATSAPP_TEMPLATE_REMINDER: env.WHATSAPP_TEMPLATE_REMINDER,
      WHATSAPP_TEMPLATE_LANGUAGE: env.WHATSAPP_TEMPLATE_LANGUAGE,
    },
    [
      "WHATSAPP_PHONE_NUMBER_ID",
      "WHATSAPP_ACCESS_TOKEN",
      "WHATSAPP_APP_SECRET",
      "WHATSAPP_VERIFY_TOKEN",
      "WHATSAPP_TEMPLATE_CONFIRMATION",
      "WHATSAPP_TEMPLATE_REMINDER",
      "WHATSAPP_TEMPLATE_LANGUAGE",
    ],
    "WhatsApp live mode (WHATSAPP_MOCK_MODE=false)",
  );
  return {
    mock: false,
    apiVersion: DEFAULT_WHATSAPP_API_VERSION,
    phoneNumberId: required.WHATSAPP_PHONE_NUMBER_ID,
    accessToken: required.WHATSAPP_ACCESS_TOKEN,
    appSecret: required.WHATSAPP_APP_SECRET,
    verifyToken: required.WHATSAPP_VERIFY_TOKEN,
    templateConfirmation: required.WHATSAPP_TEMPLATE_CONFIRMATION,
    templateReminder: required.WHATSAPP_TEMPLATE_REMINDER,
    templateLanguage: required.WHATSAPP_TEMPLATE_LANGUAGE,
  };
}
