-- Ragco HQ / migration 7
-- Each document is a price file, agreement info, or other. Existing files are
-- sorted by their file names; anyone who can edit a document can change it.

create type public.doc_category as enum ('price_file', 'agreement', 'other');

-- Best guess from a file name (no folders). Order matters: "Agreement Pricing"
-- is a price file; "Rebate Program" is agreement info.
create or replace function public.guess_doc_category(p_name text)
returns public.doc_category language sql immutable set search_path = '' as $$
  select case
    when n ~ 'pricing agreement' then 'agreement'
    when n ~ '(pric|price|\mnets\M)' then 'price_file'
    when n ~ '(agreement|contract|rebat|policy|program|read[ _-]?first|read[ _-]?me|welcome|collaboration|\mterms\M|notes)' then 'agreement'
    when n ~ '\.(xlsx?|xlsm|csv)$' and n !~ '(cross|case-quantity)' then 'price_file'
    when n ~ '\m(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\M'
         and n !~ '(brochure|catalog|datasheet|data sheet|map|flyer|presentation)' then 'price_file'
    else 'other'
  end::public.doc_category
  from (select lower(regexp_replace(coalesce(p_name, ''), '^.*/', '')) as n) x
$$;

alter table public.documents add column category public.doc_category;

update public.documents d
   set category = public.guess_doc_category(coalesce(
         (select v.file_name from public.document_versions v where v.id = d.current_version_id),
         d.source_path, d.title));

alter table public.documents alter column category set not null;

-- New documents without a category (e.g. imports) get the best guess.
create or replace function public.documents_default_category() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.category is null then
    new.category := public.guess_doc_category(coalesce(new.source_path, new.title));
  end if;
  return new;
end $$;
create trigger documents_default_category before insert on public.documents
  for each row execute function public.documents_default_category();
revoke all on function public.documents_default_category() from public, anon, authenticated;
