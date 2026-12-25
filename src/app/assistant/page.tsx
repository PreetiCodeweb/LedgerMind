"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { DeskShell } from "@/components/desk/shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/format";
import { toast } from "sonner";

type Reply = {
  answer: string;
  citations: { label: string; id: string }[];
  draft: { id: string; summary: string } | null;
};

type Turn = { role: "user" | "assistant"; content: string; citations?: { id: string }[] };

function sessionKey() {
  const existing = window.sessionStorage.getItem("lm_chat_session");
  if (existing) return existing;
  const created = `sess-${crypto.randomUUID()}`;
  window.sessionStorage.setItem("lm_chat_session", created);
  return created;
}

export default function AssistantPage() {
  return (
    <Suspense fallback={<DeskShell><div className="desk-card p-8 text-sm">Loading assistant…</div></DeskShell>}>
      <AssistantGate />
    </Suspense>
  );
}

function AssistantGate() {
  const params = useSearchParams();
  return <AssistantDesk key={params.get("q") ?? "default"} />;
}

function AssistantDesk() {
  const params = useSearchParams();
  const incoming = params.get("q") || "";
  const [message, setMessage] = useState(incoming);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState<Reply["draft"]>(null);
  const [busy, setBusy] = useState(false);
  const [sessionId] = useState(() => (typeof window === "undefined" ? "" : sessionKey()));

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    api<Turn[]>(`/api/agent/history?sessionId=${encodeURIComponent(sessionId)}`)
      .then((rows) => {
        if (!cancelled) setTurns(rows.map((row) => ({ role: row.role, content: row.content, citations: row.citations })));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  async function send() {
    if (!message.trim() || !sessionId) return;
    setBusy(true);
    const text = message;
    setTurns((current) => [...current, { role: "user", content: text }]);
    setMessage("");
    try {
      const reply = await api<Reply>("/api/agent/chat", {
        method: "POST",
        body: JSON.stringify({ message: text, sessionId }),
      });
      setTurns((current) => [...current, { role: "assistant", content: reply.answer, citations: reply.citations }]);
      setDraft(reply.draft);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Assistant unavailable");
    } finally {
      setBusy(false);
    }
  }

  return (
    <DeskShell>
      <div className="grid gap-4 xl:grid-cols-[1.4fr_0.8fr]">
        <section className="desk-card flex min-h-[70vh] flex-col p-5">
          <h1 className="font-heading text-3xl">LedgerMind AI</h1>
          <p className="text-[#6d6256]">Your financial research assistant. Writes wait for confirmation.</p>
          <div className="mt-4 flex-1 space-y-3 overflow-y-auto">
            {turns.length === 0 && (
              <div className="rounded-xl bg-[#f7f2ea] p-4 text-sm">
                Ask about clients, portfolios, risk, notes, or tickets. Follow-ups can use the current client. Try “Show John Smith&apos;s investment portfolio.”
              </div>
            )}
            {turns.map((turn, index) => (
              <div key={index} className={`rounded-xl p-3 text-sm ${turn.role === "user" ? "ml-8 bg-[#efe6d8]" : "mr-8 bg-white"}`}>
                <p className="whitespace-pre-wrap">{turn.content}</p>
                {turn.citations && turn.citations.length > 0 && (
                  <p className="mt-2 text-xs text-[#6d6256]">Citations: {turn.citations.map((item) => item.id).join(", ")}</p>
                )}
              </div>
            ))}
          </div>
          <div className="mt-4 flex gap-2">
            <Input
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Ask anything about the desk..."
              onKeyDown={(e) => e.key === "Enter" && send()}
            />
            <Button onClick={send} disabled={busy}>{busy ? "Working…" : "Send"}</Button>
          </div>
        </section>
        <aside className="desk-card p-5">
          <h2 className="font-heading text-xl">Action Preview</h2>
          {draft ? (
            <div className="mt-3 space-y-3">
              <p className="text-sm whitespace-pre-wrap">{draft.summary}</p>
              <Button
                className="w-full"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const result = await api<{ ticketId: string; priority?: string; status?: string }>("/api/agent/confirm", {
                      method: "POST",
                      body: JSON.stringify({ draftId: draft.id }),
                    });
                    toast.success(`Ticket ${result.ticketId} saved`);
                    setTurns((current) => [...current, { role: "assistant", content: `Confirmed. Ticket ${result.ticketId} is now ${result.status ?? result.priority ?? "updated"}.` }]);
                    setDraft(null);
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : "Could not confirm the draft");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Confirm Action
              </Button>
              <Button
                variant="outline"
                className="w-full"
                onClick={async () => {
                  try {
                    await api("/api/agent/cancel", { method: "POST", body: JSON.stringify({ draftId: draft.id }) });
                    setDraft(null);
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : "Could not cancel the draft");
                  }
                }}
              >
                Cancel
              </Button>
            </div>
          ) : (
            <p className="mt-3 text-sm text-[#6d6256]">Drafted writes appear here. Nothing changes until you confirm.</p>
          )}
        </aside>
      </div>
    </DeskShell>
  );
}
