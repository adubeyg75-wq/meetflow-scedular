"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  DEFAULT_DARK_THEME,
  THEME_FONTS,
  THEME_RADIUS_MAX,
  THEME_RADIUS_MIN,
  themeSchema,
  themeStyle,
  type Theme,
} from "@/lib/theme/schema";

interface EditableEvent {
  id: string;
  title: string;
  slug: string;
  hasOverride: boolean;
  theme: Theme;
}

const COLOR_FIELDS = [
  ["primaryColor", "Primary (buttons)"],
  ["backgroundColor", "Background"],
  ["textColor", "Text"],
  ["accentColor", "Accent"],
] as const;

export function ThemeEditor({
  canEditWorkspace,
  appBaseUrl,
  workspaceSlug,
  workspaceTheme,
  defaultTheme,
  events,
}: {
  canEditWorkspace: boolean;
  appBaseUrl: string;
  workspaceSlug: string;
  workspaceTheme: Theme;
  defaultTheme: Theme;
  events: EditableEvent[];
}) {
  const router = useRouter();
  const initialScope = canEditWorkspace ? "workspace" : (events[0]?.id ?? "workspace");
  const [scope, setScope] = useState<string>(initialScope);
  const [draft, setDraft] = useState<Theme>(
    initialScope === "workspace"
      ? workspaceTheme
      : (events.find((e) => e.id === initialScope)?.theme ?? workspaceTheme),
  );
  const [status, setStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const validation = useMemo(() => themeSchema.safeParse(draft), [draft]);
  const previewTheme = validation.success ? validation.data : workspaceTheme;
  const selectedEvent = events.find((event) => event.id === scope);

  function selectScope(next: string) {
    setScope(next);
    setStatus(null);
    setDraft(next === "workspace" ? workspaceTheme : (events.find((e) => e.id === next)?.theme ?? workspaceTheme));
  }

  function update<K extends keyof Theme>(key: K, value: Theme[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setStatus(null);
  }

  async function save(theme: Theme | null) {
    if (theme && !validation.success) {
      setStatus(validation.error.issues[0]?.message ?? "Check the theme values.");
      return;
    }
    setSaving(true);
    setStatus(null);
    try {
      const body =
        scope === "workspace"
          ? { scope: "workspace", theme }
          : { scope: "event", eventTypeId: scope, theme };
      const response = await fetch("/api/host/theme", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const message =
          result && typeof result === "object" && "error" in result
            ? String((result as { error: unknown }).error)
            : "Could not save the theme.";
        setStatus(message);
        return;
      }
      setStatus(theme ? "Saved." : "Event now uses the workspace theme.");
      if (!theme) setDraft(workspaceTheme);
      router.refresh();
    } catch {
      setStatus("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-6 grid gap-6 lg:grid-cols-2">
      <section className="mf-card space-y-4 p-5">
        <label className="block text-sm">
          Apply to
          <select
            value={scope}
            onChange={(e) => selectScope(e.target.value)}
            className="mf-input mt-1 w-full px-3 py-2"
          >
            {canEditWorkspace ? <option value="workspace">Whole workspace (default)</option> : null}
            {events.map((event) => (
              <option key={event.id} value={event.id}>
                Event: {event.title}
                {event.hasOverride ? " (custom)" : ""}
              </option>
            ))}
          </select>
        </label>

        <fieldset className="text-sm">
          <legend>Mode</legend>
          <div className="mt-1 flex gap-4">
            {(["light", "dark"] as const).map((mode) => (
              <label key={mode} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="mode"
                  checked={draft.mode === mode}
                  onChange={() =>
                    setDraft((current) => ({
                      ...(mode === "dark" ? DEFAULT_DARK_THEME : defaultTheme),
                      radiusPx: current.radiusPx,
                      font: current.font,
                      mode,
                    }))
                  }
                />
                {mode === "light" ? "Light" : "Dark"}
              </label>
            ))}
          </div>
        </fieldset>

        {COLOR_FIELDS.map(([key, label]) => (
          <label key={key} className="flex items-center justify-between gap-3 text-sm">
            <span>{label}</span>
            <span className="flex items-center gap-2">
              <input
                type="color"
                value={/^#[0-9a-fA-F]{6}$/.test(draft[key]) ? draft[key] : "#000000"}
                onChange={(e) => update(key, e.target.value)}
                aria-label={`${label} colour picker`}
              />
              <input
                type="text"
                value={draft[key]}
                maxLength={7}
                onChange={(e) => update(key, e.target.value)}
                className="mf-input w-24 px-2 py-1 font-mono"
                aria-label={`${label} hex value`}
              />
            </span>
          </label>
        ))}

        <label className="block text-sm">
          Corner radius: {draft.radiusPx}px
          <input
            type="range"
            min={THEME_RADIUS_MIN}
            max={THEME_RADIUS_MAX}
            value={draft.radiusPx}
            onChange={(e) => update("radiusPx", Number(e.target.value))}
            className="mt-1 w-full"
          />
        </label>

        <label className="block text-sm">
          Font
          <select
            value={draft.font}
            onChange={(e) => update("font", e.target.value as Theme["font"])}
            className="mf-input mt-1 w-full px-3 py-2"
          >
            {THEME_FONTS.map((font) => (
              <option key={font} value={font}>
                {font}
              </option>
            ))}
          </select>
        </label>

        {!validation.success ? (
          <p role="alert" className="text-sm text-red-600">
            {validation.error.issues[0]?.message}
          </p>
        ) : null}
        {status ? <p className="text-sm">{status}</p> : null}

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            disabled={saving || !validation.success}
            onClick={() => save(draft)}
            className="mf-button px-4 py-2 text-sm font-medium disabled:opacity-60"
          >
            {saving ? "Saving..." : "Save theme"}
          </button>
          {selectedEvent?.hasOverride ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => save(null)}
              className="mf-input px-4 py-2 text-sm"
            >
              Use workspace theme
            </button>
          ) : null}
        </div>
      </section>

      <section aria-label="Live preview">
        <p className="mb-2 text-sm" style={{ color: "var(--mf-muted)" }}>
          Live preview
        </p>
        <div className="mf-shell rounded-lg p-4" style={{ ...themeStyle(previewTheme), minHeight: 0 }}>
          <div className="mf-card p-5">
            <p className="text-sm" style={{ color: "var(--mf-muted)" }}>
              {workspaceSlug}
            </p>
            <h2 className="mt-1 text-xl font-semibold">
              {selectedEvent ? selectedEvent.title : "Discovery call"}
            </h2>
            <p className="mt-1 text-sm mf-accent">30 minutes &middot; Zoom</p>
            <div className="mt-4 grid grid-cols-3 gap-2">
              {["10:00 AM", "10:30 AM", "11:00 AM"].map((time, index) => (
                <span
                  key={time}
                  className={index === 1 ? "mf-button px-2 py-2 text-center text-sm" : "mf-input px-2 py-2 text-center text-sm"}
                >
                  {time}
                </span>
              ))}
            </div>
            <span className="mf-button mt-4 inline-block px-4 py-2 text-sm font-medium">Confirm booking</span>
          </div>
        </div>
        <p className="mt-4 text-xs" style={{ color: "var(--mf-muted)" }}>
          Embed code:
        </p>
        <pre className="mf-input mt-1 overflow-x-auto p-3 text-xs">
{`<script src="${appBaseUrl}/embed.js"
  data-workspace="${workspaceSlug}"
  data-event="${selectedEvent?.slug ?? "your-event-slug"}"
  async></script>`}
        </pre>
      </section>
    </div>
  );
}
