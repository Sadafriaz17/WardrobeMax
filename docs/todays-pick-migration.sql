-- =========================================================
-- WardrobeMax — "Today's Pick" Migration
-- Adds a per-day cached AI outfit pick to `users`, so the Hub's
-- 4th doorway generates once per calendar day per user instead
-- of calling the LLM on every Hub visit.
--
-- Run this in: Supabase Dashboard -> SQL Editor -> New query
-- =========================================================

alter table public.users
  add column if not exists today_pick      jsonb,
  add column if not exists today_pick_date date;

comment on column public.users.today_pick is
  'Cached AI Stylist pick for today: {"occasion": str, "outfit": {top,bottom,shoes,accessory}, "reasoning": str}. Regenerated once per calendar day (see today_pick_date) by GET /api/wardrobe/todays-pick, not a live chat turn -- no session_id/recommendation_id semantics apply.';
comment on column public.users.today_pick_date is
  'UTC calendar date (YYYY-MM-DD) today_pick was generated on. Compared against the server''s current date on each request to decide whether to reuse the cache or regenerate.';

-- No RLS policy changes needed: "users can view own profile" / "users can
-- update own profile" (backend/supabase/schema.sql) already cover any
-- column on this table.
