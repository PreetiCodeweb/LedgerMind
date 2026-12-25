# System Design

LedgerMind is a research operations desk for financial analysts. It keeps client, portfolio, note, ticket, risk, and audit records in one workspace, and it answers desk questions with tools that read those records.

## Goals

- Give analysts a single place to inspect clients, portfolios, notes, tickets, and risk.
- Keep assistant answers grounded in stored records.
- Score ticket priority and client risk with trained models.
- Require confirmation before assistant-drafted writes.

## Architecture decisions

The working application is a Next.js App Router project. Pages and the HTTP API live in the same process. That choice keeps local setup small and avoids a second required backend.

An optional FastAPI service in `api/` exposes a smaller subset of desk endpoints. The Next.js API is the backend used by the UI.

PostgreSQL is the system of record. If PostgreSQL is unavailable in local development, the desk uses embedded PGlite and applies the same SQL migrations.

MongoDB and Redis are optional accelerators. Notes, chat transcripts, cache entries, and conversation memory fall back to SQL or process memory when those stores are down.

The assistant has two execution paths:

1. Local intent classification plus authorized tools. This is the default when `OPENAI_API_KEY` is unset or `LEDGERMIND_FORCE_TOOLS=1`.
2. An optional OpenAI tool loop when a key is present. Tool results still come from the same desk functions.

## Component interactions

```mermaid
flowchart TD
  User[Financial analyst] --> UI[Next.js pages]
  UI --> API[Next.js API routes]
  API --> Agent[AI agent]
  API --> Desk[Desk services]
  Agent --> Intent[Intent classifier]
  Intent --> Tools[Authorized tools]
  Tools --> Desk
  Desk --> SQL[(PostgreSQL or PGlite)]
  Desk --> Notes[MongoDB or SQL notes]
  Desk --> Cache[Redis or memory cache]
  Desk --> ML[Trained ML models]
  ML --> Risk[Risk monitor]
  ML --> Tickets[Ticket priority]
```

## Data flow

1. A page or assistant request hits `/api/*`.
2. The API loads the cookie session, applies the same-origin write guard, and boots seed data if the client table is empty.
3. Desk services query SQL, notes, and cache.
4. Risk and ticket scores come from `ml/models.json`.
5. The UI renders the JSON response. Assistant replies include citations to record IDs.

## External integrations

| Integration | Role | Required |
| --- | --- | --- |
| PostgreSQL | Clients, portfolios, holdings, tickets, audit, conversation state | Preferred |
| PGlite | Local SQL fallback | Automatic in development |
| MongoDB | Notes and chat transcripts | Optional |
| Redis | Cache and chat memory | Optional |
| OpenAI | Optional model tool loop | Optional |

There is no live market-data feed. Holding values are stored book values.

## Design limitations

- Authentication is a demo cookie session, not a user directory with passwords.
- All signed-in desk roles can see the same client records. There is no per-client ACL table.
- Holdings store asset, sector, value, and allocation. They do not store quantity or live prices.
- ML models are trained on a reproducible synthetic desk distribution.
- The optional FastAPI service does not implement the full Next.js API or the assistant.
- Cookie roles can be switched from the UI. This is suitable for a local demo, not for production identity.
