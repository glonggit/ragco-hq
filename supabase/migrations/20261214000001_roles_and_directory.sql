-- Ragco HQ, Phase 1 / migration 1
-- Roles, member companies, locations, suppliers, user profiles, invitations,
-- policy acceptance, audit log. Decisions: "Ragco portal: Phase 0 decisions",
-- Steps 1–3.

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.app_role as enum (
  'group_admin',     -- Ragco admins (Geoff and the office administrator)
  'company_admin',   -- one or more per member company
  'member_user',     -- member company employees
  'supplier_user'    -- invited by Ragco, tied to one supplier
);

create type public.user_status as enum ('active', 'disabled');

-- ---------------------------------------------------------------------------
-- Directory
-- ---------------------------------------------------------------------------
create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  -- Step 2: each company admin chooses whether their other users see
  -- pricing agreements (all or none). Company admins always see them.
  users_see_agreements boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.locations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null,
  address text,
  phone text,
  website text,
  email text,
  state text,
  created_at timestamptz not null default now()
);
create index on public.locations(company_id);

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  contact_name text,
  contact_email text check (contact_email = lower(contact_email)),
  logo_file text,           -- source file name in the MFG Logos folder
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Emails that become group admins when their account is created.
create table public.group_admin_emails (
  email text primary key check (email = lower(email))
);

-- ---------------------------------------------------------------------------
-- Users
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique check (email = lower(email)),
  full_name text,
  role public.app_role not null,
  company_id uuid references public.companies(id) on delete restrict,
  supplier_id uuid references public.suppliers(id) on delete restrict,
  -- Step 1: rebate numbers are visible only to people the company admin allows.
  can_view_rebates boolean not null default false,
  status public.user_status not null default 'active',
  invited_by uuid references auth.users(id) on delete set null,
  last_seen_at timestamptz,          -- null until the invite is accepted
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profile_role_scope check (
    (role = 'group_admin'   and company_id is null     and supplier_id is null) or
    (role in ('company_admin','member_user')
                            and company_id is not null and supplier_id is null) or
    (role = 'supplier_user' and company_id is null     and supplier_id is not null)
  )
);
create index on public.profiles(company_id);
create index on public.profiles(supplier_id);

-- Accounts are created only from an invitation (public sign-up stays off).
create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(email)),
  full_name text,
  role public.app_role not null,
  company_id uuid references public.companies(id) on delete cascade,
  supplier_id uuid references public.suppliers(id) on delete cascade,
  can_view_rebates boolean not null default false,
  invited_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  revoked_at timestamptz,
  constraint invitation_role_scope check (
    (role = 'group_admin'   and company_id is null     and supplier_id is null) or
    (role in ('company_admin','member_user')
                            and company_id is not null and supplier_id is null) or
    (role = 'supplier_user' and company_id is null     and supplier_id is not null)
  )
);
create unique index invitations_one_open_per_email
  on public.invitations (email) where accepted_at is null and revoked_at is null;

-- ---------------------------------------------------------------------------
-- Helper functions (security definer so policies can call them without
-- recursing through profiles' own RLS). Disabled users get no role.
-- ---------------------------------------------------------------------------
create or replace function public.my_role() returns public.app_role
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p
  where p.id = auth.uid() and p.status = 'active'
$$;

create or replace function public.my_company_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.company_id from public.profiles p
  where p.id = auth.uid() and p.status = 'active'
$$;

create or replace function public.my_supplier_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.supplier_id from public.profiles p
  where p.id = auth.uid() and p.status = 'active'
$$;

create or replace function public.is_group_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.my_role() = 'group_admin', false)
$$;

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.my_role() in ('company_admin','member_user'), false)
$$;

-- Step 2: company admins see all agreements; member users only if their
-- company admin allows it. Group admins see everything.
create or replace function public.can_see_agreements() returns boolean
language sql stable security definer set search_path = '' as $$
  select case public.my_role()
    when 'group_admin' then true
    when 'company_admin' then true
    when 'member_user' then coalesce(
      (select c.users_see_agreements from public.companies c
       where c.id = public.my_company_id()), false)
    else false
  end
$$;

create or replace function public.can_see_rebates() returns boolean
language sql stable security definer set search_path = '' as $$
  select case public.my_role()
    when 'group_admin' then true
    when 'company_admin' then true
    when 'member_user' then coalesce(
      (select p.can_view_rebates from public.profiles p where p.id = auth.uid()), false)
    else false
  end
$$;

revoke all on function public.my_role(), public.my_company_id(), public.my_supplier_id(),
  public.is_group_admin(), public.is_member(), public.can_see_agreements(),
  public.can_see_rebates() from public, anon;
grant execute on function public.my_role(), public.my_company_id(), public.my_supplier_id(),
  public.is_group_admin(), public.is_member(), public.can_see_agreements(),
  public.can_see_rebates() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- updated_at
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

create trigger companies_touch before update on public.companies
  for each row execute function public.touch_updated_at();
