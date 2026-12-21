"use server";
import { z } from "zod";
import { refresh } from "next/cache";
import { getViewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { signedUploadFor, signedViewUrls } from "@/lib/storage";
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
  collection: z.string().trim().max(200).optional(),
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
      collection: input.collection || null,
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
    // A slot for the preview the browser makes of photos and PDFs.
    const thumb = formData.get("with_thumb") === "true" ? await signedUploadFor(ASSETS_BUCKET, `${asset.storage_path}.thumb.jpg`) : undefined;
    return { ok: true, bucket: ASSETS_BUCKET, path: signed.path, token: signed.token, publishId: asset.id, thumb };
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
  collection: z.string().trim().max(200).optional(),
  title: z.string().trim().min(1, "Give the file a title.").max(200),
  description: z.string().trim().max(2000).optional(),
});

export async function updateAsset(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const parsed = details.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("assets")
    .update({
      category_id: parsed.data.category_id,
      collection: parsed.data.collection || null,
      title: parsed.data.title,
      description: parsed.data.description || null,
    })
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

// ---------------------------------------------------------------------------
// Onehub Assets import (Admin → Import). Ragco admins only; RLS agrees.
// ---------------------------------------------------------------------------
const importAsset = z.object({
  category_id: z.string().uuid(),
  collection: z.string().trim().max(200).optional(),
  source_path: z.string().trim().min(1).max(500),
  title: z.string().trim().min(1).max(200),
  file_name: z.string().trim().min(1).max(200),
  file_size: z.coerce.number().int().positive().max(MAX_UPLOAD_BYTES),
  file_type: z.string().max(200).optional(),
  with_thumb: z.enum(["true", "false"]).optional(),
});

export type AssetImportPrepared =
  | { ok: false; error: string }
  | { ok: true; skipped: true }
  | {
      ok: true;
      skipped?: false;
      assetId: string;
      upload: { path: string; token: string };
      thumb: { path: string; token: string } | null;
    };

/**
 * Step 1 for one imported file: create (or reuse) the asset entry and return
 * signed upload slots for the file and, for photos, its preview image.
 * Skips files already imported from the same Onehub path.
 */
export async function prepareAssetImport(formData: FormData): Promise<AssetImportPrepared> {
  const viewer = await getViewer();
  if (viewer?.role !== "group_admin") return { ok: false, error: "Only Ragco admins can import." };
  const parsed = importAsset.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const input = parsed.data;

  const supabase = await createClient();
  const { data: existing } = await supabase
    .from("assets")
    .select("id, status, storage_path")
    .eq("source_path", input.source_path)
    .is("deleted_at", null)
    .maybeSingle();
  if (existing?.status === "ready") return { ok: true, skipped: true };

  let asset = existing as { id: string; storage_path: string } | null;
  if (!asset) {
    const { data, error } = await supabase
      .from("assets")
      .insert({
        category_id: input.category_id,
        collection: input.collection || null,
        source_path: input.source_path,
        title: input.title,
        file_name: input.file_name,
        size_bytes: input.file_size,
        mime_type: input.file_type || null,
        storage_path: "assigned-by-database",
      })
      .select("id, storage_path")
      .single();
    if (error || !data) return { ok: false, error: friendly(error?.message) };
    asset = data;
  }

  try {
    // upsert: a retry after a half-finished upload replaces the partial file.
    const upload = await signedUploadFor(ASSETS_BUCKET, asset.storage_path, { upsert: true });
    const thumb =
      input.with_thumb === "true" ? await signedUploadFor(ASSETS_BUCKET, `${asset.storage_path}.thumb.jpg`, { upsert: true }) : null;
    return { ok: true, assetId: asset.id, upload, thumb };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not prepare the upload." };
  }
}

// ---------------------------------------------------------------------------
// Previews for files uploaded before previews existed (Admin → Import → Resources).
// The admin's browser makes each preview; nothing heavy runs on the server.
// ---------------------------------------------------------------------------
export type PreviewJob = { id: string; title: string; fileName: string; mimeType: string | null; url: string; thumb: { path: string; token: string } };

export async function nextPreviewJobs(skip: string[]): Promise<{ ok: true; jobs: PreviewJob[]; remaining: number } | { ok: false; error: string }> {
  const viewer = await getViewer();
  if (viewer?.role !== "group_admin") return { ok: false, error: "Only Ragco admins can do this." };
  const supabase = await createClient();
  const ids = z.array(z.string().uuid()).max(2000).parse(skip);
  let query = supabase
    .from("assets")
    .select("id, title, file_name, mime_type, storage_path", { count: "exact" })
    .eq("status", "ready")
    .eq("has_thumb", false)
    .is("deleted_at", null)
    .or("file_name.ilike.%.pdf,file_name.ilike.%.jpg,file_name.ilike.%.jpeg,file_name.ilike.%.png,file_name.ilike.%.webp")
    .order("created_at", { ascending: false })
    .limit(10);
  if (ids.length) query = query.not("id", "in", `(${ids.join(",")})`);
  const { data, count, error } = await query;
  if (error) return { ok: false, error: friendly(error.message) };
  const rows = (data ?? []) as { id: string; title: string; file_name: string; mime_type: string | null; storage_path: string }[];
  const views = await signedViewUrls(ASSETS_BUCKET, rows.map((r) => r.storage_path), 900);
  const jobs: PreviewJob[] = [];
  for (const r of rows) {
    const url = views.get(r.storage_path);
    if (!url) continue;
    const thumb = await signedUploadFor(ASSETS_BUCKET, `${r.storage_path}.thumb.jpg`, { upsert: true });
    jobs.push({ id: r.id, title: r.title, fileName: r.file_name, mimeType: r.mime_type, url, thumb });
  }
  return { ok: true, jobs, remaining: count ?? rows.length };
}

export async function finishPreview(id: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_asset_thumb", { p_asset_id: z.string().uuid().parse(id) });
  if (error) return { ok: false, error: friendly(error.message) };
  return data ? { ok: true } : { ok: false, error: "The preview wasn't saved." };
}
