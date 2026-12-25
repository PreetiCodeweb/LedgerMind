alter table conversation_state add column if not exists last_query text;
alter table conversation_state add column if not exists last_intent text;
alter table conversation_state add column if not exists last_result jsonb not null default '{}'::jsonb;
alter table conversation_state add column if not exists entity_ids jsonb not null default '[]'::jsonb;
alter table conversation_state add column if not exists entity_kind text;
