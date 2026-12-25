# Database Schema

PostgreSQL is the system of record. Local development can use PGlite with the same migrations.

## Entity relationship diagram

```mermaid
erDiagram
  clients ||--o{ portfolios : owns
  portfolios ||--o{ holdings : contains
  clients ||--o{ tickets : raises
  tickets ||--o{ ticket_events : history
  clients ||--o{ research_notes : annotated
  portfolios ||--o{ research_notes : annotated
  conversation_state }o--|| clients : remembers
```

`research_notes.client_id` and `research_notes.portfolio_id` are optional text fields. They are not declared as foreign keys.

## Tables

### schema_migrations

| Column | Type | Notes |
| --- | --- | --- |
| name | text | Primary key |
| applied_at | timestamptz | Applied time |

### desk_users

Demo desk users. Primary key `id`.

### clients

Primary key `id` such as `CLT-00124`.

Fields: name, email, tier, status, phone, city, risk_score, risk_label, concentration, drawdown, note_flags, created_at, updated_at.

### portfolios

Primary key `id`. Foreign key `client_id` references `clients(id)`.

Fields: name, value, quarter_return, currency, updated_at.

### holdings

Primary key `id`. Foreign key `portfolio_id` references `portfolios(id)`.

Fields: asset, sector, value, allocation. There is no quantity column.

### tickets

Primary key `id`. Foreign key `client_id` references `clients(id)`.

Fields: title, body, category, status, priority, sla_hours, assignee, created_at, updated_at.

### ticket_events

Primary key `id`. `ticket_id` is stored as text. Index: `(ticket_id, created_at desc)`.

### research_notes

Primary key `id`. Optional `client_id` and `portfolio_id`. Tags and flags are text arrays.

### chat_transcripts

Primary key `id`. `session_id`, role, content, citations.

### pending_actions

Assistant write drafts. Primary key `id`. Status starts as `draft`.

### conversation_state

Primary key `session_id`. Remembers client, ticket, portfolio, last query, last intent, last result, entity IDs, and entity kind.

### audit_logs

Primary key `id`. Actor, role, action, entity, entity_id, detail, source, created_at.

## Indexes

- `idx_portfolios_client` on `portfolios(client_id)`
- `idx_holdings_portfolio` on `holdings(portfolio_id)`
- `idx_tickets_client` on `tickets(client_id)`
- `idx_tickets_status` on `tickets(status)`
- `idx_audit_created` on `audit_logs(created_at desc)`
- `idx_ticket_events_ticket` on `ticket_events(ticket_id, created_at desc)`
- `idx_notes_client` on `research_notes(client_id)`

## Migration strategy

SQL files in `migrations/` are applied in filename order:

1. `001_init.sql` — core tables and indexes
2. `002_ops.sql` — assignee, note portfolio, ticket events, conversation state
3. `003_agent_memory.sql` — richer conversation memory columns

Applied names are stored in `schema_migrations`. Do not edit an already applied file; add a new numbered migration.

## Example queries

Clients that have at least one portfolio:

```sql
select c.id, c.name, count(p.id) as portfolio_count, coalesce(sum(p.value), 0) as total_value
from clients c
join portfolios p on p.client_id = c.id
group by c.id, c.name
order by c.name;
```

Holdings for John Smith's growth portfolio:

```sql
select h.asset, h.sector, h.value, h.allocation
from holdings h
join portfolios p on p.id = h.portfolio_id
where p.id = 'PF-00124'
order by h.value desc;
```

Open tickets for a client:

```sql
select id, title, priority, status
from tickets
where client_id = 'CLT-00124' and status = 'Open'
order by updated_at desc;
```
