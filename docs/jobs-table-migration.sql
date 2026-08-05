-- =========================================================
-- WardrobeMax — Event-Driven Jobs Migration
-- Adds the `jobs` table (RabbitMQ job tracking -- the DB is the
-- source of truth for status, RabbitMQ is transport only) and
-- makes `wardrobe_items` support an async "processing -> ready"
-- lifecycle the same way `tryon_requests` already does via its
-- `tryon_status` enum.
--
-- Run this in: Supabase Dashboard -> SQL Editor -> New query
-- =========================================================

-- -----------------------------------------------------------
-- 1. JOBS TABLE
-- -----------------------------------------------------------
-- job_id doubles as the RabbitMQ message's own job_id field, so a worker
-- can look up/update the same row the message refers to. user_id is not
-- part of the original job-record spec but is required in practice: the
-- worker runs with the service-role key (no per-request bearer token, so
-- no RLS to lean on) and must scope every query explicitly, and this
-- table's own RLS policies (below) need it the same way tryon_requests'
-- already do.
create type job_type   as enum ('tryon', 'item_process');
create type job_status as enum ('queued', 'processing', 'ready', 'failed');

create table public.jobs (
    job_id      uuid primary key default gen_random_uuid(),
    user_id     uuid not null references public.users(id) on delete cascade,
    type        job_type not null,
    status      job_status not null default 'queued',
    payload     jsonb not null,
    result      jsonb,
    error       text,
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);

create trigger trg_jobs_updated_at
before update on public.jobs
for each row execute function public.set_updated_at();

alter table public.jobs enable row level security;

create policy "own jobs - select" on public.jobs for select using (auth.uid() = user_id);
create policy "own jobs - insert" on public.jobs for insert with check (auth.uid() = user_id);
-- No update/delete policy for regular users -- only the backend (via the
-- service-role key, which bypasses RLS entirely) writes status/result/error.
-- Regular users can create and read their own jobs, never mutate them directly.

-- -----------------------------------------------------------
-- 2. WARDROBE_ITEMS: support the same async lifecycle
-- -----------------------------------------------------------
-- Today every tag column is NOT NULL, so a "processing" placeholder row
-- can't exist yet. Relax those to nullable (the worker fills them in once
-- tagging finishes) and add a status column, mirroring tryon_status.
create type wardrobe_item_status as enum ('processing', 'ready', 'failed');

alter table public.wardrobe_items
  add column if not exists status wardrobe_item_status not null default 'ready';

alter table public.wardrobe_items alter column type      drop not null;
alter table public.wardrobe_items alter column color     drop not null;
alter table public.wardrobe_items alter column formality drop not null;
alter table public.wardrobe_items alter column season    drop not null;

comment on column public.wardrobe_items.status is
  'processing = uploaded, background-removal + tagging not finished yet (tag columns null); ready = tagged and usable; failed = worker error, see error handling in the item.jobs consumer.';
