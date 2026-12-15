import "server-only";
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_URL, assertSupabaseEnv } from "@/lib/env";

/**
 * Service-role client. Bypasses RLS, so it is used only for the few things
 * the user's own client cannot do, and only after an RLS-checked query has
 * confirmed the user is allowed:
 *   - sending invite emails
 *   - issuing signed upload/download URLs for the private buckets
 */
export function createAdminClient() {
  assertSupabaseEnv();
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) throw new Error("Missing SUPABASE_SECRET_KEY");
  return createClient(SUPABASE_URL, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
