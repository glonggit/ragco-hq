"use client";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/browser";
import { makePreview } from "@/lib/previews";
import { finishPreview, nextPreviewJobs } from "../resources/actions";

/**
 * Makes previews (PDF first pages, scaled photos) for Resources files that
 * were uploaded before previews existed. Runs in this browser, a few files
 * at a time; safe to stop and run again.
 */
export function PreviewBackfill() {
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(0);
  const [failed, setFailed] = useState<string[]>([]);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);

  useEffect(() => {
    if (!running) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);

  async function run() {
    setRunning(true);
    setError(null);
    setFinished(false);
    const supabase = createClient();
    const skip: string[] = [...failed];
    let made = done;
    try {
      for (;;) {
        const next = await nextPreviewJobs(skip);
        if (!next.ok) throw new Error(next.error);
        setRemaining(next.remaining);
        if (next.jobs.length === 0) break;
        for (const job of next.jobs) {
          setCurrent(job.title);
          const preview = await makePreview(job.url, job.fileName, job.mimeType);
          let ok = false;
          if (preview) {
            const { error: upErr } = await supabase.storage
              .from("assets")
              .uploadToSignedUrl(job.thumb.path, job.thumb.token, preview, { contentType: "image/jpeg", upsert: true });
            if (!upErr) ok = (await finishPreview(job.id)).ok;
          }
          if (ok) {
            made += 1;
            setDone(made);
          } else {
            skip.push(job.id);
            setFailed([...skip]);
          }
        }
      }
      setFinished(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setRunning(false);
      setCurrent(null);
    }
  }

  return (
    <section className="card flex flex-wrap items-center justify-between gap-4">
      <div className="max-w-3xl">
        <h2 className="font-display text-lg font-extrabold">Previews for existing files</h2>
        <p className="mt-1 text-sm text-muted">
          Makes a preview picture for PDFs (their first page) and photos already in Resources, so catalogs and spec
          sheets show a cover. Runs in this browser; keep the tab open. Safe to stop and run again.
        </p>
        {running || finished || done ? (
          <p className="mt-2 text-sm" role="status">
            {done} made{failed.length ? `, ${failed.length} couldn't be read (left without a preview)` : ""}
            {running && remaining != null ? ` · about ${Math.max(0, remaining - failed.length)} to go` : ""}
            {running && current ? ` · now: ${current}` : ""}
            {finished ? " · all done." : ""}
          </p>
        ) : null}
        {error ? <p role="alert" className="mt-2 text-sm font-semibold text-red-800">{error}</p> : null}
      </div>
      <button type="button" className="btn-primary" disabled={running} onClick={run}>
        {running ? "Making previews…" : done ? "Run again" : "Make previews"}
      </button>
    </section>
  );
}
