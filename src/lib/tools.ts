import {
  clientPortfolio,
  explainTicket,
  getClient,
  getClientPortfolios,
  getClientResearchNotes,
  getClientsWithPortfolios,
  getOverview,
  getPortfolio,
  getPortfolioHoldings,
  getSectorAllocation,
  getTicket,
  listClientTickets,
  listClients,
  listPortfolios,
  listTickets,
  refreshClientRisk,
} from "./desk";
import { scoreTicketPriority } from "./ml";
import { listNotes } from "./stores";
import type { Client, SessionUser } from "./types";

export type ToolName =
  | "search_clients"
  | "get_client_details"
  | "get_client_portfolio"
  | "get_portfolio_holdings"
  | "calculate_sector_exposure"
  | "get_client_risk_score"
  | "explain_risk_score"
  | "search_research_notes"
  | "search_tickets"
  | "get_ticket_details"
  | "predict_ticket_priority"
  | "create_ticket"
  | "update_ticket"
  | "get_dashboard_summary"
  | "list_clients_with_portfolios"
  | "list_portfolios"
  | "get_client_portfolios"
  | "compare_clients";

export type ToolResult = {
  ok: boolean;
  tool: ToolName;
  data?: unknown;
  error?: string;
  citations: { label: string; id: string }[];
};

function asString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function asNumber(value: unknown) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

export async function resolveClientQuery(query: string): Promise<{ client?: Client; matches: Client[]; error?: string }> {
  const text = query.trim();
  if (!text) return { matches: [], error: "Name a client or provide a client id." };
  const idMatch = text.match(/CLT-\d+/i);
  if (idMatch) {
    const client = await getClient(idMatch[0].toUpperCase());
    return client ? { client, matches: [client] } : { matches: [], error: `No client found for ${idMatch[0].toUpperCase()}.` };
  }
  const exact = (await listClients(text)).filter((row) => row.name.toLowerCase() === text.toLowerCase());
  if (exact.length === 1) return { client: exact[0], matches: exact };
  const matches = await listClients(text);
  if (matches.length === 1) return { client: matches[0], matches };
  if (matches.length > 1) {
    return {
      matches: matches.slice(0, 8),
      error: `Several clients match "${text}": ${matches
        .slice(0, 8)
        .map((row) => `${row.name} (${row.id})`)
        .join(", ")}. Which client should I use?`,
    };
  }
  return { matches: [], error: `No client matched "${text}".` };
}