create trigger suppliers_touch before update on public.suppliers
  for each row execute function public.touch_updated_at();
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Audit log (Step 2 build notes: record who changed what and when)
-- ---------------------------------------------------------------------------
create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid,
  actor_role public.app_role,
  action text not null,
  entity text not null,
  entity_id text,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index on public.audit_log(entity, entity_id);
create index on public.audit_log(created_at desc);

create or replace function public.write_audit(
  p_action text, p_entity text, p_entity_id text, p_details jsonb
) returns void language sql security definer set search_path = '' as $$
  insert into public.audit_log(actor_id, actor_role, action, entity, entity_id, details)
  values (auth.uid(), public.my_role(), p_action, p_entity, p_entity_id, coalesce(p_details, '{}'))
$$;
revoke all on function public.write_audit(text, text, text, jsonb) from public, anon, authenticated;

create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  rec jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  changed jsonb := '{}';
  k text;
begin
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(to_jsonb(new)) loop
      if k <> 'updated_at' and to_jsonb(new) -> k is distinct from to_jsonb(old) -> k then
        changed := changed || jsonb_build_object(k, jsonb_build_object(
          'from', to_jsonb(old) -> k, 'to', to_jsonb(new) -> k));
      end if;
    end loop;
    if changed = '{}' then return new; end if;
  end if;
  perform public.write_audit(lower(tg_op), tg_table_name, rec ->> 'id',
    case when tg_op = 'UPDATE' then changed else rec end);
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create trigger audit_companies after insert or update or delete on public.companies
  for each row execute function public.audit_row();
create trigger audit_suppliers after insert or update or delete on public.suppliers
  for each row execute function public.audit_row();
create trigger audit_profiles after insert or update or delete on public.profiles
  for each row execute function public.audit_row();
create trigger audit_invitations after insert or update or delete on public.invitations
  for each row execute function public.audit_row();

-- ---------------------------------------------------------------------------
-- New auth user → profile, from an open invitation or the admin list.
-- Anyone else gets no profile and therefore no access.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare inv public.invitations;
begin
  select * into inv from public.invitations i
   where i.email = lower(new.email) and i.accepted_at is null and i.revoked_at is null
   order by i.created_at desc limit 1;

  if found then
    insert into public.profiles(id, email, full_name, role, company_id, supplier_id,
                                can_view_rebates, invited_by)
    values (new.id, lower(new.email), inv.full_name, inv.role, inv.company_id, inv.supplier_id,
            inv.can_view_rebates, inv.invited_by)
    on conflict (id) do nothing;
    update public.invitations set accepted_at = now() where id = inv.id;
  elsif exists (select 1 from public.group_admin_emails g where g.email = lower(new.email)) then
    insert into public.profiles(id, email, role) values (new.id, lower(new.email), 'group_admin')
    on conflict (id) do nothing;
  end if;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- ---------------------------------------------------------------------------
-- Policy acceptance (Step 4): click-to-accept at first login, re-accept when
-- the policy changes. The text comes from Ragco's attorney.
-- ---------------------------------------------------------------------------
create table public.site_policies (
  id uuid primary key default gen_random_uuid(),
  version text not null unique,
  title text not null,
  body_markdown text not null,
  published_at timestamptz,          -- null = draft
  created_at timestamptz not null default now()
);

create table public.policy_acceptances (
  user_id uuid not null references auth.users(id) on delete cascade,
  policy_id uuid not null references public.site_policies(id) on delete cascade,
  accepted_at timestamptz not null default now(),
  primary key (user_id, policy_id)
);

create or replace function public.current_policy_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.site_policies where published_at is not null and published_at <= now()
  order by published_at desc limit 1
$$;
revoke all on function public.current_policy_id() from public, anon;
grant execute on function public.current_policy_id() to authenticated;
revoke all on function public.handle_new_auth_user(), public.audit_row() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
alter table public.companies          enable row level security;
alter table public.locations          enable row level security;
alter table public.suppliers          enable row level security;
alter table public.group_admin_emails enable row level security;
alter table public.profiles           enable row level security;
alter table public.invitations        enable row level security;
alter table public.audit_log          enable row level security;
alter table public.site_policies      enable row level security;
alter table public.policy_acceptances enable row level security;

-- Companies & locations: members and admins see the member directory.
-- Suppliers see no member data (Step 1).
create policy companies_read on public.companies for select to authenticated
  using (public.is_group_admin() or public.is_member());
create policy companies_admin_write on public.companies for all to authenticated
  using (public.is_group_admin()) with check (public.is_group_admin());

create policy locations_read on public.locations for select to authenticated
  using (public.is_group_admin() or public.is_member());
create policy locations_admin_write on public.locations for all to authenticated
  using (public.is_group_admin()) with check (public.is_group_admin());

-- Suppliers: everyone active sees the supplier list except supplier users,
-- who see only their own supplier.
create policy suppliers_read on public.suppliers for select to authenticated
  using (public.is_group_admin() or public.is_member() or id = public.my_supplier_id());
