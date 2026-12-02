-- OwnerFound: public bucket for listing photos.
-- Anyone can view photos; signed-in users can upload or delete only inside a folder named after
-- their own user id (the app uploads to "<user id>/<random>.jpg").
-- Run after 0001_listings.sql, in the same SQL Editor.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('item-photos', 'item-photos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "upload photos to own folder"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'item-photos' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "delete own photos"
  on storage.objects for delete to authenticated
  using (bucket_id = 'item-photos' and (storage.foldername(name))[1] = auth.uid()::text);
