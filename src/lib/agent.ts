import { sql } from "./db";
import {
  createTicket,
  getClient,
  getConversationState,
  saveConversationState,
  updateTicket,
  type ConversationState,
} from "./desk";
import { classifyIntent, extractCompareNames, type Intent } from "./intent";
import { listChat } from "./stores";
import { resolveClientQuery, runTool, TOOL_DEFINITIONS, type ToolName, type ToolResult } from "./tools";
import type { SessionUser } from "./types";

type Citation = { label: string; id: string };

export type Draft = {
  id: string;
  kind: "create_ticket" | "update_ticket";
  summary: string;
  payload: Record<string, unknown>;
};

export type AgentReply = {
  answer: string;
  citations: Citation[];
  draft: Draft | null;
  mode: "tools" | "model";
  toolsUsed: string[];
  intent?: string;
};

const WRITE_TOOLS = new Set<ToolName>(["create_ticket", "update_ticket"]);

export async function answerQuestion(message: string, user: SessionUser, sessionId: string): Promise<AgentReply> {
  const text = message.trim();
  if (!text) {
    return { answer: "Ask a question about clients, portfolios, risk, notes, or tickets.", citations: [], draft: null, mode: "tools", toolsUsed: [] };
  }
  const pending = await latestDraft(sessionId);
  if (pending && /^(yes|confirm|do it|proceed|ok|okay)\b/i.test(text)) {
    return {
      answer: `${pending.summary} Use Confirm Action to apply this change. I will not write records until you confirm.`,
      citations: [],
      draft: pending,
      mode: "tools",
      toolsUsed: [],
    };
  }
  const modelKey = process.env.OPENAI_API_KEY?.trim();
  if (modelKey && process.env.LEDGERMIND_FORCE_TOOLS !== "1") {
    try {
      const modeled = await answerWithModel(text, user, modelKey, sessionId);
      if (modeled) return modeled;
    } catch {
      /* local planner remains available when the model is down */
    }
  }
  return answerWithPlanner(text, user, sessionId);
}

async function answerWithPlanner(text: string, user: SessionUser, sessionId: string): Promise<AgentReply> {
  const memory = await getConversationState(sessionId);
  const classified = classifyIntent(text, Boolean(memory.last_intent || memory.client_id || memory.entity_ids.length));
  const entities = await extractEntities(text, memory);
  logAgent({
    sessionId,
    message: text,
    intent: classified.intent,
    entities: { clientIds: entities.clientIds, names: entities.names, ticketId: entities.ticketId },
    context: {
      lastIntent: memory.last_intent,
      clientId: memory.client_id,
      entityKind: memory.entity_kind,
      entityCount: memory.entity_ids.length,
    },
  });

  const toolsUsed: string[] = [];
  const citations: Citation[] = [];

  async function call(name: ToolName, args: Record<string, unknown>) {
    logAgent({ sessionId, selectedTool: name, toolArgs: sanitizeArgs(args) });
    const result = await runTool(name, args, user);
    toolsUsed.push(name);
    citations.push(...result.citations);
    const count = Array.isArray(result.data)
      ? result.data.length
      : result.data && typeof result.data === "object"
        ? 1
        : 0;
    logAgent({
      sessionId,
      selectedTool: name,
      resultCount: count,
      toolError: result.ok ? null : result.error ?? "tool failed",
    });
    return result;
  }

  const intent = classified.intent === "FOLLOW_UP_QUESTION" ? resolveFollowUpIntent(text, classified, memory, entities) : classified.intent;
  const missingClient = /doesn'?t exist|does not exist|unknown client|no such client/i.test(text);
  if (!entities.clientId && memory.client_id && needsNamedClient(intent) && !entities.error && !missingClient) {
    entities.clientId = memory.client_id;
  }
  if (!entities.clientId && memory.client_id && intent === "LIST_TICKETS" && !classified.groupRef) {
    entities.clientId = memory.client_id;
  }
  const reply = await executeIntent(intent, text, classified, entities, memory, call, sessionId, user);
  await saveConversationState(sessionId, {
    last_query: text,
    last_intent: intent,
    client_id: reply.clientId ?? memory.client_id,
    portfolio_id: reply.portfolioId ?? memory.portfolio_id,
    ticket_id: reply.ticketId ?? memory.ticket_id,
    entity_ids: reply.entityIds ?? memory.entity_ids,
    entity_kind: reply.entityKind ?? memory.entity_kind,
    last_result: reply.lastResult ?? memory.last_result,
  });
  logAgent({ sessionId, intent, toolsUsed, finalResponseChars: reply.answer.length });
  return finish(reply.answer, [...citations, ...(reply.citations ?? [])], reply.draft ?? null, toolsUsed, intent);
}

