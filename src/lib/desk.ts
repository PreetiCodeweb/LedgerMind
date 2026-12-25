import { sql } from "./db";
import { scoreClientRisk, scoreTicketPriority } from "./ml";
import { cacheDel, cacheGet, cacheInvalidatePrefix, cacheSet, listNotes, storeStatus } from "./stores";
import type { AuditLog, Client, Holding, Portfolio, SessionUser, Ticket } from "./types";

async function nextPrefixedId(table: "clients" | "tickets", prefix: string, width: number) {
  const rows = await sql<{ id: string }>(`select id from ${table}`);
  let max = 0;
  for (const row of rows) {
    const numeric = Number(String(row.id).replace(prefix, "").replace(/\D/g, ""));
    if (Number.isFinite(numeric)) max = Math.max(max, numeric);
  }
  return `${prefix}${String(max + 1).padStart(width, "0")}`;
}

export async function writeAudit(user: SessionUser, action: string, entity: string, entityId: string, detail: string, source = "desk") {
  const id = `AUD-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  await sql(
    `insert into audit_logs (id, actor, role, action, entity, entity_id, detail, source)
     values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [id, user.name, user.role, action, entity, entityId, detail, source],
  );
  await cacheDel("audit");
}

export async function refreshClientRisk(clientId: string) {
  const client = await getClient(clientId);
  if (!client) return null;
  const tickets = await sql<{ count: string }>(
    "select count(*)::text as count from tickets where client_id = $1 and status = 'Open'",
    [clientId],
  );
  const scored = scoreClientRisk({
    concentration: Number(client.concentration),
    ticketVolume: Number(tickets[0]?.count ?? 0),
    drawdown: Number(client.drawdown),
    noteFlags: Number(client.note_flags),
  });
  await sql(
    "update clients set risk_score = $2, risk_label = $3, updated_at = now() where id = $1",
    [clientId, scored.score, scored.label],
  );
  await cacheDel(`client:${clientId}`, "overview", "risk");
  return scored;
}

export async function getOverview() {
  const cached = await cacheGet<Record<string, unknown>>("overview");
  if (cached) return { ...cached, cached: true };
  const kpis = await sql<{
    clients: string;
    portfolios: string;
    open_tickets: string;
    high_risk: string;
  }>(
    `select
       (select count(*) from clients where status = 'Active')::text as clients,
       (select count(*) from portfolios)::text as portfolios,
       (select count(*) from tickets where status = 'Open')::text as open_tickets,
       (select count(*) from clients where risk_label = 'High')::text as high_risk`,
  );
  const sectors = await sql<{ sector: string; value: string }>(
    `select sector, sum(value)::text as value from holdings group by sector order by sum(value) desc`,
  );
  const queue = await sql<Ticket & { client_name: string }>(
    `select t.*, c.name as client_name
     from tickets t join clients c on c.id = t.client_id
     where t.status = 'Open'
     order by case t.priority when 'High' then 0 when 'Medium' then 1 else 2 end, t.created_at asc
     limit 6`,
  );
  const total = sectors.reduce((sum, row) => sum + Number(row.value), 0);
  const riskRows = await sql<{ risk_label: string; count: string }>(
    `select risk_label, count(*)::text as count from clients group by risk_label`,
  );
  const activity = await sql<AuditLog>(
    `select * from audit_logs order by created_at desc limit 8`,
  );
  const payload = {
    kpis: {
      clients: Number(kpis[0]?.clients ?? 0),
      portfolios: Number(kpis[0]?.portfolios ?? 0),
      openTickets: Number(kpis[0]?.open_tickets ?? 0),
      highRisk: Number(kpis[0]?.high_risk ?? 0),
    },
    sectors: sectors.map((row) => ({
      sector: row.sector,
      value: Number(row.value),
      share: total ? Number(row.value) / total : 0,
    })),
    riskDistribution: ["High", "Medium", "Low"].map((label) => ({
      label,
      count: Number(riskRows.find((row) => row.risk_label === label)?.count ?? 0),
    })),
    activity,
    queue,
    stores: await storeStatus(),
    cached: false,
  };
  await cacheSet("overview", payload, 45);
  return payload;
}