create policy suppliers_admin_write on public.suppliers for all to authenticated
  using (public.is_group_admin()) with check (public.is_group_admin());

create policy group_admin_emails_admin on public.group_admin_emails for all to authenticated
  using (public.is_group_admin()) with check (public.is_group_admin());

-- Profiles: you see yourself; company admins see their company's people;
-- group admins see everyone.
create policy profiles_read on public.profiles for select to authenticated
  using (
    id = auth.uid()
    or public.is_group_admin()
    or (public.my_role() = 'company_admin' and company_id = public.my_company_id())
  );
create policy profiles_admin_write on public.profiles for update to authenticated
  using (public.is_group_admin()) with check (public.is_group_admin());

-- Everyone else changes profile fields only through the functions below,
-- so role, company and supplier cannot be self-assigned.
revoke insert, update, delete on public.profiles from authenticated, anon;
grant update on public.profiles to authenticated;  -- still limited by RLS to group admins

-- Invitations: group admins invite anyone; company admins invite member
-- users into their own company only.
create policy invitations_read on public.invitations for select to authenticated
  using (
    public.is_group_admin()
    or (public.my_role() = 'company_admin' and company_id = public.my_company_id())
  );
create policy invitations_insert on public.invitations for insert to authenticated
  with check (
    invited_by = auth.uid()
    and (
      public.is_group_admin()
      or (public.my_role() = 'company_admin'
          and role = 'member_user'
          and company_id = public.my_company_id())
    )
  );
create policy invitations_revoke on public.invitations for update to authenticated
  using (
    public.is_group_admin()
    or (public.my_role() = 'company_admin' and company_id = public.my_company_id()
        and role = 'member_user')
  )
  with check (
    public.is_group_admin()
    or (public.my_role() = 'company_admin' and company_id = public.my_company_id()
        and role = 'member_user')
  );

create policy audit_admin_read on public.audit_log for select to authenticated
  using (public.is_group_admin());
revoke insert, update, delete on public.audit_log from authenticated, anon;

create policy policies_read on public.site_policies for select to authenticated
  using (published_at is not null or public.is_group_admin());
create policy policies_admin_write on public.site_policies for all to authenticated
  using (public.is_group_admin()) with check (public.is_group_admin());

create policy acceptances_read on public.policy_acceptances for select to authenticated
  using (user_id = auth.uid() or public.is_group_admin());
create policy acceptances_insert on public.policy_acceptances for insert to authenticated
  with check (user_id = auth.uid() and public.my_role() is not null);

-- ---------------------------------------------------------------------------
-- Functions for changes that RLS alone can't scope column by column
-- ---------------------------------------------------------------------------

-- Anyone may set their own display name.
create or replace function public.update_my_name(p_full_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.my_role() is null then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.profiles set full_name = nullif(trim(p_full_name), '') where id = auth.uid();
end $$;

-- Called by the app after each sign-in.
create or replace function public.mark_signed_in() returns void
language sql security definer set search_path = '' as $$
  update public.profiles set last_seen_at = now() where id = auth.uid() and status = 'active'
$$;

-- Company admins manage their own employees: rebate visibility and
-- removal (disable / re-enable). Group admins can do the same for anyone.
create or replace function public.set_member_access(
  p_user_id uuid, p_can_view_rebates boolean, p_status public.user_status
) returns void
language plpgsql security definer set search_path = '' as $$
declare target public.profiles;
begin
  select * into target from public.profiles where id = p_user_id;
  if not found then raise exception 'user not found' using errcode = 'P0002'; end if;

  if public.is_group_admin() then
    null;
  elsif public.my_role() = 'company_admin'
        and target.company_id = public.my_company_id()
        and target.role = 'member_user' then
    null;
  else
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if p_user_id = auth.uid() and p_status = 'disabled' then
    raise exception 'you cannot remove yourself' using errcode = '42501';
  end if;

  update public.profiles
     set can_view_rebates = coalesce(p_can_view_rebates, can_view_rebates),
         status = coalesce(p_status, status)
   where id = p_user_id;
end $$;

-- Company admins choose whether their other users see pricing agreements.
create or replace function public.set_company_agreement_visibility(
  p_company_id uuid, p_users_see_agreements boolean
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (public.is_group_admin()
          or (public.my_role() = 'company_admin' and p_company_id = public.my_company_id())) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.companies set users_see_agreements = p_users_see_agreements
   where id = p_company_id;
end $$;

revoke all on function public.mark_signed_in(), public.update_my_name(text),
  public.set_member_access(uuid, boolean, public.user_status),
  public.set_company_agreement_visibility(uuid, boolean) from public, anon;
grant execute on function public.mark_signed_in(), public.update_my_name(text),
  public.set_member_access(uuid, boolean, public.user_status),
  public.set_company_agreement_visibility(uuid, boolean) to authenticated;
