"use client";

import { useEffect, useState } from "react";
import { DeskShell, PageState } from "@/components/desk/shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/format";
import { toast } from "sonner";

type Note = { id: string; title: string; body: string; author: string; client_id: string | null; portfolio_id?: string | null; tags: string[]; created_at: string };

export default function NotesPage() {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [clientId, setClientId] = useState("CLT-00124");
  const [portfolioId, setPortfolioId] = useState("");
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("");
  const [editing, setEditing] = useState<string | null>(null);

  async function load() {
    try {
      const params = new URLSearchParams();
      if (query) params.set("q", query);
      if (clientId && query) params.set("clientId", clientId);
      if (from) params.set("from", from);
      setNotes(await api<Note[]>(`/api/notes?${params.toString()}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load notes");
    }
  }

  useEffect(() => {
    let cancelled = false;
    api<Note[]>("/api/notes")
      .then((rows) => {
        if (!cancelled) setNotes(rows);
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
      <h1 className="font-heading text-3xl">Research Notes</h1>
      <p className="mb-4 text-[#6d6256]">Flexible research documents stored for the desk.</p>
      <div className="mb-4 desk-card space-y-2 p-4">
        <div className="flex flex-wrap gap-2">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search notes" className="w-48" />
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
          <Button variant="outline" onClick={() => load()}>Filter</Button>
        </div>
        <Input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="Client ID" />
        <Input value={portfolioId} onChange={(e) => setPortfolioId(e.target.value)} placeholder="Portfolio ID (optional)" />
        <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Note title" />
        <Textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="What should the desk remember?" />
        <Button
          onClick={async () => {
            if (!title.trim() || !body.trim()) {
              toast.error("Title and body are required.");
              return;
            }
            try {
              await api("/api/notes", { method: "POST", body: JSON.stringify({ title, body, clientId: clientId.trim() || null, portfolioId: portfolioId.trim() || null }) });
              toast.success("Note saved");
              setTitle("");
              setBody("");
              load();
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Could not save note");
            }
          }}
        >
          Save note
        </Button>
      </div>
      <PageState loading={!notes && !error} error={error} empty={notes?.length === 0}>
        <div className="grid gap-3 md:grid-cols-2">
          {notes?.map((note) => (
            <article key={note.id} className="desk-card p-4">
              <div className="text-xs text-[#6d6256]">{note.id} · {note.author} · {note.client_id ?? "Desk"}{note.portfolio_id ? ` · ${note.portfolio_id}` : ""}</div>
              {editing === note.id ? (
                <NoteEditor note={note} onSaved={() => { setEditing(null); load(); }} />
              ) : (
                <>
                  <h2 className="mt-1 font-heading text-xl">{note.title}</h2>
                  <p className="mt-2 text-sm">{note.body}</p>
                </>
              )}
              <div className="mt-3 flex gap-2">
                <Button variant="outline" onClick={() => setEditing(note.id)}>Edit</Button>
                <Button
                  variant="outline"
                  onClick={async () => {
                    if (!window.confirm("Delete this note?")) return;
                    try {
                      await api(`/api/notes/${note.id}`, { method: "DELETE" });
                      toast.success("Note deleted");
                      load();
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : "Could not delete note");
                    }
                  }}
                >
                  Delete
                </Button>
              </div>
            </article>
          ))}
        </div>
      </PageState>
    </DeskShell>
  );
}

function NoteEditor({ note, onSaved }: { note: Note; onSaved: () => void }) {
  const [title, setTitle] = useState(note.title);
  const [body, setBody] = useState(note.body);
  return (
    <div className="mt-2 space-y-2">
      <Input value={title} onChange={(e) => setTitle(e.target.value)} />
      <Textarea value={body} onChange={(e) => setBody(e.target.value)} />
      <Button
        onClick={async () => {
          try {
            await api(`/api/notes/${note.id}`, { method: "PATCH", body: JSON.stringify({ title, body }) });
            toast.success("Note updated");
            onSaved();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not update note");
          }
        }}
      >
        Save
      </Button>
    </div>
  );
}