export async function listClients(search?: string, risk?: string, sort = "risk") {
  const order =
    sort === "name" ? "name asc" : sort === "city" ? "city asc, name asc" : "risk_score desc, name asc";
  return sql<Client>(
    `select * from clients
     where ($1::text is null or name ilike '%' || $1 || '%' or email ilike '%' || $1 || '%' or id ilike '%' || $1 || '%')
       and ($2::text is null or risk_label = $2)
     order by ${order}`,
    [search ?? null, risk ?? null],
  );
}

export async function getClient(id: string) {
  const cached = await cacheGet<Client>(`client:${id}`);
  if (cached) return cached;
  const rows = await sql<Client>("select * from clients where id = $1", [id]);
  const client = rows[0] ?? null;
  if (client) await cacheSet(`client:${id}`, client, 60);
  return client;
}

export async function saveClient(input: Partial<Client> & { name?: string; email?: string }, user: SessionUser, existingId?: string) {
  if (existingId) {
    const current = await getClient(existingId);
    if (!current) return null;
    const name = input.name?.trim() || current.name;
    const email = input.email?.trim() || current.email;
    await sql(
      `update clients set name = $2, email = $3, tier = coalesce($4, tier), phone = $5, city = $6, status = coalesce($7, status), updated_at = now()
       where id = $1`,
      [existingId, name, email, input.tier ?? null, input.phone ?? current.phone, input.city ?? current.city, input.status ?? null],
    );
    await writeAudit(user, "update", "client", existingId, `Updated ${name}.`);
    await cacheDel(`client:${existingId}`, "overview");
    await cacheInvalidatePrefix("search:");
    await refreshClientRisk(existingId);
    return getClient(existingId);
  }
  const name = input.name?.trim() ?? "";
  const email = input.email?.trim() ?? "";
  if (!name || !email) throw new Error("Name and email are required.");
  const id = await nextPrefixedId("clients", "CLT-", 5);
  await sql(
    `insert into clients (id, name, email, tier, phone, city, status) values ($1,$2,$3,$4,$5,$6,'Active')`,
    [id, name, email, input.tier ?? "Standard", input.phone ?? null, input.city ?? null],
  );
  await writeAudit(user, "create", "client", id, `Created ${name}.`);
  await cacheDel(`client:${id}`, "overview");
  await cacheInvalidatePrefix("search:");
  await refreshClientRisk(id);
  return getClient(id);
}

export async function listPortfolios(search?: string) {
  return sql<Portfolio>(
    `select p.*, c.name as client_name
     from portfolios p join clients c on c.id = p.client_id
     where ($1::text is null or c.name ilike '%' || $1 || '%' or p.name ilike '%' || $1 || '%' or p.id ilike '%' || $1 || '%')
     order by p.value desc`,
    [search ?? null],
  );
}

export async function getPortfolio(id: string) {
  const cached = await cacheGet<{ portfolio: Portfolio; holdings: Holding[] }>(`portfolio:${id}`);
  if (cached) return { ...cached, cached: true };
  const portfolios = await sql<Portfolio>(
    `select p.*, c.name as client_name from portfolios p join clients c on c.id = p.client_id where p.id = $1`,
    [id],
  );
  if (!portfolios[0]) return null;
  const holdings = await sql<Holding>("select * from holdings where portfolio_id = $1 order by value desc", [id]);
  const payload = { portfolio: portfolios[0], holdings, cached: false };
  await cacheSet(`portfolio:${id}`, payload, 60);
  return payload;
}

export async function clientPortfolio(clientId: string) {
  const rows = await sql<Portfolio>("select * from portfolios where client_id = $1", [clientId]);
  if (!rows[0]) return null;
  return getPortfolio(rows[0].id);
}

export async function getClientsWithPortfolios() {
  return sql<{
    client_id: string;
    client_name: string;
    risk_label: string;
    risk_score: number;
    portfolio_count: string;
    total_value: string;
  }>(
    `select c.id as client_id, c.name as client_name, c.risk_label, c.risk_score,
            count(p.id)::text as portfolio_count, coalesce(sum(p.value),0)::text as total_value
     from clients c
     join portfolios p on p.client_id = c.id
     group by c.id, c.name, c.risk_label, c.risk_score
     order by c.name asc`,
  );
}

