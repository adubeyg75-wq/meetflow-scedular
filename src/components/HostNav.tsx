"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

const LINKS = [
  { href: "/host/theme", label: "Theme" },
  { href: "/host/knowledge", label: "Chatbot knowledge" },
];

export function HostNav({ workspaceName }: { workspaceName: string }) {
  const pathname = usePathname();
  const router = useRouter();

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    router.push("/host/login");
    router.refresh();
  }

  return (
    <nav className="mb-6 flex flex-wrap items-center gap-4 border-b pb-3 text-sm" style={{ borderColor: "var(--mf-border)" }}>
      <span className="font-semibold">{workspaceName}</span>
      {LINKS.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          className={pathname === link.href ? "font-medium underline" : ""}
          style={{ color: pathname === link.href ? "var(--mf-primary)" : "var(--mf-text)" }}
        >
          {link.label}
        </Link>
      ))}
      <button type="button" onClick={logout} className="ml-auto underline" style={{ color: "var(--mf-muted)" }}>
        Sign out
      </button>
    </nav>
  );
}
