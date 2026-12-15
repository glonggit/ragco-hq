-- Ragco HQ / migration 6
-- Supplier users may set their own supplier's logo (Ragco admins: any).
-- Done through a function so suppliers can change this one column and
-- nothing else on their supplier record. Ragco admins are alerted.


-- ---------------------------------------------------------------------------
-- Fix: permission checks must treat "unknown" as "no".
-- For someone with no supplier (members) or no active profile, comparisons
-- such as `supplier_id = my_supplier_id()` are NULL, and `if not (NULL)`
-- does not raise. These helpers now always return true or false.
-- ---------------------------------------------------------------------------
create or replace function public.can_read_document(p_supplier_id uuid, p_deleted_at timestamptz)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(case
    when public.is_group_admin() then true
    when p_deleted_at is not null then false
    when public.can_see_agreements() then true
    when p_supplier_id = public.my_supplier_id() then true
    else false
  end, false)
$$;

create or replace function public.can_edit_document(p_supplier_id uuid, p_area public.doc_area)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    public.is_group_admin()
    or (p_area = 'supplier_page' and p_supplier_id = public.my_supplier_id()),
  false)
$$;

create or replace function public.can_edit_asset(p_uploaded_by uuid, p_company_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    public.is_group_admin()
    or (public.is_member() and p_uploaded_by = auth.uid())
    or (public.my_role() = 'company_admin' and p_company_id is not null
        and p_company_id = public.my_company_id()),
  false)
$$;

create or replace function public.set_company_agreement_visibility(
  p_company_id uuid, p_users_see_agreements boolean
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(public.is_group_admin()
          or (public.my_role() = 'company_admin' and p_company_id = public.my_company_id()), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.companies set users_see_agreements = p_users_see_agreements
   where id = p_company_id;
end $$;

create or replace function public.set_supplier_logo(p_supplier_id uuid, p_logo_path text)
returns void
language plpgsql security definer set search_path = '' as $$
declare s public.suppliers; who text;
begin
  select * into s from public.suppliers where id = p_supplier_id for update;
  if not found then raise exception 'supplier not found' using errcode = 'P0002'; end if;
  if not coalesce(public.is_group_admin() or p_supplier_id = public.my_supplier_id(), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_logo_path is not null and (p_logo_path not like s.slug || '/%' or p_logo_path like '%..%') then
    raise exception 'invalid logo path' using errcode = '22023';
  end if;
  update public.suppliers set logo_path = p_logo_path where id = p_supplier_id;
  if public.my_role() = 'supplier_user' then
    select coalesce(full_name, email) into who from public.profiles where id = auth.uid();
    perform public.alert_admins('logo_changed', s.id, null,
      case when p_logo_path is null then format('%s (%s) removed their logo', who, s.name)
           else format('%s (%s) uploaded a new logo', who, s.name) end);
  end if;
end $$;

revoke all on function public.can_read_document(uuid, timestamptz), public.can_edit_document(uuid, public.doc_area),
  public.can_edit_asset(uuid, uuid), public.set_company_agreement_visibility(uuid, boolean),
  public.set_supplier_logo(uuid, text) from public, anon;
grant execute on function public.can_read_document(uuid, timestamptz), public.can_edit_document(uuid, public.doc_area),
  public.can_edit_asset(uuid, uuid), public.set_company_agreement_visibility(uuid, boolean),
  public.set_supplier_logo(uuid, text) to authenticated;
