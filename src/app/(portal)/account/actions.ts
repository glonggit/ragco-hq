"use server";
import { refresh } from "next/cache";
import { getViewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/lib/types";

export async function updateName(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  if (!(await getViewer())) return { ok: false, error: "Please sign in again." };
  const name = String(formData.get("full_name") ?? "").trim();
  if (!name) return { ok: false, error: "Enter your name." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("update_my_name", { p_full_name: name.slice(0, 200) });
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true, message: "Name saved." };
}

export async function changePassword(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  if (!(await getViewer())) return { ok: false, error: "Please sign in again." };
  const password = String(formData.get("password") ?? "");
  if (password.length < 10) return { ok: false, error: "Use at least 10 characters." };
  if (password !== String(formData.get("confirm") ?? "")) return { ok: false, error: "The two passwords don't match." };
  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { ok: false, error: error.message };
  return { ok: true, message: "Password changed." };
}
