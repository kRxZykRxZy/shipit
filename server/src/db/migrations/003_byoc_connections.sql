-- BYOC: credentials are encrypted by the application before persistence.
create table if not exists public.byoc_connections (
  id text primary key, user_id text not null, name text not null,
  provider text not null check (provider in ('aws','gcp','ssh')),
  host text not null, ssh_port integer not null default 22, username text not null,
  private_key_encrypted text not null, host_fingerprint text not null,
  base_path text not null default '/opt/shipit', app_port integer not null default 3000,
  public_url text, created_at text not null, updated_at text not null
);
create index if not exists byoc_connections_user_idx on public.byoc_connections(user_id);
