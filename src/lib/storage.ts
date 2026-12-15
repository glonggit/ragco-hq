import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Signed URLs for the private buckets. Callers must first confirm access with
 * an RLS-checked query as the signed-in user; these functions do not.
 */
export async function signedUploadFor(bucket: string, path: string) {
  const admin = createAdminClient();
  const { data, error } = await admin.storage.from(bucket).createSignedUploadUrl(path);
  if (error || !data) throw new Error(error?.message ?? "Could not prepare the upload.");
  return { path: data.path, token: data.token };
}

export async function signedDownloadFor(bucket: string, path: string, fileName: string) {
  const admin = createAdminClient();
  const { data, error } = await admin.storage.from(bucket).createSignedUrl(path, 60, { download: fileName });
  if (error || !data) throw new Error(error?.message ?? "Could not prepare the download.");
  return data.signedUrl;
}
