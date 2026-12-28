-- Remove Daytona runtime metadata and metered build usage.
alter table public.runtime_apps add column if not exists connection_id text;
alter table public.runtime_apps add column if not exists public_url text;
update public.runtime_apps set status='stopped', connection_id=null, public_url=null where status in ('starting','running');
alter table public.runtime_apps drop column if exists sandbox_id;
alter table public.runtime_apps drop column if exists runtime_cpu;
alter table public.runtime_apps drop column if exists runtime_memory_gb;
alter table public.runtime_apps drop column if exists public_token_hash;
alter table public.runtime_apps drop column if exists public_token_encrypted;
alter table public.runtime_apps drop column if exists preview_url;
alter table public.runtime_apps drop column if exists preview_token_encrypted;
alter table public.build_jobs drop column if exists billed_seconds;
drop table if exists public.build_usage;