async function executeIntent(
  intent: Intent,
  text: string,
  classified: ReturnType<typeof classifyIntent>,
  entities: Awaited<ReturnType<typeof extractEntities>>,
  memory: ConversationState,
  call: (name: ToolName, args: Record<string, unknown>) => Promise<ToolResult>,
  sessionId: string,
  user: SessionUser,
): Promise<{
  answer: string;
  clientId?: string | null;
  portfolioId?: string | null;
  ticketId?: string | null;
  entityIds?: string[];
  entityKind?: string | null;
  lastResult?: Record<string, unknown>;
  citations?: Citation[];
  draft?: Draft | null;
}> {
  const lower = text.toLowerCase();
  if (entities.error && needsNamedClient(intent)) {
    return { answer: entities.error };
  }

  if (intent === "DASHBOARD_SUMMARY") {
    const result = await call("get_dashboard_summary", {});
    if (!result.ok) return { answer: result.error ?? "Dashboard data is unavailable." };
    const data = result.data as { kpis: { clients: number; portfolios: number; openTickets: number; highRisk: number } };
    return {
      answer: `DASHBOARD SUMMARY\n\n| Metric | Value |\n| --- | --- |\n| Active clients | ${data.kpis.clients} |\n| Portfolios | ${data.kpis.portfolios} |\n| Open tickets | ${data.kpis.openTickets} |\n| High-risk clients | ${data.kpis.highRisk} |`,
    };
  }

  if (intent === "LIST_CLIENTS_WITH_PORTFOLIOS") {
    const result = await call("list_clients_with_portfolios", {
      risk_label: /high[- ]risk/.test(lower) ? "High" : undefined,
    });
    const rows = (result.data as { client_id: string; client_name: string; portfolio_count: number; total_value: number }[]) ?? [];
    if (!rows.length) return { answer: "No clients currently have portfolios on file." };
    const shown = classified.wantsFew ? rows.slice(0, 5) : rows;
    return {
      answer: formatClientPortfolioTable(shown, rows.length),
      entityIds: rows.map((row) => row.client_id),
      entityKind: "clients_with_portfolios",
      lastResult: { kind: "clients_with_portfolios", count: rows.length },
      citations: shown.slice(0, 8).map((row) => ({ label: row.client_name, id: row.client_id })),
    };
  }

  if (intent === "LIST_CLIENTS" && /concentration/.test(lower)) {
    const result = await call("search_clients", { sort: "risk", limit: 200 });
    const rows = ((result.data as { id: string; name: string; concentration: number }[]) ?? []).sort(
      (a, b) => Number(b.concentration) - Number(a.concentration),
    );
    const top = rows[0];
    if (!top) return { answer: "No client concentration data is available." };
    return {
      answer: `${top.name} (${top.id}) has the highest portfolio concentration at ${(Number(top.concentration) * 100).toFixed(0)}% in the largest holding.`,
      clientId: top.id,
      entityIds: [top.id],
      entityKind: "client",
    };
  }

  if (intent === "LIST_CLIENTS" || (intent === "GET_RISK_ANALYSIS" && !entities.clientId && /clients|who|which/.test(lower))) {
    const high = /high[- ]risk|high risk/.test(lower);
    if (high && /(portfolio|portfolios)/.test(lower) && /(ticket|unresolved|open)/.test(lower)) {
      return highRiskPortfolioTickets(call);
    }
    const result = await call("search_clients", { risk_label: high ? "High" : undefined, query: entities.query, limit: 200, sort: high ? "risk" : "name" });
    const rows = (result.data as { id: string; name: string; risk_label: string; risk_score: number }[]) ?? [];
    if (!rows.length) return { answer: high ? "No clients are currently labelled high risk." : "No clients matched that request." };
    const shown = classified.wantsFew ? rows.slice(0, 5) : rows.slice(0, 25);
    return {
      answer: `${high ? "HIGH-RISK CLIENTS" : "CLIENTS"}\n\n| Client | Client ID | Risk |\n| --- | --- | --- |\n${shown
        .map((row) => `| ${row.name} | ${row.id} | ${row.risk_label} ${Number(row.risk_score).toFixed(2)} |`)
        .join("\n")}${rows.length > shown.length ? `\n\nShowing ${shown.length} of ${rows.length} clients.` : ""}`,
      entityIds: rows.map((row) => row.id),
      entityKind: high ? "high_risk_clients" : "clients",
      lastResult: { kind: high ? "high_risk_clients" : "clients", count: rows.length },
    };
  }

  if (intent === "LIST_PORTFOLIOS") {
    const result = await call("list_portfolios", {});
    const rows = (result.data as { id: string; name: string; client_name?: string; client_id: string; value: number }[]) ?? [];
    if (!rows.length) return { answer: "No portfolios are on file." };
    return {
      answer: `PORTFOLIOS\n\n| Portfolio | Client | Value |\n| --- | --- | --- |\n${rows
        .slice(0, 25)
        .map((row) => `| ${row.name} (${row.id}) | ${row.client_name ?? row.client_id} | ${formatInr(Number(row.value))} |`)
        .join("\n")}\n\nValues are illustrative book values, not live market prices.`,
      entityIds: rows.map((row) => row.id),
      entityKind: "portfolios",
    };
  }

  if (intent === "COMPARE_CLIENTS") {
    const names = extractCompareNames(text);
    if (names.length < 2) return { answer: "Name two clients to compare, for example “Compare John Smith and Client A.”" };
    const result = await call("compare_clients", { left: names[0], right: names[1] });
    if (!result.ok) return { answer: result.error ?? "I could not compare those clients." };
    const data = result.data as {
      left: { client: ClientLike; portfolios: BookLike[] };
      right: { client: ClientLike; portfolios: BookLike[] };
    };
    return {
      answer: `CLIENT COMPARISON\n\n${formatCompareSide(data.left)}\n\n${formatCompareSide(data.right)}`,
      clientId: data.left.client.id,
      entityIds: [data.left.client.id, data.right.client.id],
      entityKind: "clients",
    };
  }

  if (intent === "CREATE_TICKET") {
    if (!entities.clientId) return { answer: "Which client should this ticket belong to? Name the client or client id." };
    const title = inferTicketTitle(text);
    const result = await call("create_ticket", {
      client_id: entities.clientId,
      title,
      body: text,
      category: /risk|concentrat|drawdown/.test(lower) ? "Risk" : /research|note/.test(lower) ? "Research" : "Operations",
    });
    if (!result.ok) return { answer: result.error ?? "I could not prepare that ticket." };
    const preview = result.data as { client: { id: string; name: string }; title: string; body: string; category: string };
    const draft = await saveDraft(sessionId, "create_ticket", `Create ticket "${preview.title}" for ${preview.client.name} (${preview.client.id}) in ${preview.category}. Nothing is saved until you confirm.`, {
      clientId: preview.client.id,
      title: preview.title,
      body: preview.body,
      category: preview.category,
    });
    return { answer: `${draft.summary}\nClient: ${preview.client.name}\nTitle: ${preview.title}\nCategory: ${preview.category}`, draft, clientId: preview.client.id };
  }

  if (intent === "UPDATE_TICKET") {
    if (!entities.ticketId) return { answer: "Which ticket should I update? Give a ticket id such as TCK-104." };
    const status = /close/.test(lower) ? "Closed" : /pending/.test(lower) ? "Pending" : /open|reopen/.test(lower) ? "Open" : undefined;
    const result = await call("update_ticket", { ticket_id: entities.ticketId, status });
    if (!result.ok) return { answer: result.error ?? "I could not prepare that update." };
    const preview = result.data as { current: { id: string; title: string; status: string; client_name?: string }; patch: Record<string, unknown> };
    const changes = Object.entries(preview.patch)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => `${key}: ${String(value)}`)
      .join(", ");
    if (!changes) return { answer: `I found ${preview.current.id} (${preview.current.title}), currently ${preview.current.status}. Tell me the new status or assignee.` };
    const draft = await saveDraft(
      sessionId,
      "update_ticket",
      `Update ${preview.current.id} "${preview.current.title}" for ${preview.current.client_name ?? "the client"}. Current status ${preview.current.status}. Proposed changes: ${changes}. Nothing is saved until you confirm.`,
      { ticketId: preview.current.id, ...preview.patch },
    );
    return { answer: draft.summary, draft, ticketId: preview.current.id };
  }

  if (intent === "GET_TICKET_DETAILS") {
    if (!entities.ticketId) return { answer: "Which ticket should I open? Give a ticket id such as TCK-104." };
    const details = await call("get_ticket_details", { ticket_id: entities.ticketId });
    if (!details.ok) return { answer: details.error ?? "Ticket not found." };
    const predicted = await call("predict_ticket_priority", { ticket_id: entities.ticketId });
    const data = details.data as { ticket: { id: string; title: string; status: string; priority: string; client_name: string; body: string; client_id: string } };
    const scored = predicted.ok ? (predicted.data as { priority: string; explanation: string }) : null;
    return {
      answer: `TICKET\n\n| Field | Value |\n| --- | --- |\n| Ticket ID | ${data.ticket.id} |\n| Client | ${data.ticket.client_name} |\n| Description | ${data.ticket.title}. ${data.ticket.body} |\n| Priority | ${data.ticket.priority} |\n| Status | ${data.ticket.status} |${
        scored ? `\n\nClassifier score: ${scored.priority}. ${scored.explanation}` : ""
      }`,
      ticketId: data.ticket.id,
      clientId: data.ticket.client_id,
    };
  }

  if (intent === "LIST_TICKETS") {
    if (/high[- ]risk/.test(lower) && /(unresolved|open)/.test(lower)) {
      return highRiskPortfolioTickets(call, false);
    }
    const groupIds = classified.groupRef || /which of them|those clients/.test(lower) ? memory.entity_ids : [];
    if (groupIds.length) {
      const lines: string[] = [];
      for (const clientId of groupIds) {
        const tickets = await call("search_tickets", { client_id: clientId, status: "Open", limit: 20 });
        const rows = (tickets.data as { id: string; title: string; priority: string; status: string; client_name: string }[]) ?? [];
        for (const row of rows) lines.push(`| ${row.id} | ${row.client_name} | ${row.title} | ${row.priority} | ${row.status} |`);
      }
      if (!lines.length) return { answer: "None of the previously retrieved clients have unresolved tickets." };
      return { answer: `UNRESOLVED TICKETS\n\n| Ticket ID | Client | Description | Priority | Status |\n| --- | --- | --- | --- | --- |\n${lines.join("\n")}` };
    }
    const result = await call("search_tickets", {
      status: /(unresolved|open)/.test(lower) ? "Open" : undefined,
      priority: /high[- ]priority/.test(lower) ? "High" : undefined,
      client_id: entities.clientId ?? undefined,
      limit: 25,
    });
    const rows = (result.data as { id: string; client_name: string; title: string; priority: string; status: string }[]) ?? [];
    if (!rows.length) return { answer: entities.clientId ? "That client has no matching tickets." : "No tickets matched that request." };
    return {
      answer: `TICKETS\n\n| Ticket ID | Client | Description | Priority | Status |\n| --- | --- | --- | --- | --- |\n${rows
        .map((row) => `| ${row.id} | ${row.client_name} | ${row.title} | ${row.priority} | ${row.status} |`)
        .join("\n")}`,
      clientId: entities.clientId ?? undefined,
    };
  }

  if (intent === "SEARCH_RESEARCH_NOTES") {
    const result = await call("search_research_notes", { client_id: entities.clientId ?? undefined, query: entities.clientId ? undefined : text, limit: 8 });
    if (!result.ok) return { answer: result.error ?? "I could not search notes." };
    const rows = (result.data as { id: string; title: string; body: string }[]) ?? [];
    if (!rows.length) return { answer: "No research notes matched that request." };
    return { answer: `RESEARCH NOTES\n\n${rows.map((note) => `- ${note.id}: ${note.title}. ${note.body}`).join("\n")}`, clientId: entities.clientId ?? undefined };
  }

  if (intent === "GET_PORTFOLIO_HOLDINGS" || intent === "GET_CLIENT_PORTFOLIO") {
    if (entities.error) return { answer: entities.error };
    if (!entities.clientId) {
      if (/doesn'?t exist|does not exist|unknown client|no such client/i.test(text)) {
        return { answer: "No matching client is on file, so I cannot open a portfolio or invent holdings." };
      }
      return { answer: "Which client's portfolio should I open? Name the client, or ask for clients with portfolios." };
    }
    const result = await call("get_client_portfolios", { client_id: entities.clientId });
    if (!result.ok) return { answer: result.error ?? "I could not load that portfolio.", clientId: entities.clientId };
    const data = result.data as { client: ClientLike; portfolios: BookLike[] };
    return {
      answer: formatPortfolioAnswer(data.client, data.portfolios, intent === "GET_PORTFOLIO_HOLDINGS"),
      clientId: data.client.id,
      portfolioId: data.portfolios[0]?.portfolio.id,
      entityIds: [data.client.id],
      entityKind: "client",
    };
  }

  if (intent === "GET_SECTOR_EXPOSURE") {
    if (!entities.clientId) return { answer: "Which client's sector exposure should I calculate?" };
    const sector = /tech/.test(lower) ? "Technology" : extractSector(text);
    const result = await call("calculate_sector_exposure", { client_id: entities.clientId, sector: sector || undefined });
    if (!result.ok) return { answer: result.error ?? "I could not calculate exposure." };
    const data = result.data as {
      client: ClientLike;
      bookValue: number;
      selected: { sector: string; value: number; share: number } | null;
      highest: { sector: string; value: number; share: number } | null;
      sectors: { sector: string; value: number; share: number }[];
    };
    const focus = /highest/.test(lower) ? data.highest : data.selected;
    return {
      answer: `SECTOR EXPOSURE · ${data.client.name} (${data.client.id})\n\n| Sector | Book value | Share |\n| --- | --- | --- |\n${data.sectors
        .map((row) => `| ${row.sector} | ${formatInr(row.value)} | ${(row.share * 100).toFixed(1)}% |`)
        .join("\n")}\n\n${
        focus ? `${focus.sector} is ${/highest/.test(lower) ? "the highest exposure" : "the selected sleeve"} at ${(focus.share * 100).toFixed(1)}% of ${formatInr(data.bookValue)}.` : ""
      } Values are illustrative book values, not live market prices.`,
      clientId: data.client.id,
    };
  }

  if (intent === "GET_RISK_ANALYSIS") {
    if (!entities.clientId) return { answer: "Which client's risk score should I explain?" };
    const result = await call("explain_risk_score", { client_id: entities.clientId });
    if (!result.ok) return { answer: result.error ?? "I could not load that risk score." };
    const data = result.data as {
      client: ClientLike;
      scored: { score: number; label: string; drivers: string[]; model: string };
      features: { concentration: number; drawdown: number; openTickets: number; noteFlags: number };
    };
    return {
      answer: `RISK ANALYSIS · ${data.client.name} (${data.client.id})\n\n| Indicator | Value |\n| --- | --- |\n| Score | ${Number(data.scored.score).toFixed(2)} |\n| Category | ${data.scored.label} |\n| Concentration | ${(data.features.concentration * 100).toFixed(0)}% |\n| Drawdown | ${(data.features.drawdown * 100).toFixed(1)}% |\n| Open tickets | ${data.features.openTickets} |\n| Note flags | ${data.features.noteFlags} |\n\nDrivers: ${data.scored.drivers.join(", ") || "none elevated"}. Model: ${data.scored.model}.`,
      clientId: data.client.id,
    };
  }

  if (intent === "GET_CLIENT_DETAILS") {
    if (!entities.clientId) return { answer: "Which client should I look up? Give a name or client id." };
    const result = await call("get_client_details", { client_id: entities.clientId });
    if (!result.ok) return { answer: result.error ?? "Client not found." };
    const data = result.data as { client: ClientLike; openTickets: number; notes: number; portfolio: { id: string; name: string } | null };
    return {
      answer: `CLIENT PROFILE\n\n| Field | Value |\n| --- | --- |\n| Name | ${data.client.name} |\n| Client ID | ${data.client.id} |\n| Tier | ${data.client.tier} |\n| City | ${data.client.city ?? "unlisted"} |\n| Risk | ${Number(data.client.risk_score).toFixed(2)} ${data.client.risk_label} |\n| Portfolio | ${data.portfolio ? `${data.portfolio.name} (${data.portfolio.id})` : "none on file"} |\n| Open tickets | ${data.openTickets} |\n| Notes | ${data.notes} |`,
      clientId: data.client.id,
      entityIds: [data.client.id],
      entityKind: "client",
    };
  }

  if (classified.followUp || memory.last_intent) {
    return { answer: "I still have the previous desk result in this conversation. Ask for a few names, the first client, holdings, sector exposure, or open tickets." };
  }
  return { answer: "I could not match that request to a desk action. Ask for clients with portfolios, a named client's holdings, risk, notes, or tickets." };
}

