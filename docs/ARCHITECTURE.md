# Architecture

## Frontend

The UI is a Next.js 16 App Router application in `src/app`.

| Route | Purpose |
| --- | --- |
| `/` | Overview KPIs, sector allocation, priority queue, risk distribution, activity |
| `/clients` | Search, filter, sort, create, and edit clients |
| `/clients/[id]` | Client profile, holdings, notes, tickets, and risk |
| `/portfolios` | Portfolio list and create |
| `/portfolios/[id]` | Holdings create, update, and delete |
| `/notes` | Research note search, filter, edit, and delete |
| `/tickets` | Ticket search, assignment, history, and ML priority |
| `/risk` | Risk board, filters, and alerts |
| `/assistant` | Chat, citations, and write confirmation |
| `/audit` | Audit log for leads and admins |
| `/search` | Cross-desk search |

Shared chrome lives in `src/components/desk`. UI primitives live in `src/components/ui`.

## Backend

The backend used by the UI is `src/app/api/[...slug]/route.ts`. It handles GET, POST, PATCH, and DELETE for desk resources and the assistant.

Domain logic lives in:

- `src/lib/desk.ts` — SQL queries and writes
- `src/lib/stores.ts` — MongoDB, Redis, and fallbacks
- `src/lib/agent.ts` — assistant orchestration
- `src/lib/intent.ts` — local intent classification
- `src/lib/tools.ts` — authorized tools
- `src/lib/ml.ts` — model inference
- `src/lib/session.ts` — cookie session and role checks
- `src/lib/db.ts` — PostgreSQL or PGlite access and migrations

`api/main.py` is an optional FastAPI service on port 43128. It is not required to run the desk.

## Service boundaries

```text
UI pages
  -> /api catch-all route
    -> session and origin checks
    -> desk services / agent
      -> SQL, notes store, cache, ML models
```

The agent does not query the database directly for answers. It calls tools, and tools call desk services.

## Database communication

`src/lib/db.ts` chooses a database in this order:

1. `DATABASE_URL` if set
2. Local PostgreSQL at `postgresql://ledgermind:ledgermind@127.0.0.1:5432/ledgermind` in development
3. Embedded PGlite in `.pglite`

Migrations in `migrations/` run on process start. `scripts/migrate.mjs` applies the same files during `npm run build` when `DATABASE_URL` is set.

## Request lifecycle

1. The browser requests a page or `/api/...`.
2. API handlers call `ensureSeed()`.
3. `getSessionUser()` reads `lm_role` and `lm_name`. Missing cookies default to analyst Alex Morgan.
4. Writes check `canWrite`, the same-origin guard, and a short duplicate-submit window.
5. Client deletes and audit reads require lead or admin.
6. Successful writes append `audit_logs`.
7. The handler returns JSON with `cache-control: private, no-store`.
