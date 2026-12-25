"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { DeskShell, PageState } from "@/components/desk/shell";
import { PriorityBadge, RiskBars } from "@/components/desk/charts";
import { api, pct } from "@/lib/format";
import type { Client } from "@/lib/types";

export default function RiskPage() {
  const [rows, setRows] = useState<(Client & { drivers: string[] })[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [risk, setRisk] = useState("");
  const [sort, setSort] = useState("risk");

  useEffect(() => {
    api<(Client & { drivers: string[] })[]>("/api/risk").then(setRows).catch((err: Error) => setError(err.message));
  }, []);

  const visible = useMemo(() => {
    const filtered = (rows ?? []).filter((row) => !risk || row.risk_label === risk);
    return [...filtered].sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name) : Number(b.risk_score) - Number(a.risk_score)));
  }, [rows, risk, sort]);

  const distribution = ["High", "Medium", "Low"].map((label) => ({
    label,
    count: (rows ?? []).filter((row) => row.risk_label === label).length,
  }));

  return (
    <DeskShell>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-3xl">Risk Monitor</h1>
          <p className="text-[#6d6256]">Scores come from the desk risk model using concentration, drawdown, tickets, and note flags.</p>
        </div>
        <div className="flex gap-2">
          <select className="h-8 rounded-lg border border-[#e4d8c8] bg-white px-2 text-sm" value={risk} onChange={(e) => setRisk(e.target.value)}>
            <option value="">All risk</option>
            <option>High</option>
            <option>Medium</option>
            <option>Low</option>
          </select>
          <select className="h-8 rounded-lg border border-[#e4d8c8] bg-white px-2 text-sm" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="risk">Sort by score</option>
            <option value="name">Sort by name</option>
          </select>
        </div>
      </div>
      <PageState loading={!rows && !error} error={error} empty={visible.length === 0}>
        <section className="desk-card mb-4 p-5">
          <h2 className="font-heading text-xl">Risk distribution</h2>
          <RiskBars data={distribution} />
        </section>
        <div className="grid gap-3 md:grid-cols-2">
          {visible.map((client) => (
            <Link key={client.id} href={`/clients/${client.id}`} className="desk-card p-4">
              <div className="flex items-center justify-between">
                <div className="font-medium">{client.name}</div>
                <PriorityBadge value={client.risk_label} />
              </div>
              <div className="mt-2 font-heading text-2xl">{Number(client.risk_score).toFixed(2)}</div>
              <p className="text-sm text-[#6d6256]">Concentration {pct(Number(client.concentration))} · Drawdown {pct(Number(client.drawdown), 1)}</p>
              {Number(client.concentration) >= 0.55 && <p className="mt-1 text-xs text-[#8c3b24]">Concentration alert</p>}
              {Number(client.drawdown) >= 0.08 && <p className="mt-1 text-xs text-[#8c3b24]">Drawdown indicator elevated</p>}
              <p className="mt-2 text-xs text-[#6d6256]">{client.drivers?.join(" · ") || "No elevated drivers"}</p>
            </Link>
          ))}
        </div>
      </PageState>
    </DeskShell>
  );
}
