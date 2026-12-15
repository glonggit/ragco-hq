"use server";
import { refresh } from "next/cache";
import { requireViewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export async function markAlertsRead(formData: FormData): Promise<void> {
  await requireViewer(["group_admin"]);
  const supabase = await createClient();
  const id = formData.get("alert_id");
  let query = supabase.from("admin_alerts").update({ read_at: new Date().toISOString() }).is("read_at", null);
  if (typeof id === "string" && id) query = query.eq("id", Number(id));
  const { error } = await query;
  if (error) throw new Error(error.message);
  refresh();
}
