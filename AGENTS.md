<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Ragco HQ project notes

- Permissions live in the database (`supabase/migrations`, row-level security and
  `security definer` functions). App checks in `src/lib/permissions.ts` only shape the UI.
  Any new table needs RLS and new cases in `supabase/tests/rls_test.sql`.
- Use `createClient()` from `src/lib/supabase/server.ts` (acts as the user) for all
  data access. `createAdminClient()` (service role) is only for invite emails and
  signed storage URLs, and only after an RLS-checked query has confirmed access.
- Cache Components is on: anything that reads the session renders inside a
  `<Suspense>` boundary (portal pages get one from `app/(portal)/loading.tsx`).
  Don't cache per-user data with `use cache`.
- Before pushing: `npm run check` and `npm run test:db`.
