"use server";
import { z } from "zod";
import { refresh } from "next/cache";
import { getViewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { signedUploadFor } from "@/lib/storage";
import { ASSETS_BUCKET, MAX_UPLOAD_BYTES } from "@/lib/files";
import type { PrepareResult } from "@/components/file-upload-form";
import type { ActionResult } from "@/lib/types";

function friendly(message: string | undefined) {
  if (!message) return "Something went wrong. Please try again.";
  if (/row-level security|not allowed|permission/i.test(message)) return "You don't have permission to do that.";
  return message;
}

const newAsset = z.object({
  category_id: z.string().uuid("Choose a category."),
  title: z.string().trim().min(1, "Give the file a title.").max(200),
  description: z.string().trim().max(2000).optional(),
  file_name: z.string().trim().min(1).max(200),
  file_size: z.coerce.number().int().positive().max(MAX_UPLOAD_BYTES),
  file_type: z.string().max(200).optional(),
});

export async function prepareAsset(formData: FormData): Promise<PrepareResult> {
  if (!(await getViewer())) return { ok: false, error: "Please sign in again." };
  const parsed = newAsset.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const input = parsed.data;

  const supabase = await createClient();
  // The database fills in the uploader, company and storage path.
  const { data: asset, error } = await supabase
    .from("assets")
    .insert({
      category_id: input.category_id,
      title: input.title,
      description: input.description || null,
      file_name: input.file_name,
      size_bytes: input.file_size,
      mime_type: input.file_type || null,
      storage_path: "assigned-by-database",
    })
    .select("id, storage_path")
    .single();
  if (error || !asset) return { ok: false, error: friendly(error?.message) };

  try {
    const signed = await signedUploadFor(ASSETS_BUCKET, asset.storage_path);
    return { ok: true, bucket: ASSETS_BUCKET, path: signed.path, token: signed.token, publishId: asset.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not prepare the upload." };
  }
}

export async function publishAsset(id: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("publish_asset", { p_asset_id: id });
  if (error) return { ok: false, error: friendly(error.message) };
  return { ok: true };
}

const details = z.object({
  asset_id: z.string().uuid(),
  category_id: z.string().uuid(),
  title: z.string().trim().min(1, "Give the file a title.").max(200),
  description: z.string().trim().max(2000).optional(),
});

export async function updateAsset(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const parsed = details.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("assets")
    .update({ category_id: parsed.data.category_id, title: parsed.data.title, description: parsed.data.description || null })
    .eq("id", parsed.data.asset_id)
    .select("id");
  if (error) return { ok: false, error: friendly(error.message) };
  if (!data?.length) return { ok: false, error: "You don't have permission to do that." };
  refresh();
  return { ok: true, message: "Saved." };
}

export async function removeAsset(formData: FormData): Promise<void> {
  const id = z.string().uuid().parse(formData.get("asset_id"));
  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_asset", { p_asset_id: id });
  if (error) throw new Error(friendly(error.message));
  refresh();
}
