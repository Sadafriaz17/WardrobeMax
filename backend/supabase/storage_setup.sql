-- =========================================================
-- WardrobeMax — Supabase Storage setup
-- Run this in: Supabase Dashboard -> SQL Editor -> New query
-- (after backend/supabase/schema.sql)
-- =========================================================
--
-- Replaces local-disk image storage (backend/static/uploads/ + an ngrok
-- tunnel so Modal could fetch them) with a real Storage bucket. Objects are
-- uploaded under a per-user folder (<user_id>/<filename>), and the bucket
-- is public so Modal (and <img> tags) can fetch images via a plain HTTPS
-- URL with no auth required.
--
-- NOTE: "public" here means anyone with the exact URL can view an image --
-- URLs are unguessable (folder is a UUID, filename is a UUID), but this is
-- not the same as per-user read privacy. Fine for a prototype; revisit with
-- signed URLs if that matters later.

insert into storage.buckets (id, name, public)
values ('wardrobe-images', 'wardrobe-images', true)
on conflict (id) do nothing;

-- Only the owner can upload into their own folder. storage.foldername(name)
-- splits the object path on "/" -- e.g. for "3fa8.../abc123.jpg" it returns
-- {'3fa8...', 'abc123.jpg'}, so [1] is the first path segment.
create policy "Users can upload their own images"
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'wardrobe-images'
  and (storage.foldername(name))[1] = auth.uid()::text
);

create policy "Users can update their own images"
on storage.objects for update
to authenticated
using (
  bucket_id = 'wardrobe-images'
  and (storage.foldername(name))[1] = auth.uid()::text
);

create policy "Users can delete their own images"
on storage.objects for delete
to authenticated
using (
  bucket_id = 'wardrobe-images'
  and (storage.foldername(name))[1] = auth.uid()::text
);

-- Public bucket -- anyone (including Modal, which has no user session) can
-- read any object by URL. Required so the try-on model can fetch images.
create policy "Public read access for wardrobe images"
on storage.objects for select
to public
using (bucket_id = 'wardrobe-images');
