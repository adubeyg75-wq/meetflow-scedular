"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { knowledgeInputSchema, KNOWLEDGE_TYPES } from "@/lib/chatbot/knowledge-schema";

type KnowledgeType = (typeof KNOWLEDGE_TYPES)[number];

interface Entry {
  id: string;
  type: KnowledgeType;
  title: string;
  content: string;
  eventTypeId: string | null;
  triggerKeywords: string[];
  responseTemplate: string | null;
  priority: number;
  isActive: boolean;
}

interface Draft {
  type: KnowledgeType;
  title: string;
  content: string;
  eventTypeId: string;
  triggers: string;
  responseTemplate: string;
  priority: number;
  isActive: boolean;
}

const TYPE_LABELS: Record<KnowledgeType, string> = {
  WEBSITE_OVERVIEW: "Business overview",
  FAQ: "FAQ",
  EVENT_CONTEXT: "Event context",
  CUSTOM_RULE: "Custom rule",
};

const EMPTY: Draft = {
  type: "FAQ",
  title: "",
  content: "",
  eventTypeId: "",
  triggers: "",
  responseTemplate: "",
  priority: 100,
  isActive: true,
};

function toDraft(entry: Entry): Draft {
  return {
    type: entry.type,
    title: entry.title,
    content: entry.content,
    eventTypeId: entry.eventTypeId ?? "",
    triggers: entry.triggerKeywords.join(", "),
    responseTemplate: entry.responseTemplate ?? "",
    priority: entry.priority,
    isActive: entry.isActive,
  };
}

function toPayload(d: Draft) {
  const isRule = d.type === "CUSTOM_RULE";
  return {
    type: d.type,
    title: d.title,
    content: d.content,
    eventTypeId: d.eventTypeId || null,
    triggerKeywords: isRule ? d.triggers.split(",").map((t) => t.trim()).filter(Boolean) : [],
    responseTemplate: isRule ? d.responseTemplate || null : null,
    priority: d.priority,
    isActive: d.isActive,
  };
}

async function errorFrom(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  return body && typeof body === "object" && "error" in body ? String((body as { error: unknown }).error) : "Something went wrong.";
}

interface SandboxResult {
  stage: string;
  reply: string;
  matchedIntent: string | null;
  matchedRuleId: string | null;
  retrievalScore: number | null;
  knowledgeSourceIds: string[];
  needsHuman: boolean;
}