function resolveFollowUpIntent(
  text: string,
  classified: ReturnType<typeof classifyIntent>,
  memory: ConversationState,
  entities: Awaited<ReturnType<typeof extractEntities>>,
): Intent {
  const lower = text.toLowerCase();
  if (classified.wantsFew || classified.wantsMore || /names/.test(lower)) {
    if (memory.entity_kind === "clients_with_portfolios" || memory.last_intent === "LIST_CLIENTS_WITH_PORTFOLIOS") return "LIST_CLIENTS_WITH_PORTFOLIOS";
    return "LIST_CLIENTS";
  }
  if (classified.firstOne && memory.entity_ids[0]) return memory.entity_kind === "clients_with_portfolios" ? "GET_CLIENT_PORTFOLIO" : "GET_CLIENT_DETAILS";
  if (/(ticket|unresolved|open)/.test(lower)) return "LIST_TICKETS";
  if (/(stock|holding|own)/.test(lower)) return "GET_PORTFOLIO_HOLDINGS";
  if (/(sector|exposure)/.test(lower)) return "GET_SECTOR_EXPOSURE";
  if (/risk/.test(lower)) return "GET_RISK_ANALYSIS";
  if (/note/.test(lower)) return "SEARCH_RESEARCH_NOTES";
  if (entities.clientId && (memory.last_intent === "LIST_CLIENTS_WITH_PORTFOLIOS" || memory.entity_kind === "clients_with_portfolios" || /portfolio/.test(lower))) {
    return "GET_CLIENT_PORTFOLIO";
  }
  if (entities.clientId && /more about|profile|details/.test(lower)) return "GET_CLIENT_DETAILS";
  if (entities.clientId && memory.last_intent === "GET_CLIENT_PORTFOLIO") return "GET_CLIENT_PORTFOLIO";
  if (entities.clientId) return memory.last_intent === "LIST_CLIENTS" ? "GET_CLIENT_DETAILS" : "GET_CLIENT_PORTFOLIO";
  if (classified.groupRef) return "LIST_TICKETS";
  return (memory.last_intent as Intent) || "UNKNOWN";
}

