-- Ragco HQ, Phase 1 / migration 2
-- Pricing Agreements, supplier pages and Assets.
--
-- Pricing Agreements (Step 2): one folder per supplier. The Ragco-controlled
-- area is read-only for everyone but group admins. Suppliers upload and edit
-- documents on their own supplier page freely; every prior version is kept,
-- every change is logged, and group admins get an alert.
--
-- Files live in private Storage buckets with no client policies. The app
-- checks access through RLS on these tables, then the server issues
-- short-lived signed URLs for upload and download.

create type public.doc_area as enum ('pricing_agreements', 'supplier_page');
create type public.upload_status as enum ('pending', 'ready');

-- ---------------------------------------------------------------------------
-- Documents and versions
-- ---------------------------------------------------------------------------
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  area public.doc_area not null,
  title text not null check (char_length(title) between 1 and 200),
  description text check (char_length(description) <= 2000),
  current_version_id uuid,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid references auth.users(id) on delete set null
);
create index on public.documents(supplier_id, area) where deleted_at is null;

create table public.document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  version_no int not null,
  storage_path text not null unique,
  file_name text not null check (char_length(file_name) between 1 and 200),
  mime_type text,
  size_bytes bigint check (size_bytes >= 0),
  note text check (char_length(note) <= 500),
  status public.upload_status not null default 'pending',
  uploaded_by uuid not null default auth.uid() references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (document_id, version_no)
);

alter table public.documents
  add constraint documents_current_version_fk
  foreign key (current_version_id) references public.document_versions(id) on delete set null;

create trigger documents_touch before update on public.documents
  for each row execute function public.touch_updated_at();

-- Who can read / change a document.
create or replace function public.can_read_document(p_supplier_id uuid, p_deleted_at timestamptz)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when public.is_group_admin() then true
    when p_deleted_at is not null then false
    when public.can_see_agreements() then true                 -- members, per Step 2
    when p_supplier_id = public.my_supplier_id() then true     -- supplier, own page only
    else false
  end
$$;

create or replace function public.can_edit_document(p_supplier_id uuid, p_area public.doc_area)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_group_admin()
      or (p_area = 'supplier_page' and p_supplier_id = public.my_supplier_id())
$$;

revoke all on function public.can_read_document(uuid, timestamptz),
  public.can_edit_document(uuid, public.doc_area) from public, anon;
grant execute on function public.can_read_document(uuid, timestamptz),
  public.can_edit_document(uuid, public.doc_area) to authenticated;

-- Fields only the system sets.
create or replace function public.documents_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.updated_by := auth.uid();
    new.current_version_id := null;
    new.deleted_at := null;
    new.deleted_by := null;
    return new;
  end if;

  if new.current_version_id is distinct from old.current_version_id
     and coalesce(current_setting('ragco.finalizing', true), '') <> 'on' then
    raise exception 'current version is set by publishing a version' using errcode = '42501';
  end if;
  if new.supplier_id <> old.supplier_id or new.area <> old.area
     or new.created_by is distinct from old.created_by then
    raise exception 'supplier, area and creator cannot change' using errcode = '42501';
  end if;
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  if new.deleted_at is not null and old.deleted_at is null then
    new.deleted_by := auth.uid();
  elsif new.deleted_at is null then
    new.deleted_by := null;
  end if;
  return new;
end $$;

create trigger documents_guard before insert or update on public.documents
  for each row execute function public.documents_guard();

-- Version number and storage path are assigned here, never by the client.
create or replace function public.document_versions_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare d public.documents;
begin
  if tg_op = 'UPDATE' then
    if coalesce(current_setting('ragco.finalizing', true), '') <> 'on' then
      raise exception 'versions cannot be edited' using errcode = '42501';
    end if;
    return new;
  end if;

  select * into d from public.documents where id = new.document_id for update;
  new.version_no := coalesce(
    (select max(version_no) from public.document_versions where document_id = new.document_id), 0) + 1;
  new.file_name := regexp_replace(trim(new.file_name), '[^A-Za-z0-9._ ()-]+', '_', 'g');
  new.storage_path := format('%s/%s/v%s-%s', d.supplier_id, d.id, new.version_no,
                             regexp_replace(new.file_name, '\s+', '_', 'g'));
  new.status := 'pending';
  new.uploaded_by := auth.uid();
  new.created_at := now();
  return new;
