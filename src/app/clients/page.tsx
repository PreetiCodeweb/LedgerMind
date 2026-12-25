"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { DeskShell, PageState } from "@/components/desk/shell";
import { PriorityBadge } from "@/components/desk/charts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/format";
import type { Client } from "@/lib/types";
import { toast } from "sonner";

export default function ClientsPage() {
  return (
    <Suspense fallback={<DeskShell><div className="desk-card p-8 text-sm">Loading clients…</div></DeskShell>}>
      <ClientsDesk />
    </Suspense>
  );
}

function ClientsDesk() {
  const params = useSearchParams();
  const initial = params.get("q") ?? "";
  const [clients, setClients] = useState<Client[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState(initial);
  const [risk, setRisk] = useState("");
  const [sort, setSort] = useState("risk");

  async function load(search = q, riskFilter = risk, sortBy = sort) {
    try {
      const query = new URLSearchParams();
      if (search) query.set("q", search);
      if (riskFilter) query.set("risk", riskFilter);
      if (sortBy) query.set("sort", sortBy);
      setClients(await api<Client[]>(`/api/clients?${query.toString()}`));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load clients");
    }
  }

  useEffect(() => {
    let cancelled = false;
    const query = initial ? `?q=${encodeURIComponent(initial)}&sort=risk` : "?sort=risk";
    api<Client[]>(`/api/clients${query}`)
      .then((rows) => {
        if (!cancelled) setClients(rows);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [initial]);

  return (
    <DeskShell>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-3xl">Clients</h1>
          <p className="text-[#6d6256]">Profiles, tiers, and risk flags across the book.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search clients" className="w-48 bg-white" />
          <select className="h-8 rounded-lg border border-[#e4d8c8] bg-white px-2 text-sm" value={risk} onChange={(e) => { setRisk(e.target.value); load(q, e.target.value, sort); }}>
            <option value="">All risk</option>
            <option>High</option>
            <option>Medium</option>
            <option>Low</option>
          </select>
          <select className="h-8 rounded-lg border border-[#e4d8c8] bg-white px-2 text-sm" value={sort} onChange={(e) => { setSort(e.target.value); load(q, risk, e.target.value); }}>
            <option value="risk">Sort by risk</option>
            <option value="name">Sort by name</option>
            <option value="city">Sort by city</option>
          </select>
          <Button variant="outline" onClick={() => load()}>Search</Button>
          <NewClient onSaved={() => load()} />
        </div>
      </div>
      <PageState loading={!clients && !error} error={error} empty={clients?.length === 0}>
        <div className="desk-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-[#6d6256]">
              <tr>
                <th className="p-3">Client</th>
                <th className="p-3">Tier</th>
                <th className="p-3">City</th>
                <th className="p-3">Risk</th>
              </tr>
            </thead>
            <tbody>
              {clients?.map((client) => (
                <tr key={client.id} className="border-t border-[#efe6d8]">
                  <td className="p-3">
                    <Link href={`/clients/${client.id}`} className="font-medium hover:underline">{client.name}</Link>
                    <div className="text-xs text-[#6d6256]">{client.id} · {client.email}</div>
                  </td>
                  <td className="p-3">{client.tier}</td>
                  <td className="p-3">{client.city}</td>
                  <td className="p-3"><PriorityBadge value={client.risk_label} /> {Number(client.risk_score).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </PageState>
    </DeskShell>
  );
}

function NewClient({ onSaved }: { onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className="inline-flex h-8 items-center rounded-lg bg-[#c46a45] px-3 text-sm text-white">
        Add client
      </DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>New client</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div><Label>Email</Label><Input value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          <Button
            disabled={busy}
            onClick={async () => {
              if (!name.trim() || !email.trim()) {
                toast.error("Name and email are required.");
                return;
              }
              setBusy(true);
              try {
                await api("/api/clients", { method: "POST", body: JSON.stringify({ name, email, tier: "Standard" }) });
                toast.success("Client created");
                setName("");
                setEmail("");
                setOpen(false);
                onSaved();
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Could not create client");
              } finally {
                setBusy(false);
              }
            }}
          >
            Save
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
