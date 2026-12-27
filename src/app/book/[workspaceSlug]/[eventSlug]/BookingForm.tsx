"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { normalizeToE164 } from "@/lib/whatsapp/e164";

const slotSchema = z.object({
  startUtc: z.iso.datetime({ offset: true }),
  endUtc: z.iso.datetime({ offset: true }),
  startLocal: z.string().min(1),
  endLocal: z.string().min(1),
  inviteeTimezone: z.string().min(1),
});
const availabilityResponseSchema = z.object({
  inviteeTimezone: z.string().min(1),
  slots: z.array(slotSchema),
});
const confirmationResponseSchema = z.object({
  booking: z.object({ manageToken: z.string().min(1) }),
});

const formSchema = z.object({
  inviteeName: z.string().trim().min(1, "Please enter your name.").max(120),
  inviteeEmail: z.email("Please enter a valid email address.").max(254),
  inviteeTimezone: z.string().min(1),
  startUtc: z.iso.datetime({ offset: true }),
  whatsappOptIn: z.boolean(),
  inviteeWhatsapp: z.string().regex(/^\+[1-9]\d{7,14}$/, "Enter a valid WhatsApp number with country code."),
});

type Slot = z.infer<typeof slotSchema>;

const FALLBACK_TIMEZONES = [
  "Asia/Kolkata",
  "UTC",
  "America/New_York",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

function allTimezones(defaultTimezone: string): string[] {
  let zones: string[] = [];
  try {
    zones = Intl.supportedValuesOf("timeZone");
  } catch {
    zones = FALLBACK_TIMEZONES;
  }
  return Array.from(new Set([defaultTimezone, ...zones]));
}

async function fetchAvailability(
  input: { workspaceSlug: string; eventSlug: string; timezone: string },
  signal?: AbortSignal,
): Promise<Slot[]> {
  const query = new URLSearchParams(input);
  const response = await fetch(`/api/availability?${query.toString()}`, { signal });
  if (!response.ok) {
    throw new Error(
      response.status === 404 ? "Booking page not found." : "Could not load available times.",
    );
  }
  const parsed = availabilityResponseSchema.safeParse(await response.json());
  if (!parsed.success) throw new Error("Unexpected availability response.");
  return parsed.data.slots;
}

export function BookingForm({
  workspaceSlug,
  eventSlug,
  durationMinutes,
  defaultTimezone,
  hostTimezone,
  embedQuery = "",
}: {
  workspaceSlug: string;
  eventSlug: string;
  durationMinutes: number;
  defaultTimezone: string;
  hostTimezone: string;
  /** "embed=1&parent=..." when shown inside /embed.js, otherwise "". */
  embedQuery?: string;
}) {
  const router = useRouter();
  const timezones = useMemo(() => allTimezones(defaultTimezone), [defaultTimezone]);
  const [inviteeTimezone, setInviteeTimezone] = useState(defaultTimezone);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(true);
  const [selectedStartUtc, setSelectedStartUtc] = useState<string | null>(null);
  const [inviteeName, setInviteeName] = useState("");
  const [inviteeEmail, setInviteeEmail] = useState("");
  const [whatsappNational, setWhatsappNational] = useState("");
  const [whatsappOptIn, setWhatsappOptIn] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSlots = useCallback(async () => {
    try {
      const nextSlots = await fetchAvailability({ workspaceSlug, eventSlug, timezone: inviteeTimezone });
      setSlots(nextSlots);
      setSelectedStartUtc((current) =>
        current && nextSlots.some((slot) => slot.startUtc === current) ? current : null,
      );
      setError(null);
    } catch (caught) {
      setSlots([]);
      setError(caught instanceof Error ? caught.message : "Could not load available times.");
    } finally {
      setLoadingSlots(false);
    }
  }, [workspaceSlug, eventSlug, inviteeTimezone]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const nextSlots = await fetchAvailability(
          { workspaceSlug, eventSlug, timezone: inviteeTimezone },
          controller.signal,
        );
        setSlots(nextSlots);
        setSelectedStartUtc(null);
        setError(null);
      } catch (caught) {
        if (caught instanceof DOMException && caught.name === "AbortError") return;
        setSlots([]);
        setError(caught instanceof Error ? caught.message : "Could not load available times.");
      } finally {
        if (!controller.signal.aborted) setLoadingSlots(false);
      }
    })();
    return () => controller.abort();
  }, [inviteeTimezone, workspaceSlug, eventSlug]);

  const groupedSlots = useMemo(() => {
    const groups = new Map<string, Slot[]>();
    for (const slot of slots) {
      const [dateLabel, timeLabel] = slot.startLocal.split(" at ");
      const key = dateLabel ?? slot.startLocal;
      const existing = groups.get(key) ?? [];
      existing.push({ ...slot, startLocal: timeLabel ?? slot.startLocal });
      groups.set(key, existing);
    }
    return Array.from(groups.entries());
  }, [slots]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const normalizedPhone = normalizeToE164(whatsappNational, "+91");
    const parsed = formSchema.safeParse({
      inviteeName,
      inviteeEmail,
      inviteeTimezone,
      startUtc: selectedStartUtc,
      whatsappOptIn,
      inviteeWhatsapp: normalizedPhone,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Please check your details.");
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceSlug,
          eventSlug,
          ...parsed.data,
        }),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        if (response.status === 409) {
          setLoadingSlots(true);
          await loadSlots();
        }
        const message =
          typeof body === "object" && body !== null && "error" in body
            ? String((body as { error: unknown }).error)
            : "Could not complete the booking.";
        setError(message);
        return;
      }
      const parsedConfirmation = confirmationResponseSchema.safeParse(body);
      if (!parsedConfirmation.success) {
        setError("Unexpected booking response.");
        return;
      }
      router.push(
        `/book/${encodeURIComponent(workspaceSlug)}/${encodeURIComponent(eventSlug)}/confirmation?token=${encodeURIComponent(parsedConfirmation.data.booking.manageToken)}${embedQuery ? `&${embedQuery}` : ""}`,
      );
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid gap-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <section aria-label="Available times">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Select a date &amp; time</h2>
          <label className="text-xs" style={{ color: "var(--mf-muted)" }}>
            Timezone:{" "}
            <select
              value={inviteeTimezone}
              onChange={(event) => {
                setInviteeTimezone(event.target.value);
                setLoadingSlots(true);
                setError(null);
              }}
              className="mt-1 rounded border px-2 py-1 text-xs"
              style={{
                borderColor: "var(--mf-border)",
                background: "var(--mf-surface)",
                color: "var(--mf-text)",
              }}
            >
              {timezones.map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="mb-4 text-xs" style={{ color: "var(--mf-muted)" }}>
          Host calendar timezone: {hostTimezone} &middot; {durationMinutes} min
        </p>

        {loadingSlots ? (
          <p className="text-sm" style={{ color: "var(--mf-muted)" }}>
            Loading available times…
          </p>
        ) : groupedSlots.length === 0 ? (
          <p className="text-sm" style={{ color: "var(--mf-muted)" }}>
            No available slots right now. Please try again later or choose another timezone.
          </p>
        ) : (
          <div className="max-h-[28rem] space-y-4 overflow-y-auto pr-2">
            {groupedSlots.map(([dateLabel, daySlots]) => (
              <div key={dateLabel}>
                <h3 className="mb-2 text-sm font-medium">{dateLabel}</h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {daySlots.map((slot) => {
                    const selected = selectedStartUtc === slot.startUtc;
                    return (
                      <button
                        key={slot.startUtc}
                        type="button"
                        onClick={() => {
                          setSelectedStartUtc(slot.startUtc);
                          setError(null);
                        }}
                        aria-pressed={selected}
                        className="rounded border px-2 py-2 text-sm transition"
                        style={{
                          borderColor: selected ? "var(--mf-primary)" : "var(--mf-border)",
                          background: selected ? "var(--mf-primary)" : "var(--mf-surface)",
                          color: selected ? "var(--mf-primary-text)" : "var(--mf-text)",
                        }}
                      >
                        {slot.startLocal}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section aria-label="Your details">
        <h2 className="mb-4 font-semibold">Enter details</h2>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="mf-name" className="mb-1 block text-sm font-medium">
              Name
            </label>
            <input
              id="mf-name"
              required
              maxLength={120}
              value={inviteeName}
              onChange={(event) => setInviteeName(event.target.value)}
              className="w-full rounded border px-3 py-2 text-sm"
              style={{ borderColor: "var(--mf-border)", color: "var(--mf-text)" }}
            />
          </div>
          <div>
            <label htmlFor="mf-email" className="mb-1 block text-sm font-medium">
              Email
            </label>
            <input
              id="mf-email"
              type="email"
              required
              maxLength={254}
              value={inviteeEmail}
              onChange={(event) => setInviteeEmail(event.target.value)}
              className="w-full rounded border px-3 py-2 text-sm"
              style={{ borderColor: "var(--mf-border)", color: "var(--mf-text)" }}
            />
          </div>
          <div>
            <label htmlFor="mf-whatsapp" className="mb-1 block text-sm font-medium">
              WhatsApp number
            </label>
            <div className="flex items-center gap-2">
              <span
                className="rounded border px-3 py-2 text-sm"
                style={{ borderColor: "var(--mf-border)", color: "var(--mf-muted)" }}
                aria-label="Default country code +91"
              >
                +91
              </span>
              <input
                id="mf-whatsapp"
                type="tel"
                inputMode="tel"
                required
                placeholder="98765 43210"
                value={whatsappNational}
                onChange={(event) => setWhatsappNational(event.target.value)}
                className="w-full rounded border px-3 py-2 text-sm"
                style={{ borderColor: "var(--mf-border)", color: "var(--mf-text)" }}
              />
            </div>
            <p className="mt-1 text-xs" style={{ color: "var(--mf-muted)" }}>
              Enter a local number (defaults to +91) or start with + for another country code.
            </p>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={whatsappOptIn}
              onChange={(event) => setWhatsappOptIn(event.target.checked)}
              className="mt-1"
            />
            <span>
              I consent to receive booking confirmation and meeting reminders on WhatsApp at the
              number above. (Optional, unchecked by default.)
            </span>
          </label>
          {error ? (
            <p role="alert" className="text-sm font-medium text-red-700">
              {error}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={submitting || !selectedStartUtc || loadingSlots}
            className="mf-button w-full px-4 py-2.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? "Confirming…" : "Confirm booking"}
          </button>
        </form>
      </section>
    </div>
  );
}
