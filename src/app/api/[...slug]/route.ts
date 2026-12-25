import { NextRequest } from "next/server";
import { answerQuestion, cancelDraft, confirmDraft } from "@/lib/agent";
import {
  clientPortfolio,
  createTicket,
  deleteClient,
  deleteHolding,
  explainTicket,
  getClient,
  getOverview,
  getPortfolio,
  getTicket,
  listAudit,
  listClients,
  listPortfolios,
  listTickets,
  riskBoard,
  saveClient,
  saveHolding,
  savePortfolio,
  searchDesk,
  updateHolding,
  updateTicket,
  writeAudit,
} from "@/lib/desk";
import { modelMetrics } from "@/lib/ml";
import { ensureSeed } from "@/lib/seed";
import { canDelete, canSeeAudit, canWrite, getSessionUser, sameOriginGuard } from "@/lib/session";
import { appendChat, deleteNote, getNote, listChat, listNotes, rememberChat, storeStatus, upsertNote } from "@/lib/stores";

const recentWrites = new Map<string, number>();

async function boot() {
  try {
    await ensureSeed();
  } catch (error) {
    console.error("seed failed", error);
    throw error;
  }
}

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "cache-control": "private, no-store" } });
}

function fail(error: unknown) {
  const message = error instanceof Error ? error.message : "Request failed";
  const status = /not found/i.test(message) ? 404 : /required|must be/i.test(message) ? 400 : 500;
  if (status === 500) console.error(error);
  return json({ error: status === 500 ? "Request failed" : message }, status);
}

function duplicateGuard(key: string) {
  const now = Date.now();
  const previous = recentWrites.get(key) ?? 0;
  if (now - previous < 1500) return json({ error: "That action was just submitted. Wait a moment before retrying." }, 409);
  recentWrites.set(key, now);
  return null;
}

