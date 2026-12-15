"use server";
import { z } from "zod";
import { refresh } from "next/cache";
import { getViewer } from "@/lib/auth";
import { inviteSchema, inviteUser, resendInvite } from "@/lib/invite";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/lib/types";

/** Shared by My Team (company admins) and Admin (Ragco admins). RLS limits who can do what. */
export async function inviteAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: "Please sign in again." };
  const raw = Object.fromEntries(formData);
  // Company admins can only add employees to their own company.
  if (viewer.role === "company_admin") Object.assign(raw, { role: "member_user", company_id: viewer.companyId ?? "" });
  const parsed = inviteSchema.safeParse({ ...raw, can_view_rebates: formData.get("can_view_rebates") === "on" });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const result = await inviteUser(parsed.data);
  if (result.ok) refresh();
  return result;
}

const accessSchema = z.object({
  user_id: z.string().uuid(),
  can_view_rebates: z.enum(["true", "false"]).optional(),
  status: z.enum(["active", "disabled"]).optional(),
});

export async function setAccessAction(formData: FormData): Promise<void> {
  const input = accessSchema.parse(Object.fromEntries(formData));
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_member_access", {
    p_user_id: input.user_id,
    p_can_view_rebates: input.can_view_rebates === undefined ? null : input.can_view_rebates === "true",
    p_status: input.status ?? null,
  });
  if (error) throw new Error(error.message);
  refresh();
}

export async function setAgreementVisibilityAction(formData: FormData): Promise<void> {
  const companyId = z.string().uuid().parse(formData.get("company_id"));
  const value = formData.get("users_see_agreements") === "true";
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_company_agreement_visibility", {
    p_company_id: companyId,
    p_users_see_agreements: value,
  });
  if (error) throw new Error(error.message);
  refresh();
}

export async function resendInviteAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const viewer = await getViewer();
  if (!viewer || (viewer.role !== "group_admin" && viewer.role !== "company_admin")) {
    return { ok: false, error: "You can't do that." };
  }
  const email = z.string().email().parse(formData.get("email"));
  // RLS: the profile is only visible if the viewer manages this person.
  const supabase = await createClient();
  const { data: person } = await supabase.from("profiles").select("id").eq("email", email.toLowerCase()).maybeSingle();
  if (!person) return { ok: false, error: "You can't do that." };
  return resendInvite(email);
}