async function highRiskPortfolioTickets(
  call: (name: ToolName, args: Record<string, unknown>) => Promise<ToolResult>,
  requirePortfolio = true,
) {
  const clients = await call("search_clients", { risk_label: "High", limit: 200 });
  const highRisk = (clients.data as { id: string; name: string }[]) ?? [];
  const withPortfolios = requirePortfolio ? await call("list_clients_with_portfolios", { risk_label: "High" }) : null;
  const portfolioIds = new Set(((withPortfolios?.data as { client_id: string }[]) ?? []).map((row) => row.client_id));
  const lines: string[] = [];
  const matched: string[] = [];
  for (const client of highRisk) {
    if (requirePortfolio && !portfolioIds.has(client.id)) continue;
    const tickets = await call("search_tickets", { client_id: client.id, status: "Open", limit: 20 });
    const open = (tickets.data as { id: string; title: string; priority: string; status: string }[]) ?? [];
    if (!open.length) continue;
    matched.push(client.id);
    for (const ticket of open) lines.push(`| ${client.name} | ${client.id} | ${ticket.id} | ${ticket.title} | ${ticket.priority} | ${ticket.status} |`);
  }
  if (!lines.length) return { answer: "No high-risk clients currently match portfolios and unresolved tickets." };
  return {
    answer: `HIGH-RISK CLIENTS WITH UNRESOLVED TICKETS\n\n| Client | Client ID | Ticket ID | Description | Priority | Status |\n| --- | --- | --- | --- | --- | --- |\n${lines.join("\n")}`,
    entityIds: matched,
    entityKind: "high_risk_clients",
  };
}