end $$;

create trigger document_versions_guard before insert or update on public.document_versions
  for each row execute function public.document_versions_guard();

-- ---------------------------------------------------------------------------
-- Admin alerts when a supplier changes anything on its page
-- ---------------------------------------------------------------------------
create table public.admin_alerts (
  id bigint generated always as identity primary key,
  kind text not null,
  supplier_id uuid references public.suppliers(id) on delete cascade,
  document_id uuid references public.documents(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  message text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index on public.admin_alerts(created_at desc) where read_at is null;

create or replace function public.alert_admins(
  p_kind text, p_supplier_id uuid, p_document_id uuid, p_message text
) returns void language sql security definer set search_path = '' as $$
  insert into public.admin_alerts(kind, supplier_id, document_id, actor_id, message)
  values (p_kind, p_supplier_id, p_document_id, auth.uid(), p_message)
$$;
revoke all on function public.alert_admins(text, uuid, uuid, text) from public, anon, authenticated;

create or replace function public.documents_alert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who text; sup text;
begin
  if public.my_role() is distinct from 'supplier_user' then return new; end if;
  select coalesce(full_name, email) into who from public.profiles where id = auth.uid();
  select name into sup from public.suppliers where id = new.supplier_id;

  if tg_op = 'UPDATE' and new.deleted_at is not null and old.deleted_at is null then
    perform public.alert_admins('document_deleted', new.supplier_id, new.id,
      format('%s (%s) removed "%s"', who, sup, new.title));
  elsif tg_op = 'UPDATE' and (new.title <> old.title or new.description is distinct from old.description) then
    perform public.alert_admins('document_edited', new.supplier_id, new.id,
      format('%s (%s) edited the details of "%s"', who, sup, new.title));
  end if;
  return new;
end $$;

create trigger documents_alert after update on public.documents
  for each row execute function public.documents_alert();

-- ---------------------------------------------------------------------------
-- Publishing a version (after the file is in Storage)
-- ---------------------------------------------------------------------------
create or replace function public.publish_document_version(p_version_id uuid)
returns public.document_versions
language plpgsql security definer set search_path = '' as $$
declare v public.document_versions; d public.documents; who text; sup text;
begin
  select * into v from public.document_versions where id = p_version_id for update;
  if not found then raise exception 'version not found' using errcode = 'P0002'; end if;
  select * into d from public.documents where id = v.document_id for update;

  if v.uploaded_by <> auth.uid() or not public.can_edit_document(d.supplier_id, d.area) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v.status = 'ready' then return v; end if;
  if not exists (select 1 from storage.objects o
                 where o.bucket_id = 'agreements' and o.name = v.storage_path) then
    raise exception 'file has not been uploaded' using errcode = 'P0002';
  end if;

  perform set_config('ragco.finalizing', 'on', true);
  update public.document_versions set status = 'ready' where id = v.id returning * into v;
  update public.documents set current_version_id = v.id where id = d.id;
  perform set_config('ragco.finalizing', 'off', true);

  if public.my_role() = 'supplier_user' then
    select coalesce(full_name, email) into who from public.profiles where id = auth.uid();
    select name into sup from public.suppliers where id = d.supplier_id;
    perform public.alert_admins(
      case when v.version_no = 1 then 'document_added' else 'document_new_version' end,
      d.supplier_id, d.id,
      case when v.version_no = 1
        then format('%s (%s) added "%s"', who, sup, d.title)
        else format('%s (%s) uploaded version %s of "%s"', who, sup, v.version_no, d.title) end);
  end if;
  return v;
end $$;
revoke all on function public.publish_document_version(uuid) from public, anon;
grant execute on function public.publish_document_version(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Assets (members upload and edit)
-- ---------------------------------------------------------------------------
create table public.asset_categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  description text,
  sort int not null default 0
);

create table public.assets (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.asset_categories(id) on delete restrict,
  title text not null check (char_length(title) between 1 and 200),
  description text check (char_length(description) <= 2000),
  storage_path text not null unique,
  file_name text not null check (char_length(file_name) between 1 and 200),
  mime_type text,
  size_bytes bigint check (size_bytes >= 0),
  status public.upload_status not null default 'pending',
  uploaded_by uuid not null default auth.uid() references auth.users(id) on delete restrict,
  company_id uuid references public.companies(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid references auth.users(id) on delete set null
);
create index on public.assets(category_id, created_at desc) where deleted_at is null and status = 'ready';

create trigger assets_touch before update on public.assets
  for each row execute function public.touch_updated_at();

-- Uploader, the uploader's company admin, or a group admin may edit/remove.
create or replace function public.can_edit_asset(p_uploaded_by uuid, p_company_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_group_admin()
      or (public.is_member() and p_uploaded_by = auth.uid())
      or (public.my_role() = 'company_admin' and p_company_id is not null
          and p_company_id = public.my_company_id())
$$;
revoke all on function public.can_edit_asset(uuid, uuid) from public, anon;
grant execute on function public.can_edit_asset(uuid, uuid) to authenticated;

create or replace function public.assets_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.id := coalesce(new.id, gen_random_uuid());
    new.uploaded_by := auth.uid();
    new.company_id := public.my_company_id();
    new.updated_by := auth.uid();
    new.status := 'pending';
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
      or new.mime_type is distinct from old.mime_type)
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

create trigger assets_guard before insert or update on public.assets
  for each row execute function public.assets_guard();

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
  update public.assets set status = 'ready' where id = a.id returning * into a;
  perform set_config('ragco.finalizing', 'off', true);
  return a;
end $$;
revoke all on function public.publish_asset(uuid) from public, anon;
grant execute on function public.publish_asset(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Removing (soft delete). Done through functions because a removed row is no
-- longer visible to its editor, which RLS treats as a failed update.
-- Group admins still see removed items and their history.
-- ---------------------------------------------------------------------------
create or replace function public.remove_document(p_document_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.documents;
begin
  select * into d from public.documents where id = p_document_id for update;
  if not found or d.deleted_at is not null then
    raise exception 'document not found' using errcode = 'P0002';
  end if;
  if not public.can_edit_document(d.supplier_id, d.area) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.documents set deleted_at = now() where id = d.id;
end $$;

create or replace function public.remove_asset(p_asset_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.assets;
begin
  select * into a from public.assets where id = p_asset_id for update;
  if not found or a.deleted_at is not null then
    raise exception 'asset not found' using errcode = 'P0002';
  end if;
  if not public.can_edit_asset(a.uploaded_by, a.company_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.assets set deleted_at = now() where id = a.id;
end $$;

revoke all on function public.remove_document(uuid), public.remove_asset(uuid) from public, anon;
grant execute on function public.remove_document(uuid), public.remove_asset(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Download log (Step 4: retention to be set with the attorney)
-- ---------------------------------------------------------------------------
create table public.download_log (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  item_kind text not null check (item_kind in ('document_version', 'asset')),
  item_id uuid not null,
  created_at timestamptz not null default now()
);
create index on public.download_log(item_kind, item_id);

-- ---------------------------------------------------------------------------
-- Audit triggers
-- ---------------------------------------------------------------------------
create trigger audit_documents after insert or update or delete on public.documents
  for each row execute function public.audit_row();
create trigger audit_document_versions after insert or update or delete on public.document_versions
  for each row execute function public.audit_row();
create trigger audit_assets after insert or update or delete on public.assets
  for each row execute function public.audit_row();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.documents         enable row level security;
alter table public.document_versions enable row level security;
alter table public.admin_alerts      enable row level security;
alter table public.asset_categories  enable row level security;
alter table public.assets            enable row level security;
alter table public.download_log      enable row level security;

create policy documents_read on public.documents for select to authenticated
  using (public.can_read_document(supplier_id, deleted_at));
create policy documents_insert on public.documents for insert to authenticated
  with check (public.can_edit_document(supplier_id, area));
create policy documents_update on public.documents for update to authenticated
  using (public.can_edit_document(supplier_id, area)
         and (deleted_at is null or public.is_group_admin()))
  with check (public.can_edit_document(supplier_id, area));
create policy documents_admin_delete on public.documents for delete to authenticated
  using (public.is_group_admin());

create policy versions_read on public.document_versions for select to authenticated
  using (exists (
    select 1 from public.documents d
    where d.id = document_versions.document_id
      and public.can_read_document(d.supplier_id, d.deleted_at)
      and (document_versions.status = 'ready'
           or document_versions.uploaded_by = auth.uid()
           or public.is_group_admin())
  ));
create policy versions_insert on public.document_versions for insert to authenticated
  with check (exists (
    select 1 from public.documents d
    where d.id = document_versions.document_id and d.deleted_at is null
      and public.can_edit_document(d.supplier_id, d.area)
  ));
-- No update/delete policies: versions are permanent history.

create policy alerts_admin_read on public.admin_alerts for select to authenticated
  using (public.is_group_admin());
create policy alerts_admin_update on public.admin_alerts for update to authenticated
  using (public.is_group_admin()) with check (public.is_group_admin());

create policy asset_categories_read on public.asset_categories for select to authenticated
  using (public.is_group_admin() or public.is_member());
create policy asset_categories_admin on public.asset_categories for all to authenticated
  using (public.is_group_admin()) with check (public.is_group_admin());

-- Assets are the members' workspace; supplier users have no access.
create policy assets_read on public.assets for select to authenticated
  using ((public.is_group_admin() or public.is_member())
         and (deleted_at is null or public.is_group_admin())
         and (status = 'ready' or uploaded_by = auth.uid() or public.is_group_admin()));
create policy assets_insert on public.assets for insert to authenticated
  with check (public.is_group_admin() or public.is_member());
create policy assets_update on public.assets for update to authenticated
  using (public.can_edit_asset(uploaded_by, company_id)
         and (deleted_at is null or public.is_group_admin()))
  with check (public.can_edit_asset(uploaded_by, company_id));
create policy assets_admin_delete on public.assets for delete to authenticated
  using (public.is_group_admin());

create policy downloads_insert on public.download_log for insert to authenticated
  with check (user_id = auth.uid() and public.my_role() is not null);
create policy downloads_admin_read on public.download_log for select to authenticated
  using (public.is_group_admin());

-- Trigger functions are not callable as RPCs.
revoke all on function public.documents_guard(), public.document_versions_guard(),
  public.documents_alert(), public.assets_guard() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Storage buckets (private; no storage.objects policies on purpose)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('agreements', 'agreements', false), ('assets', 'assets', false)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Asset categories, from the Onehub Assets workspace (Phase 0, Step 5)
-- ---------------------------------------------------------------------------
insert into public.asset_categories (slug, name, description, sort) values
  ('catalogs',       'Catalogs',             'Ragco catalogs, including the pump catalog', 10),
  ('spec-sheets',    'Spec sheets',          'Hose, gasket material and PTFE joint sealant spec sheets', 20),
  ('marketing',      'Marketing',            'Marketing materials', 30),
  ('brand',          'Brand',                'Ragco logos', 40),
  ('product-images', 'Product images',       'Ragco hose images', 50),
  ('events',         'Events',               'Event image galleries and the Braddy Award', 60),
  ('surplus',        'Surplus & equipment',  'Surplus inventory and equipment for sale', 70)
on conflict (slug) do nothing;
