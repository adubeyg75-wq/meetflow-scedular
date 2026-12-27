import { notFound } from "next/navigation";
import { z } from "zod";
import { getPrisma } from "@/lib/db";
import { DEFAULT_TIMEZONE } from "@/lib/env";
import { EmbedBridge } from "@/components/EmbedBridge";
import { readEmbedContext } from "@/lib/embed/params";
import { resolveTheme, themeStyle } from "@/lib/theme/schema";
import { BookingForm } from "./BookingForm";

// Always read live workspace/event data at request time (Cache Components).
export const instant = false;

const paramsSchema = z.object({
  workspaceSlug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  eventSlug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
});

export default async function BookEventPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceSlug: string; eventSlug: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const parsed = paramsSchema.safeParse(await params);
  const embed = readEmbedContext(await searchParams);
  if (!parsed.success) notFound();

  const { workspaceSlug, eventSlug } = parsed.data;
  const prisma = getPrisma();
  const workspace = await prisma.workspace.findUnique({
    where: { slug: workspaceSlug },
    select: { id: true, name: true, timezone: true, theme: true },
  });
  if (!workspace) notFound();

  const eventType = await prisma.eventType.findFirst({
    where: { workspaceId: workspace.id, slug: eventSlug, isActive: true },
    select: {
      id: true,
      title: true,
      description: true,
      durationMinutes: true,
      theme: true,
      owner: { select: { name: true } },
    },
  });
  if (!eventType) notFound();

  const theme = resolveTheme(workspace.theme, eventType.theme);
  return (
    <main
      className={
        embed.embed
          ? "mf-shell mf-embed p-2 sm:p-4"
          : "mf-shell flex items-center justify-center p-4 sm:p-8"
      }
      style={themeStyle(theme)}
    >
      {embed.embed ? <EmbedBridge parentOrigin={embed.parentOrigin} /> : null}
      <div className="mf-card w-full max-w-4xl p-6 sm:p-8 mx-auto">
        <header className="mb-6 border-b pb-4" style={{ borderColor: "var(--mf-border)" }}>
          <p className="text-sm" style={{ color: "var(--mf-muted)" }}>
            {workspace.name}
          </p>
          <h1 className="mt-1 text-2xl font-semibold">{eventType.title}</h1>
          <p className="mt-1 text-sm" style={{ color: "var(--mf-muted)" }}>
            with {eventType.owner.name} &middot; {eventType.durationMinutes} minutes
          </p>
          {eventType.description ? (
            <p className="mt-3 text-sm leading-relaxed">{eventType.description}</p>
          ) : null}
        </header>
        <BookingForm
          workspaceSlug={workspaceSlug}
          eventSlug={eventSlug}
          durationMinutes={eventType.durationMinutes}
          defaultTimezone={DEFAULT_TIMEZONE}
          hostTimezone={workspace.timezone}
          embedQuery={embed.query}
        />
      </div>
    </main>
  );
}
