"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  Bell,
  BookOpen,
  Briefcase,
  FileText,
  LayoutDashboard,
  Menu,
  MessageSquare,
  Search,
  Shield,
  Ticket,
  Users,
} from "lucide-react";
import { LedgerLogo } from "@/components/desk/logo";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { api } from "@/lib/format";
import type { Role } from "@/lib/types";

const NAV = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/clients", label: "Clients", icon: Users },
  { href: "/portfolios", label: "Portfolios", icon: Briefcase },
  { href: "/notes", label: "Research Notes", icon: BookOpen },
  { href: "/tickets", label: "Support Tickets", icon: Ticket },
  { href: "/risk", label: "Risk Monitor", icon: Shield },
  { href: "/assistant", label: "AI Assistant", icon: MessageSquare },
  { href: "/audit", label: "Audit Logs", icon: FileText },
];

type SessionPayload = {
  user: { name: string; role: Role };
  stores: { postgres: string; mongodb: string; redis: string; sampleData: boolean };
};

export function DeskShell({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#f4efe6] p-8 text-sm text-[#6d6256]">Loading the desk…</div>}>
      <DeskShellInner>{children}</DeskShellInner>
    </Suspense>
  );
}

function DeskShellInner({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [session, setSession] = useState<SessionPayload | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const mounted = useSyncExternalStore(() => () => undefined, () => true, () => false);
  const [alerts, setAlerts] = useState<{ id: string; title: string; client_name: string }[]>([]);

  useEffect(() => {
    api<SessionPayload>("/api/session").then(setSession).catch(() => undefined);
    api<{ id: string; title: string; client_name: string; priority: string; status: string }[]>("/api/tickets?priority=High")
      .then((rows) => setAlerts(rows.filter((row) => row.status === "Open").slice(0, 6)))
      .catch(() => undefined);
  }, [pathname]);

  const nav = useMemo(() => {
    if (session?.user.role === "analyst") return NAV.filter((item) => item.href !== "/audit");
    return NAV;
  }, [session]);

  async function switchRole(role: Role) {
    await api("/api/session", { method: "POST", body: JSON.stringify({ role, name: session?.user.name ?? "Alex Morgan" }) });
    const next = await api<SessionPayload>("/api/session");
    setSession(next);
    router.refresh();
  }

  function submitSearch(event: React.FormEvent) {
    event.preventDefault();
    const next = query.trim();
    if (!next) return;
    const looksLikeQuestion = /[?]$/.test(next) || /^(am i|what|who|why|how|draft|explain|is |can |should )/i.test(next);
    router.push(looksLikeQuestion ? `/assistant?q=${encodeURIComponent(next)}` : `/search?q=${encodeURIComponent(next)}`);
  }

  const sidebar = (
    <div className="flex h-full flex-col bg-[#16352f] px-4 py-5 text-[#f4efe6]">
      <LedgerLogo />
      <nav className="mt-8 flex flex-1 flex-col gap-1">
        {nav.map((item) => {
          const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setOpen(false)}
              className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm ${
                active ? "bg-[#c46a45] text-white" : "text-[#d7e4de] hover:bg-[#214840]"
              }`}
            >
              <Icon className="size-4" />
              {item.label}
            </Link>
          );
        })}
      </nav>
      <div className="space-y-1 text-[11px] text-[#c9d7d1]">
        <StatusLine label="PostgreSQL" value={session?.stores.postgres ?? "…"} />
        <StatusLine label="MongoDB" value={session?.stores.mongodb ?? "…"} />
        <StatusLine label="Redis" value={session?.stores.redis ?? "…"} />
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f4efe6] lg:grid lg:grid-cols-[240px_1fr]">
      <aside className="hidden lg:block">{sidebar}</aside>
      <div className="flex min-h-screen flex-col">
        <header className="flex items-center gap-3 border-b border-[#e4d8c6] bg-[#f7f2ea]/90 px-4 py-3 backdrop-blur">
          {mounted ? (
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetTrigger
                className="inline-flex size-8 items-center justify-center rounded-lg border border-[#e4d8c6] bg-white lg:hidden"
                aria-label="Open navigation"
              >
                <Menu className="size-4" />
              </SheetTrigger>
              <SheetContent side="left" className="w-64 border-0 bg-[#16352f] p-0 text-[#f4efe6] [&_button]:text-[#f4efe6]">
                {sidebar}
              </SheetContent>
            </Sheet>
          ) : (
            <button
              type="button"
              className="inline-flex size-8 items-center justify-center rounded-lg border border-[#e4d8c6] bg-white lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="size-4" />
            </button>
          )}
          <form onSubmit={submitSearch} className="relative flex-1">
            <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-[#8a7d6d]" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search clients, portfolios, or ask a question..."
              className="h-10 rounded-full border-[#e4d8c6] bg-white pl-9"
            />
            <button type="submit" className="sr-only">Search</button>
          </form>
          <DropdownMenu>
            <DropdownMenuTrigger className="inline-flex size-8 items-center justify-center rounded-lg hover:bg-[#efe6d8]" aria-label="Notifications">
              <Bell className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72">
              {alerts.length === 0 ? (
                <DropdownMenuItem disabled>No high-priority tickets</DropdownMenuItem>
              ) : (
                alerts.map((ticket) => (
                  <DropdownMenuItem key={ticket.id} onClick={() => router.push("/tickets")}>
                    {ticket.title} · {ticket.client_name}
                  </DropdownMenuItem>
                ))
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger className="flex items-center gap-2 rounded-full bg-white px-2 py-1 text-sm">
              <span className="flex size-8 items-center justify-center rounded-full bg-[#16352f] text-xs text-white">
                {(session?.user.name ?? "A").slice(0, 1)}
              </span>
              <span className="hidden sm:inline">
                {session?.user.name ?? "Alex"} · {session?.user.role ?? "analyst"}
              </span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => switchRole("analyst")}>Analyst</DropdownMenuItem>
              <DropdownMenuItem onClick={() => switchRole("lead")}>Ops lead</DropdownMenuItem>
              <DropdownMenuItem onClick={() => switchRole("admin")}>Admin</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>
        {session?.stores.sampleData && (
          <div className="border-b border-[#e4d8c6] bg-[#efe6d8] px-4 py-2 text-xs text-[#6d6256]">
            Sample desk data for the research operations workspace.
          </div>
        )}
        <main className="flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}

function StatusLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className={`size-1.5 rounded-full ${value === "Connected" ? "bg-emerald-400" : "bg-amber-300"}`} />
      {label} · {value}
    </div>
  );
}

export function PageState({
  loading,
  error,
  empty,
  children,
}: {
  loading: boolean;
  error: string | null;
  empty?: boolean;
  children: React.ReactNode;
}) {
  if (loading) {
    return <div className="desk-card p-8 text-sm text-[#6d6256]">Loading the desk…</div>;
  }
  if (error) {
    return <div className="desk-card p-8 text-sm text-[#b42318]">{error}</div>;
  }
  if (empty) {
    return <div className="desk-card p-8 text-sm text-[#6d6256]">Nothing to show yet.</div>;
  }
  return <>{children}</>;
}
