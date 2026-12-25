"use client";

import { useEffect, useState } from "react";
import { DeskShell, PageState } from "@/components/desk/shell";
import { PriorityBadge } from "@/components/desk/charts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, relativeTime } from "@/lib/format";
import type { Ticket, TicketEvent } from "@/lib/types";
import { toast } from "sonner";

export default function TicketsPage() {
  const [tickets, setTickets] = useState<(Ticket & { client_name: string })[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [priority, setPriority] = useState("");
  const [query, setQuery] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [clientId, setClientId] = useState("CLT-00124");
  const [history, setHistory] = useState<{ ticket: Ticket; events: TicketEvent[] } | null>(null);

  async function load(filter = priority, search = query) {
    try {
      const params = new URLSearchParams();
      if (filter) params.set("priority", filter);
      if (search) params.set("q", search);
      setTickets(await api(`/api/tickets?${params.toString()}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load tickets");
    }
  }

  useEffect(() => {
    let cancelled = false;
    api<(Ticket & { client_name: string })[]>("/api/tickets")
      .then((rows) => {
        if (!cancelled) setTickets(rows);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <DeskShell>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-3xl">Support Tickets</h1>
          <p className="text-[#6d6256]">Queue ranked by the ticket priority classifier.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search tickets" className="w-48 bg-white" />
          <Button variant="outline" onClick={() => load()}>Search</Button>
          {["", "High", "Medium", "Low"].map((value) => (
            <Button key={value || "all"} variant={priority === value ? "default" : "outline"} onClick={() => { setPriority(value); load(value); }}>
              {value || "All"}
            </Button>
          ))}
        </div>
      </div>
      <div className="mb-4 desk-card space-y-2 p-4">
        <Input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="Client ID" />
        <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ticket title" />
        <Textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="What does the client need?" />
        <Button
          onClick={async () => {
            if (!clientId.trim() || !title.trim()) {
              toast.error("Client ID and title are required.");
              return;
            }
            try {
              const created = await api<{ id: string; priority: string }>("/api/tickets", { method: "POST", body: JSON.stringify({ clientId, title, body, category: "Operations" }) });
              toast.success(`Ticket ${created.id} opened as ${created.priority}`);
              setTitle("");
              setBody("");
              setPriority("");
              load("");
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Could not open ticket");
            }
          }}
        >
          Open ticket
        </Button>
      </div>
      {history && (
        <section className="mb-4 desk-card p-4">
          <h2 className="font-heading text-xl">{history.ticket.id} history</h2>
          <div className="mt-2 space-y-2 text-sm">
            {history.events.length === 0 && <p className="text-[#6d6256]">No history recorded yet.</p>}
            {history.events.map((event) => (
              <div key={event.id}>{event.created_at} · {event.actor} · {event.action} · {event.detail}</div>
            ))}
          </div>
        </section>
      )}
      <PageState loading={!tickets && !error} error={error} empty={tickets?.length === 0}>
        <div className="space-y-3">
          {tickets?.map((ticket) => (
            <article key={ticket.id} className="desk-card flex flex-wrap items-start justify-between gap-3 p-4">
              <div>
                <div className="font-medium">{ticket.title}</div>
                <div className="text-xs text-[#6d6256]">{ticket.client_name} · {ticket.id} · {relativeTime(ticket.created_at)}{ticket.assignee ? ` · ${ticket.assignee}` : ""}</div>
                <p className="mt-2 text-sm">{ticket.body}</p>
              </div>
              <div className="text-right">
                <PriorityBadge value={ticket.priority} />
                <div className="mt-2 text-xs">{ticket.status}</div>
                <div className="mt-2 flex flex-col gap-2">
                  <Button variant="outline" onClick={async () => {
                    try {
                      setHistory(await api(`/api/tickets/${ticket.id}`));
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : "Could not load history");
                    }
                  }}>History</Button>
                  <Button variant="outline" onClick={async () => {
                    const assignee = window.prompt("Assign to", ticket.assignee ?? "Alex Morgan");
                    if (assignee == null) return;
                    try {
                      await api(`/api/tickets/${ticket.id}`, { method: "PATCH", body: JSON.stringify({ assignee }) });
                      toast.success("Ticket assigned");
                      load();
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : "Could not assign ticket");
                    }
                  }}>Assign</Button>
                  {ticket.status === "Open" && (
                    <Button
                      variant="outline"
                      onClick={async () => {
                        try {
                          await api(`/api/tickets/${ticket.id}`, { method: "PATCH", body: JSON.stringify({ status: "Closed" }) });
                          toast.success("Ticket closed");
                          load();
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : "Could not close ticket");
                        }
                      }}
                    >
                      Close
                    </Button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      </PageState>
    </DeskShell>
  );
}
