# API Reference

The UI talks to the Next.js API under `/api`. There is no separate API token. The desk uses cookie session fields `lm_role` and `lm_name`.

Default local base URL: `http://127.0.0.1:43127`. Tests currently default to `http://127.0.0.1:43129` if `LEDGERMIND_URL` is unset.

Write requests from another site are refused when `sec-fetch-site` is present and is not `same-origin` or `none`.

Errors use `{ "error": "message" }` with 400, 403, 404, 409, or 500.

## Session and health

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/health` | None | Store status |
| GET | `/api/session` | Cookie | Current user and store status |
| POST | `/api/session` | None | Set demo name and role cookies |

POST `/api/session` body: `{ "name": "Alex Morgan", "role": "analyst" | "lead" | "admin" }`

## Desk reads

| Method | Path | Query | Description |
| --- | --- | --- | --- |
| GET | `/api/overview` | | KPIs, allocation, queues, activity |
| GET | `/api/ml/metrics` | | Checked-in model metrics |
| GET | `/api/clients` | `q`, `risk`, `sort` | Client list |
| GET | `/api/clients/:id` | | Client, book, notes, tickets |
| GET | `/api/portfolios` | `q` | Portfolio list |
| GET | `/api/portfolios/:id` | | Portfolio and holdings |
| GET | `/api/notes` | `q`, `clientId`, `portfolioId`, `from`, `to` | Notes |
| GET | `/api/notes/:id` | | One note |
| GET | `/api/tickets` | `status`, `priority`, `q` | Tickets |
| GET | `/api/tickets/:id` | | Ticket and history |
| GET | `/api/tickets/:id/explain` | | Ticket plus ML explanation |
| GET | `/api/risk` | | Risk board |
| GET | `/api/audit` | | Audit log; lead or admin only |
| GET | `/api/search` | `q` | Cross-desk search |
| GET | `/api/agent/history` | `sessionId` | Chat history |

## Desk writes

All writes require a role that can write. Analyst, lead, and admin can write. Client delete requires lead or admin.

| Method | Path | Body | Description |
| --- | --- | --- | --- |
| POST | `/api/clients` | `name`, `email`, optional profile fields | Create client |
| PATCH | `/api/clients/:id` | Profile fields | Update client |
| DELETE | `/api/clients/:id` | | Delete client |
| POST | `/api/portfolios` | `clientId`, `name`, `value`, `quarterReturn` | Create portfolio |
| POST | `/api/holdings` | `portfolioId`, `asset`, `sector`, `value` | Create holding |
| PATCH | `/api/holdings/:id` | Holding fields | Update holding |
| DELETE | `/api/holdings/:id` | | Delete holding |
| POST | `/api/notes` | `title`, `body`, optional links and tags | Create note |
| PATCH | `/api/notes/:id` | Note fields | Update note |
| DELETE | `/api/notes/:id` | | Delete note |
| POST | `/api/tickets` | `clientId`, `title`, `body`, `category` | Create ticket; priority from the ticket model |
| PATCH | `/api/tickets/:id` | Status, assignee, and other ticket fields | Update ticket |

## Assistant

| Method | Path | Body | Description |
| --- | --- | --- | --- |
| POST | `/api/agent/chat` | `sessionId`, `message` | Ask the assistant |
| POST | `/api/agent/confirm` | `draftId` | Apply a drafted write |
| POST | `/api/agent/cancel` | `draftId` | Cancel a draft |

Chat response:

```json
{
  "answer": "CLIENTS WITH PORTFOLIOS ...",
  "citations": [{ "label": "John Smith", "id": "CLT-00124" }],
  "draft": null,
  "mode": "tools",
  "toolsUsed": ["list_clients_with_portfolios"],
  "intent": "LIST_CLIENTS_WITH_PORTFOLIOS"
}
```

## Optional FastAPI service

`api/main.py` listens on port 43128 when started separately. It exposes `/health`, `/clients`, `/overview`, `/tickets`, `/notes`, and `/audit`. Role is read from the `x-role` header. This service is optional and incomplete relative to the Next.js API.
