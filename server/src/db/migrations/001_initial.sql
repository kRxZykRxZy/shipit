-- Ship It control-plane schema. Apply to the Supabase PostgreSQL database.
create table if not exists public.projects (
  id text primary key, user_id text not null, name text not null, description text,
  created_at text not null, updated_at text not null
);
create index if not exists projects_user_idx on public.projects(user_id,created_at desc);
create table if not exists public.project_files (
  project_id text not null references public.projects(id) on delete cascade,
  path text not null, content text not null, updated_at text not null,
  primary key(project_id,path)
);
create table if not exists public.runtime_apps (
  id text primary key, user_id text not null, project_id text not null unique references public.projects(id) on delete cascade,
  sandbox_id text, port integer not null, process_id text,
  public_token_hash text not null unique, public_token_encrypted text not null,
  preview_url text, preview_token_encrypted text, root_path text not null,
  status text not null, last_request_at text, created_at text not null, updated_at text not null
);
create index if not exists runtime_apps_status_idx on public.runtime_apps(status);
create index if not exists runtime_apps_user_idx on public.runtime_apps(user_id);
create table if not exists public.api_keys (
  id text primary key, user_id text not null, name text not null, prefix text not null,
  key_hash text not null unique, last_used_at text, created_at text not null, revoked_at text
);
create index if not exists api_keys_user_idx on public.api_keys(user_id);
create table if not exists public.build_jobs (
  id text primary key, user_id text not null, project_id text not null references public.projects(id) on delete cascade,
  status text not null, logs text not null default '', exit_code integer, billed_seconds integer not null default 0,
  started_at text, finished_at text, created_at text not null, updated_at text not null
);
create index if not exists build_jobs_user_idx on public.build_jobs(user_id,created_at desc);
create table if not exists public.build_usage (
  user_id text not null, month text not null, used_seconds integer not null default 0,
  updated_at text not null, primary key(user_id,month)
);
create table if not exists public.subscriptions (
  user_id text primary key, membership_id text, plan_id text not null, status text not null,
  current_period_end text, updated_at text not null
);
create table if not exists public.webhook_events (
  provider text not null, event_id text not null, event_type text not null,
  created_at text not null, primary key(provider,event_id)
);
-- This app connects with the Supabase PostgreSQL connection string from the server only.
-- Never use an anon key to access these platform tables.
