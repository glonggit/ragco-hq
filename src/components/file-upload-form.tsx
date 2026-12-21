"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/browser";
import { cleanFileName, formatBytes, MAX_UPLOAD_BYTES, validateUpload } from "@/lib/files";
import type { ActionResult } from "@/lib/types";
import { canPreview, makePreview } from "@/lib/previews";

export type PrepareResult =
  | { ok: true; bucket: string; path: string; token: string; publishId: string; thumb?: { path: string; token: string } }
  | { ok: false; error: string };

type Props = {
  /** Server action: checks permission, creates the pending record, returns a signed upload URL. */
  prepare: (formData: FormData) => Promise<PrepareResult>;
  /** Server action: marks the upload ready once the file is stored. */
  publish: (id: string) => Promise<ActionResult>;
  submitLabel: string;
  fileLabel?: string;
  children?: React.ReactNode;
  onDone?: () => void;
};

/**
 * Uploads go straight from the browser to Supabase Storage through a
 * one-time signed URL, so large catalogs and spec sheets never pass through
 * the web server.
 */
export function FileUploadForm({ prepare, publish, submitLabel, fileLabel = "File", children, onDone }: Props) {
  const formRef = useRef<HTMLFormElement>(null);
  const router = useRouter();
  const [stage, setStage] = useState<"idle" | "preparing" | "uploading" | "publishing">("idle");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const busy = stage !== "idle";

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setDone(null);
    const form = event.currentTarget;
    const input = form.elements.namedItem("file") as HTMLInputElement;
    const file = input.files?.[0];
    const problem = file ? validateUpload(file) : "Choose a file to upload.";
    if (!file || problem) return setError(problem);

    const fields = new FormData(form);
    fields.delete("file");
    fields.set("file_name", cleanFileName(file.name));
    fields.set("file_size", String(file.size));
    fields.set("file_type", file.type || "application/octet-stream");
    if (canPreview(file.name, file.type)) fields.set("with_thumb", "true");

    try {
      setStage("preparing");
      const prepared = await prepare(fields);
      if (!prepared.ok) throw new Error(prepared.error);

      setStage("uploading");
      const supabase = createClient();
      if (prepared.thumb) {
        // A preview (photo or PDF first page); the file uploads either way.
        const preview = await makePreview(file, file.name, file.type);
        if (preview) {
          await supabase.storage
            .from(prepared.bucket)
            .uploadToSignedUrl(prepared.thumb.path, prepared.thumb.token, preview, { contentType: "image/jpeg" });
        }
      }
      const { error: uploadError } = await supabase.storage
        .from(prepared.bucket)
        .uploadToSignedUrl(prepared.path, prepared.token, file, { contentType: file.type || undefined });
      if (uploadError) throw new Error(`Upload failed: ${uploadError.message}`);

      setStage("publishing");
      const published = await publish(prepared.publishId);
      if (!published.ok) throw new Error(published.error);

      form.reset();
      setDone(`${file.name} uploaded.`);
      startTransition(() => router.refresh());
      onDone?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
    } finally {
      setStage("idle");
    }
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} className="space-y-4">
      {children}
      <div>
        <label className="label" htmlFor={`file-${submitLabel}`}>{fileLabel}</label>
        <input
          id={`file-${submitLabel}`}
          name="file"
          type="file"
          required
          className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-mist file:px-3 file:py-2 file:font-semibold file:text-ragco-blue"
        />
        <p className="mt-1 text-xs text-muted">Up to {formatBytes(MAX_UPLOAD_BYTES)}.</p>
      </div>
      {error ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">{error}</p>
      ) : null}
      {done ? (
        <p role="status" className="rounded-lg bg-green-50 px-3 py-2 text-sm font-medium text-green-800">{done}</p>
      ) : null}
      <button className="btn-primary" disabled={busy}>
        {stage === "preparing" ? "Preparing…" : stage === "uploading" ? "Uploading…" : stage === "publishing" ? "Finishing…" : submitLabel}
      </button>
    </form>
  );
}
