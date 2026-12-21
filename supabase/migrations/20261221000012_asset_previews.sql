-- Ragco HQ / migration 12
-- Previews for files already uploaded (PDF first pages, photos): once the
-- preview image is stored next to the file, this marks the file as having one.
-- Ragco admins, or whoever may edit that file.
create or replace function public.set_asset_thumb(p_asset_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare a public.assets; found_thumb boolean;
begin
  select * into a from public.assets where id = p_asset_id for update;
  if not found then raise exception 'asset not found' using errcode = 'P0002'; end if;
  if not coalesce(public.is_group_admin() or public.can_edit_asset(a.uploaded_by, a.company_id), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  found_thumb := exists (select 1 from storage.objects o
                          where o.bucket_id = 'assets' and o.name = a.storage_path || '.thumb.jpg');
  perform set_config('ragco.finalizing', 'on', true);
  update public.assets set has_thumb = found_thumb where id = a.id;
  perform set_config('ragco.finalizing', 'off', true);
  return found_thumb;
end $$;
revoke all on function public.set_asset_thumb(uuid) from public, anon;
grant execute on function public.set_asset_thumb(uuid) to authenticated;