export function KnowledgeEditor({
  entries,
  eventTypes,
  placeholders,
}: {
  entries: Entry[];
  eventTypes: Array<{ id: string; title: string }>;
  placeholders: string[];
}) {
  const router = useRouter();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [testText, setTestText] = useState("");
  const [testEvent, setTestEvent] = useState("");
  const [testResult, setTestResult] = useState<SandboxResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const validation = useMemo(() => knowledgeInputSchema.safeParse(toPayload(draft)), [draft]);
  const isRule = draft.type === "CUSTOM_RULE";
  const titleFor = (id: string) => entries.find((e) => e.id === id)?.title ?? id;

  function set<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((d) => ({ ...d, [key]: value }));
    setStatus(null);
  }

  function startEdit(entry: Entry | null) {
    setEditingId(entry?.id ?? null);
    setDraft(entry ? toDraft(entry) : EMPTY);
    setStatus(null);
  }

  async function save() {
    if (!validation.success) {
      setStatus(validation.error.issues[0]?.message ?? "Check the entry.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(editingId ? `/api/host/knowledge/${encodeURIComponent(editingId)}` : "/api/host/knowledge", {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(toPayload(draft)),
      });
      if (!response.ok) {
        setStatus(await errorFrom(response));
        return;
      }
      setStatus("Saved.");
      startEdit(null);
      router.refresh();
    } catch {
      setStatus("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!window.confirm("Delete this entry?")) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/host/knowledge/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
      });
      if (!response.ok) setStatus(await errorFrom(response));
      else {
        if (editingId === id) startEdit(null);
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function runTest() {
    setTestError(null);
    setTestResult(null);
    if (!testText.trim()) {
      setTestError("Type a message to test.");
      return;
    }
    try {
      const response = await fetch("/api/host/chatbot/sandbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: testText, eventTypeId: testEvent || null }),
      });
      if (!response.ok) {
        setTestError(await errorFrom(response));
        return;
      }
      const body = (await response.json()) as { result: SandboxResult };
      setTestResult(body.result);
    } catch {
      setTestError("Network error. Please try again.");
    }
  }

  return (
    <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_1fr]">
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Entries ({entries.length})</h2>
          <button type="button" onClick={() => startEdit(null)} className="mf-button px-3 py-1.5 text-sm">
            New entry
          </button>
        </div>
        {entries.length === 0 ? <p className="text-sm">No entries yet.</p> : null}
        <ul className="space-y-2">
          {entries.map((entry) => (
            <li key={entry.id} className="mf-card p-3 text-sm">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs uppercase tracking-wide" style={{ color: "var(--mf-muted)" }}>
                    {TYPE_LABELS[entry.type]}
                    {entry.type === "CUSTOM_RULE" ? ` · priority ${entry.priority}` : ""}
                    {entry.eventTypeId ? ` · ${eventTypes.find((e) => e.id === entry.eventTypeId)?.title ?? "event"}` : ""}
                    {entry.isActive ? "" : " · off"}
                  </p>
                  <p className="mt-1 font-medium">{entry.title}</p>
                  {entry.type === "CUSTOM_RULE" ? (
                    <p className="mt-1" style={{ color: "var(--mf-muted)" }}>
                      Triggers: {entry.triggerKeywords.join(", ")}
                    </p>
                  ) : null}
                </div>
                <div className="flex shrink-0 gap-2">
                  <button type="button" className="underline" onClick={() => startEdit(entry)}>
                    Edit
                  </button>
                  <button type="button" className="underline text-red-600" disabled={busy} onClick={() => remove(entry.id)}>
                    Delete
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <div className="space-y-6">
        <section className="mf-card space-y-3 p-5">
          <h2 className="text-lg font-semibold">{editingId ? "Edit entry" : "New entry"}</h2>
          <label className="block text-sm">
            Type
            <select value={draft.type} onChange={(e) => set("type", e.target.value as KnowledgeType)} className="mf-input mt-1 w-full px-3 py-2">
              {KNOWLEDGE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            Applies to
            <select value={draft.eventTypeId} onChange={(e) => set("eventTypeId", e.target.value)} className="mf-input mt-1 w-full px-3 py-2">
              <option value="">All event types</option>
              {eventTypes.map((event) => (
                <option key={event.id} value={event.id}>
                  {event.title}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            Title
            <input value={draft.title} maxLength={200} onChange={(e) => set("title", e.target.value)} className="mf-input mt-1 w-full px-3 py-2" />
          </label>
          {isRule ? (
            <>
              <label className="block text-sm">
                Trigger phrases (comma separated)
                <input
                  value={draft.triggers}
                  onChange={(e) => set("triggers", e.target.value)}
                  placeholder="price, cost, fees"
                  className="mf-input mt-1 w-full px-3 py-2"
                />
              </label>
              <label className="block text-sm">
                Reply template
                <textarea
                  value={draft.responseTemplate}
                  maxLength={1500}
                  rows={4}
                  onChange={(e) => set("responseTemplate", e.target.value)}
                  className="mf-input mt-1 w-full px-3 py-2"
                />
              </label>
              <p className="text-xs" style={{ color: "var(--mf-muted)" }}>
                Placeholders: {placeholders.map((p) => `{{${p}}}`).join(" ")}
              </p>
              <label className="block text-sm">
                Priority (lower wins)
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={draft.priority}
                  onChange={(e) => set("priority", Number(e.target.value))}
                  className="mf-input mt-1 w-32 px-3 py-2"
                />
              </label>
            </>
          ) : (
            <label className="block text-sm">
              Content
              <textarea
                value={draft.content}
                maxLength={10000}
                rows={6}
                onChange={(e) => set("content", e.target.value)}
                className="mf-input mt-1 w-full px-3 py-2"
              />
            </label>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={draft.isActive} onChange={(e) => set("isActive", e.target.checked)} />
            Active
          </label>
          {!validation.success ? (
            <p className="text-sm text-red-600">{validation.error.issues[0]?.message}</p>
          ) : null}
          {status ? <p className="text-sm">{status}</p> : null}
          <div className="flex gap-3">
            <button type="button" disabled={busy || !validation.success} onClick={save} className="mf-button px-4 py-2 text-sm font-medium disabled:opacity-60">
              {busy ? "Saving..." : "Save"}
            </button>
            {editingId ? (
              <button type="button" onClick={() => startEdit(null)} className="mf-input px-4 py-2 text-sm">
                Cancel
              </button>
            ) : null}
          </div>
        </section>

        <section className="mf-card space-y-3 p-5">
          <h2 className="text-lg font-semibold">Test the chatbot</h2>
          <p className="text-xs" style={{ color: "var(--mf-muted)" }}>
            Uses a sample guest and booking. Nothing is sent or saved.
          </p>
          <label className="block text-sm">
            As a guest of
            <select value={testEvent} onChange={(e) => setTestEvent(e.target.value)} className="mf-input mt-1 w-full px-3 py-2">
              <option value="">Any event type</option>
              {eventTypes.map((event) => (
                <option key={event.id} value={event.id}>
                  {event.title}
                </option>
              ))}
            </select>
          </label>
          <textarea
            value={testText}
            maxLength={2000}
            rows={2}
            onChange={(e) => setTestText(e.target.value)}
            placeholder="e.g. meeting kab hai? / what should I bring?"
            className="mf-input w-full px-3 py-2 text-sm"
          />
          <button type="button" onClick={runTest} className="mf-button px-4 py-2 text-sm font-medium">
            Test
          </button>
          {testError ? <p className="text-sm text-red-600">{testError}</p> : null}
          {testResult ? (
            <div className="space-y-2 text-sm">
              <p className="whitespace-pre-wrap rounded border p-3" style={{ borderColor: "var(--mf-border)" }}>
                {testResult.reply}
              </p>
              <p style={{ color: "var(--mf-muted)" }}>
                Stage: {testResult.stage}
                {testResult.matchedIntent ? ` · intent ${testResult.matchedIntent}` : ""}
                {testResult.matchedRuleId ? ` · rule "${titleFor(testResult.matchedRuleId)}"` : ""}
                {testResult.retrievalScore !== null ? ` · score ${testResult.retrievalScore}` : ""}
                {testResult.stage === "RETRIEVAL" && testResult.knowledgeSourceIds[0]
                  ? ` · from "${titleFor(testResult.knowledgeSourceIds[0])}"`
                  : ""}
                {testResult.needsHuman ? " · flagged for a person" : ""}
              </p>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
