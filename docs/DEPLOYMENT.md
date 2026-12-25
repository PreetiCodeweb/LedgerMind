# Deployment

## Actual architecture

The deployable application is the Next.js desk. It serves pages and `/api` from one Node process.

PostgreSQL is required for a published deployment. `src/lib/db.ts` refuses to serve requests from PGlite when `CURSOR_APP_ID` is set and `DATABASE_URL` is missing.

MongoDB and Redis remain optional. The desk falls back if they are unavailable.

The FastAPI container in `docker-compose.yml` is optional and is not required by the Next.js UI.

## Environment variables

| Name | Required in production | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection |
| `DATABASE_URL_UNPOOLED` | No | Used by `scripts/migrate.mjs` when set |
| `MONGO_URL` | No | Notes and chat transcripts |
| `REDIS_URL` | No | Cache and chat memory |
| `OPENAI_API_KEY` | No | Optional model tool loop |
| `LEDGERMIND_FORCE_TOOLS` | No | Force the local planner |

## Database requirements

- PostgreSQL that accepts the connection in `DATABASE_URL`
- Permission to create and alter the tables in `migrations/`
- Enough storage for seeded or imported desk records

On first boot with an empty `clients` table, `ensureSeed()` inserts the sample desk.

## Production build

```bash
npm ci
npm run build
npm start
```

`npm start` listens on `127.0.0.1:43127`. Put a reverse proxy in front of that process if the app is exposed beyond localhost.

## Docker notes

`docker-compose.yml` starts Postgres, Mongo, Redis, and the optional FastAPI service. It does not currently define a Next.js service. Run the Node app separately.

Replace the compose demo password before using those containers outside a local machine.

## Health check

`GET /api/health` returns store status for postgres, mongodb, and redis.
