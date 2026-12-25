"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { DeskShell, PageState } from "@/components/desk/shell";
import { api } from "@/lib/format";

type SearchPayload = {
  clients: { id: string; name: string; email: string }[];
  portfolios: { id: string; name: string; client_name?: string }[];
  notes: { id: string; title: string }[];
  tickets: { id: string; title: string; client_name?: string }[];
};

export default function SearchPage() {
  return (
    <Suspense fallback={<DeskShell><div className="desk-card p-8 text-sm">Searching…</div></DeskShell>}>
      <SearchResults />
    </Suspense>
  );
}

function SearchResults() {
  const params = useSearchParams();
  const q = params.get("q") ?? "";
  const [data, setData] = useState<SearchPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api<SearchPayload>(`/api/search?q=${encodeURIComponent(q)}`)
      .then((payload) => {
        if (!cancelled) {
          setData(payload);
          setError(null);
        }
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [q]);

  const empty = Boolean(data && data.clients.length + data.portfolios.length + data.notes.length + data.tickets.length === 0);

  return (
    <DeskShell>
      <h1 className="font-heading text-3xl">Search</h1>
      <p className="mb-4 text-[#6d6256]">{q ? `Results for “${q}”` : "Enter a client, portfolio, note, or ticket."}</p>
      <PageState loading={!data && !error} error={error} empty={empty}>
        {data && (
          <div className="grid gap-4 md:grid-cols-2">
            <ResultCard title="Clients" empty="No matching clients.">
              {data.clients.map((client) => (
                <Link key={client.id} href={`/clients/${client.id}`} className="block rounded-lg px-2 py-1.5 hover:bg-[#f7f2ea]">
                  <div className="font-medium">{client.name}</div>
                  <div className="text-xs text-[#6d6256]">{client.id} · {client.email}</div>
                </Link>
              ))}
            </ResultCard>
            <ResultCard title="Portfolios" empty="No matching portfolios.">
              {data.portfolios.map((portfolio) => (
                <Link key={portfolio.id} href={`/portfolios/${portfolio.id}`} className="block rounded-lg px-2 py-1.5 hover:bg-[#f7f2ea]">
                  <div className="font-medium">{portfolio.name}</div>
                  <div className="text-xs text-[#6d6256]">{portfolio.id} · {portfolio.client_name}</div>
                </Link>
              ))}
            </ResultCard>
            <ResultCard title="Notes" empty="No matching notes.">
              {data.notes.map((note) => (
                <Link key={note.id} href="/notes" className="block rounded-lg px-2 py-1.5 hover:bg-[#f7f2ea]">
                  <div className="font-medium">{note.title}</div>
                  <div className="text-xs text-[#6d6256]">{note.id}</div>
                </Link>
              ))}
            </ResultCard>
            <ResultCard title="Tickets" empty="No matching tickets.">
              {data.tickets.map((ticket) => (
                <Link key={ticket.id} href="/tickets" className="block rounded-lg px-2 py-1.5 hover:bg-[#f7f2ea]">
                  <div className="font-medium">{ticket.title}</div>
                  <div className="text-xs text-[#6d6256]">{ticket.id} · {ticket.client_name}</div>
                </Link>
              ))}
            </ResultCard>
          </div>
        )}
      </PageState>
    </DeskShell>
  );
}

function ResultCard({ title, empty, children }: { title: string; empty: string; children: React.ReactNode }) {
  const items = Array.isArray(children) ? children : [children];
  const hasItems = items.filter(Boolean).length > 0;
  return (
    <section className="desk-card p-4">
      <h2 className="mb-2 font-heading text-xl">{title}</h2>
      {hasItems ? <div className="space-y-1">{children}</div> : <p className="text-sm text-[#6d6256]">{empty}</p>}
    </section>
  );
}
