-- Ragco HQ / migration 4
-- Getting ready to import the Onehub "Contracts & Agreements" workspace.
--   * suppliers.kind: a manufacturer, a partner program (UPS, Dreadnought),
--     or Ragco's own general documents
--   * documents.possibly_outdated: shown to members as a label
--   * documents.source_path: where an imported file came from in Onehub,
--     so running the import again skips files already brought over
--   * the 16 Onehub folders that had no supplier yet, plus "Ragco"

alter table public.suppliers
  add column if not exists kind text not null default 'supplier'
  check (kind in ('supplier', 'partner', 'general'));

alter table public.documents
  add column if not exists possibly_outdated boolean not null default false,
  add column if not exists source_path text check (char_length(source_path) <= 500);

create unique index if not exists documents_one_per_source
  on public.documents (supplier_id, source_path)
  where source_path is not null and deleted_at is null;

-- Onehub folders with no supplier in the setup sheet (Dec 2026 export)
insert into public.suppliers (name, slug, kind) values
  ('ABL Materials',               'abl-materials',               'supplier'),
  ('Adaptall',                    'adaptall',                    'supplier'),
  ('Banjo Valve (CIR)',           'banjo-valve-cir',             'supplier'),
  ('Donit',                       'donit',                       'supplier'),
  ('GRT Rubber',                  'grt-rubber',                  'supplier'),
  ('LGV Coupling',                'lgv-coupling',                'supplier'),
  ('Omax',                        'omax',                        'supplier'),
  ('Pacific Echo / Sun Flow',     'pacific-echo-sun-flow',       'supplier'),
  ('PCI (Pressure Components)',   'pci-pressure-components',     'supplier'),
  ('Piranha',                     'piranha',                     'supplier'),
  ('Quality Hydraulics',          'quality-hydraulics',          'supplier'),
  ('Specialty Saw',               'specialty-saw',               'supplier'),
  ('Thermodyn',                   'thermodyn',                   'supplier'),
  ('Upson Maybach',               'upson-maybach',               'supplier'),
  ('UPS',                         'ups',                         'partner'),
  ('Dreadnought Consultancy',     'dreadnought-consultancy',     'partner'),
  ('Ragco',                       'ragco',                       'general')
on conflict (name) do nothing;

-- Make sure the API roles can read the new columns (migration 3 covers tables).
grant select, insert, update, delete on public.suppliers, public.documents to authenticated;