async function extractEntities(text: string, memory: ConversationState) {
  const lower = text.toLowerCase();
  const idMatch = text.match(/CLT-\d+/i);
  if (idMatch) {
    const client = await getClient(idMatch[0].toUpperCase());
    return client
      ? { clientId: client.id, clientIds: [client.id], names: [client.name], ticketId: extractTicketHint(text), query: client.id }
      : { error: `No client found for ${idMatch[0].toUpperCase()}.`, clientIds: [], names: [], ticketId: extractTicketHint(text), query: idMatch[0] };
  }
  const ticketId = extractTicketHint(text) ?? (/\b(this|that) ticket\b/.test(lower) ? memory.ticket_id : null);
  if (classifiedPronoun(lower) && memory.client_id) {
    return { clientId: memory.client_id, clientIds: [memory.client_id], names: [], ticketId, query: memory.client_id };
  }
  if (/\b(the first one|first client)\b/.test(lower) && memory.entity_ids[0]) {
    return { clientId: memory.entity_ids[0], clientIds: memory.entity_ids, names: [], ticketId, query: memory.entity_ids[0] };
  }
  const names = extractPersonNames(text);
  if (names.length === 1) {
    const resolved = await resolveClientQuery(names[0]);
    if (resolved.client) return { clientId: resolved.client.id, clientIds: [resolved.client.id], names, ticketId, query: names[0] };
    if (resolved.matches.length > 1) return { error: resolved.error, clientIds: resolved.matches.map((row) => row.id), names, ticketId, query: names[0] };
    if (/portfolio|client|john|compare/i.test(text) || names[0].length > 2) {
      return { error: resolved.error ?? `No client matched "${names[0]}".`, clientIds: [], names, ticketId, query: names[0] };
    }
  }
  return { clientId: null as string | null, clientIds: [] as string[], names, ticketId, query: names[0] };
}