export async function getClientPortfolios(clientId: string) {
  const portfolios = await sql<Portfolio>(
    `select p.*, c.name as client_name from portfolios p join clients c on c.id = p.client_id
     where p.client_id = $1 order by p.value desc`,
    [clientId],
  );
  const books = [];
  for (const portfolio of portfolios) {
    const book = await getPortfolio(portfolio.id);
    if (book) books.push(book);
  }
  return books;
}

export async function getPortfolioHoldings(portfolioId: string) {
  return sql<Holding>("select * from holdings where portfolio_id = $1 order by value desc", [portfolioId]);
}

export async function getSectorAllocation(portfolioId: string) {
  const holdings = await getPortfolioHoldings(portfolioId);
  const totals = new Map<string, number>();
  let bookValue = 0;
  for (const holding of holdings) {
    const value = Number(holding.value);
    bookValue += value;
    totals.set(holding.sector, (totals.get(holding.sector) ?? 0) + value);
  }
  return {
    portfolioId,
    bookValue,
    sectors: [...totals.entries()]
      .map(([sector, value]) => ({ sector, value, share: bookValue ? value / bookValue : 0 }))
      .sort((a, b) => b.value - a.value),
  };
}

export async function getClientResearchNotes(clientId: string) {
  return listNotes(undefined, clientId);
}

export async function savePortfolio(input: { clientId: string; name: string; value: number; quarterReturn: number }, user: SessionUser) {
  const client = await getClient(input.clientId);
  if (!client) throw new Error("Client not found");
  const id = `PF-${Date.now().toString(36).slice(-6).toUpperCase()}`;
  await sql(
    `insert into portfolios (id, client_id, name, value, quarter_return) values ($1,$2,$3,$4,$5)`,
    [id, input.clientId, input.name, input.value, input.quarterReturn],
  );
  await writeAudit(user, "create", "portfolio", id, `Created ${input.name}.`);
  await cacheInvalidatePrefix("portfolio:");
  await cacheDel("overview");
  return getPortfolio(id);
}

export async function saveHolding(input: { portfolioId: string; asset: string; sector: string; value: number }, user: SessionUser) {
  const portfolioRows = await sql<Portfolio>("select * from portfolios where id = $1", [input.portfolioId]);
  if (!portfolioRows[0]) throw new Error("Portfolio not found");
  const existing = await sql<Holding>("select * from holdings where portfolio_id = $1", [input.portfolioId]);
  const next = [...existing, { value: input.value } as Holding];
  const total = next.reduce((sum, row) => sum + Number(row.value), 0) || 1;
  const id = `H-${input.portfolioId}-${Date.now().toString(36)}-${existing.length + 1}`;
  await sql(
    `insert into holdings (id, portfolio_id, asset, sector, value, allocation) values ($1,$2,$3,$4,$5,$6)`,
    [id, input.portfolioId, input.asset, input.sector, input.value, input.value / total],
  );
  for (const row of existing) {
    await sql("update holdings set allocation = $2 where id = $1", [row.id, Number(row.value) / total]);
  }
  await sql("update portfolios set value = $2, updated_at = now() where id = $1", [input.portfolioId, total]);
  const portfolio = await sql<Portfolio>("select * from portfolios where id = $1", [input.portfolioId]);
  if (portfolio[0]) {
    const top = Math.max(...[...existing.map((row) => Number(row.value)), input.value]) / total;
    await sql("update clients set concentration = $2 where id = $1", [portfolio[0].client_id, top]);
    await refreshClientRisk(portfolio[0].client_id);
  }
  await writeAudit(user, "create", "holding", id, `Added ${input.asset}.`);
  await cacheDel(`portfolio:${input.portfolioId}`, "overview");
  return getPortfolio(input.portfolioId);
}

