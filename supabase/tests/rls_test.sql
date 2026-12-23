-- Permission tests for Ragco HQ. Run with scripts/test-db.sh after the stub,
-- migrations and seed. Each check records a pass/fail row; the script exits
-- non-zero if any fail.
\set ON_ERROR_STOP on

-- ---------------------------------------------------------------------------
-- Harness
-- ---------------------------------------------------------------------------
create schema t;
create table t.results (n serial, ok boolean, name text, detail text);
create table t.ids (key text primary key, id uuid);
grant usage on schema t to authenticated, anon;
grant select on t.ids to authenticated, anon;

create function t.record(p_ok boolean, p_name text, p_detail text) returns void
language sql security definer as $$ insert into t.results(ok, name, detail) values ($1, $2, $3) $$;
create function t.ok(cond boolean, name text) returns void language plpgsql as $$
begin perform t.record(coalesce(cond, false), name, case when cond then null else 'condition false' end); end $$;
create function t.throws(q text, name text) returns void language plpgsql as $$
begin
  begin execute q; perform t.record(false, name, 'did not raise');
  exception when others then perform t.record(true, name, sqlerrm); end;
end $$;
create function t.lives(q text, name text) returns void language plpgsql as $$
begin
  begin execute q; perform t.record(true, name, null);
  exception when others then perform t.record(false, name, sqlerrm); end;
end $$;
create function t.id(k text) returns uuid language sql stable security definer as $$ select id from t.ids where key = k $$;
grant execute on all functions in schema t to authenticated, anon;

