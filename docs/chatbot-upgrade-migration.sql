-- =========================================================
-- WardrobeMax — Chatbot Upgrade Migration
-- Adds the per-session conversation_state JSON column to
-- chat_sessions (conversation memory: accumulated preferences,
-- structured outfit history, rolling message window, selected
-- color palette).
--
-- Run this in: Supabase Dashboard -> SQL Editor -> New query
-- =========================================================

-- Add the conversation_state column (JSONB) to chat_sessions.
-- The backend writes a JSON blob here after every LLM turn and
-- reads it back before the next turn, so follow-ups in the same
-- session have full context (occasion/weather/style/colors, prior
-- outfits, selected palette). RLS already scopes chat_sessions to
-- the caller's own rows, so state can never leak across users.
alter table public.chat_sessions
  add column if not exists conversation_state jsonb;

-- Index is unnecessary for a per-row JSON blob (we always fetch by
-- session id), but a comment documents the intent.
comment on column public.chat_sessions.conversation_state is
  'JSON blob of per-session conversation memory (preferences, outfit history, rolling message window, selected color palette). Written by the backend after each LLM turn.';