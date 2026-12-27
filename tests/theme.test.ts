import assert from "node:assert/strict";
import { test } from "node:test";
import {
  contrastRatio,
  DEFAULT_THEME,
  FONT_STACKS,
  parseStoredTheme,
  resolveTheme,
  themeOverrideSchema,
  themeSchema,
  themeToCssVars,
} from "../src/lib/theme/schema";

test("theme schema accepts a valid theme and lower-cases hex colours", () => {
  const parsed = themeSchema.parse({ ...DEFAULT_THEME, primaryColor: "#AABBCC" });
  assert.equal(parsed.primaryColor, "#aabbcc");
});

test("theme schema rejects bad colours, fonts, radius and unknown keys", () => {
  const bad: unknown[] = [
    { ...DEFAULT_THEME, primaryColor: "red" },
    { ...DEFAULT_THEME, primaryColor: "#fff" },
    { ...DEFAULT_THEME, backgroundColor: "#12345g" },
    { ...DEFAULT_THEME, font: "Comic Sans" },
    { ...DEFAULT_THEME, radiusPx: 25 },
    { ...DEFAULT_THEME, radiusPx: -1 },
    { ...DEFAULT_THEME, radiusPx: 4.5 },
    { ...DEFAULT_THEME, mode: "neon" },
    { ...DEFAULT_THEME, customCss: "body{}" },
  ];
  for (const value of bad) {
    assert.equal(themeSchema.safeParse(value).success, false, JSON.stringify(value));
  }
});

test("theme schema rejects CSS and HTML injection attempts", () => {
  const attacks = [
    "#000000;background:url(https://evil.example)",
    "#000000}body{display:none",
    "red</style><script>alert(1)</script>",
    "expression(alert(1))",
    "var(--x)",
  ];
  for (const attack of attacks) {
    assert.equal(themeSchema.safeParse({ ...DEFAULT_THEME, textColor: attack }).success, false, attack);
  }
  assert.equal(
    themeSchema.safeParse({ ...DEFAULT_THEME, font: "Arial;}</style><script>" }).success,
    false,
  );
});

test("stored themes: invalid JSON falls back safely and overrides merge in order", () => {
  assert.deepEqual(parseStoredTheme(null), {});
  assert.deepEqual(parseStoredTheme("not an object"), {});
  assert.deepEqual(parseStoredTheme({ primaryColor: "javascript:alert(1)" }), {});
  assert.equal(themeOverrideSchema.safeParse({ radiusPx: 4 }).success, true);

  const resolved = resolveTheme({ primaryColor: "#111111", radiusPx: 4 }, { primaryColor: "#222222" });
  assert.equal(resolved.primaryColor, "#222222");
  assert.equal(resolved.radiusPx, 4);
  assert.equal(resolved.font, DEFAULT_THEME.font);
  assert.deepEqual(resolveTheme(undefined), DEFAULT_THEME);
});

test("theme converts to the --mf-* CSS variable contract", () => {
  const vars = themeToCssVars({ ...DEFAULT_THEME, radiusPx: 8, font: "georgia" });
  assert.equal(vars["--mf-primary"], DEFAULT_THEME.primaryColor);
  assert.equal(vars["--mf-bg"], DEFAULT_THEME.backgroundColor);
  assert.equal(vars["--mf-text"], DEFAULT_THEME.textColor);
  assert.equal(vars["--mf-accent"], DEFAULT_THEME.accentColor);
  assert.equal(vars["--mf-radius"], "8px");
  assert.equal(vars["--mf-font"], FONT_STACKS.georgia);
  for (const key of ["--mf-surface", "--mf-muted", "--mf-border", "--mf-primary-text"] as const) {
    assert.match(vars[key], /^#[0-9a-f]{6}$/);
  }
  for (const key of Object.keys(vars)) assert.match(key, /^--mf-[a-z-]+$/);
});

test("button text colour stays readable on light and dark primaries", () => {
  for (const primary of ["#2563eb", "#facc15", "#000000", "#ffffff", "#16a34a"]) {
    const vars = themeToCssVars({ ...DEFAULT_THEME, primaryColor: primary });
    assert.ok(contrastRatio(primary, vars["--mf-primary-text"]) >= 3, primary);
  }
});

test("themeToCssVars refuses an unvalidated theme", () => {
  assert.throws(() => themeToCssVars({ ...DEFAULT_THEME, primaryColor: "red" }));
});