-- Act as a user: call as postgres, then `set role authenticated`.
create function t.login(p_email text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', (select id::text from auth.users where email = p_email), false); end $$;

insert into t.ids select 'acadiana', id from public.companies where name = 'Acadiana Rubber & Gasket';
insert into t.ids select 'bluewater', id from public.companies where name = 'Bluewater Rubber & Gasket';
insert into t.ids select 'dixon', id from public.suppliers where slug = 'dixon';
insert into t.ids select 'proco', id from public.suppliers where slug = 'proco';

-- ---------------------------------------------------------------------------
-- Seed sanity
-- ---------------------------------------------------------------------------
select t.ok((select count(*) from public.companies where not is_test) = 55, 'seed: 55 member companies (Columbus + Tupelo merged)');
select t.ok((select count(*) from public.locations) = 68, 'seed: 68 locations');
select t.ok((select count(*) from public.suppliers where kind = 'supplier') = 61, 'seed: 47 suppliers + 14 from Onehub');
select t.ok((select count(*) from public.suppliers where kind = 'partner') = 2, 'seed: 2 partner programs');
select t.ok((select count(*) from public.suppliers where kind = 'general') = 1, 'seed: Ragco general documents');
select t.ok((select count(*) from public.asset_categories) = 7, 'seed: 7 asset categories');
select t.ok((select count(*) from public.locations l join public.companies c on c.id = l.company_id
             where c.name = 'Columbus Rubber & Gasket') = 2, 'seed: Columbus company has Columbus and Tupelo locations');

-- ---------------------------------------------------------------------------
-- Accounts come only from the admin list or an invitation
-- ---------------------------------------------------------------------------
insert into auth.users(email) values ('geoff@ragco.com'), ('suzette@ragco.com'), ('stranger@example.com');
select t.ok((select role from public.profiles where email = 'geoff@ragco.com') = 'group_admin', 'admin list: geoff becomes group admin');
select t.ok((select role from public.profiles where email = 'suzette@ragco.com') = 'group_admin', 'admin list: suzette becomes group admin');
select t.ok(not exists (select 1 from public.profiles where email = 'stranger@example.com'), 'no invitation: no profile');

-- Group admin invites
select t.login('geoff@ragco.com'); set role authenticated;
select t.lives($$insert into public.invitations(email, role, company_id) values ('ca@acadiana.test', 'company_admin', t.id('acadiana'))$$, 'group admin invites a company admin');
select t.lives($$insert into public.invitations(email, role, company_id) values ('ca@bluewater.test', 'company_admin', t.id('bluewater'))$$, 'group admin invites another company admin');
select t.lives($$insert into public.invitations(email, role, company_id) values ('mu2@bluewater.test', 'member_user', t.id('bluewater'))$$, 'group admin invites a member user');
select t.lives($$insert into public.invitations(email, role, supplier_id) values ('rep@dixon.test', 'supplier_user', t.id('dixon'))$$, 'group admin invites a Dixon supplier user');
select t.lives($$insert into public.invitations(email, role, supplier_id) values ('rep@proco.test', 'supplier_user', t.id('proco'))$$, 'group admin invites a Proco supplier user');
select t.throws($$insert into public.invitations(email, role, company_id, supplier_id) values ('bad@x.test', 'supplier_user', t.id('acadiana'), t.id('dixon'))$$, 'invitation must match its role');
reset role;
insert into auth.users(email) values ('ca@acadiana.test'), ('ca@bluewater.test'), ('mu2@bluewater.test'), ('rep@dixon.test'), ('rep@proco.test');

-- Company admin invites
select t.login('ca@acadiana.test'); set role authenticated;
select t.lives($$insert into public.invitations(email, role, company_id) values ('mu@acadiana.test', 'member_user', t.id('acadiana'))$$, 'company admin invites own employee');
select t.throws($$insert into public.invitations(email, role, company_id) values ('x@acadiana.test', 'company_admin', t.id('acadiana'))$$, 'company admin cannot create company admins');
select t.throws($$insert into public.invitations(email, role, company_id) values ('x@bluewater.test', 'member_user', t.id('bluewater'))$$, 'company admin cannot invite into another company');
select t.throws($$insert into public.invitations(email, role) values ('x@ragco.test', 'group_admin')$$, 'company admin cannot invite group admins');
select t.ok((select count(*) from public.invitations) = 2, 'company admin sees only own company invitations');
reset role;
insert into auth.users(email) values ('mu@acadiana.test');
select t.ok((select role from public.profiles where email = 'mu@acadiana.test') = 'member_user', 'invited employee becomes member user of Acadiana');
select t.ok((select company_id from public.profiles where email = 'mu@acadiana.test') = t.id('acadiana'), 'employee tied to Acadiana');
select t.ok((select accepted_at is not null from public.invitations where email = 'mu@acadiana.test'), 'invitation marked accepted');

select t.login('rep@dixon.test'); set role authenticated;
select t.throws($$insert into public.invitations(email, role, supplier_id) values ('x@dixon.test', 'supplier_user', t.id('dixon'))$$, 'supplier user cannot invite');
reset role;
select t.login('mu@acadiana.test'); set role authenticated;
select t.throws($$insert into public.invitations(email, role, company_id) values ('x@acadiana.test', 'member_user', t.id('acadiana'))$$, 'member user cannot invite');
reset role;

-- ---------------------------------------------------------------------------
-- Directory visibility
-- ---------------------------------------------------------------------------
select t.login('mu@acadiana.test'); set role authenticated;
select t.ok((select count(*) from public.companies where not is_test) = 55, 'member sees member directory');
select t.ok((select count(*) from public.suppliers) = 64, 'member sees all suppliers');
select t.ok((select count(*) from public.profiles) = 1, 'member user sees only own profile');
select t.ok((select count(*) from public.audit_log) = 0, 'member cannot read audit log');
reset role;

select t.login('rep@dixon.test'); set role authenticated;
select t.ok((select count(*) from public.companies) = 0, 'supplier sees no member companies');
select t.ok((select count(*) from public.locations) = 0, 'supplier sees no member locations');
select t.ok((select count(*) from public.suppliers) = 1 and (select slug from public.suppliers) = 'dixon', 'supplier sees only own supplier');
select t.ok((select count(*) from public.profiles) = 1, 'supplier sees only own profile');
select t.ok((select count(*) from public.asset_categories) = 0, 'supplier has no access to Assets');
reset role;

select t.login('ca@acadiana.test'); set role authenticated;
select t.ok((select count(*) from public.profiles) = 2, 'company admin sees own company people only');
reset role;

select t.login('geoff@ragco.com'); set role authenticated;
select t.ok((select count(*) from public.profiles) = 8, 'group admin sees everyone');
reset role;

set role anon;
select t.throws($$select count(*) from public.companies$$, 'signed-out visitor is refused companies');
select t.throws($$select count(*) from public.suppliers$$, 'signed-out visitor is refused suppliers');
select t.throws($$select count(*) from public.documents$$, 'signed-out visitor is refused documents');
reset role;
select t.ok(not has_table_privilege('authenticated', 'public.companies', 'TRUNCATE'), 'signed-in users cannot truncate tables');
select t.ok(not has_table_privilege('authenticated', 'public.profiles', 'INSERT'), 'signed-in users cannot insert profiles');

-- ---------------------------------------------------------------------------
-- No self-promotion
-- ---------------------------------------------------------------------------
select t.login('mu@acadiana.test'); set role authenticated;
update public.profiles set role = 'group_admin', company_id = null where email = 'mu@acadiana.test';
update public.profiles set can_view_rebates = true where email = 'mu@acadiana.test';
select t.throws($$select public.set_member_access(auth.uid(), true, null)$$, 'member cannot grant self rebate access');
select t.throws($$select public.write_audit('x', 'y', 'z', '{}')$$, 'member cannot write audit entries directly');
select t.throws($$select public.alert_admins('x', null, null, 'fake')$$, 'member cannot create admin alerts directly');
select t.throws($$insert into public.audit_log(action, entity) values ('x', 'y')$$, 'member cannot insert into audit log');
select t.lives($$select public.update_my_name('Pat Member')$$, 'member sets own name');
select t.lives($$select public.mark_signed_in()$$, 'sign-in recorded');
reset role;
select t.ok((select role from public.profiles where email = 'mu@acadiana.test') = 'member_user', 'role unchanged after self-update attempt');
select t.ok((select not can_view_rebates from public.profiles where email = 'mu@acadiana.test'), 'rebate access unchanged after self-update attempt');
select t.ok((select full_name from public.profiles where email = 'mu@acadiana.test') = 'Pat Member', 'name updated');
select t.ok((select last_seen_at is not null from public.profiles where email = 'mu@acadiana.test'), 'last seen set');

-- ---------------------------------------------------------------------------
-- Company admin controls
-- ---------------------------------------------------------------------------
select t.login('ca@acadiana.test'); set role authenticated;
select t.lives($$select public.set_member_access((select id from public.profiles where email = 'mu@acadiana.test'), true, null)$$, 'company admin allows employee to see rebates');
select t.throws($$select public.set_member_access((select id from auth.users where email = 'mu2@bluewater.test'), true, null)$$, 'company admin cannot change another company''s user');
select t.throws($$select public.set_company_agreement_visibility(t.id('bluewater'), false)$$, 'company admin cannot change another company''s setting');
reset role;
select t.ok((select can_view_rebates from public.profiles where email = 'mu@acadiana.test'), 'rebate access granted');

select t.login('mu@acadiana.test'); set role authenticated;
select t.ok(public.can_see_rebates(), 'employee can now see rebates');
reset role;
select t.login('mu2@bluewater.test'); set role authenticated;
select t.ok(not public.can_see_rebates(), 'other employee cannot see rebates by default');
select t.ok(public.can_see_agreements(), 'member users see agreements by default');
reset role;
select t.login('rep@dixon.test'); set role authenticated;
select t.ok(not public.can_see_rebates(), 'supplier never sees rebates');
reset role;

-- ---------------------------------------------------------------------------
-- Pricing Agreements area: group admins only can change it
-- ---------------------------------------------------------------------------
select t.login('geoff@ragco.com'); set role authenticated;
select t.lives($$insert into public.documents(supplier_id, area, title) values (t.id('dixon'), 'pricing_agreements', 'Dixon 2027 program agreement')$$, 'group admin adds a pricing agreement');
reset role;
insert into t.ids select 'dixon_pa', id from public.documents where title = 'Dixon 2027 program agreement';

select t.login('geoff@ragco.com'); set role authenticated;
select t.lives($$insert into public.document_versions(document_id, file_name, size_bytes) values (t.id('dixon_pa'), 'Dixon agreement 2027.pdf', 1000)$$, 'group admin adds version 1');
reset role;
insert into t.ids select 'dixon_pa_v1', id from public.document_versions where document_id = t.id('dixon_pa');
insert into storage.objects(bucket_id, name) select 'agreements', storage_path from public.document_versions where id = t.id('dixon_pa_v1');
select t.ok((select storage_path from public.document_versions where id = t.id('dixon_pa_v1'))
            = t.id('dixon')::text || '/' || t.id('dixon_pa')::text || '/v1-Dixon_agreement_2027.pdf', 'storage path assigned by the database');
select t.login('geoff@ragco.com'); set role authenticated;
select t.lives($$select public.publish_document_version(t.id('dixon_pa_v1'))$$, 'group admin publishes version 1');
reset role;
select t.ok((select current_version_id from public.documents where id = t.id('dixon_pa')) = t.id('dixon_pa_v1'), 'current version set on publish');
select t.login('geoff@ragco.com'); set role authenticated;
select t.lives($$insert into public.documents(supplier_id, area, title, source_path, possibly_outdated) values (t.id('dixon'), 'pricing_agreements', 'Imported', 'Dixon/a.pdf', true)$$, 'import records its Onehub path');
select t.throws($$insert into public.documents(supplier_id, area, title, source_path) values (t.id('dixon'), 'pricing_agreements', 'Imported again', 'Dixon/a.pdf')$$, 'the same Onehub file cannot be imported twice');
delete from public.documents where source_path = 'Dixon/a.pdf';
reset role;
select t.ok((select count(*) from public.admin_alerts) = 0, 'no alert for admin changes');

select t.login('rep@dixon.test'); set role authenticated;
select t.throws($$insert into public.documents(supplier_id, area, title) values (t.id('dixon'), 'pricing_agreements', 'sneaky')$$, 'supplier cannot add to the Pricing Agreements area');
update public.documents set title = 'changed by supplier' where id = t.id('dixon_pa');
select t.throws($$insert into public.document_versions(document_id, file_name) values (t.id('dixon_pa'), 'x.pdf')$$, 'supplier cannot upload into the Pricing Agreements area');
select t.ok((select count(*) from public.documents where area = 'pricing_agreements') = 1, 'supplier can read own Ragco agreement');
reset role;
select t.ok((select title from public.documents where id = t.id('dixon_pa')) = 'Dixon 2027 program agreement', 'supplier edit of Ragco agreement had no effect');

select t.login('ca@acadiana.test'); set role authenticated;
select t.throws($$insert into public.documents(supplier_id, area, title) values (t.id('dixon'), 'pricing_agreements', 'member doc')$$, 'company admin cannot add agreements');
select t.throws($$insert into public.documents(supplier_id, area, title) values (t.id('dixon'), 'supplier_page', 'member doc')$$, 'company admin cannot add supplier page documents');
select t.ok((select count(*) from public.documents) = 1, 'company admin sees agreements');
select t.ok((select count(*) from public.document_versions) = 1, 'company admin sees the published version');
reset role;

select t.login('rep@proco.test'); set role authenticated;
select t.ok((select count(*) from public.documents) = 0, 'another supplier cannot see Dixon documents');
select t.ok((select count(*) from public.document_versions) = 0, 'another supplier cannot see Dixon versions');
reset role;

-- ---------------------------------------------------------------------------
-- Supplier page: supplier edits freely, history kept, admins alerted
-- ---------------------------------------------------------------------------
select t.login('rep@dixon.test'); set role authenticated;
select t.lives($$select public.update_my_name('Gaylon Black')$$, 'supplier sets name');
select t.lives($$insert into public.documents(supplier_id, area, title) values (t.id('dixon'), 'supplier_page', 'Dixon 2027 price sheet')$$, 'supplier adds a document to own page');
select t.throws($$insert into public.documents(supplier_id, area, title) values (t.id('proco'), 'supplier_page', 'not mine')$$, 'supplier cannot add to another supplier''s page');
reset role;
insert into t.ids select 'dixon_ps', id from public.documents where title = 'Dixon 2027 price sheet';

select t.login('rep@dixon.test'); set role authenticated;
select t.lives($$insert into public.document_versions(document_id, file_name, size_bytes, storage_path, version_no) values (t.id('dixon_ps'), '../../evil name?.xlsx', 2000, 'proco/overwrite.pdf', 99)$$, 'supplier uploads version 1');
reset role;
insert into t.ids select 'dixon_ps_v1', id from public.document_versions where document_id = t.id('dixon_ps');
select t.ok((select version_no from public.document_versions where id = t.id('dixon_ps_v1')) = 1, 'client-supplied version number ignored');
select t.ok((select storage_path like t.id('dixon')::text || '/' || t.id('dixon_ps')::text || '/v1-%' and storage_path not like '%..%/%..%'
             from public.document_versions where id = t.id('dixon_ps_v1')), 'client-supplied storage path ignored and file name cleaned');

select t.login('mu2@bluewater.test'); set role authenticated;
select t.ok((select count(*) from public.document_versions where document_id = t.id('dixon_ps')) = 0, 'members cannot see an unpublished upload');
reset role;

select t.login('rep@dixon.test'); set role authenticated;
select t.throws($$select public.publish_document_version(t.id('dixon_ps_v1'))$$, 'cannot publish before the file is uploaded');
reset role;
insert into storage.objects(bucket_id, name) select 'agreements', storage_path from public.document_versions where id = t.id('dixon_ps_v1');
select t.login('rep@proco.test'); set role authenticated;
select t.throws($$select public.publish_document_version(t.id('dixon_ps_v1'))$$, 'another supplier cannot publish it');
reset role;
select t.login('rep@dixon.test'); set role authenticated;
select t.lives($$select public.publish_document_version(t.id('dixon_ps_v1'))$$, 'supplier publishes version 1');
select t.lives($$insert into public.document_versions(document_id, file_name, size_bytes) values (t.id('dixon_ps'), 'price sheet v2.xlsx', 2100)$$, 'supplier uploads version 2');
reset role;
insert into t.ids select 'dixon_ps_v2', id from public.document_versions where document_id = t.id('dixon_ps') and version_no = 2;
insert into storage.objects(bucket_id, name) select 'agreements', storage_path from public.document_versions where id = t.id('dixon_ps_v2');
select t.login('rep@dixon.test'); set role authenticated;
select t.lives($$select public.publish_document_version(t.id('dixon_ps_v2'))$$, 'supplier publishes version 2');
update public.document_versions set file_name = 'rewritten.xlsx', storage_path = 'x' where id = t.id('dixon_ps_v1');
delete from public.document_versions where id = t.id('dixon_ps_v1');
select t.throws($$update public.documents set current_version_id = t.id('dixon_ps_v1') where id = t.id('dixon_ps')$$, 'current version cannot be set directly');
select t.throws($$update public.documents set area = 'pricing_agreements' where id = t.id('dixon_ps')$$, 'supplier cannot move a document into Pricing Agreements');
select t.lives($$update public.documents set title = 'Dixon 2027 price sheet (rev)' where id = t.id('dixon_ps')$$, 'supplier edits own document details');
reset role;
select t.ok((select count(*) from public.document_versions where document_id = t.id('dixon_ps')) = 2, 'every prior version kept (delete attempt had no effect)');
select t.ok((select file_name from public.document_versions where id = t.id('dixon_ps_v1')) <> 'rewritten.xlsx', 'versions cannot be rewritten');
select t.ok((select current_version_id from public.documents where id = t.id('dixon_ps')) = t.id('dixon_ps_v2'), 'latest version is current');
select t.ok((select count(*) from public.admin_alerts where supplier_id = t.id('dixon')) = 3, 'admins alerted: added, new version, edited');
select t.ok((select message from public.admin_alerts order by id limit 1) = 'Gaylon Black (Dixon) added "Dixon 2027 price sheet"', 'alert names who and what');
select t.ok((select count(*) from public.audit_log where entity = 'document_versions') >= 4, 'version changes audited');
select t.ok((select actor_role from public.audit_log where entity = 'documents' and action = 'update' order by id desc limit 1) = 'supplier_user', 'audit records the actor role');

select t.login('mu2@bluewater.test'); set role authenticated;
select t.ok((select count(*) from public.document_versions where document_id = t.id('dixon_ps')) = 2, 'members see published supplier versions');
select t.ok((select count(*) from public.admin_alerts) = 0, 'members cannot see admin alerts');
reset role;
select t.login('geoff@ragco.com'); set role authenticated;
select t.ok((select count(*) from public.admin_alerts) = 3, 'group admin sees alerts');
reset role;

-- Company admin turns agreements off for their users
select t.login('ca@bluewater.test'); set role authenticated;
select t.lives($$select public.set_company_agreement_visibility(t.id('bluewater'), false)$$, 'company admin hides agreements from their users');
select t.ok((select count(*) from public.documents) = 2, 'company admin still sees agreements');
reset role;
select t.login('mu2@bluewater.test'); set role authenticated;
select t.ok((select count(*) from public.documents) = 0, 'their users no longer see agreements');
select t.ok((select count(*) from public.document_versions) = 0, 'their users no longer see versions');
reset role;
select t.login('mu@acadiana.test'); set role authenticated;
select t.ok((select count(*) from public.documents) = 2, 'other companies unaffected');
reset role;

-- Supplier removes a document
select t.login('rep@dixon.test'); set role authenticated;
reset role;
select t.login('ca@acadiana.test'); set role authenticated;
select t.throws($$select public.remove_document(t.id('dixon_ps'))$$, 'company admin cannot remove a supplier''s document');
reset role;
select t.login('mu2@bluewater.test'); set role authenticated;
select t.throws($$select public.remove_document(t.id('dixon_ps'))$$, 'member cannot remove a supplier''s document');
select t.throws($$select public.remove_document(t.id('dixon_pa'))$$, 'member cannot remove a Ragco agreement');
reset role;
select t.login('rep@dixon.test'); set role authenticated;
select t.throws($$select public.remove_document(t.id('dixon_pa'))$$, 'supplier cannot remove a Ragco agreement');
reset role;
select t.login('rep@proco.test'); set role authenticated;
select t.throws($$select public.remove_document(t.id('dixon_ps'))$$, 'another supplier cannot remove it');
reset role;
select t.login('rep@dixon.test'); set role authenticated;
select t.lives($$select public.remove_document(t.id('dixon_ps'))$$, 'supplier removes own document');
select t.ok((select count(*) from public.documents where area = 'supplier_page') = 0, 'removed document hidden from supplier');
reset role;
select t.ok((select deleted_by from public.documents where id = t.id('dixon_ps')) = (select id from auth.users where email = 'rep@dixon.test'), 'removal records who');
select t.ok((select count(*) from public.admin_alerts where kind = 'document_deleted') = 1, 'admins alerted on removal');
select t.login('geoff@ragco.com'); set role authenticated;
select t.ok((select count(*) from public.documents where id = t.id('dixon_ps')) = 1, 'group admin still sees removed document');
select t.ok((select count(*) from public.document_versions where document_id = t.id('dixon_ps')) = 2, 'history survives removal');
reset role;

-- ---------------------------------------------------------------------------
-- Assets
-- ---------------------------------------------------------------------------
insert into t.ids select 'catalogs', id from public.asset_categories where slug = 'catalogs';
select t.login('mu@acadiana.test'); set role authenticated;
select t.lives($$insert into public.assets(category_id, title, file_name, size_bytes, storage_path, company_id, status) values (t.id('catalogs'), 'Acadiana line card', 'line card.pdf', 500, 'x/../../agreements/hack', t.id('bluewater'), 'ready')$$, 'member uploads an asset');
reset role;
insert into t.ids select 'asset1', id from public.assets where title = 'Acadiana line card';
select t.ok((select company_id from public.assets where id = t.id('asset1')) = t.id('acadiana'), 'asset company set from uploader');
select t.ok((select status from public.assets where id = t.id('asset1')) = 'pending', 'asset starts pending');
select t.ok((select storage_path not like '%..%' from public.assets where id = t.id('asset1')), 'asset storage path assigned by database');

select t.login('mu2@bluewater.test'); set role authenticated;
select t.ok((select count(*) from public.assets) = 0, 'pending asset hidden from others');
reset role;
insert into storage.objects(bucket_id, name) select 'assets', storage_path from public.assets where id = t.id('asset1');
select t.login('mu@acadiana.test'); set role authenticated;
select t.lives($$select public.publish_asset(t.id('asset1'))$$, 'member publishes asset');
reset role;

select t.login('mu2@bluewater.test'); set role authenticated;
select t.ok((select count(*) from public.assets) = 1, 'other members see published asset');
update public.assets set title = 'defaced' where id = t.id('asset1');
select t.throws($$select public.remove_asset(t.id('asset1'))$$, 'other company cannot remove the asset');
select t.lives($$insert into public.assets(category_id, title, file_name) values (t.id('catalogs'), 'Bluewater flyer', 'flyer.pdf')$$, 'any member can upload');
reset role;
select t.ok((select title from public.assets where id = t.id('asset1')) = 'Acadiana line card', 'other company cannot edit the asset');

select t.login('ca@acadiana.test'); set role authenticated;
select t.lives($$update public.assets set title = 'Acadiana line card 2027' where id = t.id('asset1')$$, 'uploader''s company admin edits the asset');
select t.throws($$update public.assets set storage_path = 'x' where id = t.id('asset1')$$, 'file fields cannot be edited');
reset role;
select t.ok((select title from public.assets where id = t.id('asset1')) = 'Acadiana line card 2027', 'edit saved');

select t.login('rep@dixon.test'); set role authenticated;
select t.ok((select count(*) from public.assets) = 0, 'supplier cannot see assets');
select t.throws($$insert into public.assets(category_id, title, file_name) values (t.id('catalogs'), 'x', 'x.pdf')$$, 'supplier cannot upload assets');
reset role;

select t.login('mu@acadiana.test'); set role authenticated;
select t.lives($$select public.remove_asset(t.id('asset1'))$$, 'uploader removes asset');
select t.ok((select count(*) from public.assets where id = t.id('asset1')) = 0, 'removed asset hidden');
select t.lives($$insert into public.download_log(item_kind, item_id) values ('asset', t.id('asset1'))$$, 'downloads are logged');
select t.throws($$insert into public.download_log(user_id, item_kind, item_id) values ((select id from auth.users limit 0), 'asset', t.id('asset1'))$$, 'cannot log downloads as someone else');
reset role;

-- ---------------------------------------------------------------------------
-- Removing a user cuts off access
-- ---------------------------------------------------------------------------
select t.login('ca@acadiana.test'); set role authenticated;
select t.throws($$select public.set_member_access(auth.uid(), null, 'disabled')$$, 'company admin cannot remove themselves');
select t.lives($$select public.set_member_access((select id from public.profiles where email = 'mu@acadiana.test'), null, 'disabled')$$, 'company admin removes an employee');
reset role;
select t.login('mu@acadiana.test'); set role authenticated;
select t.ok((select count(*) from public.companies) = 0, 'removed user sees no directory');
select t.ok((select count(*) from public.documents) = 0, 'removed user sees no agreements');
select t.ok((select count(*) from public.assets) = 0, 'removed user sees no assets');
select t.throws($$insert into public.assets(category_id, title, file_name) values (t.id('catalogs'), 'x', 'x.pdf')$$, 'removed user cannot upload');
select t.throws($$select public.set_company_agreement_visibility(t.id('acadiana'), false)$$, 'removed user cannot change company settings');
select t.throws($$select public.remove_asset(t.id('asset1'))$$, 'removed user cannot remove assets');
reset role;

-- ---------------------------------------------------------------------------
-- Policy acceptance
-- ---------------------------------------------------------------------------
select t.login('geoff@ragco.com'); set role authenticated;
select t.lives($$insert into public.site_policies(version, title, body_markdown, published_at) values ('2027-01', 'Ragco HQ use policy', 'Text from counsel', now())$$, 'group admin publishes a policy');
reset role;
select t.login('mu2@bluewater.test'); set role authenticated;
select t.ok(public.current_policy_id() is not null, 'current policy available to users');
select t.lives($$insert into public.policy_acceptances(user_id, policy_id) values (auth.uid(), public.current_policy_id())$$, 'user accepts the policy');
select t.throws($$insert into public.policy_acceptances(user_id, policy_id) values ((select id from public.profiles where email <> 'mu2@bluewater.test' limit 1), public.current_policy_id())$$, 'cannot accept for someone else');
reset role;

-- ---------------------------------------------------------------------------
-- Supplier logos: only Ragco admins set them
-- ---------------------------------------------------------------------------
select t.ok((select public from storage.buckets where id = 'logos'), 'logos bucket is public');
select t.login('rep@dixon.test'); set role authenticated;
update public.suppliers set logo_path = 'dixon/evil.png' where id = t.id('dixon');
reset role;
select t.login('ca@acadiana.test'); set role authenticated;
update public.suppliers set logo_path = 'dixon/evil.png' where id = t.id('dixon');
reset role;
select t.ok((select logo_path is null from public.suppliers where id = t.id('dixon')), 'suppliers and members cannot change a logo');
select t.login('geoff@ragco.com'); set role authenticated;
select t.lives($$update public.suppliers set logo_path = 'dixon/1.png' where id = t.id('dixon')$$, 'Ragco admin sets a logo');
reset role;
select t.ok((select logo_path from public.suppliers where id = t.id('dixon')) = 'dixon/1.png', 'logo saved');
select t.login('rep@dixon.test'); set role authenticated;
select t.lives($$select public.set_supplier_logo(t.id('dixon'), 'dixon/2.png')$$, 'supplier sets its own logo');
select t.throws($$select public.set_supplier_logo(t.id('proco'), 'proco/2.png')$$, 'supplier cannot set another supplier''s logo');
select t.throws($$select public.set_supplier_logo(t.id('dixon'), 'proco/evil.png')$$, 'logo must be in the supplier''s own folder');
reset role;
select t.login('ca@acadiana.test'); set role authenticated;
select t.throws($$select public.set_supplier_logo(t.id('dixon'), 'dixon/3.png')$$, 'members cannot set logos');
reset role;
select t.ok((select logo_path from public.suppliers where id = t.id('dixon')) = 'dixon/2.png', 'supplier logo saved');
select t.ok((select count(*) from public.admin_alerts where kind = 'logo_changed') = 1, 'admins alerted when a supplier changes its logo');

-- Document categories
select t.ok(public.guess_doc_category('Contracts & Agreements/Dixon/Dixon Agreement Pricing 2026.xlsx') = 'price_file', 'spreadsheet with pricing is a price file (folder name ignored)');
select t.ok(public.guess_doc_category('American Braiding RAGCO Special Pricing Agreement 2025.pdf') = 'agreement', 'pricing agreement is agreement info');
select t.ok(public.guess_doc_category('3S Ragco 2025 Rebate Program.pdf') = 'agreement', 'rebate program is agreement info');
select t.ok(public.guess_doc_category('Thermodyn October 2025.pdf') = 'price_file', 'dated supplier sheet is a price file');
select t.ok(public.guess_doc_category('Thermoid Territory Map Feb 17 2026 Page 1.pdf') = 'other', 'territory map is other');
select t.ok(public.guess_doc_category('ADAPTALL MASTER CROSSOVER.xlsx') = 'other', 'cross reference spreadsheet is other');
select t.ok((select category from public.documents where id = t.id('dixon_pa')) = 'agreement', 'existing document got a category');
select t.login('rep@dixon.test'); set role authenticated;
select t.lives($$insert into public.documents(supplier_id, area, title, category) values (t.id('dixon'), 'supplier_page', 'Catalog 2027', 'other')$$, 'supplier adds a document with a category');
select t.lives($$update public.documents set category = 'price_file' where title = 'Catalog 2027'$$, 'supplier changes the category of its own document');
select t.ok((select category from public.documents where title = 'Catalog 2027') = 'price_file', 'category changed');
update public.documents set category = 'other' where id = t.id('dixon_pa');
reset role;
select t.ok((select category from public.documents where id = t.id('dixon_pa')) = 'agreement', 'supplier cannot recategorize a Ragco agreement');
select t.login('mu2@bluewater.test'); set role authenticated;
update public.documents set category = 'other' where title = 'Catalog 2027';
reset role;
select t.ok((select category from public.documents where title = 'Catalog 2027') = 'price_file', 'members cannot change categories');
insert into public.documents(supplier_id, area, title, source_path) values (t.id('dixon'), 'pricing_agreements', 'Imported', 'X/Dixon/Dixon Coupling Agreement 2026.pdf');
select t.ok((select category from public.documents where title = 'Imported') = 'agreement', 'imports without a category are sorted automatically');

-- Assets import (migration 8)
insert into t.ids select 'events', id from public.asset_categories where slug = 'events';
select t.login('ca@acadiana.test'); set role authenticated;
select t.lives($$insert into public.assets(category_id, title, file_name, collection, source_path) values (t.id('events'), 'Member photo', 'p.jpg', '2027 Conference', 'RAGCO/fake.jpg')$$, 'member uploads into a group');
select t.ok((select source_path is null from public.assets where title = 'Member photo'), 'members cannot set an import source path');
reset role;
select t.login('geoff@ragco.com'); set role authenticated;
select t.lives($$insert into public.assets(category_id, title, file_name, mime_type, collection, source_path, has_thumb) values (t.id('events'), 'IMG 1', 'IMG_1.jpg', 'image/jpeg', '2024 Marketing Conference', 'Event Image Galleries/2024 Marketing Conference/IMG_1.jpg', true)$$, 'admin imports an asset');
reset role;
insert into t.ids select 'img1', id from public.assets where title = 'IMG 1';
select t.login('geoff@ragco.com'); set role authenticated;
select t.ok((select not has_thumb from public.assets where id = t.id('img1')), 'preview flag starts false');
select t.throws($$insert into public.assets(category_id, title, file_name, source_path) values (t.id('events'), 'dup', 'IMG_1.jpg', 'Event Image Galleries/2024 Marketing Conference/IMG_1.jpg')$$, 'same Onehub file cannot be imported twice');
select t.throws($$update public.assets set has_thumb = true where id = t.id('img1')$$, 'preview flag cannot be set by hand');
select t.throws($$update public.assets set source_path = 'x' where id = t.id('img1')$$, 'import source cannot be changed');
reset role;
insert into storage.objects(bucket_id, name) select 'assets', storage_path from public.assets where id = t.id('img1');
insert into storage.objects(bucket_id, name) select 'assets', storage_path || '.thumb.jpg' from public.assets where id = t.id('img1');
select t.login('geoff@ragco.com'); set role authenticated;
select t.lives($$select public.publish_asset(t.id('img1'))$$, 'admin publishes the imported photo');
select t.ok((select has_thumb from public.assets where id = t.id('img1')), 'preview found on publish');
select t.lives($$update public.assets set collection = '2024 Marketing Conference (Day 2)' where id = t.id('img1')$$, 'admin moves a file to another group');
reset role;
select t.login('mu2@bluewater.test'); set role authenticated;
select t.ok((select files from public.asset_groups(t.id('events')) where collection = '2024 Marketing Conference (Day 2)') = 1, 'members see group counts');
select t.ok((select cover_path from public.asset_groups(t.id('events')) where collection = '2024 Marketing Conference (Day 2)') like '%.thumb.jpg', 'group has a cover preview');
select t.ok((select count(*) from public.asset_groups(t.id('events')) where collection = '2027 Conference') = 0, 'unfinished uploads are not counted');
select t.ok((select coalesce(sum(files), 0) from public.asset_counts()) = (select count(*) from public.assets where status = 'ready'), 'category counts match what members see');
reset role;
select t.login('rep@dixon.test'); set role authenticated;
select t.ok((select count(*) from public.asset_counts()) = 0, 'suppliers see no asset counts');
select t.ok((select count(*) from public.asset_groups(t.id('events'))) = 0, 'suppliers see no asset groups');
reset role;

-- Webinars (migration 9)
select t.login('geoff@ragco.com'); set role authenticated;
select t.lives($$insert into public.webinars(title, supplier_id, stream_uid, upload_url, source_path, status) values ('Dixon webinar', t.id('dixon'), 'abc', 'https://upload.example/abc', 'Webinars/Dixon.mp4', 'uploading')$$, 'admin adds a webinar');
select t.throws($$insert into public.webinars(title, source_path) values ('dup', 'Webinars/Dixon.mp4')$$, 'same recording cannot be added twice');
select t.lives($$update public.webinars set status = 'processing' where title = 'Dixon webinar'$$, 'admin marks the upload finished');
select t.ok((select upload_url is null from public.webinars where title = 'Dixon webinar'), 'upload link cleared once uploaded');
reset role;
select t.login('mu2@bluewater.test'); set role authenticated;
select t.ok((select count(*) from public.webinars) = 0, 'members do not see webinars that are not ready');
select t.throws($$insert into public.webinars(title) values ('x')$$, 'members cannot add webinars');
reset role;
select t.login('geoff@ragco.com'); set role authenticated;
select t.lives($$update public.webinars set status = 'ready', stream_host = 'customer-x.cloudflarestream.com', duration_seconds = 3600 where title = 'Dixon webinar'$$, 'admin marks it ready');
reset role;
select t.login('mu2@bluewater.test'); set role authenticated;
select t.ok((select count(*) from public.webinars) = 1, 'members see ready webinars');
update public.webinars set title = 'defaced';
select t.ok((select title from public.webinars limit 1) = 'Dixon webinar', 'members cannot edit webinars');
reset role;
select t.login('rep@dixon.test'); set role authenticated;
select t.ok((select count(*) from public.webinars) = 0, 'suppliers do not see webinars');
reset role;
select t.login('geoff@ragco.com'); set role authenticated;
select t.lives($$update public.webinars set deleted_at = now() where title = 'Dixon webinar'$$, 'admin removes a webinar');
reset role;
select t.login('mu2@bluewater.test'); set role authenticated;
select t.ok((select count(*) from public.webinars) = 0, 'removed webinars are hidden');
select t.throws($$select public.get_private_setting('cloudflare_stream_signing_key')$$, 'members cannot read server settings');
reset role;
select t.login('geoff@ragco.com'); set role authenticated;
select t.throws($$select public.get_private_setting('cloudflare_stream_signing_key')$$, 'not even admins read server settings directly');
select t.throws($$select * from private.settings$$, 'the private schema is not reachable');
reset role;
-- The server (service role) can store and read settings; this errors if it can't.
set role service_role;
select public.set_private_setting('k', 'v');
create temp table server_read as select public.get_private_setting('k') as v;
reset role;
select t.ok((select v from server_read) = 'v', 'the server stores and reads its settings');

-- Rebates (migration 10)
select t.login('geoff@ragco.com'); set role authenticated;
select t.lives($$insert into public.rebate_programs(supplier_id, name, period_start, period_end, method, status) values (t.id('dixon'), 'Dixon couplings 2026', '2026-01-01', '2026-12-31', 'tiers_all', 'confirmed')$$, 'admin adds a rebate program');
select t.lives($$insert into public.rebate_programs(supplier_id, name, period_start, period_end, method) values (t.id('proco'), 'Proco draft', '2026-01-01', '2026-12-31', 'tiers_all')$$, 'admin adds a draft program');
select t.lives($$insert into public.rebate_tiers(program_id, threshold, rate) select id, 2435000, 0.01 from public.rebate_programs where name = 'Dixon couplings 2026'$$, 'admin adds a tier');
select t.lives($$insert into public.supplier_reports(supplier_id, title, covers_start, covers_end) values (t.id('dixon'), 'Dixon Q2', '2026-01-01', '2026-06-30')$$, 'admin adds a report');
reset role;
insert into t.ids select 'rep_q2', id from public.supplier_reports where title = 'Dixon Q2';
select t.login('geoff@ragco.com'); set role authenticated;
select t.lives($$insert into public.purchases(report_id, supplier_id, company_id, period_start, period_end, amount) values
  (t.id('rep_q2'), t.id('proco'), t.id('acadiana'), '2026-01-01', '2026-06-30', 1000),
  (t.id('rep_q2'), t.id('dixon'), t.id('bluewater'), '2026-01-01', '2026-06-30', 3000),
  (t.id('rep_q2'), t.id('dixon'), null, '2026-01-01', '2026-06-30', 500)$$, 'admin loads purchases, a former member''s included');
select t.ok((select count(*) from public.purchases where supplier_id = t.id('dixon')) = 3, 'purchases always take the report''s supplier');
reset role;

select t.login('ca@acadiana.test'); set role authenticated;
select t.ok((select count(*) from public.purchases) = 0, 'members see nothing from an unpublished report');
select t.ok((select count(*) from public.rebate_group_totals('2026-01-01', '2026-12-31')) = 0, 'no group totals before publishing');
select t.throws($$select public.publish_supplier_report(t.id('rep_q2'))$$, 'members cannot publish');
select t.throws($$insert into public.supplier_reports(supplier_id, title, covers_start, covers_end) values (t.id('dixon'), 'x', '2026-01-01', '2026-01-31')$$, 'members cannot add reports');
reset role;

select t.login('geoff@ragco.com'); set role authenticated;
select t.lives($$select public.publish_supplier_report(t.id('rep_q2'))$$, 'admin publishes a report');
reset role;

select t.login('ca@acadiana.test'); set role authenticated;
select t.ok((select count(*) from public.purchases) = 1, 'company admin sees only their company''s purchases');
select t.ok((select sum(amount) from public.rebate_group_totals('2026-01-01', '2026-12-31')) = 4500, 'and the group total, a former member''s purchases included');
select t.ok((select count(*) from public.rebate_programs) = 1, 'members see confirmed programs only');
select t.ok((select count(*) from public.rebate_tiers) = 1, 'and their tiers');
select t.ok((select count(*) from public.supplier_reports) = 0, 'members do not see the report list');
select t.throws($$insert into public.purchases(report_id, company_id, period_start, period_end, amount) values (t.id('rep_q2'), t.id('acadiana'), '2026-01-01', '2026-01-31', 99999)$$, 'members cannot add purchases');
update public.purchases set amount = 1;
select t.ok((select amount from public.purchases limit 1) = 1000, 'members cannot change purchases');
reset role;

select t.login('mu2@bluewater.test'); set role authenticated;
select t.ok((select count(*) from public.purchases) = 0, 'member users without rebate access see no purchases');
select t.ok((select count(*) from public.rebate_group_totals('2026-01-01', '2026-12-31')) = 0, 'or group totals');
select t.ok((select count(*) from public.rebate_programs) = 0, 'or programs');
reset role;
select t.login('rep@dixon.test'); set role authenticated;
select t.ok((select count(*) from public.purchases) = 0, 'suppliers see no purchases');
select t.ok((select count(*) from public.rebate_group_totals('2026-01-01', '2026-12-31')) = 0, 'suppliers see no group totals');
select t.ok((select count(*) from public.supplier_customer_names) = 0, 'suppliers see no name matches');
select t.throws($$insert into public.supplier_report_layouts(supplier_id, layout) values (t.id('dixon'), '{"parts":[]}')$$, 'suppliers cannot save report layouts');
reset role;
select t.login('ca@acadiana.test'); set role authenticated;
select t.ok((select count(*) from public.supplier_report_layouts) = 0, 'members see no report layouts');
reset role;
select t.login('mu@acadiana.test'); set role authenticated;
select t.ok((select count(*) from public.purchases) = 0, 'removed users see no purchases');
reset role;

-- A newer report replaces the older one for the months both cover.
select t.login('geoff@ragco.com'); set role authenticated;
select t.lives($$insert into public.supplier_reports(supplier_id, title, covers_start, covers_end) values (t.id('dixon'), 'Dixon Q3 YTD', '2026-01-01', '2026-09-30')$$, 'admin adds a newer report');
reset role;
insert into t.ids select 'rep_q3', id from public.supplier_reports where title = 'Dixon Q3 YTD';
update public.supplier_reports set published_at = now() - interval '1 day' where id = t.id('rep_q2');
select t.login('geoff@ragco.com'); set role authenticated;
select t.lives($$insert into public.purchases(report_id, company_id, period_start, period_end, amount) values
  (t.id('rep_q3'), t.id('acadiana'), '2026-01-01', '2026-09-30', 1500),
  (t.id('rep_q3'), t.id('bluewater'), '2026-01-01', '2026-09-30', 4500)$$, 'admin loads the newer report');
select t.lives($$select public.publish_supplier_report(t.id('rep_q3'))$$, 'admin publishes it');
select t.ok((select sum(amount) from public.effective_purchases) = 6000, 'only the newer report counts where they overlap');
reset role;
select t.login('ca@acadiana.test'); set role authenticated;
select t.ok((select sum(amount) from public.rebate_group_totals('2026-01-01', '2026-12-31')) = 6000, 'group totals use the newer report');
select t.ok((select sum(amount) from public.effective_purchases) = 1500, 'company sees its own figure from the newer report');
reset role;
select t.login('geoff@ragco.com'); set role authenticated;
select t.lives($$select public.publish_supplier_report(t.id('rep_q3'), false)$$, 'admin unpublishes a report');
select t.ok((select sum(amount) from public.effective_purchases) = 4500, 'the older report counts again');
select t.lives($$insert into public.supplier_customer_names(supplier_id, source_name, company_id) values (t.id('dixon'), '1570-bluewater rubber & gasket', t.id('bluewater'))$$, 'admin remembers a name match');
select t.throws($$insert into public.supplier_customer_names(supplier_id, source_name, is_member) values (t.id('dixon'), 'x', true)$$, 'a member match needs a company');
select t.lives($$insert into public.supplier_customer_names(supplier_id, source_name, is_member) values (t.id('dixon'), 'singer group', false)$$, 'admin marks a non-member account');
select t.lives($$insert into public.supplier_customer_names(supplier_id, source_name, is_member, exited) values (t.id('dixon'), 'old member co', false, true)$$, 'admin marks a former member');
select t.throws($$insert into public.supplier_customer_names(supplier_id, source_name, company_id, is_member, exited) values (t.id('dixon'), 'odd', t.id('acadiana'), true, true)$$, 'a former member is not also a current member');
select t.lives($$insert into public.supplier_report_layouts(supplier_id, layout) values (t.id('dixon'), '{"parts":[]}')$$, 'admin saves a report layout');
select t.throws($$insert into public.supplier_report_layouts(supplier_id, layout) values (t.id('proco'), '[]')$$, 'a layout must be an object');
reset role;

-- Previews for existing files (migration 12)
select t.login('mu2@bluewater.test'); set role authenticated;
select t.throws($$select public.set_asset_thumb(t.id('img1'))$$, 'members cannot mark previews on others'' files');
reset role;
select t.login('geoff@ragco.com'); set role authenticated;
select t.ok(public.set_asset_thumb(t.id('img1')), 'admin marks a stored preview');
select t.ok((select has_thumb from public.assets where id = t.id('img1')), 'file shows its preview');
reset role;
delete from storage.objects where name like '%.thumb.jpg';
select t.login('geoff@ragco.com'); set role authenticated;
select t.ok(not public.set_asset_thumb(t.id('img1')), 'no preview stored: flag cleared');
reset role;

-- ---------------------------------------------------------------------------
-- Report
-- ---------------------------------------------------------------------------
\pset pager off
select n, case when ok then 'PASS' else 'FAIL' end as result, name, detail from t.results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from t.results;
do $$ begin
  if exists (select 1 from t.results where not ok) then raise exception 'RLS tests failed'; end if;
end $$;
