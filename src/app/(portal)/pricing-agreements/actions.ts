"use server";
import { z } from "zod";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getViewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { signedUploadFor } from "@/lib/storage";
import { AGREEMENTS_BUCKET, MAX_UPLOAD_BYTES } from "@/lib/files";
import type { PrepareResult } from "@/components/file-upload-form";
import type { ActionResult } from "@/lib/types";

const fileFields = {
  file_name: z.string().trim().min(1).max(200),
  file_size: z.coerce.number().int().positive().max(MAX_UPLOAD_BYTES),
  file_type: z.string().max(200).optional(),
  note: z.string().trim().max(500).optional(),
};

const newDocument = z.object({
  supplier_id: z.string().uuid(),
  area: z.enum(["pricing_agreements", "supplier_page"]),
  category: z.enum(["price_file", "agreement", "other"], { message: "Choose what kind of file this is." }),
  title: z.string().trim().min(1, "Give the document a title.").max(200),
  description: z.string().trim().max(2000).optional(),
  ...fileFields,
});

const newVersion = z.object({ document_id: z.string().uuid(), ...fileFields });

function friendly(message: string | undefined) {
  if (!message) return "Something went wrong. Please try again.";
  if (/row-level security|not allowed|permission/i.test(message)) return "You don't have permission to do that.";
  return message;
}

/** Step 1 of an upload: a new document plus its first version. */
export async function prepareNewDocument(formData: FormData): Promise<PrepareResult> {
  if (!(await getViewer())) return { ok: false, error: "Please sign in again." };
  const parsed = newDocument.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const input = parsed.data;

  const supabase = await createClient();
  const { data: doc, error: docError } = await supabase
    .from("documents")
    .insert({ supplier_id: input.supplier_id, area: input.area, category: input.category, title: input.title, description: input.description || null })
    .select("id")
    .single();
  if (docError || !doc) return { ok: false, error: friendly(docError?.message) };

  return createVersion(doc.id, input);
}

/** Step 1 of an upload: a new version of an existing document. */
export async function prepareNewVersion(formData: FormData): Promise<PrepareResult> {
  if (!(await getViewer())) return { ok: false, error: "Please sign in again." };
  const parsed = newVersion.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  return createVersion(parsed.data.document_id, parsed.data);
}

