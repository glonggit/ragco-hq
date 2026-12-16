export type Webinar = {
  id: string;
  title: string;
  description: string | null;
  supplier_id: string | null;
  recorded_on: string | null;
  status: "uploading" | "processing" | "ready" | "failed";
  stream_uid: string | null;
  stream_host: string | null;
  duration_seconds: number | null;
  created_at: string;
  suppliers: { name: string; slug: string } | null;
};

export const WEBINAR_COLUMNS =
  "id, title, description, supplier_id, recorded_on, status, stream_uid, stream_host, duration_seconds, created_at, suppliers(name, slug)";

export function formatDuration(seconds: number | null) {
  if (!seconds) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return h ? `${h} hr ${m} min` : `${m} min`;
}

/** Dates are stored as plain days; show them without a time-zone shift. */
export function formatDay(day: string | null) {
  if (!day) return "";
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}
