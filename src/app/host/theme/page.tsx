import { redirect } from "next/navigation";
import { getHostSession } from "@/lib/auth";
import { getPrisma } from "@/lib/db";
import { DEFAULT_APP_BASE_URL } from "@/lib/env";
import { DEFAULT_THEME, parseStoredTheme, resolveTheme } from "@/lib/theme/schema";
import { HostNav } from "@/components/HostNav";
import { ThemeEditor } from "./ThemeEditor";

// Reads the signed-in host and live theme data at request time (Cache Components).
export const instant = false;

export default async function HostThemePage() {
  const session = await getHostSession();
  if (!session) redirect("/host/login");

  const prisma = getPrisma();
  const [workspace, eventTypes] = await Promise.all([
    prisma.workspace.findUnique({
      where: { id: session.workspace.id },
      select: { name: true, slug: true, theme: true },
    }),
    prisma.eventType.findMany({
      where: { workspaceId: session.workspace.id },
      select: { id: true, title: true, slug: true, theme: true, ownerId: true },
      orderBy: { title: "asc" },
    }),
  ]);
  if (!workspace) redirect("/host/login");

  const workspaceTheme = resolveTheme(workspace.theme);
  const isOwner = session.user.role === "OWNER";

  return (
    <main className="mf-shell p-4 sm:p-8">
      <div className="mx-auto max-w-5xl">
        <HostNav workspaceName={workspace.name} />
        <h1 className="text-2xl font-semibold">Booking page theme</h1>
        <p className="mt-1 text-sm" style={{ color: "var(--mf-muted)" }}>
          {workspace.name} &middot; changes apply to your booking pages and embedded widgets.
        </p>
        <ThemeEditor
          canEditWorkspace={isOwner}
          appBaseUrl={DEFAULT_APP_BASE_URL.replace(/\/$/, "")}
          workspaceSlug={workspace.slug}
          workspaceTheme={workspaceTheme}
          defaultTheme={DEFAULT_THEME}
          events={eventTypes
            .filter((event) => isOwner || event.ownerId === session.user.id)
            .map((event) => {
              const override = parseStoredTheme(event.theme);
              return {
                id: event.id,
                title: event.title,
                slug: event.slug,
                hasOverride: Object.keys(override).length > 0,
                theme: resolveTheme(workspace.theme, event.theme),
              };
            })}
        />
      </div>
    </main>
  );
}
