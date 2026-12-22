-- Ragco HQ / migration 13
-- Former members in supplier reports. Their purchases usually still count
-- toward the group's totals (and so toward group tiers), but belong to no
-- current member, so no member account ever sees them.

-- A purchase with no company is a former member's.
alter table public.purchases alter column company_id drop not null;

-- How each supplier names a former member, remembered like the rest.
alter table public.supplier_customer_names
  add column exited boolean not null default false,
  add constraint supplier_customer_names_exited_check
    check (not exited or (company_id is null and not is_member));
