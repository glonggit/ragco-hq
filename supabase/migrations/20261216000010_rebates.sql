-- Ragco HQ / migration 10
-- My Rebates: supplier rebate programs, the purchase reports suppliers send,
-- and the purchases in them by member company.
--
-- Who sees what
--   Ragco admins   everything; they load reports, review and publish them.
--   Members        only after a report is published, and only if they may see
--                  rebates (company admins; member users their admin allows):
--                  their own company's purchases, plus group totals per
--                  supplier (needed to show progress toward group tiers).
--   Suppliers      nothing here.

create type public.rebate_method as enum (
  'flat',            -- one rate on all qualifying purchases
  'tiers_all',       -- the rate of the highest tier reached, on all purchases
  'tiers_marginal',  -- each tier's rate on the dollars within its band only
  'growth_rate_all', -- rate set by growth over the baseline, paid on all purchases
  'growth_dollars',  -- rate (set by growth %) paid on the growth dollars only
  'growth_amount',   -- rate set by the dollar amount of growth, paid on the growth dollars only
  'reported'         -- the rebate as the supplier states it in their report
);
create type public.rebate_basis as enum ('group', 'member');

create table public.rebate_programs (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  period_start date not null,
  period_end date not null,
  method public.rebate_method not null,
  basis public.rebate_basis not null default 'group',
  -- Report product lines that count (null: all). Names as the report shows them.
  product_lines text[],
  -- Lines that decide the tier, when different (APG's "economy" basket).
  tier_lines text[],
  -- Must reach this share of the prior period to qualify (0.9 = 90%).
  min_share_of_prior numeric check (min_share_of_prior is null or min_share_of_prior between 0 and 2),
  -- Growth and minimum compare against this, when set; else last year's reports.
  baseline_amount numeric check (baseline_amount is null or baseline_amount >= 0),
  -- Who the supplier pays: Ragco (shared out by Ragco) or each member directly.
  paid_to text not null default 'ragco' check (paid_to in ('ragco', 'members')),
  status text not null default 'draft' check (status in ('draft', 'confirmed')),
  notes text check (char_length(notes) <= 2000),
  source_document_id uuid references public.documents(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (period_end >= period_start)
);
create index on public.rebate_programs(supplier_id) where deleted_at is null;

-- For growth_rate_all and growth_dollars the threshold is growth as a fraction
-- (0.15 = 15%, negative allowed for "any"); for growth_amount it is dollars of
-- growth; otherwise it is dollars of purchases.
create table public.rebate_tiers (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null references public.rebate_programs(id) on delete cascade,
  threshold numeric not null check (threshold >= -1),
  rate numeric not null check (rate >= 0 and rate <= 1),
  unique (program_id, threshold)
);

create table public.supplier_reports (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  -- Every period in the report (this year's and any prior-year columns).
  covers_start date not null,
  covers_end date not null,
  file_name text check (char_length(file_name) <= 200),
  file_path text check (char_length(file_path) <= 500),
  status text not null default 'draft' check (status in ('draft', 'published')),
  uploaded_by uuid default auth.uid() references auth.users(id) on delete set null,
  published_at timestamptz,
  published_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (covers_end >= covers_start)
);
create index on public.supplier_reports(supplier_id, status) where deleted_at is null;

create table public.purchases (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.supplier_reports(id) on delete cascade,
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  product_line text check (char_length(product_line) <= 100),
  period_start date not null,
  period_end date not null,
  amount numeric not null,
  -- A rebate the supplier states for this line (Kuriyama, Midland), if any.
  reported_rebate numeric,
  -- The customer name as the supplier wrote it.
  source_name text check (char_length(source_name) <= 300),
  check (period_end >= period_start)
);
create index on public.purchases(report_id);
create index on public.purchases(supplier_id, period_start);
create index on public.purchases(company_id, supplier_id);

-- How each supplier names our members, remembered so each report is matched once.
create table public.supplier_customer_names (
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  source_name text not null check (char_length(source_name) between 1 and 300),
  company_id uuid references public.companies(id) on delete cascade,
  -- false: a non-member account the supplier included (left out).
  is_member boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (supplier_id, source_name),
  check (not is_member or company_id is not null)
);

-- How to read each supplier's report (sheets, columns, months), saved after
-- the first one so the next report from them reads the same way.
create table public.supplier_report_layouts (
  supplier_id uuid primary key references public.suppliers(id) on delete cascade,
  layout jsonb not null check (jsonb_typeof(layout) = 'object' and pg_column_size(layout) < 100000),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid() references auth.users(id) on delete set null
);

-- A purchase always belongs to its report's supplier.
create or replace function public.purchases_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  select r.supplier_id into new.supplier_id from public.supplier_reports r where r.id = new.report_id;
  if new.supplier_id is null then raise exception 'report not found' using errcode = 'P0002'; end if;
  return new;
end $$;
create trigger purchases_guard before insert or update on public.purchases
  for each row execute function public.purchases_guard();
revoke all on function public.purchases_guard() from public, anon, authenticated;

create trigger rebate_programs_touch before update on public.rebate_programs
  for each row execute function public.touch_updated_at();
create trigger audit_rebate_programs after insert or update or delete on public.rebate_programs
  for each row execute function public.audit_row();
create trigger audit_rebate_tiers after insert or update or delete on public.rebate_tiers
  for each row execute function public.audit_row();
create trigger audit_supplier_reports after insert or update or delete on public.supplier_reports
  for each row execute function public.audit_row();

-- ---------------------------------------------------------------------------
-- Which purchases count: published reports only, and where a later published
-- report from the same supplier covers the same months, the later one wins.
-- ---------------------------------------------------------------------------
-- True when a purchase line counts. Members can't read the report list, so
-- this looks it up for them; it says nothing about whose purchase it is.
create or replace function public.purchase_counts(p_report_id uuid, p_start date, p_end date)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.supplier_reports r
     where r.id = p_report_id and r.status = 'published' and r.deleted_at is null
       and not exists (
         select 1 from public.supplier_reports r2
          where r2.supplier_id = r.supplier_id
            and r2.status = 'published' and r2.deleted_at is null
            and r2.published_at > r.published_at
            and daterange(r2.covers_start, r2.covers_end, '[]') && daterange(p_start, p_end, '[]')))
$$;

-- What each reader may see of the purchases that count (row access applies).
create or replace view public.effective_purchases
with (security_invoker = true) as
select p.id, p.report_id, p.supplier_id, p.company_id, p.product_line,
       p.period_start, p.period_end, p.amount, p.reported_rebate
  from public.purchases p
 where public.purchase_counts(p.report_id, p.period_start, p.period_end);

-- Group totals per supplier, product line and period, for anyone who may see
-- rebates. No company is named.
create or replace function public.rebate_group_totals(p_from date, p_to date)
returns table (supplier_id uuid, product_line text, period_start date, period_end date, amount numeric, reported_rebate numeric)
language sql stable security definer set search_path = '' as $$
  select p.supplier_id, p.product_line, p.period_start, p.period_end, sum(p.amount), sum(p.reported_rebate)
    from public.purchases p
   where coalesce(public.can_see_rebates(), false)
     and p.period_end >= p_from and p.period_start <= p_to
     and public.purchase_counts(p.report_id, p.period_start, p.period_end)
   group by p.supplier_id, p.product_line, p.period_start, p.period_end
$$;

create or replace function public.publish_supplier_report(p_report_id uuid, p_publish boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(public.is_group_admin(), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.supplier_reports
     set status = case when p_publish then 'published' else 'draft' end,
         published_at = case when p_publish then now() else null end,
         published_by = case when p_publish then auth.uid() else null end
   where id = p_report_id and deleted_at is null;
  if not found then raise exception 'report not found' using errcode = 'P0002'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------
alter table public.rebate_programs enable row level security;
alter table public.rebate_tiers enable row level security;
alter table public.supplier_reports enable row level security;
alter table public.purchases enable row level security;
alter table public.supplier_customer_names enable row level security;
alter table public.supplier_report_layouts enable row level security;

create policy rebate_programs_read on public.rebate_programs for select to authenticated
  using (coalesce(public.is_group_admin(), false)
         or (coalesce(public.can_see_rebates(), false) and status = 'confirmed' and deleted_at is null));
create policy rebate_programs_admin on public.rebate_programs for all to authenticated
  using (coalesce(public.is_group_admin(), false)) with check (coalesce(public.is_group_admin(), false));

create policy rebate_tiers_read on public.rebate_tiers for select to authenticated
  using (exists (select 1 from public.rebate_programs rp where rp.id = program_id));
create policy rebate_tiers_admin on public.rebate_tiers for all to authenticated
  using (coalesce(public.is_group_admin(), false)) with check (coalesce(public.is_group_admin(), false));

create policy supplier_reports_admin on public.supplier_reports for all to authenticated
  using (coalesce(public.is_group_admin(), false)) with check (coalesce(public.is_group_admin(), false));

-- Members can't read the report list, so publication is checked here.
create or replace function public.report_is_published(p_report_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.supplier_reports r
                  where r.id = p_report_id and r.status = 'published' and r.deleted_at is null)
$$;
revoke all on function public.report_is_published(uuid) from public, anon;
grant execute on function public.report_is_published(uuid) to authenticated;

create policy purchases_read on public.purchases for select to authenticated
  using (coalesce(public.is_group_admin(), false)
         or (coalesce(public.can_see_rebates(), false)
             and company_id = public.my_company_id()
             and public.report_is_published(report_id)));
create policy purchases_admin_write on public.purchases for insert to authenticated
  with check (coalesce(public.is_group_admin(), false));
create policy purchases_admin_update on public.purchases for update to authenticated
  using (coalesce(public.is_group_admin(), false)) with check (coalesce(public.is_group_admin(), false));
create policy purchases_admin_delete on public.purchases for delete to authenticated
  using (coalesce(public.is_group_admin(), false));

create policy supplier_customer_names_admin on public.supplier_customer_names for all to authenticated
  using (coalesce(public.is_group_admin(), false)) with check (coalesce(public.is_group_admin(), false));
create policy supplier_report_layouts_admin on public.supplier_report_layouts for all to authenticated
  using (coalesce(public.is_group_admin(), false)) with check (coalesce(public.is_group_admin(), false));

grant select, insert, update, delete on public.rebate_programs, public.rebate_tiers, public.supplier_reports,
  public.purchases, public.supplier_customer_names, public.supplier_report_layouts to authenticated;
grant select on public.effective_purchases to authenticated;
grant all on public.rebate_programs, public.rebate_tiers, public.supplier_reports,
  public.purchases, public.supplier_customer_names, public.supplier_report_layouts to service_role;
revoke all on public.rebate_programs, public.rebate_tiers, public.supplier_reports,
  public.purchases, public.supplier_customer_names, public.supplier_report_layouts, public.effective_purchases from anon;

revoke all on function public.rebate_group_totals(date, date), public.publish_supplier_report(uuid, boolean),
  public.purchase_counts(uuid, date, date) from public, anon;
grant execute on function public.rebate_group_totals(date, date), public.publish_supplier_report(uuid, boolean),
  public.purchase_counts(uuid, date, date) to authenticated;

-- The report files themselves (private; reached through short-lived links
-- made only for Ragco admins).
insert into storage.buckets (id, name, public)
values ('reports', 'reports', false)
on conflict (id) do nothing;