function extractPersonNames(text: string) {
  const compare = extractCompareNames(text);
  if (compare.length) return compare;
  const about = text.match(/\b(?:about|for|does|did)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/);
  if (about) return [about[1]];
  const john = text.match(/\bjohn(?:\s+smith)?\b/i);
  if (john) return [john[0]];
  const client = text.match(/\bclient\s+[a-z]\b/i);
  if (client) return [client[0]];
  const bare = text.trim().replace(/[?.!]$/, "");
  if (/^[A-Za-z][A-Za-z .'-]{1,40}$/.test(bare) && bare.split(/\s+/).length <= 3 && !/\b(show|list|find|which|tell|clients?|portfolios?|tickets?|names?)\b/i.test(bare)) {
    return [bare];
  }
  const named = text.match(/\b([A-Z][a-z]+\s+[A-Z][a-z]+)\b/);
  if (named && !["Show Me", "Tell Me"].includes(named[1])) return [named[1]];
  return [];
}

function classifiedPronoun(lower: string) {
  return /\b(his|her|their|him|he|she|that client|this client|same client|the previous client)\b/.test(lower);
}

function needsNamedClient(intent: Intent) {
  return ["GET_CLIENT_DETAILS", "GET_CLIENT_PORTFOLIO", "GET_PORTFOLIO_HOLDINGS", "GET_SECTOR_EXPOSURE"].includes(intent);
}

type ClientLike = { id: string; name: string; tier: string; city: string | null; risk_score: number; risk_label: string; concentration?: number; drawdown?: number };
type BookLike = { portfolio: { id: string; name: string; value: number }; holdings: { asset: string; sector: string; value: number; allocation: number }[] };

function formatClientPortfolioTable(
  rows: { client_id: string; client_name: string; portfolio_count: number }[],
  total: number,
) {
  return `CLIENTS WITH PORTFOLIOS\n\n| Client | Client ID | Portfolios |\n| --- | --- | --- |\n${rows
    .map((row) => `| ${row.client_name} | ${row.client_id} | ${row.portfolio_count} |`)
    .join("\n")}${total > rows.length ? `\n\nShowing ${rows.length} of ${total} clients with portfolios.` : `\n\n${total} clients have portfolios on file.`}`;
}

function formatPortfolioAnswer(client: ClientLike, books: BookLike[], holdingsOnly: boolean) {
  return books
    .map((book) => {
      const holdings = book.holdings
        .map((row) => `| ${row.asset} | ${row.sector} | Quantity not stored | ${formatInr(Number(row.value))} | ${(Number(row.allocation) * 100).toFixed(1)}% |`)
        .join("\n");
      return `${holdingsOnly ? "HOLDINGS" : "PORTFOLIO"} · ${client.name} (${client.id})\n\n| Field | Value |\n| --- | --- |\n| Portfolio | ${book.portfolio.name} (${book.portfolio.id}) |\n| Total value | ${formatInr(Number(book.portfolio.value))} |\n| Risk | ${Number(client.risk_score).toFixed(2)} ${client.risk_label} |\n| Valuation | Illustrative book values, not live market prices |\n\n| Asset | Sector | Quantity | Current value | Allocation |\n| --- | --- | --- | --- | --- |\n${holdings || "| none | | | | |"}`;
    })
    .join("\n\n");
}

function formatCompareSide(side: { client: ClientLike; portfolios: BookLike[] }) {
  const book = side.portfolios[0];
  return `${side.client.name} (${side.client.id})\nRisk ${Number(side.client.risk_score).toFixed(2)} ${side.client.risk_label}\nPortfolio: ${
    book ? `${book.portfolio.name} · ${formatInr(Number(book.portfolio.value))}` : "none on file"
  }\nHoldings: ${book ? book.holdings.map((row) => `${row.asset} ${(Number(row.allocation) * 100).toFixed(0)}%`).join(", ") : "none"}`;
}

async function answerWithModel(message: string, user: SessionUser, apiKey: string, sessionId: string): Promise<AgentReply | null> {
  const memory = await getConversationState(sessionId);
  const history = (await listChat(sessionId)).slice(-8) as { role: string; content: string }[];
  const tools = TOOL_DEFINITIONS.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: {
        type: "object",
        properties: Object.fromEntries(Object.keys(tool.parameters).map((key) => [key, { type: "string" }])),
      },
    },
  }));
  const messages: Record<string, unknown>[] = [
    {
      role: "system",
      content: `You are LedgerMind AI for ${user.name}. Use tools for every factual claim. Never invent records. Writes wait for confirmation. Structured context: intent ${memory.last_intent ?? "none"}, client ${memory.client_id ?? "none"}, entities ${memory.entity_ids.slice(0, 8).join(",") || "none"}.`,
    },
    ...history.map((turn) => ({ role: turn.role === "assistant" ? "assistant" : "user", content: turn.content })),
    { role: "user", content: message },
  ];
  const citations: Citation[] = [];
  const toolsUsed: string[] = [];
  for (let step = 0; step < 6; step += 1) {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "gpt-4o-mini", temperature: 0.1, messages, tools, tool_choice: "auto" }),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as {
      choices?: { message?: { content?: string; tool_calls?: { id: string; function: { name: string; arguments: string } }[] } }[];
    };
    const choice = data.choices?.[0]?.message;
    if (!choice) return null;
    if (choice.tool_calls?.length) {
      messages.push({ role: "assistant", content: choice.content ?? "", tool_calls: choice.tool_calls });
      for (const toolCall of choice.tool_calls) {
        const name = toolCall.function.name as ToolName;
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(toolCall.function.arguments || "{}") as Record<string, unknown>;
        } catch {
          args = {};
        }
        if (WRITE_TOOLS.has(name)) {
          return answerWithPlanner(message, user, sessionId);
        }
        const result = await runTool(name, args, user);
        toolsUsed.push(name);
        citations.push(...result.citations);
        messages.push({ role: "tool", tool_call_id: toolCall.id, content: JSON.stringify(result) });
      }
      continue;
    }
    if (!toolsUsed.length) return answerWithPlanner(message, user, sessionId);
    const answer = choice.content?.trim();
    if (!answer) return null;
    return { answer, citations: uniqueCitations(citations), draft: null, mode: "model", toolsUsed };
  }
  return answerWithPlanner(message, user, sessionId);
}

