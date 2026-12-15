"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { SITE_URL } from "@/lib/env";
import { safeNextPath } from "@/lib/permissions";

export type LoginState = { ok: boolean; error?: string; message?: string } | null;

const emailSchema = z.string().trim().toLowerCase().email("Enter a valid email address.");

export async function signIn(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = emailSchema.safeParse(formData.get("email"));
  const password = String(formData.get("password") ?? "");
  if (!email.success) return { ok: false, error: email.error.issues[0].message };
  if (!password) return { ok: false, error: "Enter your password." };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email: email.data, password });
  if (error) return { ok: false, error: "That email and password don't match an account." };

  await supabase.rpc("mark_signed_in");
  redirect(safeNextPath(String(formData.get("next") ?? "")));
}

export async function sendSignInLink(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = emailSchema.safeParse(formData.get("email"));
  if (!email.success) return { ok: false, error: email.error.issues[0].message };
  const next = safeNextPath(String(formData.get("next") ?? ""));

  const supabase = await createClient();
  await supabase.auth.signInWithOtp({
    email: email.data,
    options: { shouldCreateUser: false, emailRedirectTo: `${SITE_URL}/auth/confirm?next=${encodeURIComponent(next)}` },
  });
  // Same answer whether or not the account exists.
  return { ok: true, message: "If that email has a Ragco HQ account, a sign-in link is on its way." };
}

export async function sendPasswordReset(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = emailSchema.safeParse(formData.get("email"));
  if (!email.success) return { ok: false, error: email.error.issues[0].message };

  const supabase = await createClient();
  await supabase.auth.resetPasswordForEmail(email.data, {
    redirectTo: `${SITE_URL}/auth/confirm?next=/auth/set-password`,
  });
  return { ok: true, message: "If that email has a Ragco HQ account, a reset link is on its way." };
}
