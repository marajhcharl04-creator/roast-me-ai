-- ═══════════════════════════════════════════════════════════════════════════
-- Roast Me AI — Storage: roast-images bucket
-- Migration 002
-- ═══════════════════════════════════════════════════════════════════════════

-- Private bucket (no public access)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'roast-images',
  'roast-images',
  false,
  5242880,  -- 5 MB
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic']
)
on conflict (id) do update
  set file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types,
      public = false;

-- ─── Policies ───────────────────────────────────────────────────────────────
-- Authenticated users upload to their own folder: roast-images/<user_id>/...

create policy "roast_images_upload_own_folder"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'roast-images'
  and (storage.foldername(name))[1] = auth.uid()::text
);

-- Read own images only
create policy "roast_images_read_own"
on storage.objects for select to authenticated
using (
  bucket_id = 'roast-images'
  and (storage.foldername(name))[1] = auth.uid()::text
);

-- Delete own images only
create policy "roast_images_delete_own"
on storage.objects for delete to authenticated
using (
  bucket_id = 'roast-images'
  and (storage.foldername(name))[1] = auth.uid()::text
);

-- No public access: no policies for anon role. Service role bypasses RLS
-- (used by the Edge Function to read images for AI processing).
