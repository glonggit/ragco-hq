-- Ragco HQ / migration 3
-- Newer Supabase projects no longer grant tables in `public` to the API
-- roles automatically. Grant them explicitly. Row-level security still
-- decides which rows each user can see or change.

grant usage on schema public to authenticated, service_role;

grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- Keep the narrower rules from migration 1.
revoke insert, delete on public.profiles from authenticated;
revoke insert, update, delete on public.audit_log from authenticated;

-- Signed-out visitors and bulk table wipes get nothing.
revoke all on all tables in schema public from anon;
revoke truncate on all tables in schema public from authenticated;

-- Tables added by later migrations get the same treatment.
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to authenticated, service_role;
