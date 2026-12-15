import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { AppRole, Viewer } from "@/lib/types";

/**
 * The signed-in user's profile, or null. Runs once per request.
 * Everything here comes from the database, never from the client.
 */
export const getViewer = cache(async (): Promise<Viewer | null> => {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, email, full_name, role, company_id, supplier_id, can_view_rebates, status, companies(name), suppliers(slug, name)")
    .eq("id", userId)
    .maybeSingle();

  if (!profile || profile.status !== "active") return null;

  const { data: canSeeAgreements } = await supabase.rpc("can_see_agreements");
  const company = profile.companies as unknown as { name: string } | null;
  const supplier = profile.suppliers as unknown as { slug: string; name: string } | null;

  return {
    id: profile.id,
    email: profile.email,
    fullName: profile.full_name,
    role: profile.role as AppRole,
    companyId: profile.company_id,
    companyName: company?.name ?? null,
    supplierId: profile.supplier_id,
    supplierSlug: supplier?.slug ?? null,
    supplierName: supplier?.name ?? null,
    canViewRebates: profile.role === "group_admin" || profile.role === "company_admin" || profile.can_view_rebates,
    canSeeAgreements: Boolean(canSeeAgreements),
  };
});

/** Whether the signed-in user still has to accept the current site policy. */
const needsPolicyAcceptance = cache(async (viewer: Viewer) => {
  if (viewer.role === "group_admin") return false;
  const supabase = await createClient();
  const { data: policyId } = await supabase.rpc("current_policy_id");
  if (!policyId) return false;
  const { data } = await supabase
    .from("policy_acceptances")
    .select("policy_id")
    .eq("user_id", viewer.id)
    .eq("policy_id", policyId)
    .maybeSingle();
  return !data;
});

/**
 * Use at the top of every portal page. Sends signed-out or removed users to
 * the login page and anyone outside `roles` to their home page.
 */
export async function requireViewer(roles?: AppRole[]): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) redirect("/auth/no-access");
  if (await needsPolicyAcceptance(viewer)) redirect("/accept-policy");
  if (roles && !roles.includes(viewer.role)) redirect("/");
  return viewer;
}
