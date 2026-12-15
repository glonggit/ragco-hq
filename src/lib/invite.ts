import "server-only";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { SITE_URL } from "@/lib/env";
import type { ActionResult, AppRole } from "@/lib/types";

export const inviteSchema = z
  .object({
    email: z.string().trim().toLowerCase().email("Enter a valid email address."),
    full_name: z.string().trim().max(200).optional(),
    role: z.enum(["group_admin", "company_admin", "member_user", "supplier_user"]),
    company_id: z.string().uuid().optional().or(z.literal("")),
    supplier_id: z.string().uuid().optional().or(z.literal("")),
    can_view_rebates: z.coerce.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    if ((v.role === "company_admin" || v.role === "member_user") && !v.company_id)
      ctx.addIssue({ code: "custom", message: "Choose the member company." });
    if (v.role === "supplier_user" && !v.supplier_id) ctx.addIssue({ code: "custom", message: "Choose the supplier." });
  });

export type InviteInput = z.infer<typeof inviteSchema>;

/**
 * 1. Records the invitation as the signed-in user, so RLS decides whether
 *    they may invite this role into this company or supplier.
 * 2. Only then asks Supabase Auth (service role) to send the invite email.
 *    Creating the auth user fires the database trigger that builds the
 *    profile from the invitation.
 */
export async function inviteUser(input: InviteInput): Promise<ActionResult> {
  const role = input.role as AppRole;
  const isMemberRole = role === "company_admin" || role === "member_user";
  const supabase = await createClient();

  const { data: invitation, error } = await supabase
    .from("invitations")
    .insert({
      email: input.email,
      full_name: input.full_name || null,
      role,
      company_id: isMemberRole ? input.company_id : null,
      supplier_id: role === "supplier_user" ? input.supplier_id : null,
      can_view_rebates: role === "member_user" ? Boolean(input.can_view_rebates) : false,
    })
    .select("id")
    .single();

  if (error || !invitation) {
    if (error?.code === "23505") return { ok: false, error: "That email already has an open invitation." };
    if (error && /row-level security/i.test(error.message)) return { ok: false, error: "You can't invite that kind of user." };
    return { ok: false, error: error?.message ?? "Could not create the invitation." };
  }

  const admin = createAdminClient();
  const revoke = () => supabase.from("invitations").update({ revoked_at: new Date().toISOString() }).eq("id", invitation.id);

  const { data: existing } = await admin.from("profiles").select("id").eq("email", input.email).maybeSingle();
  if (existing) {
    await revoke();
    return { ok: false, error: "That email already has a Ragco HQ account." };
  }

  const { error: inviteError } = await admin.auth.admin.inviteUserByEmail(input.email, {
    redirectTo: `${SITE_URL}/auth/confirm?next=/auth/set-password`,
    data: { full_name: input.full_name || undefined },
  });
  if (inviteError) {
    await revoke();
    return { ok: false, error: `The invite email could not be sent: ${inviteError.message}` };
  }

  return { ok: true, message: `Invitation sent to ${input.email}.` };
}

/**
 * Sends a fresh "set your password" link to someone who was invited but
 * hasn't signed in yet. Uses the password-recovery email, which works for
 * accounts whose invite link has expired.
 */
export async function resendInvite(email: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${SITE_URL}/auth/confirm?next=/auth/set-password`,
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true, message: `A new sign-in link was sent to ${email}.` };
}
