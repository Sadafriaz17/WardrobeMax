-- =========================================================
-- WardrobeMax — Supabase (Postgres) Schema
-- Converted from MySQL, with per-user data isolation via RLS
-- Run this in: Supabase Dashboard -> SQL Editor -> New query
-- =========================================================

-- Supabase already has pgcrypto enabled, but this is safe to re-run
create extension if not exists "pgcrypto";

-- -----------------------------------------------------------
-- 1. ENUM TYPES  (MySQL ENUM -> Postgres native enum type)
-- -----------------------------------------------------------
create type formality_type        as enum ('casual', 'semi-formal', 'formal');
create type season_type           as enum ('summer', 'winter', 'all-season');
create type outfit_role           as enum ('top', 'bottom', 'outerwear', 'shoes', 'accessory');
create type sender_type           as enum ('user', 'assistant');
create type tryon_status          as enum ('pending', 'processing', 'completed', 'failed');
-- Styling signal for the AI stylist (dress vs. shirt+jeans, etc). Matches
-- app/models.py's style_preference_enum on the current MySQL schema.
create type style_preference_type as enum ('feminine', 'masculine', 'no_preference');
-- Event-driven jobs (RabbitMQ) -- see docs/jobs-table-migration.sql.
create type job_type              as enum ('tryon', 'item_process');
create type job_status            as enum ('queued', 'processing', 'ready', 'failed');
create type wardrobe_item_status  as enum ('processing', 'ready', 'failed');

-- -----------------------------------------------------------
-- 2. HELPER: auto-update `updated_at` on any row change
--    (MySQL's `ON UPDATE CURRENT_TIMESTAMP` has no Postgres
--    equivalent — this trigger function replaces it)
-- -----------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

