# Security

This document describes the current implementation. It is a local research desk, not a hardened multi-tenant production system.

## Authentication

There is no password login. The session is two cookies:

- `lm_role`: `analyst`, `lead`, or `admin`
- `lm_name`: display name

Missing cookies default to analyst Alex Morgan. Anyone who can open the app can switch roles from the user menu.

## Authorization

- Analyst, lead, and admin can write desk records.
- Lead and admin can read audit logs and delete clients.
- The assistant uses the same role checks as the UI.
- There is no per-client access control list.

## Environment variables

Secrets and connection strings belong in `.env.local` or the host environment. `.env.example` lists the supported names with empty or local demo values.

Do not commit `.env`, `.env.local`, or `.env.production`.

## Secrets management

The repository scan for this publication found no committed OpenAI keys or production database passwords. Local demo credentials in `docker-compose.yml` and the development PostgreSQL fallback are `ledgermind` / `ledgermind`. Replace them before any shared deployment.

If a real key is ever committed, rotate it. Adding the file to `.gitignore` does not remove it from earlier commits.

## Data protection

- Seeded client emails use `finance.com` sample addresses.
- `.pglite`, Redis dumps, and local datasets are gitignored.
- API responses use `cache-control: private, no-store`.
- Agent logs omit emails and phone numbers.

## AI tool permissions

The assistant can call only the tools in `src/lib/tools.ts`. Write tools create drafts. Records change after `POST /api/agent/confirm`.

The optional OpenAI path receives the same tool list. Without a key, the local planner is used.

## Database security

- SQL access uses parameterized queries through `pg` or PGlite.
- Migrations run at startup.
- Production-style published mode requires `DATABASE_URL` and does not silently use PGlite for request handling.

## Additional controls

- Same-origin guard on mutating API requests
- Duplicate-submit window for client create, ticket create, and draft confirm
- Audit log for writes

## Remaining gaps

- Demo cookie authentication
- Optional FastAPI CORS allows all origins
- No rate limiting beyond the short duplicate-submit window
- No encryption-at-rest configuration in this repository
