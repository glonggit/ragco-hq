-- Minimal stand-in for the parts of Supabase the migrations rely on, so the
-- schema and RLS can be tested against plain Postgres (scripts/test-db.sh).
-- Not used in production: Supabase provides the real auth and storage schemas.

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
end $$;

create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_app_meta_data jsonb default '{}',
  raw_user_meta_data jsonb default '{}',
  created_at timestamptz default now()
);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;

create schema if not exists storage;
create table if not exists storage.buckets (
  id text primary key, name text not null, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]
);
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets(id),
  name text,
  unique (bucket_id, name)
);

-- Supabase's default privileges on the public schema. Newer projects give
-- the API roles only REFERENCES, TRIGGER and TRUNCATE on new tables (no
-- SELECT/INSERT/UPDATE/DELETE); migration 3 grants what the app needs.
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant references, trigger, truncate on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
