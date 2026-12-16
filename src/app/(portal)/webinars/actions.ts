"use server";
import { z } from "zod";
import { refresh } from "next/cache";
import { getViewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createUpload, deleteVideo, getVideo, setUpSigningKey, streamConfigured } from "@/lib/cloudflare-stream";
import type { ActionResult } from "@/lib/types";

function friendly(message: string | undefined) {
  if (!message) return "Something went wrong. Please try again.";
  if (/row-level security|not allowed|permission/i.test(message)) return "You don't have permission to do that.";
  return message;
}

async function requireAdmin() {
  const viewer = await getViewer();
  return viewer?.role === "group_admin" ? viewer : null;
}

const newWebinar = z.object({
  title: z.string().trim().min(1, "Give the webinar a title.").max(200),
  supplier_id: z.string().uuid().optional().or(z.literal("")),
  source_path: z.string().trim().max(500).optional(),
  file_name: z.string().trim().min(1).max(200),
  file_size: z.coerce.number().int().positive(),
});

export type WebinarPrepared =
  | { ok: false; error: string }
  | { ok: true; skipped: true }
  | { ok: true; skipped?: false; webinarId: string; uploadUrl: string };

/**
 * Step 1 of a webinar upload: the portal asks Cloudflare for a one-time upload
 * slot and the admin's browser sends the file there directly. Re-running the
 * import resumes an unfinished upload instead of starting over.
 */
export async function prepareWebinarUpload(formData: FormData): Promise<WebinarPrepared> {
  if (!(await requireAdmin())) return { ok: false, error: "Only Ragco admins can add webinars." };
  if (!streamConfigured()) return { ok: false, error: "Cloudflare Stream isn't connected yet (see the setup steps above)." };
  const parsed = newWebinar.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const input = parsed.data;
  const supabase = await createClient();

  if (input.source_path) {
    const { data: existing } = await supabase
      .from("webinars")
      .select("id, status, upload_url")
      .eq("source_path", input.source_path)
      .is("deleted_at", null)
      .maybeSingle();
    if (existing && existing.status !== "uploading" && existing.status !== "failed") return { ok: true, skipped: true };
    if (existing?.status === "uploading" && existing.upload_url) {
      return { ok: true, webinarId: existing.id, uploadUrl: existing.upload_url };
    }
    if (existing) await supabase.from("webinars").update({ deleted_at: new Date().toISOString() }).eq("id", existing.id);
  }

  let upload: { uid: string; uploadUrl: string };
  try {
    upload = await createUpload(input.file_size, input.title);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Cloudflare didn't accept the upload." };
  }
  const { data, error } = await supabase
    .from("webinars")
    .insert({
      title: input.title,
      supplier_id: input.supplier_id || null,
      source_path: input.source_path || null,
      file_name: input.file_name,
      size_bytes: input.file_size,
      stream_uid: upload.uid,
      upload_url: upload.uploadUrl,
      status: "uploading",
    })
    .select("id")
    .single();
  if (error || !data) {
    await deleteVideo(upload.uid);
    return { ok: false, error: friendly(error?.message) };
  }
  return { ok: true, webinarId: data.id, uploadUrl: upload.uploadUrl };
}

/** Step 2: the file is at Cloudflare; it now encodes (a few minutes per hour of video). */
export async function finishWebinarUpload(id: string): Promise<ActionResult> {
  if (!(await requireAdmin())) return { ok: false, error: "Only Ragco admins can add webinars." };
  const supabase = await createClient();
  const { error } = await supabase.from("webinars").update({ status: "processing" }).eq("id", z.string().uuid().parse(id));
  if (error) return { ok: false, error: friendly(error.message) };
  return { ok: true };
}

/** Asks Cloudflare whether unfinished webinars are ready yet. Admins only. */
export async function syncWebinarStatus(): Promise<{ updated: number }> {
  if (!(await requireAdmin()) || !streamConfigured()) return { updated: 0 };
  const supabase = await createClient();
  const { data } = await supabase
    .from("webinars")
    .select("id, stream_uid, status")
    .in("status", ["processing", "uploading"])
    .not("stream_uid", "is", null)
    .is("deleted_at", null)
    .limit(60);
  let updated = 0;
  await Promise.all(
    (data ?? []).map(async (w) => {
      try {
        const v = await getVideo(w.stream_uid!);
        if (v.state === w.status || (v.state === "uploading" && w.status === "uploading")) return;
        if (v.state === "uploading") return; // still waiting for the browser
        await supabase
          .from("webinars")
          .update({ status: v.state, duration_seconds: v.durationSeconds, stream_host: v.host })
          .eq("id", w.id);
        updated += 1;
      } catch {
        // Cloudflare unreachable or video gone: leave it for the next check.
      }
    }),
  );
  return { updated };
}

export async function checkWebinars(): Promise<void> {
  await syncWebinarStatus();
  refresh();
}

const details = z.object({
  webinar_id: z.string().uuid(),
  title: z.string().trim().min(1, "Give the webinar a title.").max(200),
  description: z.string().trim().max(2000).optional(),
  supplier_id: z.string().uuid().optional().or(z.literal("")),
  recorded_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
});

export async function updateWebinar(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  if (!(await requireAdmin())) return { ok: false, error: "Only Ragco admins can edit webinars." };
  const parsed = details.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const d = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase
    .from("webinars")
    .update({
      title: d.title,
      description: d.description || null,
      supplier_id: d.supplier_id || null,
      recorded_on: d.recorded_on || null,
    })
    .eq("id", d.webinar_id);
  if (error) return { ok: false, error: friendly(error.message) };
  refresh();
  return { ok: true, message: "Saved." };
}

/** Removes the webinar and deletes the video at Cloudflare (so it stops costing storage). */
export async function removeWebinar(formData: FormData): Promise<void> {
  if (!(await requireAdmin())) throw new Error("Only Ragco admins can remove webinars.");
  const id = z.string().uuid().parse(formData.get("webinar_id"));
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("webinars")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id)
    .select("stream_uid")
    .single();
  if (error) throw new Error(friendly(error.message));
  if (data?.stream_uid) await deleteVideo(data.stream_uid);
  refresh();
}

export async function turnOnPreviews(): Promise<ActionResult> {
  if (!(await requireAdmin())) return { ok: false, error: "Only Ragco admins can do this." };
  try {
    await setUpSigningKey();
    refresh();
    return { ok: true, message: "Previews are on." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Couldn't set that up." };
  }
}
