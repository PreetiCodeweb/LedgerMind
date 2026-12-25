import assert from "node:assert/strict";
import { test } from "node:test";

const base = process.env.LEDGERMIND_URL ?? "http://127.0.0.1:43129";

async function api(path, init) {
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const data = await response.json().catch(() => ({}));
  return { response, data };
}

async function chat(sessionId, message) {
  return api("/api/agent/chat", { method: "POST", body: JSON.stringify({ sessionId, message }) });
}

test("health and overview come from the database", async () => {
  const health = await api("/api/health");
  assert.equal(health.response.status, 200);
  const overview = await api("/api/overview");
  assert.equal(overview.response.status, 200);
  assert.ok(overview.data.kpis.clients > 0);
  assert.ok(overview.data.kpis.portfolios > 0);
  assert.ok(Array.isArray(overview.data.riskDistribution));
  assert.ok(Array.isArray(overview.data.activity));
});

test("client search, filter, and John Smith portfolio are real records", async () => {
  const clients = await api("/api/clients?q=John%20Smith");
  assert.equal(clients.data[0].id, "CLT-00124");
  const high = await api("/api/clients?risk=High&sort=risk");
  assert.ok(high.data.every((row) => row.risk_label === "High"));
  const detail = await api("/api/clients/CLT-00124");
  assert.equal(detail.data.client.name, "John Smith");
  assert.ok(detail.data.book.holdings.length > 0);
});

test("chatbot handles multiple intents and follow-up context", async () => {
  const sessionId = `test-${Date.now()}`;
  const all = await chat(sessionId, "Show me all my clients.");
  assert.match(all.data.answer, /CLT-/);
  assert.ok(all.data.toolsUsed.includes("search_clients"));

  const high = await chat(sessionId, "Find clients with high risk scores.");
  assert.match(high.data.answer, /High-risk clients|HIGH-RISK CLIENTS|No clients are currently labelled high risk/i);

  const concentration = await chat(sessionId, "Which client has the highest portfolio concentration?");
  assert.match(concentration.data.answer, /concentration/i);

  const portfolio = await chat(sessionId, "Show John's investment portfolio.");
  assert.match(portfolio.data.answer, /John Smith/);
  assert.ok(portfolio.data.toolsUsed.includes("get_client_portfolios") || portfolio.data.toolsUsed.includes("get_client_portfolio"));

  const tech = await chat(sessionId, "What is his technology exposure?");
  assert.match(tech.data.answer, /Technology/);
  assert.ok(tech.data.toolsUsed.includes("calculate_sector_exposure"));

  const tickets = await chat(sessionId, "Does he have unresolved tickets?");
  assert.match(tickets.data.answer, /ticket|unresolved/i);

  const notes = await chat(sessionId, "Find the most recent research notes for John Smith.");
  assert.match(notes.data.answer, /NOTE-|No research notes/);

  const highTickets = await chat(sessionId, "Show all high-priority tickets.");
  assert.match(highTickets.data.answer, /High-priority tickets|TICKETS|No high-priority tickets|No tickets matched/i);

  const explain = await chat(sessionId, "Explain why this ticket has high priority.");
  assert.match(explain.data.answer, /Which ticket|TCK-/);

  const explained = await chat(sessionId, "Explain why ticket TCK-104 has high priority.");
  assert.match(explained.data.answer, /TCK-104/);
  assert.ok(explained.data.toolsUsed.includes("predict_ticket_priority"));

  const multi = await chat(sessionId, "Find all high-risk clients who have unresolved tickets.");
  assert.match(multi.data.answer, /High-risk clients with unresolved tickets|HIGH-RISK CLIENTS WITH UNRESOLVED TICKETS|No high-risk clients/i);
  assert.ok(multi.data.toolsUsed.includes("search_clients"));
  assert.ok(multi.data.toolsUsed.includes("search_tickets"));
});

test("ticket create and update wait for confirmation", async () => {
  const sessionId = `write-${Date.now()}`;
  const draft = await chat(sessionId, "Create a support ticket for John.");
  assert.ok(draft.data.draft?.id);
  assert.match(draft.data.answer, /confirm/i);
  const before = await api("/api/tickets?q=Analyst%20request%20from%20LedgerMind%20AI");
  const confirmed = await api("/api/agent/confirm", { method: "POST", body: JSON.stringify({ draftId: draft.data.draft.id }) });
  assert.equal(confirmed.response.status, 200);
  assert.ok(confirmed.data.ticketId);
  const after = await api(`/api/tickets/${confirmed.data.ticketId}`);
  assert.equal(after.data.ticket.client_id, "CLT-00124");

  const update = await chat(sessionId, `Update the status of ticket ${confirmed.data.ticketId} to closed.`);
  assert.ok(update.data.draft?.id);
  const stillOpen = await api(`/api/tickets/${confirmed.data.ticketId}`);
  assert.equal(stillOpen.data.ticket.status, "Open");
  const saved = await api("/api/agent/confirm", { method: "POST", body: JSON.stringify({ draftId: update.data.draft.id }) });
  assert.equal(saved.data.status, "Closed");
  void before;
});

test("CRUD, risk, notes, and audit persist", async () => {
  const created = await api("/api/clients", {
    method: "POST",
    body: JSON.stringify({ name: "Test Client", email: `test-${Date.now()}@example.com`, city: "Pune" }),
  });
  assert.equal(created.response.status, 200);
  const patched = await api(`/api/clients/${created.data.id}`, { method: "PATCH", body: JSON.stringify({ city: "Delhi" }) });
  assert.equal(patched.data.city, "Delhi");

  const note = await api("/api/notes", {
    method: "POST",
    body: JSON.stringify({ title: "Desk check", body: "Persistence note", clientId: created.data.id }),
  });
  assert.equal(note.response.status, 200);
  const edited = await api(`/api/notes/${note.data.id}`, { method: "PATCH", body: JSON.stringify({ title: "Desk check updated" }) });
  assert.equal(edited.data.title, "Desk check updated");

  const risk = await api("/api/risk");
  assert.ok(risk.data.length > 0);
  assert.ok(risk.data[0].risk_score >= 0 && risk.data[0].risk_score <= 1);

  await api(`/api/notes/${note.data.id}`, { method: "DELETE" });
  const session = await api("/api/session", { method: "POST", body: JSON.stringify({ role: "lead", name: "Priya Nair" }) });
  const cookie = session.response.headers.getSetCookie?.().join("; ") ?? "";
  const deleted = await fetch(`${base}/api/clients/${created.data.id}`, { method: "DELETE", headers: { cookie } });
  assert.equal(deleted.status, 200);
  const audit = await fetch(`${base}/api/audit`, { headers: { cookie } });
  assert.equal(audit.status, 200);
});

test("analyst cannot read audit logs", async () => {
  const session = await api("/api/session", { method: "POST", body: JSON.stringify({ role: "analyst", name: "Alex Morgan" }) });
  const cookie = session.response.headers.getSetCookie?.().join("; ") ?? "";
  const audit = await fetch(`${base}/api/audit`, { headers: { cookie } });
  assert.equal(audit.status, 403);
});