export async function confirmDraft(draftId: string, user: SessionUser) {
  const rows = await sql<{ id: string; kind: string; payload: Record<string, unknown>; status: string; session_id: string }>(
    "select id, kind, payload, status, session_id from pending_actions where id = $1",
    [draftId],
  );
  const draft = rows[0];
  if (!draft || draft.status !== "draft") return { error: "That draft is no longer waiting." };
  if (draft.kind === "create_ticket") {
    const payload = draft.payload as { clientId: string; title: string; body: string; category: string };
    if (!payload.clientId || !payload.title) return { error: "Draft is missing a client or title." };
    const created = await createTicket(payload, user, "agent");
    await sql("update pending_actions set status = 'confirmed' where id = $1", [draftId]);
    await saveConversationState(draft.session_id, { client_id: payload.clientId, ticket_id: created.id });
    return { ticketId: created.id, priority: created.priority, explanation: created.explanation, confirmed: true };
  }
  if (draft.kind === "update_ticket") {
    const payload = draft.payload as { ticketId: string; status?: string; title?: string; body?: string; category?: string; assignee?: string | null };
    if (!payload.ticketId) return { error: "Draft is missing a ticket id." };
    const updated = await updateTicket(payload.ticketId, payload, user);
    if (!updated) return { error: "Ticket not found." };
    await sql("update pending_actions set status = 'confirmed' where id = $1", [draftId]);
    return { ticketId: updated.id, status: updated.status, confirmed: true };
  }
  return { error: "This draft type is not allowed." };
}

