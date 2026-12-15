export const AGREEMENTS_BUCKET = "agreements";
export const ASSETS_BUCKET = "assets";

/** Upload ceiling enforced in the app. Supabase's project limit must be at least this. */
export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;

export function formatBytes(bytes: number | null | undefined) {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) return "";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}

/** Same cleanup the database applies, so the UI shows the name that will be stored. */
export function cleanFileName(name: string) {
  const cleaned = name.trim().replace(/[^A-Za-z0-9._ ()-]+/g, "_");
  return cleaned.slice(0, 200) || "file";
}

export function validateUpload(file: { name: string; size: number }) {
  if (!file.name) return "Choose a file to upload.";
  if (file.size <= 0) return "That file is empty.";
  if (file.size > MAX_UPLOAD_BYTES) return `Files can be up to ${formatBytes(MAX_UPLOAD_BYTES)}.`;
  return null;
}

export function formatDate(iso: string | null | undefined) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
