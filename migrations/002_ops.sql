alter table tickets add column if not exists assignee text;

alter table research_notes add column if not exists portfolio_id text;

create table if not exists ticket_events (
  id text primary key,
  ticket_id text not null,
  actor text not null,
  action text not null,
  detail text not null,
  created_at timestamptz not null default now()
);

create table if not exists conversation_state (
  session_id text primary key,
  client_id text,
  ticket_id text,
  portfolio_id text,
  updated_at timestamptz not null default now()
);

create index if not exists idx_ticket_events_ticket on ticket_events(ticket_id, created_at desc);
create index if not exists idx_notes_client on research_notes(client_id);