-- -----------------------------------------------------------
-- 3. USERS  (linked to Supabase Auth — this is what gives
--    you REAL unique users instead of a hardcoded default)
-- -----------------------------------------------------------
create table public.users (
    id                uuid primary key references auth.users(id) on delete cascade,
    username          text,
    email             text unique,
    style_preference  style_preference_type not null default 'no_preference',
    -- Saved try-on "model" photo (the person photo, not a garment) so it
    -- doesn't have to be re-uploaded every time on the Try-On screen.
    -- Public Supabase Storage URL, same wardrobe-images bucket/pathing as
    -- everything else -- see backend/app/main.py's _upload_to_storage.
    model_image_url   text,
    -- Cached "Today's Pick" (Hub's 4th doorway) -- one AI outfit pick per
    -- calendar day, regenerated only when today_pick_date is stale. See
    -- docs/todays-pick-migration.sql and GET /api/wardrobe/todays-pick.
    today_pick        jsonb,
    today_pick_date   date,
    created_at        timestamptz not null default now(),
    updated_at        timestamptz not null default now()
);

create trigger trg_users_updated_at
before update on public.users
for each row execute function public.set_updated_at();

-- Auto-create a `public.users` profile row the moment someone
-- signs up through Supabase Auth (email/password, Google, etc).
-- style_preference is read from the signup call's user metadata
-- (e.g. supabase.auth.signUp({ options: { data: { style_preference: "feminine" } } })
-- so the frontend's existing signup-time picker (AuthScreen.jsx) still works.
-- Falls back to 'no_preference' if it's missing or not a valid enum value,
-- rather than failing the whole signup.
create or replace function public.handle_new_user()
returns trigger as $$
declare
  v_style_pref style_preference_type;
begin
  begin
    v_style_pref := (new.raw_user_meta_data->>'style_preference')::style_preference_type;
  exception when others then
    v_style_pref := 'no_preference';
  end;

  insert into public.users (id, username, email, style_preference)
  values (
    new.id,
    split_part(new.email, '@', 1),
    new.email,
    coalesce(v_style_pref, 'no_preference')
  );
  return new;
end;
$$ language plpgsql security definer set search_path = public;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- -----------------------------------------------------------
-- 4. WARDROBE ITEMS
-- -----------------------------------------------------------
create table public.wardrobe_items (
    id          uuid primary key default gen_random_uuid(),
    user_id     uuid not null references public.users(id) on delete cascade,
    image_url   text not null,
    -- Nullable: null until the item.jobs worker finishes background-removal
    -- + tagging (status='processing' until then). See jobs-table-migration.sql.
    type        text,
    color       text,
    formality   formality_type,
    season      season_type,
    status      wardrobe_item_status not null default 'ready',
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);

create index idx_wardrobe_items_user_id   on public.wardrobe_items(user_id);
create index idx_wardrobe_items_type      on public.wardrobe_items(type);
create index idx_wardrobe_items_formality on public.wardrobe_items(formality);
create index idx_wardrobe_items_season    on public.wardrobe_items(season);

create trigger trg_wardrobe_items_updated_at
before update on public.wardrobe_items
for each row execute function public.set_updated_at();

-- -----------------------------------------------------------
-- 5. OUTFITS
-- -----------------------------------------------------------
create table public.outfits (
    id          uuid primary key default gen_random_uuid(),
    user_id     uuid not null references public.users(id) on delete cascade,
    name        text not null,
    occasion    text,
    created_at  timestamptz not null default now()
);

create index idx_outfits_user_id on public.outfits(user_id);

create table public.outfit_items (
    id                bigint generated always as identity primary key,
    outfit_id         uuid not null references public.outfits(id) on delete cascade,
    wardrobe_item_id  uuid not null references public.wardrobe_items(id) on delete cascade,
    role              outfit_role not null,
    unique (outfit_id, wardrobe_item_id)
);

-- -----------------------------------------------------------
-- 6. CHAT SESSIONS + MESSAGES
-- -----------------------------------------------------------
create table public.chat_sessions (
    id          uuid primary key default gen_random_uuid(),
    user_id     uuid not null references public.users(id) on delete cascade,
    started_at  timestamptz not null default now(),
    ended_at    timestamptz
);

create index idx_chat_sessions_user_id on public.chat_sessions(user_id);

create table public.chat_messages (
    id          bigint generated always as identity primary key,
    session_id  uuid not null references public.chat_sessions(id) on delete cascade,
    sender      sender_type not null,
    message     text not null,
    created_at  timestamptz not null default now()
);

create index idx_chat_messages_session_id on public.chat_messages(session_id);

-- -----------------------------------------------------------
-- 7. STYLIST RECOMMENDATIONS
-- -----------------------------------------------------------
create table public.stylist_recommendations (
    id          uuid primary key default gen_random_uuid(),
    session_id  uuid references public.chat_sessions(id) on delete set null,
    user_id     uuid not null references public.users(id) on delete cascade,
    reasoning   text not null,
    created_at  timestamptz not null default now()
);

create index idx_recommendations_session_id on public.stylist_recommendations(session_id);
create index idx_recommendations_user_id    on public.stylist_recommendations(user_id);

create table public.recommendation_items (
    id                 bigint generated always as identity primary key,
    recommendation_id  uuid not null references public.stylist_recommendations(id) on delete cascade,
    wardrobe_item_id   uuid not null references public.wardrobe_items(id) on delete cascade,
    unique (recommendation_id, wardrobe_item_id)
);

-- -----------------------------------------------------------
-- 8. TRY-ON REQUESTS
-- -----------------------------------------------------------
create table public.tryon_requests (
    id                 uuid primary key default gen_random_uuid(),
    user_id            uuid not null references public.users(id) on delete cascade,
    person_image_url   text not null,
    status             tryon_status not null default 'pending',
    result_image_url   text,
    error_message      text,
    created_at         timestamptz not null default now(),
    completed_at       timestamptz
);

create index idx_tryon_requests_user_id on public.tryon_requests(user_id);
create index idx_tryon_requests_status  on public.tryon_requests(status);

create table public.tryon_request_items (
    id                 bigint generated always as identity primary key,
    tryon_request_id   uuid not null references public.tryon_requests(id) on delete cascade,
    wardrobe_item_id   uuid not null references public.wardrobe_items(id) on delete cascade,
    unique (tryon_request_id, wardrobe_item_id)
);

-- Index the join columns so the try-on history endpoint's batched garment
-- lookups (tryon_request_items -> wardrobe_items) use index scans instead of
-- full table scans. Without these, the history view slows down as the tables
-- grow.
create index idx_tryon_request_items_request_id on public.tryon_request_items(tryon_request_id);
create index idx_tryon_request_items_wardrobe_item_id on public.tryon_request_items(wardrobe_item_id);

-- -----------------------------------------------------------
-- 9. JOBS  (RabbitMQ job tracking -- the DB is the source of
--    truth for status, RabbitMQ is transport only. See
--    docs/jobs-table-migration.sql for the full writeup.)
-- -----------------------------------------------------------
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

create index idx_jobs_user_id on public.jobs(user_id);
create index idx_jobs_status  on public.jobs(status);

-- =========================================================
-- 10. ROW LEVEL SECURITY — this is what actually makes each
--    user's data private and separate from every other user
-- =========================================================
alter table public.users                    enable row level security;
alter table public.wardrobe_items            enable row level security;
alter table public.outfits                   enable row level security;
alter table public.outfit_items              enable row level security;
alter table public.chat_sessions             enable row level security;
alter table public.chat_messages             enable row level security;
alter table public.stylist_recommendations   enable row level security;
alter table public.recommendation_items      enable row level security;
alter table public.tryon_requests            enable row level security;
alter table public.tryon_request_items       enable row level security;
alter table public.jobs                      enable row level security;

-- USERS: a user can only see/edit their own profile row
create policy "users can view own profile"
  on public.users for select using (auth.uid() = id);
create policy "users can update own profile"
  on public.users for update using (auth.uid() = id);

-- WARDROBE ITEMS: full CRUD, own rows only
create policy "own wardrobe items - select"
  on public.wardrobe_items for select using (auth.uid() = user_id);
create policy "own wardrobe items - insert"
  on public.wardrobe_items for insert with check (auth.uid() = user_id);
create policy "own wardrobe items - update"
  on public.wardrobe_items for update using (auth.uid() = user_id);
create policy "own wardrobe items - delete"
  on public.wardrobe_items for delete using (auth.uid() = user_id);

-- OUTFITS
create policy "own outfits - select" on public.outfits for select using (auth.uid() = user_id);
create policy "own outfits - insert" on public.outfits for insert with check (auth.uid() = user_id);
create policy "own outfits - update" on public.outfits for update using (auth.uid() = user_id);
create policy "own outfits - delete" on public.outfits for delete using (auth.uid() = user_id);

-- OUTFIT_ITEMS (no user_id column directly -> check via parent outfit)
create policy "own outfit items - all"
  on public.outfit_items for all
  using (exists (select 1 from public.outfits o where o.id = outfit_id and o.user_id = auth.uid()))
  with check (exists (select 1 from public.outfits o where o.id = outfit_id and o.user_id = auth.uid()));

-- CHAT SESSIONS
create policy "own chat sessions - select" on public.chat_sessions for select using (auth.uid() = user_id);
create policy "own chat sessions - insert" on public.chat_sessions for insert with check (auth.uid() = user_id);
create policy "own chat sessions - update" on public.chat_sessions for update using (auth.uid() = user_id);
create policy "own chat sessions - delete" on public.chat_sessions for delete using (auth.uid() = user_id);

-- CHAT MESSAGES (via parent session)
create policy "own chat messages - all"
  on public.chat_messages for all
  using (exists (select 1 from public.chat_sessions s where s.id = session_id and s.user_id = auth.uid()))
  with check (exists (select 1 from public.chat_sessions s where s.id = session_id and s.user_id = auth.uid()));

-- STYLIST RECOMMENDATIONS
create policy "own recommendations - select" on public.stylist_recommendations for select using (auth.uid() = user_id);
create policy "own recommendations - insert" on public.stylist_recommendations for insert with check (auth.uid() = user_id);
create policy "own recommendations - update" on public.stylist_recommendations for update using (auth.uid() = user_id);
create policy "own recommendations - delete" on public.stylist_recommendations for delete using (auth.uid() = user_id);

-- RECOMMENDATION_ITEMS (via parent recommendation)
create policy "own recommendation items - all"
  on public.recommendation_items for all
  using (exists (select 1 from public.stylist_recommendations r where r.id = recommendation_id and r.user_id = auth.uid()))
  with check (exists (select 1 from public.stylist_recommendations r where r.id = recommendation_id and r.user_id = auth.uid()));

-- TRYON REQUESTS
create policy "own tryon requests - select" on public.tryon_requests for select using (auth.uid() = user_id);
create policy "own tryon requests - insert" on public.tryon_requests for insert with check (auth.uid() = user_id);
create policy "own tryon requests - update" on public.tryon_requests for update using (auth.uid() = user_id);
create policy "own tryon requests - delete" on public.tryon_requests for delete using (auth.uid() = user_id);

-- TRYON_REQUEST_ITEMS (via parent request)
create policy "own tryon request items - all"
  on public.tryon_request_items for all
  using (exists (select 1 from public.tryon_requests t where t.id = tryon_request_id and t.user_id = auth.uid()))
  with check (exists (select 1 from public.tryon_requests t where t.id = tryon_request_id and t.user_id = auth.uid()));

-- JOBS: users can create and read their own jobs; only the backend, via the
-- service-role key (bypasses RLS entirely), writes status/result/error --
-- no update/delete policy for regular users on this table.
create policy "own jobs - select" on public.jobs for select using (auth.uid() = user_id);
create policy "own jobs - insert" on public.jobs for insert with check (auth.uid() = user_id);

-- =========================================================
-- 11. SEED DATA
-- NOTE: You can no longer hardcode 'test_user_1' — every user_id
-- must be a real UUID that exists in auth.users. To seed test data:
--   1. Sign up a test account via Supabase Auth (dashboard -> Authentication -> Add user)
--   2. Copy that user's UUID from the Authentication tab
--   3. Replace 'YOUR-TEST-USER-UUID-HERE' below and run this block
-- =========================================================
/*
insert into public.wardrobe_items (user_id, image_url, type, color, formality, season) values
    ('YOUR-TEST-USER-UUID-HERE', 'https://cdn.wardrobemax.dev/mock/tshirt_white.jpg', 'T-Shirt', 'White', 'casual', 'summer'),
    ('YOUR-TEST-USER-UUID-HERE', 'https://cdn.wardrobemax.dev/mock/jeans_blue.jpg', 'Jeans', 'Blue', 'casual', 'all-season'),
    ('YOUR-TEST-USER-UUID-HERE', 'https://cdn.wardrobemax.dev/mock/sneakers_white.jpg', 'Sneakers', 'White', 'casual', 'all-season');
*/
