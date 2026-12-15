-- Ragco HQ / migration 5
-- Ragco admins upload supplier logos from the supplier page.
-- Logos are public brand marks, so they live in a public bucket; only
-- group admins can set a supplier's logo (suppliers RLS), and uploads go
-- through short-lived signed URLs the server issues after checking that.

alter table public.suppliers
  add column if not exists logo_path text check (char_length(logo_path) <= 300);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('logos', 'logos', true, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = true,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

grant select, insert, update, delete on public.suppliers to authenticated;
