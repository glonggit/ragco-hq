-- Ragco HQ / migration 8
-- Assets import from Onehub: sub-folders (e.g. one per event gallery),
-- re-runnable imports, and small preview images for photos.

-- The Onehub sub-folder a file came from, shown as a group inside its
-- category ("2024 Marketing Conference", "Ragco Branded Hose", ...).
alter table public.assets add column collection text
  check (collection is null or char_length(collection) between 1 and 200);
create index on public.assets(category_id, collection) where deleted_at is null and status = 'ready';

-- Where an imported file came from, so running the import again skips it.
alter table public.assets add column source_path text check (char_length(source_path) <= 500);
create unique index assets_source_path_unique on public.assets(source_path)
  where source_path is not null and deleted_at is null;

-- Photos get a small preview stored next to the file (<storage_path>.thumb.jpg).
-- Set when the upload is published, never by the client.
alter table public.assets add column has_thumb boolean not null default false;

create or replace function public.assets_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.id := coalesce(new.id, gen_random_uuid());
    new.uploaded_by := auth.uid();
    new.company_id := public.my_company_id();
    new.updated_by := auth.uid();
    new.status := 'pending';
    new.has_thumb := false;
    -- Only Ragco admins import from Onehub.
    if not coalesce(public.is_group_admin(), false) then new.source_path := null; end if;
    new.file_name := regexp_replace(trim(new.file_name), '[^A-Za-z0-9._ ()-]+', '_', 'g');
    new.storage_path := format('%s/%s-%s', to_char(now(), 'YYYY/MM'), new.id,
                               regexp_replace(new.file_name, '\s+', '_', 'g'));
    new.deleted_at := null;
    new.deleted_by := null;
    return new;
  end if;

  if (new.status <> old.status or new.storage_path <> old.storage_path
      or new.uploaded_by <> old.uploaded_by or new.company_id is distinct from old.company_id
      or new.file_name <> old.file_name or new.size_bytes is distinct from old.size_bytes
      or new.mime_type is distinct from old.mime_type or new.has_thumb <> old.has_thumb
      or new.source_path is distinct from old.source_path)
     and coalesce(current_setting('ragco.finalizing', true), '') <> 'on' then
    raise exception 'file fields are set by the upload' using errcode = '42501';
  end if;
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  if new.deleted_at is not null and old.deleted_at is null then
    new.deleted_by := auth.uid();
  elsif new.deleted_at is null then
    new.deleted_by := null;
  end if;
  return new;
end $$;
revoke all on function public.assets_guard() from public, anon, authenticated;

create or replace function public.publish_asset(p_asset_id uuid)
returns public.assets
language plpgsql security definer set search_path = '' as $$
declare a public.assets;
begin
  select * into a from public.assets where id = p_asset_id for update;
  if not found then raise exception 'asset not found' using errcode = 'P0002'; end if;
  if a.uploaded_by <> auth.uid() or public.my_role() is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if a.status = 'ready' then return a; end if;
  if not exists (select 1 from storage.objects o
                 where o.bucket_id = 'assets' and o.name = a.storage_path) then
    raise exception 'file has not been uploaded' using errcode = 'P0002';
  end if;
  perform set_config('ragco.finalizing', 'on', true);
  update public.assets
     set status = 'ready',
         has_thumb = exists (select 1 from storage.objects o
                             where o.bucket_id = 'assets' and o.name = a.storage_path || '.thumb.jpg')
   where id = a.id returning * into a;
  perform set_config('ragco.finalizing', 'off', true);
  return a;
end $$;
revoke all on function public.publish_asset(uuid) from public, anon;
grant execute on function public.publish_asset(uuid) to authenticated;

-- Counts for the Assets page. "security invoker": the reader's own access
-- rules apply, so these only count what that person can see.
create or replace function public.asset_counts()
returns table (category_id uuid, files bigint)
language sql stable security invoker set search_path = '' as $$
  select a.category_id, count(*)
    from public.assets a
   where a.deleted_at is null and a.status = 'ready'
   group by a.category_id
$$;

create or replace function public.asset_groups(p_category_id uuid)
returns table (collection text, files bigint, cover_path text, latest timestamptz)
language sql stable security invoker set search_path = '' as $$
  select a.collection,
         count(*),
         (array_agg(a.storage_path || '.thumb.jpg' order by a.created_at, a.id) filter (where a.has_thumb))[1],
         max(a.created_at)
    from public.assets a
   where a.category_id = p_category_id and a.collection is not null
     and a.deleted_at is null and a.status = 'ready'
   group by a.collection
$$;

revoke all on function public.asset_counts(), public.asset_groups(uuid) from public, anon;
grant execute on function public.asset_counts(), public.asset_groups(uuid) to authenticated;
