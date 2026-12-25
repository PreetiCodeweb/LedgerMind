"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { DeskShell, PageState } from "@/components/desk/shell";
import { Donut, PriorityBadge, RiskBars } from "@/components/desk/charts";
import { Button } from "@/components/ui/button";
import { api, compactInr, pct, relativeTime } from "@/lib/format";

type Overview = {
  kpis: { clients: number; portfolios: number; openTickets: number; highRisk: number };
  sectors: { sector: string; value: number; share: number }[];
  riskDistribution: { label: string; count: number }[];
  activity: { id: string; actor: string; action: string; entity: string; entity_id: string; detail: string; created_at: string }[];
  queue: { id: string; title: string; client_name: string; priority: string; created_at: string }[];
};

export default function OverviewPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const greeting = useSyncExternalStore(
    () => () => undefined,
    () => {
      const hour = new Date().getHours();
      return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
    },
    () => "Hello",
  );
  const [analyst, setAnalyst] = useState("Alex");

  useEffect(() => {
    api<Overview>("/api/overview").then(setData).catch((err: Error) => setError(err.message));
    api<{ user: { name: string } }>("/api/session")
      .then((session) => setAnalyst(session.user.name.split(" ")[0] || "Alex"))
      .catch(() => undefined);
  }, []);

  const total = data?.sectors.reduce((sum, row) => sum + row.value, 0) ?? 0;

  return (
    <DeskShell>
      <PageState loading={!data && !error} error={error}>
        {data && (
          <div className="space-y-5">
            <div>
              <h1 className="font-heading text-3xl">{greeting}, {analyst}!</h1>
              <p className="mt-1 text-[#6d6256]">Here&apos;s your financial operations overview.</p>
            </div>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              <Kpi label="Active Clients" value={data.kpis.clients} />
              <Kpi label="Portfolios Managed" value={data.kpis.portfolios} />
              <Kpi label="Open Tickets" value={data.kpis.openTickets} />
              <Kpi label="High-Risk Clients" value={data.kpis.highRisk} />
            </div>
            <div className="grid gap-4 xl:grid-cols-[1.1fr_1.2fr_0.8fr]">
              <section className="desk-card p-5">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="font-heading text-xl">Portfolio Sector Allocation</h2>
                  <span className="rounded-full bg-[#efe6d8] px-3 py-1 text-xs">All Clients</span>
                </div>
                <Donut
                  data={data.sectors.map((row) => ({ name: row.sector, value: row.value }))}
                  center={compactInr(total)}
                />
                <div className="mt-2 space-y-2 text-sm">
                  {data.sectors.filter((row) => Math.round(row.share * 100) > 0).map((row) => (
                    <div key={row.sector} className="flex items-center justify-between">
                      <span>{row.sector}</span>
                      <span>{pct(row.share)}</span>
                    </div>
                  ))}
                </div>
                <p className="mt-3 text-xs text-[#6d6256]">Illustrative book values from holdings, not live market prices.</p>
              </section>
              <section className="desk-card p-5">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="font-heading text-xl">Priority Queue</h2>
                  <Link href="/tickets" className="text-sm text-[#c46a45]">View All →</Link>
                </div>
                <div className="space-y-3">
                  {data.queue.length === 0 && <p className="text-sm text-[#6d6256]">No open tickets.</p>}
                  {data.queue.map((ticket) => (
                    <div key={ticket.id} className="flex items-start justify-between gap-3 rounded-xl bg-[#f7f2ea] p-3">
                      <div>
                        <div className="font-medium">{ticket.title}</div>
                        <div className="text-xs text-[#6d6256]">
                          {ticket.client_name} · Ticket #{ticket.id.replace("TCK-", "")}
                        </div>
                      </div>
                      <div className="text-right">
                        <PriorityBadge value={ticket.priority} />
                        <div className="mt-1 text-[11px] text-[#6d6256]">{relativeTime(ticket.created_at)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
              <section className="overflow-hidden rounded-[1.1rem] bg-[#16352f] p-5 text-[#f4efe6]">
                <p className="text-xs tracking-[0.2em] text-[#d7b48a]">RESEARCH</p>
                <h2 className="mt-3 font-heading text-3xl leading-tight">Smarter. Invest Confidently.</h2>
                <p className="mt-3 text-sm text-[#d7e4de]">Your AI-powered financial research partner.</p>
                <Link href="/assistant">
                  <Button className="mt-6 bg-[#c46a45] text-white hover:bg-[#b15d3b]">Ask AI Assistant →</Button>
                </Link>
              </section>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <section className="desk-card p-5">
                <h2 className="font-heading text-xl">Risk Distribution</h2>
                <RiskBars data={data.riskDistribution ?? []} />
              </section>
              <section className="desk-card p-5">
                <h2 className="font-heading text-xl">Recent Activity</h2>
                <div className="mt-3 space-y-2 text-sm">
                  {(data.activity ?? []).length === 0 && <p className="text-[#6d6256]">No desk activity recorded yet.</p>}
                  {(data.activity ?? []).map((row) => (
                    <div key={row.id} className="rounded-xl bg-[#f7f2ea] p-3">
                      <div className="font-medium">{row.action} {row.entity} {row.entity_id}</div>
                      <div className="text-xs text-[#6d6256]">{row.actor} · {relativeTime(row.created_at)}</div>
                      <p className="mt-1 text-[#6d6256]">{row.detail}</p>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </div>
        )}
      </PageState>
    </DeskShell>
  );
}

function Kpi({ label, value }: { label: string; value: number }) {
  return (
    <div className="desk-card flex items-center justify-between p-4">
      <div>
        <div className="text-sm text-[#6d6256]">{label}</div>
        <div className="mt-1 font-heading text-3xl">{value}</div>
        <div className="text-xs text-[#6d6256]">Live from the desk records</div>
      </div>
    </div>
  );
}