export async function listTickets(status?: string, priority?: string, query?: string) {
  return sql<Ticket & { client_name: string }>(
    `select t.*, c.name as client_name
     from tickets t join clients c on c.id = t.client_id
     where ($1::text is null or t.status = $1)
       and ($2::text is null or t.priority = $2)
       and ($3::text is null or t.title ilike '%' || $3 || '%' or t.body ilike '%' || $3 || '%' or t.id ilike '%' || $3 || '%' or c.name ilike '%' || $3 || '%')
     order by case t.priority when 'High' then 0 when 'Medium' then 1 else 2 end, t.created_at desc`,
    [status ?? null, priority ?? null, query ?? null],
  );
}

export async function getTicket(id: string) {
  const rows = await sql<Ticket & { client_name: string }>(
    `select t.*, c.name as client_name from tickets t join clients c on c.id = t.client_id where t.id = $1`,
    [id],
  );
  if (!rows[0]) return null;
  const events = await sql<import("./types").TicketEvent>(
    `select id, ticket_id, actor, action, detail, created_at::text from ticket_events where ticket_id = $1 order by created_at desc`,
    [id],
  );
  return { ticket: rows[0], events };
}

async function writeTicketEvent(ticketId: string, actor: string, action: string, detail: string) {
  await sql(
    `insert into ticket_events (id, ticket_id, actor, action, detail) values ($1,$2,$3,$4,$5)`,
    [`TEV-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, ticketId, actor, action, detail],
  );
}

export async function createTicket(input: { clientId: string; title: string; body: string; category: string }, user: SessionUser, source = "desk") {
  const client = await getClient(input.clientId);
  if (!client) throw new Error("Client not found");
  const scored = scoreTicketPriority({
    title: input.title,
    body: input.body,
    category: input.category,
    clientRisk: Number(client.risk_score),
    ageHours: 0,
  });
  const id = await nextPrefixedId("tickets", "TCK-", 3);
  await sql(
    `insert into tickets (id, client_id, title, body, category, status, priority, sla_hours)
     values ($1,$2,$3,$4,$5,'Open',$6,$7)`,
    [id, input.clientId, input.title, input.body, input.category, scored.priority, scored.priority === "High" ? 4 : scored.priority === "Medium" ? 12 : 24],
  );
  await refreshClientRisk(input.clientId);
  await writeTicketEvent(id, user.name, "create", `${input.title} scored ${scored.priority}.`);
  await writeAudit(user, "create", "ticket", id, `${input.title} scored ${scored.priority}. ${scored.explanation}`, source);
  await cacheDel("overview", "tickets");
  return { id, ...scored };
}

export async function updateTicket(
  id: string,
  patch: { status?: string; title?: string; body?: string; category?: string; assignee?: string | null },
  user: SessionUser,
) {
  const allowed = new Set(["Open", "Closed", "Pending"]);
  if (patch.status && !allowed.has(patch.status)) throw new Error("Status must be Open, Pending, or Closed.");
  const existing = await sql<Ticket>("select * from tickets where id = $1", [id]);
  if (!existing[0]) return null;
  const next = {
    status: patch.status ?? existing[0].status,
    title: patch.title?.trim() || existing[0].title,
    body: patch.body ?? existing[0].body,
    category: patch.category ?? existing[0].category,
    assignee: patch.assignee === undefined ? existing[0].assignee ?? null : patch.assignee,
  };
  await sql(
    `update tickets set status = $2, title = $3, body = $4, category = $5, assignee = $6, updated_at = now() where id = $1`,
    [id, next.status, next.title, next.body, next.category, next.assignee],
  );
  const rows = await sql<Ticket>("select * from tickets where id = $1", [id]);
  if (rows[0]) await refreshClientRisk(rows[0].client_id);
  const detail = `Updated ticket ${id}: status ${next.status}${next.assignee ? `, assignee ${next.assignee}` : ""}.`;
  await writeTicketEvent(id, user.name, "update", detail);
  await writeAudit(user, "update", "ticket", id, detail);
  await cacheDel("overview", "tickets");
  return rows[0] ?? null;
}

export async function explainTicket(id: string) {
  const rows = await sql<Ticket & { risk_score: number; client_name: string }>(
    `select t.*, c.risk_score, c.name as client_name from tickets t join clients c on c.id = t.client_id where t.id = $1`,
    [id],
  );
  const ticket = rows[0];
  if (!ticket) return null;
  const ageHours = Math.max(0, (Date.now() - new Date(ticket.created_at).getTime()) / 3600_000);
  const scored = scoreTicketPriority({
    title: ticket.title,
    body: ticket.body,
    category: ticket.category,
    clientRisk: Number(ticket.risk_score),
    ageHours,
  });
  return { ticket, ...scored, citation: ticket.id };
}

export async function riskBoard() {
  const cached = await cacheGet<unknown>("risk");
  if (cached) return cached;
  const clients = await sql<Client>(
    `select * from clients order by risk_score desc`,
  );
  const volumes = await sql<{ client_id: string; count: string }>(
    `select client_id, count(*)::text as count from tickets where status = 'Open' group by client_id`,
  );
  const volumeByClient = new Map(volumes.map((row) => [row.client_id, Number(row.count)]));
  const payload = clients.map((client) => {
    const scored = scoreClientRisk({
      concentration: Number(client.concentration),
      ticketVolume: volumeByClient.get(client.id) ?? 0,
      drawdown: Number(client.drawdown),
      noteFlags: Number(client.note_flags),
    });
    return { ...client, drivers: scored.drivers };
  });
  await cacheSet("risk", payload, 45);
  return payload;
}

export async function listAudit() {
  return sql<AuditLog>("select * from audit_logs order by created_at desc limit 80");
}

async function recalcPortfolio(portfolioId: string) {
  const holdings = await sql<Holding>("select * from holdings where portfolio_id = $1", [portfolioId]);
  const total = holdings.reduce((sum, row) => sum + Number(row.value), 0);
  for (const row of holdings) {
    await sql("update holdings set allocation = $2 where id = $1", [row.id, total ? Number(row.value) / total : 0]);
  }
  await sql("update portfolios set value = $2, updated_at = now() where id = $1", [portfolioId, total]);
  const portfolio = await sql<Portfolio>("select * from portfolios where id = $1", [portfolioId]);
  if (portfolio[0]) {
    const top = holdings.length ? Math.max(...holdings.map((row) => Number(row.value))) / (total || 1) : 0;
    await sql("update clients set concentration = $2 where id = $1", [portfolio[0].client_id, top]);
    await refreshClientRisk(portfolio[0].client_id);
  }
  await cacheDel(`portfolio:${portfolioId}`, "overview");
  return getPortfolio(portfolioId);
}

export async function updateHolding(
  id: string,
  patch: { asset?: string; sector?: string; value?: number },
  user: SessionUser,
) {
  const rows = await sql<Holding>("select * from holdings where id = $1", [id]);
  if (!rows[0]) return null;
  const next = {
    asset: patch.asset?.trim() || rows[0].asset,
    sector: patch.sector?.trim() || rows[0].sector,
    value: patch.value === undefined ? Number(rows[0].value) : Number(patch.value),
  };
  if (!Number.isFinite(next.value) || next.value < 0) throw new Error("Holding value must be a non-negative number.");
  await sql("update holdings set asset = $2, sector = $3, value = $4 where id = $1", [id, next.asset, next.sector, next.value]);
  await writeAudit(user, "update", "holding", id, `Updated ${next.asset}.`);
  return recalcPortfolio(rows[0].portfolio_id);
}

export async function deleteHolding(id: string, user: SessionUser) {
  const rows = await sql<Holding>("select * from holdings where id = $1", [id]);
  if (!rows[0]) return null;
  await sql("delete from holdings where id = $1", [id]);
  await writeAudit(user, "delete", "holding", id, `Removed ${rows[0].asset}.`);
  return recalcPortfolio(rows[0].portfolio_id);
}

export async function deleteClient(id: string, user: SessionUser) {
  const current = await getClient(id);
  if (!current) return null;
  await sql("delete from ticket_events where ticket_id in (select id from tickets where client_id = $1)", [id]);
  await sql("delete from tickets where client_id = $1", [id]);
  await sql("delete from holdings where portfolio_id in (select id from portfolios where client_id = $1)", [id]);
  await sql("delete from portfolios where client_id = $1", [id]);
  await sql("delete from research_notes where client_id = $1", [id]);
  await sql("delete from clients where id = $1", [id]);
  await writeAudit(user, "delete", "client", id, `Removed ${current.name}.`);
  await cacheDel(`client:${id}`, "overview", "risk");
  await cacheInvalidatePrefix("search:");
  return current;
}

export async function listClientTickets(clientId: string, status?: string) {
  return sql<Ticket & { client_name: string }>(
    `select t.*, c.name as client_name
     from tickets t join clients c on c.id = t.client_id
     where t.client_id = $1 and ($2::text is null or t.status = $2)
     order by t.created_at desc`,
    [clientId, status ?? null],
  );
}

export type ConversationState = {
  session_id: string;
  client_id: string | null;
  ticket_id: string | null;
  portfolio_id: string | null;
  last_query: string | null;
  last_intent: string | null;
  last_result: Record<string, unknown>;
  entity_ids: string[];
  entity_kind: string | null;
};

function parseJson<T>(value: unknown, fallback: T): T {
  if (value == null) return fallback;
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

export async function getConversationState(sessionId: string): Promise<ConversationState> {
  const rows = await sql<ConversationState & { last_result: unknown; entity_ids: unknown }>(
    `select session_id, client_id, ticket_id, portfolio_id, last_query, last_intent, last_result, entity_ids, entity_kind
     from conversation_state where session_id = $1`,
    [sessionId],
  );
  const row = rows[0];
  if (!row) {
    return {
      session_id: sessionId,
      client_id: null,
      ticket_id: null,
      portfolio_id: null,
      last_query: null,
      last_intent: null,
      last_result: {},
      entity_ids: [],
      entity_kind: null,
    };
  }
  return {
    ...row,
    last_result: parseJson<Record<string, unknown>>(row.last_result, {}),
    entity_ids: parseJson<string[]>(row.entity_ids, []),
  };
}

export async function saveConversationState(sessionId: string, patch: Partial<ConversationState>) {
  const current = await getConversationState(sessionId);
  const next = {
    client_id: patch.client_id === undefined ? current.client_id : patch.client_id,
    ticket_id: patch.ticket_id === undefined ? current.ticket_id : patch.ticket_id,
    portfolio_id: patch.portfolio_id === undefined ? current.portfolio_id : patch.portfolio_id,
    last_query: patch.last_query === undefined ? current.last_query : patch.last_query,
    last_intent: patch.last_intent === undefined ? current.last_intent : patch.last_intent,
    last_result: patch.last_result === undefined ? current.last_result : patch.last_result,
    entity_ids: patch.entity_ids === undefined ? current.entity_ids : patch.entity_ids,
    entity_kind: patch.entity_kind === undefined ? current.entity_kind : patch.entity_kind,
  };
  await sql(
    `insert into conversation_state (session_id, client_id, ticket_id, portfolio_id, last_query, last_intent, last_result, entity_ids, entity_kind, updated_at)
     values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9, now())
     on conflict (session_id) do update set
       client_id = excluded.client_id,
       ticket_id = excluded.ticket_id,
       portfolio_id = excluded.portfolio_id,
       last_query = excluded.last_query,
       last_intent = excluded.last_intent,
       last_result = excluded.last_result,
       entity_ids = excluded.entity_ids,
       entity_kind = excluded.entity_kind,
       updated_at = now()`,
    [
      sessionId,
      next.client_id,
      next.ticket_id,
      next.portfolio_id,
      next.last_query,
      next.last_intent,
      JSON.stringify(next.last_result ?? {}),
      JSON.stringify(next.entity_ids ?? []),
      next.entity_kind,
    ],
  );
  return next;
}

export async function searchDesk(query: string) {
  const clients = await listClients(query);
  const portfolios = await listPortfolios(query);
  const notes = await listNotes(query);
  const tickets = await sql<Ticket & { client_name: string }>(
    `select t.*, c.name as client_name from tickets t join clients c on c.id = t.client_id
     where t.title ilike '%' || $1 || '%' or t.body ilike '%' || $1 || '%' or t.id ilike '%' || $1 || '%'
     limit 8`,
    [query],
  );
  return {
    clients: clients.slice(0, 6),
    portfolios: portfolios.slice(0, 6),
    notes: notes.slice(0, 6),
    tickets,
  };
}
