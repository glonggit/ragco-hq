-- Ragco HQ / migration 14
-- A test member company, so Ragco admins can invite themselves and see the
-- portal as a member does. Marked as a test: never matched to supplier
-- report names, so it never has purchases or appears in group figures.
alter table public.companies add column is_test boolean not null default false;

insert into public.companies (name, is_test)
values ('Test Member (Ragco HQ)', true)
on conflict (name) do update set is_test = true;
