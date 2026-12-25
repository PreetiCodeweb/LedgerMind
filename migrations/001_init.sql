create table if not exists schema_migrations (
  name text primary key,
  applied_at timestamptz not null default now()
);

create table if not exists desk_users (
  id text primary key,
  name text not null,
  email text not null,
  role text not null,
  created_at timestamptz not null default now()
);

create table if not exists clients (
  id text primary key,
  name text not null,
  email text not null,
  tier text not null default 'Standard',
  status text not null default 'Active',
  phone text,
  city text,
  risk_score double precision not null default 0,
  risk_label text not null default 'Low',
  concentration double precision not null default 0,
  drawdown double precision not null default 0,
  note_flags integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists portfolios (
  id text primary key,
  client_id text not null references clients(id),
  name text not null,
  value double precision not null default 0,
  quarter_return double precision not null default 0,
  currency text not null default 'INR',
  updated_at timestamptz not null default now()
);

create table if not exists holdings (
  id text primary key,
  portfolio_id text not null references portfolios(id),
  asset text not null,
  sector text not null,
  value double precision not null default 0,
  allocation double precision not null default 0
);

create table if not exists tickets (
  id text primary key,
  client_id text not null references clients(id),
  title text not null,
  body text not null,
  category text not null,
  status text not null default 'Open',
  priority text not null default 'Medium',
  sla_hours integer not null default 24,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists audit_logs (
  id text primary key,
  actor text not null,
  role text not null,
  action text not null,
  entity text not null,
  entity_id text not null,
  detail text not null,
  source text not null default 'desk',
  created_at timestamptz not null default now()
);

create table if not exists research_notes (
  id text primary key,
  client_id text,
  title text not null,
  body text not null,
  tags text[] not null default '{}',
  author text not null,
  flags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists chat_transcripts (
  id text primary key,
  session_id text not null,
  role text not null,
  content text not null,
  citations jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists pending_actions (
  id text primary key,
  session_id text not null,
  kind text not null,
  payload jsonb not null,
  status text not null default 'draft',
  created_at timestamptz not null default now()
);

create index if not exists idx_portfolios_client on portfolios(client_id);
create index if not exists idx_holdings_portfolio on holdings(portfolio_id);
create index if not exists idx_tickets_client on tickets(client_id);
create index if not exists idx_tickets_status on tickets(status);
create index if not exists idx_audit_created on audit_logs(created_at desc);
