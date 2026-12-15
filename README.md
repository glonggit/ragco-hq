# Ragco HQ

The Ragco member portal, replacing Onehub. Next.js on Vercel, Supabase for the
database, sign-in and file storage. Planned at hq.ragco.com.

Decisions behind this build: the "Ragco portal: Phase 0 decisions" doc.
Member, supplier and admin lists: the "Ragco HQ setup lists" sheet
(copied into `supabase/data/setup-lists.json`).

## What Phase 1 includes

**Sign-in, roles and permissions**

| Role | Who | Can do |
| --- | --- | --- |
| Group admin | Ragco office (geoff@, suzette@) | Everything: invite anyone, remove anyone, post pricing agreements, review supplier changes, activity log |
| Company admin | Named by each member company's owner | Add and remove their own employees, choose who sees rebates, choose whether employees see pricing agreements |
| Member user | Member company employees | View and download agreements (if allowed), upload and share in Assets |
| Supplier user | Invited by Ragco, tied to one supplier | Only their own supplier page: upload and edit their documents. No member, purchase or rebate data |

- Invite-only. Public sign-up is off; an account exists only if a Ragco admin
  or company admin invited it, or the email is on the group admin list.
- Sign in with a password or an emailed sign-in link. Password reset by email.
- Removing a user cuts off all access immediately. They can be restored.
- Click-to-accept use policy at first login, with re-acceptance when the
  policy changes. Turns on automatically once a policy is published
  (waiting on the attorney's text, Phase 0 Step 4).

**Pricing Agreements**

- One folder per supplier (47 suppliers seeded), alphabetical, with search.
- Ragco agreements: only group admins add or change them; members view and
  download.
- Supplier documents: suppliers upload and edit freely on their own page.
  Every version is kept, every change is logged with who and when, and
  group admins get an alert (Admin → Supplier changes).
- Company admins always see agreements; each decides whether their employees
  see them (all or none).

**Assets**

- Categories from the Onehub Assets workspace: Catalogs, Spec sheets,
  Marketing, Brand, Product images, Events, Surplus & equipment.
- Any member can upload. The uploader, their company admin, or a Ragco admin
  can edit or remove a file. Suppliers have no access.
- Webinars are not included: they move to a video host in a later phase.

**Everywhere**: files are private. Downloads go through short-lived signed
links after a permission check, and every download is logged.

## How permissions are enforced

The database enforces every rule with row-level security
(`supabase/migrations`). The app's own checks only decide what to show.
Even a bug in a page can't show one company's data to another, let a
supplier see members, or let anyone promote themselves.

`npm run test:db` applies the migrations and seed to a scratch Postgres
database and runs 138 permission checks (`supabase/tests/rls_test.sql`).

## Setup

### 1. Supabase (org "Ragco", project "ragco-hq", East US)

1. Create the project in the East US (North Virginia) region.
2. Apply the schema and seed data:
   ```sh
   npx supabase@latest login
   npx supabase@latest link --project-ref <project-ref>
   npx supabase@latest db push --include-seed
   ```
3. **Authentication → Sign In / Providers**: turn off "Allow new users to sign up".
   Keep Email enabled. Minimum password length 10.
4. **Authentication → URL Configuration**: Site URL `https://hq.ragco.com`.
   Redirect URLs: `https://hq.ragco.com/**` and `http://localhost:3000/**`.
5. **Authentication → Emails → Templates**: paste `supabase/templates/invite.html`,
   `magic_link.html` and `recovery.html` into Invite user, Magic link and
   Reset password (subjects are in `supabase/config.jsonc`).
6. **Authentication → Emails → SMTP**: set up a custom SMTP sender on a
   ragco.com address. Supabase's built-in email only reaches the project's
   own team, so invites to members won't arrive without this. This needs the
   SPF and DKIM records from Phase 0 Step 3.
7. **Storage → Settings**: set the upload limit to at least 500 MB (catalogs
   run to 578 MB). The free plan caps uploads at 50 MB.

### 2. Vercel

1. Import `glonggit/ragco-hq`.
2. Environment variables (from Supabase → Project Settings → API Keys):
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SECRET_KEY`: secret key, server only
   - `NEXT_PUBLIC_SITE_URL` = `https://hq.ragco.com`
3. Add the domain `hq.ragco.com`, and add the DNS record Vercel shows
   (a CNAME for `hq`) in ragco.com's DNS.

### 3. First sign-in

In Supabase → Authentication → Users → Invite user, invite
`geoff@ragco.com` and `suzette@ragco.com`. They become group admins
automatically and can invite everyone else from Admin → Invite.

## Local development

```sh
cp .env.example .env.local   # fill in a Supabase project's keys
npm install
npm run dev
```

Checks:

```sh
npm run check     # lint, typecheck, unit tests, production build
DATABASE_URL=postgres://postgres@localhost:5432/postgres npm run test:db
```

To change the seed lists, edit `supabase/data/setup-lists.json` and run
`npm run seed:generate`.

## Not in Phase 1

My Rebates, Channels and Manufacturers (section names are decided; built
later). Email alerts to admins (alerts are in the Admin page for now).
Webinar video hosting.

## Open questions carried from Phase 0

- Whether supplier-posted agreements and Ragco's Pricing Agreements should be
  the same documents or separate copies. Built as separate lists on each
  supplier's page; easy to merge later.
- Supplier communication with members (channels): to be decided.
- How the Big River / Gore supplier account relates to member Big River
  Rubber & Gasket.
- Company admin names and emails are still needed for every member company.
