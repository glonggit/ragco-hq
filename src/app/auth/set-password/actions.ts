"use server";
import { redirect } from "next/navigation";
import { getViewer } from "@/lib/auth";
import { homePathFor } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";

export type SetPasswordState = { ok: boolean; error?: string } | null;

export async function setPassword(_prev: SetPasswordState, formData: FormData): Promise<SetPasswordState> {
  const viewer = await getViewer();
  if (!viewer) redirect("/auth/no-access");

  const fullName = String(formData.get("full_name") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (!fullName) return { ok: false, error: "Enter your name." };
  if (password.length < 10) return { ok: false, error: "Use at least 10 characters for your password." };
  if (password !== confirm) return { ok: false, error: "The two passwords don't match." };

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { ok: false, error: error.message };
  await supabase.rpc("update_my_name", { p_full_name: fullName });

  redirect(homePathFor(viewer));
}
