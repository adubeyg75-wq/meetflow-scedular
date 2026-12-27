import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getPrisma } from "@/lib/db";
import { formatInZone } from "@/lib/time";
import { EmbedBridge } from "@/components/EmbedBridge";
import { readEmbedContext } from "@/lib/embed/params";
import { resolveTheme, themeStyle } from "@/lib/theme/schema";

// Always read live booking data at request time (Cache Components).
export const instant = false;

const paramsSchema = z.object({
  workspaceSlug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  eventSlug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
});
const searchSchema = z.object({
  token: z.string().min(20).max(200),
});

export default async function ConfirmationPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceSlug: string; eventSlug: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const parsedParams = paramsSchema.safeParse(await params);
  const query = await searchParams;
  const embed = readEmbedContext(query);
  const parsedQuery = searchSchema.safeParse({ token: query.token });
  if (!parsedParams.success || !parsedQuery.success) notFound();

  const { workspaceSlug, eventSlug } = parsedParams.data;
  // Explicit select: zoomStartUrl is a host-only secret and is NEVER queried here.
  const booking = await getPrisma().booking.findFirst({
    where: {
      manageToken: parsedQuery.data.token,
      workspace: { slug: workspaceSlug },
      eventType: { slug: eventSlug },
    },
    select: {
      id: true,
      manageToken: true,
      inviteeName: true,
      inviteeTimezone: true,
      startUtc: true,
      endUtc: true,
      zoomJoinUrl: true,
      zoomMeetingId: true,
      whatsappOptIn: true,
      eventType: { select: { title: true, durationMinutes: true, theme: true } },
      host: { select: { name: true } },
      workspace: { select: { name: true, theme: true } },
    },
  });
  if (!booking) notFound();

  const zone = booking.inviteeTimezone;
  const theme = resolveTheme(booking.workspace.theme, booking.eventType.theme);
  return (
    <main
      className={
        embed.embed
          ? "mf-shell mf-embed p-2 sm:p-4"
          : "mf-shell flex items-center justify-center p-4 sm:p-8"
      }
      style={themeStyle(theme)}
    >
      {embed.embed ? (
        <EmbedBridge parentOrigin={embed.parentOrigin} bookedBookingId={booking.id} />
      ) : null}
      <div className="mf-card w-full max-w-xl p-6 sm:p-8 mx-auto">
        <p className="text-sm font-medium" style={{ color: "var(--mf-primary)" }}>
          Booking confirmed
        </p>
        <h1 className="mt-2 text-2xl font-semibold">You&apos;re booked, {booking.inviteeName}</h1>
        <p className="mt-2 text-sm" style={{ color: "var(--mf-muted)" }}>
          {booking.eventType.title} with {booking.host.name} &middot; {booking.workspace.name}
        </p>

        <dl className="mt-6 space-y-2 rounded border p-4 text-sm" style={{ borderColor: "var(--mf-border)" }}>
          <div className="flex justify-between gap-4">
            <dt style={{ color: "var(--mf-muted)" }}>Starts</dt>
            <dd className="font-medium">{formatInZone(booking.startUtc, "EEE, d MMM yyyy 'at' h:mm a", zone)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt style={{ color: "var(--mf-muted)" }}>Ends</dt>
            <dd className="font-medium">{formatInZone(booking.endUtc, "h:mm a", zone)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt style={{ color: "var(--mf-muted)" }}>Timezone</dt>
            <dd className="font-medium">{zone}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt style={{ color: "var(--mf-muted)" }}>Duration</dt>
            <dd className="font-medium">{booking.eventType.durationMinutes} minutes</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt style={{ color: "var(--mf-muted)" }}>WhatsApp reminders</dt>
            <dd className="font-medium">{booking.whatsappOptIn ? "Enabled" : "Not requested"}</dd>
          </div>
        </dl>

        <div className="mt-6">
          {booking.zoomJoinUrl ? (
            <a
              href={booking.zoomJoinUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mf-button inline-block px-5 py-2.5 text-sm font-medium"
            >
              Join Zoom meeting
            </a>
          ) : (
            <p className="rounded border p-3 text-sm" style={{ borderColor: "var(--mf-border)" }}>
              Your Zoom meeting link is being prepared. Please check this page again shortly or use
              the link in your confirmation email.
            </p>
          )}
        </div>

        <p className="mt-6 text-sm">
          Need to view or cancel this booking?{" "}
          <Link
            href={`/manage/${encodeURIComponent(booking.manageToken)}`}
            className="underline"
            // The manage page is never frameable, so open it in a new tab when embedded.
            target={embed.embed ? "_blank" : undefined}
            rel={embed.embed ? "noopener noreferrer" : undefined}
          >
            Manage booking
          </Link>
        </p>
      </div>
    </main>
  );
}
