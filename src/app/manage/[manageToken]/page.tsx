import { notFound } from "next/navigation";
import { z } from "zod";
import { getPrisma } from "@/lib/db";
import { formatInZone } from "@/lib/time";
import { resolveTheme, themeStyle } from "@/lib/theme/schema";

// Always read live booking data at request time (Cache Components).
export const instant = false;

const paramsSchema = z.object({
  manageToken: z.string().min(20).max(200),
});

export default async function ManageBookingPage({
  params,
}: {
  params: Promise<{ manageToken: string }>;
}) {
  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) notFound();

  // Explicit select omits zoomStartUrl (host-only secret).
  const booking = await getPrisma().booking.findUnique({
    where: { manageToken: parsed.data.manageToken },
    select: {
      id: true,
      inviteeName: true,
      inviteeEmail: true,
      inviteeTimezone: true,
      startUtc: true,
      endUtc: true,
      status: true,
      zoomJoinUrl: true,
      whatsappOptIn: true,
      eventType: { select: { title: true, durationMinutes: true, theme: true } },
      host: { select: { name: true } },
      workspace: { select: { name: true, slug: true, theme: true } },
    },
  });
  if (!booking) notFound();

  const theme = resolveTheme(booking.workspace.theme, booking.eventType.theme);
  return (
    <main
      className="mf-shell flex items-center justify-center p-4 sm:p-8"
      style={themeStyle(theme)}
    >
      <div className="mf-card w-full max-w-xl p-6 sm:p-8">
        <h1 className="text-2xl font-semibold">Manage your booking</h1>
        <p className="mt-2 text-sm" style={{ color: "var(--mf-muted)" }}>
          {booking.eventType.title} with {booking.host.name} &middot; {booking.workspace.name}
        </p>
        <p className="mt-2 text-sm">
          Status: <strong>{booking.status}</strong>
        </p>

        <dl className="mt-6 space-y-2 rounded border p-4 text-sm" style={{ borderColor: "var(--mf-border)" }}>
          <div className="flex justify-between gap-4">
            <dt style={{ color: "var(--mf-muted)" }}>Invitee</dt>
            <dd className="font-medium">{booking.inviteeName}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt style={{ color: "var(--mf-muted)" }}>Starts</dt>
            <dd className="font-medium">
              {formatInZone(
                booking.startUtc,
                "EEE, d MMM yyyy 'at' h:mm a",
                booking.inviteeTimezone,
              )}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt style={{ color: "var(--mf-muted)" }}>Ends</dt>
            <dd className="font-medium">
              {formatInZone(booking.endUtc, "h:mm a", booking.inviteeTimezone)}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt style={{ color: "var(--mf-muted)" }}>Timezone</dt>
            <dd className="font-medium">{booking.inviteeTimezone}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt style={{ color: "var(--mf-muted)" }}>WhatsApp reminders</dt>
            <dd className="font-medium">{booking.whatsappOptIn ? "Enabled" : "Not requested"}</dd>
          </div>
        </dl>

        {booking.zoomJoinUrl ? (
          <a
            href={booking.zoomJoinUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mf-button mt-6 inline-block px-5 py-2.5 text-sm font-medium"
          >
            Join Zoom meeting
          </a>
        ) : null}

        <p className="mt-6 text-xs" style={{ color: "var(--mf-muted)" }}>
          Cancellation and rescheduling actions will be available in a later phase. Keep this link
          private.
        </p>
      </div>
    </main>
  );
}
