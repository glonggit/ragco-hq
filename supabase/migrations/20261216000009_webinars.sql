-- Ragco HQ / migration 9
-- Webinar recordings, hosted on Cloudflare Stream. Members and Ragco admins
-- watch; only Ragco admins add, edit or remove. Videos are private on
-- Cloudflare (signed URLs), so a video id alone does not let anyone watch.

create table public.webinars (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 200),
  description text check (char_length(description) <= 2000),
  -- The supplier who presented it, if any.
  supplier_id uuid references public.suppliers(id) on delete set null,
  recorded_on date,
  status text not null default 'uploading'
    check (status in ('uploading', 'processing', 'ready', 'failed')),
  -- Cloudflare Stream details, filled in by the portal's server.
  stream_uid text unique,
  stream_host text,
  upload_url text,
  duration_seconds integer check (duration_seconds >= 0),
  file_name text check (char_length(file_name) <= 200),
  size_bytes bigint check (size_bytes >= 0),
  source_path text check (char_length(source_path) <= 500),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index webinars_source_path_unique on public.webinars(source_path)
  where source_path is not null and deleted_at is null;
create index on public.webinars(recorded_on desc, created_at desc) where deleted_at is null and status = 'ready';

create trigger webinars_touch before update on public.webinars
  for each row execute function public.touch_updated_at();
create trigger audit_webinars after insert or update or delete on public.webinars
  for each row execute function public.audit_row();

alter table public.webinars enable row level security;

create policy webinars_read on public.webinars for select to authenticated
  using (coalesce(public.is_group_admin(), false)
         or (coalesce(public.is_member(), false) and status = 'ready' and deleted_at is null));
create policy webinars_admin_insert on public.webinars for insert to authenticated
  with check (coalesce(public.is_group_admin(), false));
create policy webinars_admin_update on public.webinars for update to authenticated
  using (coalesce(public.is_group_admin(), false)) with check (coalesce(public.is_group_admin(), false));
create policy webinars_admin_delete on public.webinars for delete to authenticated
  using (coalesce(public.is_group_admin(), false));

-- Members only ever see finished webinars; the upload link is cleared once
-- an upload finishes, so it is never visible to them.
create or replace function public.webinars_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status in ('processing', 'ready') then new.upload_url := null; end if;
  return new;
end $$;
create trigger webinars_guard before insert or update on public.webinars
  for each row execute function public.webinars_guard();
revoke all on function public.webinars_guard() from public, anon, authenticated;

grant select, insert, update, delete on public.webinars to authenticated;
grant all on public.webinars to service_role;
revoke all on public.webinars from anon;

-- ---------------------------------------------------------------------------
-- Server-only settings (e.g. the Cloudflare Stream signing key). Not exposed
-- through the API; only the portal's server (service role) can read or write.
-- ---------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
alter table private.settings enable row level security; -- no policies: only the server's functions read it
revoke all on private.settings from public, anon, authenticated;

create or replace function public.get_private_setting(p_key text) returns text
language sql stable security definer set search_path = '' as $$
  select value from private.settings where key = p_key
$$;
create or replace function public.set_private_setting(p_key text, p_value text) returns void
language sql security definer set search_path = '' as $$
  insert into private.settings(key, value) values (p_key, p_value)
  on conflict (key) do update set value = excluded.value, updated_at = now()
$$;
revoke all on function public.get_private_setting(text), public.set_private_setting(text, text)
  from public, anon, authenticated;
grant execute on function public.get_private_setting(text), public.set_private_setting(text, text) to service_role;
