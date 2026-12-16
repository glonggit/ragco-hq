import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Signed URLs for the private buckets. Callers must first confirm access with
 * an RLS-checked query as the signed-in user; these functions do not.
 */
export async function signedUploadFor(bucket: string, path: string, options?: { upsert?: boolean }) {
  const admin = createAdminClient();
  const { data, error } = await admin.storage.from(bucket).createSignedUploadUrl(path, { upsert: options?.upsert ?? false });
  if (error || !data) throw new Error(error?.message ?? "Could not prepare the upload.");
  return { path: data.path, token: data.token };
}

export async function signedDownloadFor(bucket: string, path: string, fileName: string) {
  const admin = createAdminClient();
  const { data, error } = await admin.storage.from(bucket).createSignedUrl(path, 60, { download: fileName });
  if (error || !data) throw new Error(error?.message ?? "Could not prepare the download.");
  return data.signedUrl;
}

/** Short-lived links to show files inline (gallery previews), many at once. */
export async function signedViewUrls(bucket: string, paths: string[], seconds = 3600) {
  if (paths.length === 0) return new Map<string, string>();
  const admin = createAdminClient();
  const { data, error } = await admin.storage.from(bucket).createSignedUrls(paths, seconds);
  if (error || !data) return new Map<string, string>();
  return new Map<string, string>(data.flatMap((d) => (d.signedUrl && d.path ? [[d.path, d.signedUrl] as [string, string]] : [])));
}

export async function signedViewUrl(bucket: string, path: string, seconds = 300) {
  const admin = createAdminClient();
  const { data, error } = await admin.storage.from(bucket).createSignedUrl(path, seconds);
  if (error || !data) throw new Error(error?.message ?? "Could not open the file.");
  return data.signedUrl;
}
