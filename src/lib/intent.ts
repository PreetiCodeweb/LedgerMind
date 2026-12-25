export type Intent =
  | "LIST_CLIENTS"
  | "LIST_CLIENTS_WITH_PORTFOLIOS"
  | "GET_CLIENT_DETAILS"
  | "GET_CLIENT_PORTFOLIO"
  | "LIST_PORTFOLIOS"
  | "GET_PORTFOLIO_HOLDINGS"
  | "GET_SECTOR_EXPOSURE"
  | "GET_RISK_ANALYSIS"
  | "SEARCH_RESEARCH_NOTES"
  | "LIST_TICKETS"
  | "GET_TICKET_DETAILS"
  | "CREATE_TICKET"
  | "UPDATE_TICKET"
  | "DASHBOARD_SUMMARY"
  | "COMPARE_CLIENTS"
  | "FOLLOW_UP_QUESTION"
  | "UNKNOWN";

export type ClassifiedIntent = {
  intent: Intent;
  followUp: boolean;
  wantsFew: boolean;
  wantsMore: boolean;
  firstOne: boolean;
  groupRef: boolean;
  portfolioContext: boolean;
};

const FOLLOW_UP =
  /^(tell me (a )?few( names)?|tell me few names|show me more|more names|the first one|those clients|them|that portfolio|the previous client|what does (he|she|they) own|which of them|and (his|her|their)|john\.?)$/i;

export function classifyIntent(message: string, hasMemory: boolean): ClassifiedIntent {
  const text = message.trim().replace(/[?.!]+$/, "");
  const lower = text.toLowerCase();
  const followUp =
    hasMemory &&
    (FOLLOW_UP.test(text) ||
      /^(tell me )?(a )?few names\.?$/.test(lower) ||
      /\b(he|she|they|his|her|their|those clients|the first one|the previous client|that portfolio|show me more)\b/.test(lower) ||
      (/^[a-z][a-z .'-]{1,40}\.?$/i.test(text) && text.split(/\s+/).length <= 3 && !/\b(show|list|find|which|create|update|compare)\b/i.test(text)));

  const base = {
    followUp,
    wantsFew: /\b(few|some|a few)\b/.test(lower),
    wantsMore: /\b(more|rest|next)\b/.test(lower),
    firstOne: /\b(the first one|first client|first one)\b/.test(lower),
    groupRef: /\b(them|those clients|those|which of them)\b/.test(lower),
    portfolioContext: /\b(portfolio|portfolios|holding|holdings|stocks?|owns?)\b/.test(lower),
  };

  if (followUp) return { intent: "FOLLOW_UP_QUESTION", ...base };
  if (/\bcompare\b/.test(lower) && /\band\b/.test(lower)) return { intent: "COMPARE_CLIENTS", ...base };
  if (/(create|open|raise|file|draft).*(ticket)|ticket.*(for|about)/.test(lower) && !/update|status|close|assign/.test(lower)) {
    return { intent: "CREATE_TICKET", ...base };
  }
  if (/(update|change|set|close|assign).*(ticket)|ticket.*(status|closed|pending|assign)/.test(lower)) {
    return { intent: "UPDATE_TICKET", ...base };
  }
  if (/(dashboard|overview|desk summary|how many (clients|tickets|portfolios))/.test(lower)) {
    return { intent: "DASHBOARD_SUMMARY", ...base };
  }
  if (/\b(tck-\d+|ticket\s*#\s*\d+)\b/.test(lower) && /(explain|why|detail|priority|status)/.test(lower)) {
    return { intent: "GET_TICKET_DETAILS", ...base };
  }
  if (/\bnote/.test(lower)) return { intent: "SEARCH_RESEARCH_NOTES", ...base };
  if (/(ticket|tickets)/.test(lower)) {
    if (/\b(tck-\d+|ticket\s*#\s*\d+)\b/.test(lower)) return { intent: "GET_TICKET_DETAILS", ...base };
    return { intent: "LIST_TICKETS", ...base };
  }
  if (/(sector|exposure|allocation|highest exposure)/.test(lower)) return { intent: "GET_SECTOR_EXPOSURE", ...base };
  if (/concentration/.test(lower)) return { intent: "LIST_CLIENTS", ...base };
  if (/(stocks?|holdings?|owns|what does .+ own)/.test(lower)) return { intent: "GET_PORTFOLIO_HOLDINGS", ...base };
  if (/doesn'?t exist|does not exist|unknown client|no such client/.test(lower) && /portfolio/.test(lower)) {
    return { intent: "GET_CLIENT_PORTFOLIO", ...base };
  }
  if (
    /(clients|names).*(with portfolios|whose portfolios|have portfolios|portfolios are present)|clients with portfolios|names whose portfolios/.test(
      lower,
    )
  ) {
    return { intent: "LIST_CLIENTS_WITH_PORTFOLIOS", ...base };
  }
  if (/\bportfolios\b/.test(lower) && !/\b(john|client|his|her|their)\b/.test(lower) && !/CLT-\d+/i.test(text)) {
    return { intent: "LIST_PORTFOLIOS", ...base };
  }
  if (/\bportfolio\b/.test(lower)) return { intent: "GET_CLIENT_PORTFOLIO", ...base };
  if (/(high[- ]risk|risk score|risk analysis|how risky|clients with high risk)/.test(lower)) {
    return { intent: "GET_RISK_ANALYSIS", ...base };
  }
  if (/(all clients|list clients|show me clients|show me all|clients again|client names)/.test(lower)) {
    return { intent: "LIST_CLIENTS", ...base };
  }
  if (/\b(who is|details|profile|tell me more about|about)\b/.test(lower) || /CLT-\d+/i.test(text)) {
    return { intent: "GET_CLIENT_DETAILS", ...base };
  }
  if (/^[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\.?$/.test(text) || /^john\.?$/i.test(text)) {
    return { intent: hasMemory ? "FOLLOW_UP_QUESTION" : "GET_CLIENT_DETAILS", ...base, followUp: hasMemory };
  }
  return { intent: "UNKNOWN", ...base };
}

export function extractCompareNames(message: string) {
  const match = message.match(/compare\s+(.+?)\s+and\s+(.+)/i);
  if (!match) return [];
  return [match[1].replace(/[?.!]$/, "").trim(), match[2].replace(/[?.!]$/, "").trim()];
}
