-- Persist the actual CPU/RAM assigned to each running sandbox.
alter table public.runtime_apps add column if not exists runtime_cpu double precision not null default 1;
alter table public.runtime_apps add column if not exists runtime_memory_gb double precision not null default 1;
