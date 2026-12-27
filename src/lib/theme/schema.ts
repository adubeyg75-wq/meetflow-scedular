import type { CSSProperties } from "react";
import { z } from "zod";

/**
 * Theme engine for meetflow-scedular.
 *
 * Themes are stored as JSON on Workspace.theme (workspace default) and
 * EventType.theme (optional per-event override). Every value is validated by
 * this Zod schema and rendered only as --mf-* CSS custom properties.
 * No raw user CSS, HTML or font URLs are ever accepted or injected.
 */

/** Fixed font allowlist. System stacks only: no external font requests. */
export const FONT_STACKS = {
  system: 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif',
  arial: "Arial, Helvetica, sans-serif",
  georgia: 'Georgia, "Times New Roman", Times, serif',
  verdana: "Verdana, Geneva, Tahoma, sans-serif",
  trebuchet: '"Trebuchet MS", Helvetica, sans-serif',
  mono: 'ui-monospace, "Cascadia Code", Consolas, "Courier New", monospace',
} as const;

export type ThemeFont = keyof typeof FONT_STACKS;
export const THEME_FONTS = Object.keys(FONT_STACKS) as [ThemeFont, ...ThemeFont[]];

export const THEME_RADIUS_MIN = 0;
export const THEME_RADIUS_MAX = 24;

const hexColor = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "Colour must be a 6-digit hex value like #2563eb")
  .transform((value) => value.toLowerCase());

export const themeSchema = z
  .object({
    mode: z.enum(["light", "dark"]),
    primaryColor: hexColor,
    backgroundColor: hexColor,
    textColor: hexColor,
    accentColor: hexColor,
    radiusPx: z.number().int().min(THEME_RADIUS_MIN).max(THEME_RADIUS_MAX),
    font: z.enum(THEME_FONTS),
  })
  .strict();

export type Theme = z.infer<typeof themeSchema>;

/** Partial theme for storage: an event override may set only some keys. */
export const themeOverrideSchema = themeSchema.partial().strict();
export type ThemeOverride = z.infer<typeof themeOverrideSchema>;

export const DEFAULT_THEME: Theme = {
  mode: "light",
  primaryColor: "#2563eb",
  backgroundColor: "#f8fafc",
  textColor: "#0f172a",
  accentColor: "#0ea5e9",
  radiusPx: 12,
  font: "arial",
};

export const DEFAULT_DARK_THEME: Theme = {
  mode: "dark",
  primaryColor: "#3b82f6",
  backgroundColor: "#0b1120",
  textColor: "#e2e8f0",
  accentColor: "#38bdf8",
  radiusPx: 12,
  font: "arial",
};

/** Reads stored JSON safely. Invalid or missing data falls back to {} (never throws). */
export function parseStoredTheme(value: unknown): ThemeOverride {
  const parsed = themeOverrideSchema.safeParse(value);
  return parsed.success ? parsed.data : {};
}

/** Default theme, then workspace theme, then event override. */
export function resolveTheme(workspaceTheme: unknown, eventTheme?: unknown): Theme {
  return {
    ...DEFAULT_THEME,
    ...parseStoredTheme(workspaceTheme),
    ...parseStoredTheme(eventTheme),
  };
}

function hexToRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function rgbToHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b]
    .map((channel) => Math.round(Math.min(255, Math.max(0, channel))).toString(16).padStart(2, "0"))
    .join("")}`;
}

/** Linear mix of two hex colours; weight 0 = a, 1 = b. */
export function mixHex(a: string, b: string, weight: number): string {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  return rgbToHex([ar + (br - ar) * weight, ag + (bg - ag) * weight, ab + (bb - ab) * weight]);
}

/** WCAG relative luminance (0..1). */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Picks white or near-black text, whichever contrasts better with the background. */
export function readableTextOn(background: string): string {
  return contrastRatio(background, "#ffffff") >= contrastRatio(background, "#0f172a")
    ? "#ffffff"
    : "#0f172a";
}

export type ThemeCssVars = Record<`--mf-${string}`, string>;

/** Converts a validated theme into the --mf-* CSS custom property contract. */
export function themeToCssVars(input: Theme): ThemeCssVars {
  const theme = themeSchema.parse(input);
  const dark = theme.mode === "dark";
  const surface = dark
    ? mixHex(theme.backgroundColor, "#ffffff", 0.06)
    : mixHex(theme.backgroundColor, "#ffffff", 0.85);
  return {
    "--mf-bg": theme.backgroundColor,
    "--mf-surface": surface,
    "--mf-text": theme.textColor,
    "--mf-muted": mixHex(theme.textColor, theme.backgroundColor, 0.4),
    "--mf-primary": theme.primaryColor,
    "--mf-primary-text": readableTextOn(theme.primaryColor),
    "--mf-accent": theme.accentColor,
    "--mf-border": mixHex(theme.textColor, theme.backgroundColor, dark ? 0.75 : 0.85),
    "--mf-radius": `${theme.radiusPx}px`,
    "--mf-font": FONT_STACKS[theme.font],
    "--mf-color-scheme": theme.mode,
  };
}

/** Style object for React: CSS custom properties plus color-scheme. */
export function themeStyle(theme: Theme): CSSProperties {
  return { ...themeToCssVars(theme), colorScheme: theme.mode } as CSSProperties;
}