async function createVersion(
  documentId: string,
  input: { file_name: string; file_size: number; file_type?: string; note?: string },
): Promise<PrepareResult> {
  const supabase = await createClient();
  // RLS allows this only for people who can edit the document.
  const { data: version, error } = await supabase
    .from("document_versions")
    .insert({
      document_id: documentId,
      file_name: input.file_name,
      size_bytes: input.file_size,
      mime_type: input.file_type || null,
      note: input.note || null,
    })
    .select("id, storage_path")
    .single();
  if (error || !version) return { ok: false, error: friendly(error?.message) };

  try {
    const signed = await signedUploadFor(AGREEMENTS_BUCKET, version.storage_path);
    return { ok: true, bucket: AGREEMENTS_BUCKET, path: signed.path, token: signed.token, publishId: version.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not prepare the upload." };
  }
}

/** Step 2 of an upload: the file is stored, so make this the current version. */
export async function publishVersion(versionId: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("publish_document_version", { p_version_id: versionId });
  if (error) return { ok: false, error: friendly(error.message) };
  return { ok: true };
}

const details = z.object({
  document_id: z.string().uuid(),
  category: z.enum(["price_file", "agreement", "other"]),
  title: z.string().trim().min(1, "Give the document a title.").max(200),
  description: z.string().trim().max(2000).optional(),
});

export async function updateDocumentDetails(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const parsed = details.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("documents")
    .update({ title: parsed.data.title, description: parsed.data.description || null, category: parsed.data.category })
    .eq("id", parsed.data.document_id)
    .select("id");
  if (error) return { ok: false, error: friendly(error.message) };
  if (!data?.length) return { ok: false, error: "You don't have permission to do that." };
  refresh();
  return { ok: true, message: "Saved." };
}

export async function removeDocument(formData: FormData): Promise<void> {
  const id = z.string().uuid().parse(formData.get("document_id"));
  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_document", { p_document_id: id });
  if (error) throw new Error(friendly(error.message));
  refresh();
}

// ---------------------------------------------------------------------------
// Onehub import (Admin → Import). Group admins only; RLS enforces it too.
// ---------------------------------------------------------------------------
const importFile = z.object({
  supplier_id: z.string().uuid(),
  source_path: z.string().trim().min(1).max(500),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional(),
  possibly_outdated: z.enum(["true", "false"]),
  ...fileFields,
});

export type ImportPrepareResult = PrepareResult | { ok: true; skipped: true };

/**
 * Step 1 for one imported file. Skips a file already imported from the same
 * Onehub path; if an earlier attempt stopped before the upload finished, it
 * retries on that same entry instead of making a second one.
 */
export async function prepareImportFile(formData: FormData): Promise<ImportPrepareResult> {
  const viewer = await getViewer();
  if (viewer?.role !== "group_admin") return { ok: false, error: "Only Ragco admins can import." };
  const parsed = importFile.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const input = parsed.data;

  const supabase = await createClient();
  const { data: existing } = await supabase
    .from("documents")
    .select("id, current_version_id")
    .eq("supplier_id", input.supplier_id)
    .eq("source_path", input.source_path)
    .is("deleted_at", null)
    .maybeSingle();
  if (existing?.current_version_id) return { ok: true, skipped: true };

  let documentId = existing?.id as string | undefined;
  if (!documentId) {
    const { data: doc, error } = await supabase
      .from("documents")
      .insert({
        supplier_id: input.supplier_id,
        area: "pricing_agreements",
        title: input.title,
        description: input.description || null,
        source_path: input.source_path,
        possibly_outdated: input.possibly_outdated === "true",
      })
      .select("id")
      .single();
    if (error || !doc) return { ok: false, error: friendly(error?.message) };
    documentId = doc.id as string;
  }
  return createVersion(documentId, { ...input, note: "Imported from Onehub" });
}

export async function setPossiblyOutdated(formData: FormData): Promise<void> {
  const id = z.string().uuid().parse(formData.get("document_id"));
  const value = formData.get("possibly_outdated") === "true";
  const supabase = await createClient();
  const { error } = await supabase.from("documents").update({ possibly_outdated: value }).eq("id", id);
  if (error) throw new Error(friendly(error.message));
  refresh();
}

// ---------------------------------------------------------------------------
// Supplier logos (Ragco admins)
// ---------------------------------------------------------------------------
const LOGO_TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as const;

/** Ragco admins: any supplier. Supplier users: their own supplier only. */
function canSetLogo(viewer: Awaited<ReturnType<typeof getViewer>>, supplierId: string) {
  return viewer?.role === "group_admin" || (viewer?.role === "supplier_user" && viewer.supplierId === supplierId);
}

export async function prepareLogoUpload(supplierId: string, contentType: string, size: number): Promise<PrepareResult> {
  const viewer = await getViewer();
  if (!canSetLogo(viewer, supplierId)) return { ok: false, error: "You can't change this logo." };
  const ext = LOGO_TYPES[contentType as keyof typeof LOGO_TYPES];
  if (!ext) return { ok: false, error: "Use a PNG, JPG or WebP image." };
  if (size > 2 * 1024 * 1024) return { ok: false, error: "Logos can be up to 2 MB." };
  const supabase = await createClient();
  const { data: supplier } = await supabase.from("suppliers").select("slug").eq("id", z.string().uuid().parse(supplierId)).single();
  if (!supplier) return { ok: false, error: "Supplier not found." };
  const path = `${supplier.slug}/${Date.now()}.${ext}`;
  try {
    const signed = await signedUploadFor("logos", path);
    return { ok: true, bucket: "logos", path: signed.path, token: signed.token, publishId: path };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not prepare the upload." };
  }
}

export async function saveSupplierLogo(supplierId: string, path: string | null): Promise<ActionResult> {
  const viewer = await getViewer();
  if (!canSetLogo(viewer, supplierId)) return { ok: false, error: "You can't change this logo." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_supplier_logo", {
    p_supplier_id: z.string().uuid().parse(supplierId),
    p_logo_path: path,
  });
  if (error) return { ok: false, error: friendly(error.message) };
  refresh();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// New folder (a supplier or partner program). Ragco admins only; RLS agrees.
// ---------------------------------------------------------------------------
const newFolder = z.object({
  name: z.string().trim().min(2, "Enter the supplier's name.").max(120),
  kind: z.enum(["supplier", "partner"]),
});

function folderSlug(name: string) {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
}

export async function createFolder(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const viewer = await getViewer();
  if (viewer?.role !== "group_admin") return { ok: false, error: "Only Ragco admins can add folders." };
  const parsed = newFolder.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { name, kind } = parsed.data;
  const base = folderSlug(name);
  if (!base) return { ok: false, error: "Use at least one letter or number in the name." };

  const supabase = await createClient();
  const { data: same } = await supabase.from("suppliers").select("slug, name").or(`slug.like.${base}%,name.ilike.${name.replace(/[%,()]/g, " ")}`);
  if ((same ?? []).some((s) => s.name.toLowerCase() === name.toLowerCase())) {
    return { ok: false, error: `There's already a folder called ${name}.` };
  }
  const taken = new Set((same ?? []).map((s) => s.slug));
  let slug = base;
  for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`;

  const { error } = await supabase.from("suppliers").insert({ name, slug, kind });
  if (error) return { ok: false, error: friendly(error.message) };
  // Go straight to the new folder. Done here, once, so nothing on the list page
  // remembers it (pages keep their state when you navigate back).
  redirect(`/pricing-agreements/${slug}`);
}
