"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { DeskShell, PageState } from "@/components/desk/shell";
import { Donut, PriorityBadge, Spark } from "@/components/desk/charts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, inr, pct } from "@/lib/format";
import type { Client, Holding, Portfolio, Ticket } from "@/lib/types";
import { toast } from "sonner";

type Detail = {
  client: Client;
  book: { portfolio: Portfolio; holdings: Holding[] } | null;
  notes: { id: string; title: string; body: string }[];
  tickets: Ticket[];
};

export default function ClientDetailPage() {
  return (
    <Suspense fallback={<DeskShell><div className="desk-card p-8 text-sm">Loading client…</div></DeskShell>}>
      <ClientDetail />
    </Suspense>
  );
}

function ClientDetail() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [city, setCity] = useState("");

  async function load() {
    const next = await api<Detail>(`/api/clients/${params.id}`);
    setData(next);
    setName(next.client.name);
    setEmail(next.client.email);
    setCity(next.client.city ?? "");
  }

  useEffect(() => {
    let cancelled = false;
    api<Detail>(`/api/clients/${params.id}`)
      .then((next) => {
        if (cancelled) return;
        setData(next);
        setName(next.client.name);
        setEmail(next.client.email);
        setCity(next.client.city ?? "");
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [params.id]);

  const client = data?.client;
  const holdings = data?.book?.holdings ?? [];
  const sectors = Object.entries(
    holdings.reduce<Record<string, number>>((acc, row) => {
      acc[row.sector] = (acc[row.sector] ?? 0) + Number(row.value);
      return acc;
    }, {}),
  ).map(([label, value]) => ({ name: label, value }));

  return (
    <DeskShell>
      <PageState loading={!data && !error} error={error}>
        {client && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex size-12 items-center justify-center rounded-full bg-[#c46a45] text-white">
                  {client.name.split(" ").map((part) => part[0]).join("").slice(0, 2)}
                </div>
                <div>
                  <h1 className="font-heading text-3xl">{client.name}</h1>
                  <p className="text-sm text-[#6d6256]">Client ID: {client.id} · {client.email}</p>
                  <div className="mt-2 flex gap-2">
                    <span className="rounded-full bg-[#d7eadc] px-2 py-0.5 text-xs">{client.tier} Client</span>
                    <PriorityBadge value={client.risk_label} />
                  </div>
                </div>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setEditing((value) => !value)}>{editing ? "Cancel" : "Edit"}</Button>
                <Button
                  variant="outline"
                  onClick={async () => {
                    if (!window.confirm(`Delete ${client.name}? This removes the client, portfolio, tickets, and notes.`)) return;
                    try {
                      await api(`/api/clients/${client.id}`, { method: "DELETE" });
                      toast.success("Client deleted");
                      router.push("/clients");
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : "Could not delete client");
                    }
                  }}
                >
                  Delete
                </Button>
              </div>
            </div>
            {editing && (
              <section className="desk-card grid gap-3 p-4 md:grid-cols-3">
                <div><Label>Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} /></div>
                <div><Label>Email</Label><Input value={email} onChange={(e) => setEmail(e.target.value)} /></div>
                <div><Label>City</Label><Input value={city} onChange={(e) => setCity(e.target.value)} /></div>
                <Button
                  onClick={async () => {
                    try {
                      await api(`/api/clients/${client.id}`, { method: "PATCH", body: JSON.stringify({ name, email, city }) });
                      toast.success("Client updated");
                      setEditing(false);
                      await load();
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : "Could not update client");
                    }
                  }}
                >
                  Save changes
                </Button>
              </section>
            )}
            <div className="grid gap-4 xl:grid-cols-3">
              <section className="desk-card p-5">
                <h2 className="font-heading text-xl">Portfolio Overview</h2>
                <div className="mt-2 font-heading text-3xl">{inr(Number(data.book?.portfolio.value ?? 0))}</div>
                <div className="text-sm text-emerald-700">{pct(Number(data.book?.portfolio.quarter_return ?? 0), 1)} in last quarter</div>
                <Spark up={Number(data.book?.portfolio.quarter_return ?? 0) >= 0} />
                <p className="mt-2 text-xs text-[#6d6256]">Illustrative book value, not a live market quote.</p>
              </section>
              <section className="desk-card overflow-x-auto p-5 xl:col-span-1">
                <h2 className="mb-3 font-heading text-xl">Holdings</h2>
                <table className="w-full text-sm">
                  <thead className="text-left text-[#6d6256]"><tr><th>Asset</th><th>Value</th><th>Allocation</th></tr></thead>
                  <tbody>
                    {holdings.map((row) => (
                      <tr key={row.id} className="border-t border-[#efe6d8]">
                        <td className="py-2">{row.asset}</td>
                        <td>{inr(Number(row.value))}</td>
                        <td>{pct(Number(row.allocation))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
              <section className="desk-card p-5">
                <h2 className="font-heading text-xl">Sector Exposure</h2>
                <Donut data={sectors} />
                <div className="mt-2 space-y-1 text-sm">
                  {sectors.map((row) => (
                    <div key={row.name} className="flex justify-between"><span>{row.name}</span><span>{inr(row.value)}</span></div>
                  ))}
                </div>
              </section>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <section className="desk-card p-5">
                <div className="flex items-center justify-between">
                  <h2 className="font-heading text-xl">Portfolio Concentration</h2>
                  <PriorityBadge value={Number(client.concentration) >= 0.55 ? "High" : "Low"} />
                </div>
                <div className="mt-4 h-2 rounded-full bg-[#efe6d8]">
                  <div className="h-2 rounded-full bg-[#c46a45]" style={{ width: pct(Number(client.concentration)) }} />
                </div>
                <p className="mt-2 text-sm text-[#6d6256]">{pct(Number(client.concentration))} concentration in the largest sleeve.</p>
              </section>
              <section className="desk-card p-5">
                <h2 className="font-heading text-xl">Risk Assessment</h2>
                <div className="mt-2 font-heading text-3xl">{Number(client.risk_score).toFixed(2)} / 1.00</div>
                <PriorityBadge value={`${client.risk_label} Risk`} />
                <p className="mt-2 text-sm text-[#6d6256]">Scored from concentration, drawdown, ticket volume, and note flags.</p>
              </section>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <section className="desk-card p-5">
                <h2 className="font-heading text-xl">Open tickets</h2>
                <div className="mt-3 space-y-2 text-sm">
                  {(data.tickets ?? []).length === 0 && <p className="text-[#6d6256]">No tickets on file.</p>}
                  {(data.tickets ?? []).map((ticket) => (
                    <div key={ticket.id} className="rounded-xl bg-[#f7f2ea] p-3">
                      <div className="font-medium">{ticket.title}</div>
                      <div className="text-xs text-[#6d6256]">{ticket.id} · {ticket.status} · {ticket.priority}</div>
                    </div>
                  ))}
                </div>
              </section>
              <section className="desk-card p-5">
                <h2 className="font-heading text-xl">Research notes</h2>
                <div className="mt-3 space-y-2 text-sm">
                  {(data.notes ?? []).length === 0 && <p className="text-[#6d6256]">No notes on file.</p>}
                  {(data.notes ?? []).map((note) => (
                    <div key={note.id} className="rounded-xl bg-[#f7f2ea] p-3">
                      <div className="font-medium">{note.title}</div>
                      <p className="mt-1 text-[#6d6256]">{note.body}</p>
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