export async function resolveTicketId(raw: string) {
  const text = raw.trim();
  const tagged = text.match(/tck-?(\d+)/i);
  const numeric = tagged?.[1] ?? text.match(/#\s*(\d+)/)?.[1] ?? (/^\d+$/.test(text) ? text : null);
  if (!numeric) return { error: "Provide a ticket id such as TCK-104 or ticket #104." };
  const padded = `TCK-${numeric.padStart(3, "0")}`;
  const found = (await getTicket(padded)) ?? (await getTicket(`TCK-${numeric}`));
  if (found) return { id: found.ticket.id, ticket: found };
  return { error: `Ticket ${padded} is not on file.` };
}

export async function runTool(name: ToolName, args: Record<string, unknown>, user: SessionUser): Promise<ToolResult> {
  try {
    switch (name) {
      case "search_clients": {
        const query = asString(args.query);
        const risk = asString(args.risk_label) || undefined;
        const sort = asString(args.sort) || "risk";
        const rows = await listClients(query || undefined, risk, sort);
        const limit = asNumber(args.limit) ?? 25;
        const sliced = rows.slice(0, Math.max(1, Math.min(limit, 200)));
        return {
          ok: true,
          tool: name,
          data: sliced.map((row) => ({
            id: row.id,
            name: row.name,
            city: row.city,
            tier: row.tier,
            status: row.status,
            risk_score: Number(row.risk_score),
            risk_label: row.risk_label,
            concentration: Number(row.concentration),
          })),
          citations: sliced.slice(0, 8).map((row) => ({ label: row.name, id: row.id })),
        };
      }
      case "get_client_details": {
        const resolved = await resolveClient(args);
        if (!resolved.ok) return { ok: false, tool: name, error: resolved.error, citations: [] };
        const client = resolved.client;
        const book = await clientPortfolio(client.id);
        const tickets = await listClientTickets(client.id);
        const notes = await getClientResearchNotes(client.id);
        return {
          ok: true,
          tool: name,
          data: {
            client,
            portfolio: book?.portfolio ?? null,
            openTickets: tickets.filter((row) => row.status === "Open").length,
            notes: notes.length,
          },
          citations: [{ label: client.name, id: client.id }],
        };
      }
      case "get_client_portfolio": {
        const resolved = await resolveClient(args);
        if (!resolved.ok) return { ok: false, tool: name, error: resolved.error, citations: [] };
        const book = await clientPortfolio(resolved.client.id);
        if (!book) {
          return { ok: false, tool: name, error: `${resolved.client.name} has no portfolio on file.`, citations: [{ label: resolved.client.name, id: resolved.client.id }] };
        }
        return {
          ok: true,
          tool: name,
          data: { client: resolved.client, portfolio: book.portfolio, holdings: book.holdings, valuation: "illustrative book values, not live market prices" },
          citations: [
            { label: resolved.client.name, id: resolved.client.id },
            { label: book.portfolio.id, id: book.portfolio.id },
          ],
        };
      }
      case "get_portfolio_holdings": {
        const portfolioId = asString(args.portfolio_id);
        if (portfolioId) {
          const book = await getPortfolio(portfolioId);
          if (!book) return { ok: false, tool: name, error: `Portfolio ${portfolioId} was not found.`, citations: [] };
          const holdings = await getPortfolioHoldings(portfolioId);
          return { ok: true, tool: name, data: { ...book, holdings }, citations: [{ label: book.portfolio.id, id: book.portfolio.id }] };
        }
        const resolved = await resolveClient(args);
        if (!resolved.ok) return { ok: false, tool: name, error: resolved.error, citations: [] };
        const book = await clientPortfolio(resolved.client.id);
        if (!book) return { ok: false, tool: name, error: `${resolved.client.name} has no holdings on file.`, citations: [] };
        return {
          ok: true,
          tool: name,
          data: { client: resolved.client, holdings: book.holdings, portfolio: book.portfolio },
          citations: [{ label: book.portfolio.id, id: book.portfolio.id }],
        };
      }
      case "calculate_sector_exposure": {
        const resolved = await resolveClient(args);
        if (!resolved.ok) return { ok: false, tool: name, error: resolved.error, citations: [] };
        const books = await getClientPortfolios(resolved.client.id);
        const book = books[0] ?? (await clientPortfolio(resolved.client.id));
        if (!book) return { ok: false, tool: name, error: `${resolved.client.name} has no portfolio on file.`, citations: [] };
        const allocation = await getSectorAllocation(book.portfolio.id);
        const sector = asString(args.sector);
        const selected = sector
          ? allocation.sectors.find((row) => row.sector.toLowerCase() === sector.toLowerCase()) ?? { sector, value: 0, share: 0 }
          : allocation.sectors[0] ?? null;
        return {
          ok: true,
          tool: name,
          data: {
            client: resolved.client,
            portfolio: book.portfolio,
            bookValue: allocation.bookValue,
            sectors: allocation.sectors,
            selected,
            highest: allocation.sectors[0] ?? null,
            valuation: "illustrative book values, not live market prices",
          },
          citations: [
            { label: resolved.client.name, id: resolved.client.id },
            { label: book.portfolio.id, id: book.portfolio.id },
          ],
        };
      }
      case "get_client_risk_score": {
        const resolved = await resolveClient(args);
        if (!resolved.ok) return { ok: false, tool: name, error: resolved.error, citations: [] };
        const scored = await refreshClientRisk(resolved.client.id);
        const client = await getClient(resolved.client.id);
        return {
          ok: true,
          tool: name,
          data: { client, scored },
          citations: [{ label: resolved.client.name, id: resolved.client.id }],
        };
      }
      case "explain_risk_score": {
        const resolved = await resolveClient(args);
        if (!resolved.ok) return { ok: false, tool: name, error: resolved.error, citations: [] };
        const scored = await refreshClientRisk(resolved.client.id);
        const client = await getClient(resolved.client.id);
        const openTickets = await listClientTickets(resolved.client.id, "Open");
        return {
          ok: true,
          tool: name,
          data: {
            client,
            scored,
            features: {
              concentration: Number(client?.concentration ?? 0),
              drawdown: Number(client?.drawdown ?? 0),
              openTickets: openTickets.length,
              noteFlags: Number(client?.note_flags ?? 0),
            },
            model: scored?.model ?? "ridge-regression",
            note: "This is a scoring model trained on desk features, not a live-market forecast.",
          },
          citations: [{ label: resolved.client.name, id: resolved.client.id }],
        };
      }
      case "search_research_notes": {
        const clientQuery = asString(args.client) || asString(args.client_id);
        let clientId = asString(args.client_id) || undefined;
        if (clientQuery && !clientId) {
          const resolved = await resolveClientQuery(clientQuery);
          if (resolved.error && !resolved.client) return { ok: false, tool: name, error: resolved.error, citations: [] };
          clientId = resolved.client?.id;
        }
        const notes = await listNotes(asString(args.query) || undefined, clientId, {
          portfolioId: asString(args.portfolio_id) || undefined,
          from: asString(args.from) || undefined,
          to: asString(args.to) || undefined,
        });
        const limit = asNumber(args.limit) ?? 8;
        const sliced = notes.slice(0, limit);
        return {
          ok: true,
          tool: name,
          data: sliced,
          citations: sliced.map((note) => ({ label: note.id, id: note.id })),
        };
      }
      case "search_tickets": {
        const rows = await listTickets(
          asString(args.status) || undefined,
          asString(args.priority) || undefined,
          asString(args.query) || undefined,
        );
        const clientId = asString(args.client_id);
        const filtered = clientId ? rows.filter((row) => row.client_id === clientId) : rows;
        const limit = asNumber(args.limit) ?? 20;
        const sliced = filtered.slice(0, limit);
        return {
          ok: true,
          tool: name,
          data: sliced,
          citations: sliced.slice(0, 8).map((row) => ({ label: row.id, id: row.id })),
        };
      }
      case "get_ticket_details": {
        const resolved = await resolveTicketId(asString(args.ticket_id) || asString(args.query));
        if (!resolved.ticket) return { ok: false, tool: name, error: resolved.error, citations: [] };
        return {
          ok: true,
          tool: name,
          data: resolved.ticket,
          citations: [
            { label: resolved.ticket.ticket.id, id: resolved.ticket.ticket.id },
            { label: resolved.ticket.ticket.client_name ?? resolved.ticket.ticket.client_id, id: resolved.ticket.ticket.client_id },
          ],
        };
      }
      case "predict_ticket_priority": {
        const ticketId = asString(args.ticket_id);
        if (ticketId) {
          const explained = await explainTicket((await resolveTicketId(ticketId)).id ?? ticketId);
          if (!explained) return { ok: false, tool: name, error: `Ticket ${ticketId} was not found.`, citations: [] };
          return {
            ok: true,
            tool: name,
            data: explained,
            citations: [{ label: explained.ticket.id, id: explained.ticket.id }],
          };
        }
        const title = asString(args.title);
        const body = asString(args.body);
        if (!title && !body) return { ok: false, tool: name, error: "Provide a ticket id or ticket text to score.", citations: [] };
        let clientRisk = 0.3;
        const clientQuery = asString(args.client) || asString(args.client_id);
        if (clientQuery) {
          const resolved = await resolveClientQuery(clientQuery);
          if (resolved.client) clientRisk = Number(resolved.client.risk_score);
        }
        const scored = scoreTicketPriority({
          title,
          body,
          category: asString(args.category) || "Operations",
          clientRisk,
          ageHours: asNumber(args.age_hours) ?? 0,
        });
        return { ok: true, tool: name, data: scored, citations: [] };
      }
      case "create_ticket": {
        if (!user.role) return { ok: false, tool: name, error: "Sign in before creating a ticket.", citations: [] };
        const resolved = await resolveClient(args);
        if (!resolved.ok) return { ok: false, tool: name, error: resolved.error, citations: [] };
        const title = asString(args.title);
        if (!title) return { ok: false, tool: name, error: "A ticket title is required.", citations: [] };
        return {
          ok: true,
          tool: name,
          data: {
            preview: true,
            client: resolved.client,
            title,
            body: asString(args.body) || title,
            category: asString(args.category) || "Operations",
          },
          citations: [{ label: resolved.client.name, id: resolved.client.id }],
        };
      }
      case "update_ticket": {
        const resolved = await resolveTicketId(asString(args.ticket_id) || asString(args.query));
        if (!resolved.ticket) return { ok: false, tool: name, error: resolved.error, citations: [] };
        const status = asString(args.status);
        if (status && !["Open", "Pending", "Closed"].includes(status)) {
          return { ok: false, tool: name, error: "Status must be Open, Pending, or Closed.", citations: [] };
        }
        return {
          ok: true,
          tool: name,
          data: {
            preview: true,
            current: resolved.ticket.ticket,
            patch: {
              status: status || undefined,
              title: asString(args.title) || undefined,
              body: asString(args.body) || undefined,
              category: asString(args.category) || undefined,
              assignee: args.assignee === undefined ? undefined : asString(args.assignee) || null,
            },
          },
          citations: [{ label: resolved.ticket.ticket.id, id: resolved.ticket.ticket.id }],
        };
      }
      case "get_dashboard_summary": {
        const overview = await getOverview();
        return { ok: true, tool: name, data: overview, citations: [] };
      }
      case "list_clients_with_portfolios": {
        const rows = await getClientsWithPortfolios();
        const risk = asString(args.risk_label);
        const filtered = risk ? rows.filter((row) => row.risk_label === risk) : rows;
        return {
          ok: true,
          tool: name,
          data: filtered.map((row) => ({
            client_id: row.client_id,
            client_name: row.client_name,
            risk_label: row.risk_label,
            risk_score: Number(row.risk_score),
            portfolio_count: Number(row.portfolio_count),
            total_value: Number(row.total_value),
          })),
          citations: filtered.slice(0, 8).map((row) => ({ label: row.client_name, id: row.client_id })),
        };
      }
      case "list_portfolios": {
        const rows = await listPortfolios(asString(args.query) || undefined);
        return {
          ok: true,
          tool: name,
          data: rows,
          citations: rows.slice(0, 8).map((row) => ({ label: row.id, id: row.id })),
        };
      }
      case "get_client_portfolios": {
        const resolved = await resolveClient(args);
        if (!resolved.ok) return { ok: false, tool: name, error: resolved.error, citations: [] };
        const books = await getClientPortfolios(resolved.client.id);
        if (!books.length) {
          return {
            ok: false,
            tool: name,
            error: `${resolved.client.name} has no portfolio on file.`,
            citations: [{ label: resolved.client.name, id: resolved.client.id }],
          };
        }
        return {
          ok: true,
          tool: name,
          data: { client: resolved.client, portfolios: books, valuation: "illustrative book values, not live market prices" },
          citations: [
            { label: resolved.client.name, id: resolved.client.id },
            ...books.map((book) => ({ label: book.portfolio.id, id: book.portfolio.id })),
          ],
        };
      }
      case "compare_clients": {
        const left = await resolveClientQuery(asString(args.left) || asString(args.client_a));
        const right = await resolveClientQuery(asString(args.right) || asString(args.client_b));
        if (!left.client) return { ok: false, tool: name, error: left.error ?? "First client was not found.", citations: [] };
        if (!right.client) return { ok: false, tool: name, error: right.error ?? "Second client was not found.", citations: [] };
        const leftBooks = await getClientPortfolios(left.client.id);
        const rightBooks = await getClientPortfolios(right.client.id);
        return {
          ok: true,
          tool: name,
          data: {
            left: { client: left.client, portfolios: leftBooks },
            right: { client: right.client, portfolios: rightBooks },
          },
          citations: [
            { label: left.client.name, id: left.client.id },
            { label: right.client.name, id: right.client.id },
          ],
        };
      }
      default:
        return { ok: false, tool: name, error: "Unknown tool.", citations: [] };
    }
  } catch (error) {
    return {
      ok: false,
      tool: name,
      error: error instanceof Error ? error.message : "Tool failed.",
      citations: [],
    };
  }
}

async function resolveClient(args: Record<string, unknown>) {
  const id = asString(args.client_id);
  if (id) {
    const client = await getClient(id.toUpperCase());
    if (!client) return { ok: false as const, error: `Client ${id} was not found.` };
    return { ok: true as const, client };
  }
  const query = asString(args.client) || asString(args.query) || asString(args.name);
  const resolved = await resolveClientQuery(query);
  if (!resolved.client) return { ok: false as const, error: resolved.error ?? "Client not found." };
  return { ok: true as const, client: resolved.client };
}

export const TOOL_DEFINITIONS = [
  { name: "search_clients", description: "Search clients by name, id, city, or risk label.", parameters: { query: "string", risk_label: "High|Medium|Low", sort: "risk|name|city", limit: "number" } },
  { name: "get_client_details", description: "Get one client's profile, risk, and related counts.", parameters: { client_id: "string", client: "string" } },
  { name: "get_client_portfolio", description: "Get a client's portfolio and holdings.", parameters: { client_id: "string", client: "string" } },
  { name: "get_portfolio_holdings", description: "List holdings for a portfolio or client.", parameters: { portfolio_id: "string", client_id: "string", client: "string" } },
  { name: "calculate_sector_exposure", description: "Calculate sector allocation from holdings.", parameters: { client_id: "string", client: "string", sector: "string" } },
  { name: "get_client_risk_score", description: "Return the stored client risk score and category.", parameters: { client_id: "string", client: "string" } },
  { name: "explain_risk_score", description: "Explain the features behind a client's risk score.", parameters: { client_id: "string", client: "string" } },
  { name: "search_research_notes", description: "Search research notes by text, client, portfolio, or date.", parameters: { query: "string", client_id: "string", client: "string", from: "YYYY-MM-DD", to: "YYYY-MM-DD" } },
  { name: "search_tickets", description: "Search tickets by text, status, priority, or client.", parameters: { query: "string", status: "string", priority: "string", client_id: "string" } },
  { name: "get_ticket_details", description: "Get one ticket and its history.", parameters: { ticket_id: "string" } },
  { name: "predict_ticket_priority", description: "Score ticket priority with the trained classifier.", parameters: { ticket_id: "string", title: "string", body: "string", category: "string" } },
  { name: "create_ticket", description: "Prepare a ticket create preview. Does not write until confirmed.", parameters: { client_id: "string", client: "string", title: "string", body: "string", category: "string" } },
  { name: "update_ticket", description: "Prepare a ticket update preview. Does not write until confirmed.", parameters: { ticket_id: "string", status: "string", assignee: "string" } },
  { name: "get_dashboard_summary", description: "Return live dashboard counts and queues.", parameters: {} },
  { name: "list_clients_with_portfolios", description: "Join clients to portfolios and return names with portfolio counts.", parameters: { risk_label: "High|Medium|Low" } },
  { name: "list_portfolios", description: "List portfolio records joined to client names.", parameters: { query: "string" } },
  { name: "get_client_portfolios", description: "Return every portfolio and holding for one client.", parameters: { client_id: "string", client: "string" } },
  { name: "compare_clients", description: "Compare two clients using actual profile and portfolio records.", parameters: { left: "string", right: "string" } },
] as const;
