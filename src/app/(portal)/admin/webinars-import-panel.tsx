"use client";
import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import * as tus from "tus-js-client";
import { FormMessage } from "@/components/brand";
import { fromFiles, readDrop, type Source } from "@/lib/import-sources";
import { formatBytes } from "@/lib/files";
import { isJunk, stripCommonRoot } from "@/lib/onehub-import";
import { planWebinars, type PresenterOption } from "@/lib/webinars-import";
import { finishWebinarUpload, prepareWebinarUpload, turnOnPreviews } from "../webinars/actions";

type Status = { state: "waiting" | "working" | "done" | "skipped" | "failed"; message?: string; pct?: number };

/** Cloudflare wants chunks in multiples of 256 KiB; 50 MiB keeps retries cheap. */
const CHUNK = 50 * 1024 * 1024;

function upload(file: Blob, uploadUrl: string, onPct: (pct: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const u = new tus.Upload(file, {
      uploadUrl,
      chunkSize: CHUNK,
      retryDelays: [0, 3000, 10000, 30000, 60000],
      onProgress: (sent, total) => onPct(total ? Math.floor((sent / total) * 100) : 0),
      onSuccess: () => resolve(),
      onError: (err) => reject(err),
    });
    u.start();
  });
}

export function WebinarsImportPanel({
  suppliers,
  configured,
  previews,
}: {
  suppliers: PresenterOption[];
  configured: boolean;
  previews: boolean;
}) {
  const [sources, setSources] = useState<Source[] | null>(null);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [presenter, setPresenter] = useState<Record<string, string>>({});
  const [skip, setSkip] = useState<Record<string, boolean>>({});
  const [status, setStatus] = useState<Record<string, Status>>({});
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [previewState, previewAction, previewPending] = useActionState(turnOnPreviews, null);
  const folderInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!running) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);

  const items = useMemo(() => {
    if (!sources) return null;
    const { paths } = stripCommonRoot(sources.map((s) => s.path));
    const withPaths = sources.map((s, i) => ({ ...s, path: paths[i] || s.path }));
    const plan = planWebinars(withPaths, suppliers);
    const blobs = new Map(withPaths.map((s) => [s.path, s.blob]));
    return { ...plan, blobs };
  }, [sources, suppliers]);

  const queue = (items?.videos ?? []).filter((v) => !skip[v.path]);
  const queueBytes = queue.reduce((n, v) => n + v.size, 0);
  const counts = { done: 0, skipped: 0, failed: 0 };
  for (const s of Object.values(status)) if (s.state in counts) counts[s.state as keyof typeof counts] += 1;

  async function load(get: () => Promise<Source[]>) {
    setReadError(null);
    setReading(true);
    setStatus({});
    setFinished(false);
    try {
      const list = (await get()).filter((s) => !isJunk(s.path));
      if (list.length === 0) throw new Error("No files found in what you dropped.");
      setSources(list);
    } catch (e) {
      setReadError(e instanceof Error ? e.message : "Couldn't read that.");
    } finally {
      setReading(false);
    }
  }

  async function runImport() {
    if (!items) return;
    setRunning(true);
    setFinished(false);
    const todo = queue.filter((v) => !["done", "skipped"].includes(status[v.path]?.state ?? ""));
    setStatus((s) => ({ ...s, ...Object.fromEntries(todo.map((v) => [v.path, { state: "waiting" } as Status])) }));
    // One at a time: Cloudflare sets storage aside for each upload until it finishes.
    for (const v of todo) {
      const set = (st: Status) => setStatus((s) => ({ ...s, [v.path]: st }));
      set({ state: "working", pct: 0 });
      try {
        const fd = new FormData();
        fd.set("title", titles[v.path] ?? v.title);
        fd.set("supplier_id", presenter[v.path] ?? v.supplierId ?? "");
        fd.set("source_path", v.path);
        fd.set("file_name", v.path.split("/").at(-1)!);
        fd.set("file_size", String(v.size));
        const prepared = await prepareWebinarUpload(fd);
        if (!prepared.ok) throw new Error(prepared.error);
        if (prepared.skipped) {
          set({ state: "skipped" });
          continue;
        }
        const blob = await items.blobs.get(v.path)!();
        await upload(blob, prepared.uploadUrl, (pct) => set({ state: "working", pct }));
        const done = await finishWebinarUpload(prepared.webinarId);
        if (!done.ok) throw new Error(done.error);
        set({ state: "done" });
      } catch (e) {
        set({ state: "failed", message: e instanceof Error ? e.message : "Failed" });
      }
    }
    setRunning(false);
    setFinished(true);
  }

  if (!configured) {
    return (
      <section className="card space-y-3">
        <h2 className="font-display text-xl font-extrabold">Connect Cloudflare Stream first</h2>
        <p className="text-sm text-muted">
          Webinars are hosted on Cloudflare Stream. Once the two Cloudflare settings are added in Vercel (Settings →
          Environment Variables: <code>CLOUDFLARE_ACCOUNT_ID</code> and <code>CLOUDFLARE_STREAM_API_TOKEN</code>) and the
          site has redeployed, this page lets you upload the recordings.
        </p>
      </section>
    );
  }

  const presenterOptions = (
    <>
      <option value="">Ragco / not a supplier</option>
      {(["supplier", "partner"] as const).map((kind) => (
        <optgroup key={kind} label={kind === "partner" ? "Partner programs" : "Suppliers"}>
          {suppliers
            .filter((s) => s.kind === kind)
            .map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
        </optgroup>
      ))}
    </>
  );

  return (
    <section className="card space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-extrabold">Upload webinars</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            Recordings go straight from this computer to Cloudflare Stream, one at a time, then take a few minutes each to
            get ready. Members see them under Webinars once they&apos;re ready. If an upload stops, drop the folder again: it
            picks up where it left off and skips what&apos;s done.
          </p>
        </div>
        {!previews ? (
          <form action={previewAction} className="space-y-1 text-right">
            <button className="btn-secondary btn-sm" disabled={previewPending}>
              {previewPending ? "Turning on…" : "Turn on video previews"}
            </button>
            <p className="max-w-56 text-xs text-muted">Shows a picture from each video on the Webinars page. One-time setup.</p>
            <FormMessage state={previewState} />
          </form>
        ) : null}
      </div>

      {!sources && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            load(() => readDrop(e));
          }}
          className={`rounded-2xl border-2 border-dashed p-10 text-center ${dragOver ? "border-ragco-blue bg-mist" : "border-[#c9d7ea]"}`}
        >
          <p className="font-display text-lg font-extrabold">{reading ? "Reading files…" : "Drop the Webinars folder or video files here"}</p>
          <p className="mt-1 text-sm text-muted">MP4 and MOV files. Nothing uploads until you review and click Upload.</p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button type="button" className="btn-primary" disabled={reading} onClick={() => folderInput.current?.click()}>
              Choose folder
            </button>
            <button type="button" className="btn-secondary" disabled={reading} onClick={() => fileInput.current?.click()}>
              Choose videos
            </button>
          </div>
          <input
            ref={folderInput}
            type="file"
            className="hidden"
            {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
            multiple
            onChange={(e) => e.target.files && load(async () => fromFiles([...e.target.files!]))}
          />
          <input
            ref={fileInput}
            type="file"
            accept="video/mp4,video/quicktime,.mp4,.mov,.m4v"
            className="hidden"
            multiple
            onChange={(e) => e.target.files && load(async () => fromFiles([...e.target.files!]))}
          />
          {readError ? <p role="alert" className="mt-4 text-sm font-semibold text-red-800">{readError}</p> : null}
        </div>
      )}

      {items && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-mist px-4 py-3 text-sm">
            <span>
              {queue.length} recordings to upload ({formatBytes(queueBytes)})
              {items.other.length ? <span className="ml-2 text-muted">· {items.other.length} other file(s) left out: {items.other.map((o) => o.path.split("/").at(-1)).join(", ")}</span> : null}
            </span>
            <button
              type="button"
              className="font-semibold text-ragco-blue"
              disabled={running}
              onClick={() => {
                setSources(null);
                setStatus({});
                setFinished(false);
              }}
            >
              Start over
            </button>
          </div>

          <table className="w-full text-sm">
            <thead className="table-head">
              <tr>
                <th scope="col" className="w-16">Upload</th>
                <th scope="col">Title</th>
                <th scope="col" className="w-64">Presented by</th>
                <th scope="col" className="w-24">Size</th>
                <th scope="col" className="w-40">Status</th>
              </tr>
            </thead>
            <tbody className="table-body">
              {items.videos.map((v) => {
                const st = status[v.path];
                return (
                  <tr key={v.path}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Upload ${v.title}`}
                        checked={!skip[v.path]}
                        disabled={running}
                        onChange={(e) => setSkip((m) => ({ ...m, [v.path]: !e.target.checked }))}
                      />
                    </td>
                    <td>
                      <input
                        className="field py-1.5"
                        aria-label={`Title for ${v.path}`}
                        value={titles[v.path] ?? v.title}
                        disabled={running}
                        maxLength={200}
                        onChange={(e) => setTitles((m) => ({ ...m, [v.path]: e.target.value }))}
                      />
                    </td>
                    <td>
                      <select
                        className="field py-1.5"
                        aria-label={`Presenter for ${v.title}`}
                        value={presenter[v.path] ?? v.supplierId ?? ""}
                        disabled={running}
                        onChange={(e) => setPresenter((m) => ({ ...m, [v.path]: e.target.value }))}
                      >
                        {presenterOptions}
                      </select>
                    </td>
                    <td className="text-muted">{formatBytes(v.size)}</td>
                    <td className="text-xs">
                      {!st ? null : st.state === "done" ? (
                        <span className="pill bg-green-100 text-green-800">Uploaded</span>
                      ) : st.state === "skipped" ? (
                        <span className="pill bg-mist text-muted">Already there</span>
                      ) : st.state === "failed" ? (
                        <span className="font-semibold text-red-800" title={st.message}>Failed: {st.message}</span>
                      ) : st.state === "working" ? (
                        <span className="block">
                          Uploading… {st.pct ?? 0}%
                          <span className="mt-1 block h-1.5 rounded-full bg-line">
                            <span className="block h-1.5 rounded-full bg-ragco-blue" style={{ width: `${st.pct ?? 0}%` }} />
                          </span>
                        </span>
                      ) : (
                        "Waiting"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="flex flex-wrap items-center gap-4">
            <button type="button" className="btn-primary" disabled={running || queue.length === 0} onClick={runImport}>
              {running
                ? `Uploading… ${counts.done + counts.skipped + counts.failed} of ${queue.length}`
                : counts.failed
                  ? `Retry ${counts.failed} failed`
                  : `Upload ${queue.length} recordings`}
            </button>
            {running ? <span className="text-sm text-muted">Keep this tab open and the computer awake.</span> : null}
          </div>

          {finished ? (
            <p role="status" className={`rounded-lg px-3 py-2 text-sm font-medium ${counts.failed ? "bg-amber-50 text-amber-900" : "bg-green-50 text-green-800"}`}>
              {counts.done} uploaded · {counts.skipped} already there · {counts.failed} failed.{" "}
              {counts.failed ? "Click Retry to try the failed ones again. " : ""}
              <Link href="/webinars">Open Webinars</Link> to see them as they get ready.
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