export async function cancelDraft(draftId: string) {
  await sql("update pending_actions set status = 'cancelled' where id = $1 and status = 'draft'", [draftId]);
}

async function saveDraft(sessionId: string, kind: Draft["kind"], summary: string, payload: Record<string, unknown>): Promise<Draft> {
  const id = `DRAFT-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  await sql(`insert into pending_actions (id, session_id, kind, payload) values ($1,$2,$3,$4::jsonb)`, [id, sessionId, kind, JSON.stringify(payload)]);
  return { id, kind, summary, payload };
}

async function latestDraft(sessionId: string): Promise<Draft | null> {
  const rows = await sql<{ id: string; kind: Draft["kind"]; payload: Record<string, unknown> }>(
    "select id, kind, payload from pending_actions where session_id = $1 and status = 'draft' order by created_at desc limit 1",
    [sessionId],
  );
  if (!rows[0]) return null;
  return { id: rows[0].id, kind: rows[0].kind, summary: "A drafted write is waiting for confirmation.", payload: rows[0].payload };
}

function extractTicketHint(text: string) {
  const tagged = text.match(/tck-?\d+/i);
  if (tagged) return tagged[0];
  const hashed = text.match(/ticket\s*#\s*\d+/i);
  if (hashed) return hashed[0];
  return null;
}

function extractSector(text: string) {
  const sectors = ["Technology", "Healthcare", "Energy", "Financials", "Consumer", "Industrials"];
  return sectors.find((sector) => text.toLowerCase().includes(sector.toLowerCase())) ?? "";
}

function inferTicketTitle(text: string) {
  if (/concentrat/i.test(text)) return "Review portfolio concentration";
  if (/research/i.test(text)) return "Research follow-up";
  if (/risk|drawdown/i.test(text)) return "Risk review";
  return "Analyst request from LedgerMind AI";
}

function formatInr(value: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);
}

function uniqueCitations(citations: Citation[]) {
  const seen = new Set<string>();
  return citations.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

function finish(answer: string, citations: Citation[], draft: Draft | null, toolsUsed: string[], intent?: string): AgentReply {
  return { answer, citations: uniqueCitations(citations), draft, mode: "tools", toolsUsed, intent };
}

function sanitizeArgs(args: Record<string, unknown>) {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (/email|phone|body/i.test(key)) continue;
    clean[key] = value;
  }
  return clean;
}

function logAgent(entry: Record<string, unknown>) {
  console.info("[ledgermind-agent]", JSON.stringify(entry));
}