export async function GET(request: NextRequest, context: { params: Promise<{ slug: string[] }> }) {
  try {
    await boot();
    const { slug } = await context.params;
    const path = slug.join("/");
    const url = new URL(request.url);
    const user = await getSessionUser();

    if (path === "health") return json({ ok: true, stores: await storeStatus() });
    if (path === "session") return json({ user, stores: await storeStatus() });
    if (path === "overview") return json(await getOverview());
    if (path === "ml/metrics") return json(modelMetrics() ?? { error: "Model metrics are unavailable." });
    if (path === "clients") {
      return json(
        await listClients(
          url.searchParams.get("q") ?? undefined,
          url.searchParams.get("risk") ?? undefined,
          url.searchParams.get("sort") ?? "risk",
        ),
      );
    }
    if (path.startsWith("clients/")) {
      const id = slug[1];
      const client = await getClient(id);
      if (!client) return json({ error: "Client not found" }, 404);
      const book = await clientPortfolio(id);
      const notes = await listNotes(undefined, id);
      const tickets = await listTickets();
      return json({
        client,
        book,
        notes,
        tickets: tickets.filter((ticket) => ticket.client_id === id),
      });
    }
    if (path === "portfolios") return json(await listPortfolios(url.searchParams.get("q") ?? undefined));
    if (path.startsWith("portfolios/")) {
      const book = await getPortfolio(slug[1]);
      return book ? json(book) : json({ error: "Portfolio not found" }, 404);
    }
    if (path === "notes") {
      return json(
        await listNotes(url.searchParams.get("q") ?? undefined, url.searchParams.get("clientId") ?? undefined, {
          portfolioId: url.searchParams.get("portfolioId") ?? undefined,
          from: url.searchParams.get("from") ?? undefined,
          to: url.searchParams.get("to") ?? undefined,
        }),
      );
    }
    if (path.startsWith("notes/")) {
      const note = await getNote(slug[1]);
      return note ? json(note) : json({ error: "Note not found" }, 404);
    }
    if (path === "tickets") {
      return json(
        await listTickets(
          url.searchParams.get("status") ?? undefined,
          url.searchParams.get("priority") ?? undefined,
          url.searchParams.get("q") ?? undefined,
        ),
      );
    }
    if (path.startsWith("tickets/") && path.endsWith("/explain")) {
      const explained = await explainTicket(slug[1]);
      return explained ? json(explained) : json({ error: "Ticket not found" }, 404);
    }
    if (path.startsWith("tickets/")) {
      const ticket = await getTicket(slug[1]);
      return ticket ? json(ticket) : json({ error: "Ticket not found" }, 404);
    }
    if (path === "risk") return json(await riskBoard());
    if (path === "audit") {
      if (!canSeeAudit(user.role)) return json({ error: "Audit logs are limited to leads and admins." }, 403);
      return json(await listAudit());
    }
    if (path === "search") return json(await searchDesk(url.searchParams.get("q") ?? ""));
    if (path === "agent/history") {
      const sessionId = url.searchParams.get("sessionId") ?? "";
      if (!sessionId) return json({ error: "sessionId is required." }, 400);
      return json(await listChat(sessionId));
    }
    return json({ error: "Not found" }, 404);
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request: NextRequest, context: { params: Promise<{ slug: string[] }> }) {
  try {
    const blocked = sameOriginGuard(request);
    if (blocked) return blocked;
    await boot();
    const { slug } = await context.params;
    const path = slug.join("/");
    const user = await getSessionUser();
    const body = await request.json().catch(() => ({}));

    if (path === "session") {
      const role = ["analyst", "lead", "admin"].includes(body.role) ? body.role : "analyst";
      const name = typeof body.name === "string" && body.name.trim() ? body.name.trim() : "Alex Morgan";
      const response = json({ user: { name, role, email: user.email } });
      response.headers.append("set-cookie", `lm_role=${role}; Path=/; SameSite=Lax`);
      response.headers.append("set-cookie", `lm_name=${encodeURIComponent(name)}; Path=/; SameSite=Lax`);
      return response;
    }

    if (!canWrite(user.role)) return json({ error: "This role cannot change records." }, 403);

    if (path === "clients") {
      if (!body.name || !body.email) return json({ error: "Name and email are required." }, 400);
      const blockedWrite = duplicateGuard(`client:${user.name}:${body.email}`);
      if (blockedWrite) return blockedWrite;
      return json(await saveClient(body, user));
    }
    if (path === "portfolios") {
      if (!body.clientId || !body.name) return json({ error: "Client and name are required." }, 400);
      return json(await savePortfolio({ clientId: body.clientId, name: body.name, value: Number(body.value ?? 0), quarterReturn: Number(body.quarterReturn ?? 0) }, user));
    }
    if (path === "holdings") {
      if (!body.portfolioId || !body.asset) return json({ error: "Portfolio and asset are required." }, 400);
      if (!Number.isFinite(Number(body.value)) || Number(body.value) < 0) return json({ error: "Holding value must be a non-negative number." }, 400);
      return json(await saveHolding({ portfolioId: body.portfolioId, asset: body.asset, sector: body.sector ?? "Technology", value: Number(body.value ?? 0) }, user));
    }
    if (path === "notes") {
      const now = new Date().toISOString();
      const note = {
        id: `NOTE-${Date.now().toString(36).toUpperCase()}`,
        client_id: body.clientId ?? null,
        portfolio_id: body.portfolioId ?? null,
        title: String(body.title ?? "").trim(),
        body: String(body.body ?? "").trim(),
        tags: Array.isArray(body.tags) ? body.tags : [],
        author: user.name,
        flags: Array.isArray(body.flags) ? body.flags : [],
        created_at: now,
        updated_at: now,
      };
      if (!note.title || !note.body) return json({ error: "Title and body are required." }, 400);
      await upsertNote(note);
      await writeAudit(user, "create", "note", note.id, note.title);
      return json(note);
    }
    if (path === "tickets") {
      if (!body.clientId || !body.title) return json({ error: "Client and title are required." }, 400);
      const blockedWrite = duplicateGuard(`ticket:${user.name}:${body.clientId}:${body.title}`);
      if (blockedWrite) return blockedWrite;
      return json(await createTicket({ clientId: body.clientId, title: body.title, body: body.body ?? "", category: body.category ?? "Operations" }, user));
    }
    if (path === "agent/chat") {
      const sessionId = String(body.sessionId ?? "").trim();
      const message = String(body.message ?? "").trim();
      if (!sessionId) return json({ error: "sessionId is required." }, 400);
      if (!message) return json({ error: "Ask a question first." }, 400);
      const reply = await answerQuestion(message, user, sessionId);
      const userTurn = { id: `MSG-${Date.now()}`, session_id: sessionId, role: "user", content: message, citations: [] };
      const botTurn = { id: `MSG-${Date.now()}-a`, session_id: sessionId, role: "assistant", content: reply.answer, citations: reply.citations };
      await appendChat(userTurn);
      await appendChat(botTurn);
      await rememberChat(sessionId, userTurn);
      await rememberChat(sessionId, botTurn);
      return json(reply);
    }
    if (path === "agent/confirm") {
      const blockedWrite = duplicateGuard(`confirm:${body.draftId}`);
      if (blockedWrite) return blockedWrite;
      const result = await confirmDraft(String(body.draftId ?? ""), user);
      return "error" in result ? json(result, 400) : json(result);
    }
    if (path === "agent/cancel") {
      await cancelDraft(String(body.draftId ?? ""));
      return json({ ok: true });
    }
    return json({ error: "Not found" }, 404);
  } catch (error) {
    return fail(error);
  }
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ slug: string[] }> }) {
  try {
    const blocked = sameOriginGuard(request);
    if (blocked) return blocked;
    await boot();
    const { slug } = await context.params;
    const user = await getSessionUser();
    if (!canWrite(user.role)) return json({ error: "This role cannot change records." }, 403);
    const body = await request.json().catch(() => ({}));
    if (slug[0] === "clients" && slug[1]) {
      const saved = await saveClient(body, user, slug[1]);
      return saved ? json(saved) : json({ error: "Client not found" }, 404);
    }
    if (slug[0] === "tickets" && slug[1]) {
      const updated = await updateTicket(slug[1], body, user);
      return updated ? json(updated) : json({ error: "Ticket not found" }, 404);
    }
    if (slug[0] === "holdings" && slug[1]) {
      const updated = await updateHolding(slug[1], body, user);
      return updated ? json(updated) : json({ error: "Holding not found" }, 404);
    }
    if (slug[0] === "notes" && slug[1]) {
      const current = await getNote(slug[1]);
      if (!current) return json({ error: "Note not found" }, 404);
      const next = {
        ...current,
        client_id: body.clientId === undefined ? current.client_id : body.clientId,
        portfolio_id: body.portfolioId === undefined ? current.portfolio_id : body.portfolioId,
        title: body.title ?? current.title,
        body: body.body ?? current.body,
        tags: body.tags ?? current.tags,
        flags: body.flags ?? current.flags,
        updated_at: new Date().toISOString(),
      };
      if (!next.title || !next.body) return json({ error: "Title and body are required." }, 400);
      await upsertNote(next);
      await writeAudit(user, "update", "note", next.id, next.title);
      return json(next);
    }
    return json({ error: "Not found" }, 404);
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ slug: string[] }> }) {
  try {
    const blocked = sameOriginGuard(request);
    if (blocked) return blocked;
    await boot();
    const { slug } = await context.params;
    const user = await getSessionUser();
    if (!canWrite(user.role)) return json({ error: "This role cannot change records." }, 403);
    if (slug[0] === "notes" && slug[1]) {
      const current = await getNote(slug[1]);
      if (!current) return json({ error: "Note not found" }, 404);
      await deleteNote(slug[1]);
      await writeAudit(user, "delete", "note", slug[1], "Deleted a research note.");
      return json({ ok: true });
    }
    if (slug[0] === "holdings" && slug[1]) {
      const updated = await deleteHolding(slug[1], user);
      return updated ? json(updated) : json({ error: "Holding not found" }, 404);
    }
    if (slug[0] === "clients" && slug[1]) {
      if (!canDelete(user.role)) return json({ error: "Deleting clients is limited to leads and admins." }, 403);
      const removed = await deleteClient(slug[1], user);
      return removed ? json({ ok: true }) : json({ error: "Client not found" }, 404);
    }
    return json({ error: "Not found" }, 404);
  } catch (error) {
    return fail(error);
  }
}
