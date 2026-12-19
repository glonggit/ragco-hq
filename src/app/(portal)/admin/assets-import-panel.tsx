"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { fromFiles, readDrop, type Source } from "@/lib/import-sources";
import { createClient } from "@/lib/supabase/browser";
import { formatBytes } from "@/lib/files";
import { isJunk, mimeFor, stripCommonRoot } from "@/lib/onehub-import";
import { type ImportCategory, planAssetsImport, TOP_LEVEL } from "@/lib/assets-import";
import { prepareAssetImport, publishAsset } from "../resources/actions";

type Status = { state: "waiting" | "working" | "done" | "skipped" | "failed"; message?: string };

const FREE_LIMIT = 50 * 1024 * 1024;
const PRO_LIMIT = 500 * 1024 * 1024;
const PARALLEL = 3;
const THUMB_SIZE = 480;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A small JPEG preview for the gallery, made in the browser (no server cost). */
async function makeThumb(blob: Blob): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, THUMB_SIZE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#fff"; // transparent PNGs get a white background
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.8));
  } catch {
    return null; // an image the browser can't read still imports, just without a preview
  }
}

export function AssetsImportPanel({ categories }: { categories: ImportCategory[] }) {
  const [sources, setSources] = useState<Source[] | null>(null);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [allowLarge, setAllowLarge] = useState(false);
  const [folderTarget, setFolderTarget] = useState<Record<string, string>>({});
  const [skipFolder, setSkipFolder] = useState<Record<string, boolean>>({});
  const [status, setStatus] = useState<Record<string, Status>>({});
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const folderInput = useRef<HTMLInputElement>(null);

  // Warn before closing the tab mid-import (running it again picks up where it stopped).
  useEffect(() => {
    if (!running) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);

  const limit = allowLarge ? PRO_LIMIT : FREE_LIMIT;
  const rootName = useMemo(() => (sources ? stripCommonRoot(sources.map((s) => s.path)).root : null), [sources]);
  const plan = useMemo(
    () => (sources ? planAssetsImport(sources.map((s) => ({ path: s.path, size: s.size })), categories, limit) : []),
    [sources, categories, limit],
  );
  const blobFor = useMemo(() => {
    if (!sources) return new Map<string, () => Promise<Blob>>();
    const { paths } = stripCommonRoot(sources.map((s) => s.path));
    return new Map(sources.map((s, i) => [paths[i], s.blob]));
  }, [sources]);

  const isOff = (folder: string, defaultSkip: string | null) => skipFolder[folder] ?? Boolean(defaultSkip);
  const targetOf = (folder: string, matched: string | null) => folderTarget[folder] ?? matched ?? "";

  const queue = plan.flatMap((f) => {
    const target = targetOf(f.folder, f.categoryId);
    if (!target || isOff(f.folder, f.skip)) return [];
    return f.files.filter((x) => !x.skip && !x.tooLarge).map((x) => ({ ...x, categoryId: target }));
  });
  const unmatched = plan.filter((f) => !targetOf(f.folder, f.categoryId) && !isOff(f.folder, f.skip));
  const tooLarge = plan.flatMap((f) => (isOff(f.folder, f.skip) ? [] : f.files.filter((x) => !x.skip && x.tooLarge)));
  const queueBytes = queue.reduce((n, f) => n + f.size, 0);
  const counts = { done: 0, skipped: 0, failed: 0 };
  for (const s of Object.values(status)) if (s.state in counts) counts[s.state as keyof typeof counts] += 1;
  const progressed = counts.done + counts.skipped + counts.failed;

  async function load(get: () => Promise<Source[]>) {
    setReadError(null);
    setReading(true);
    setStatus({});
    setFinished(false);
    try {
      const list = (await get()).filter((s) => !isJunk(s.path));
      if (list.length === 0) throw new Error("No files found in what you dropped.");
      if (list.length === 1 && list[0].path.toLowerCase().endsWith(".zip"))
        throw new Error("Unzip the export first (double-click it in Finder), then drop the folder.");
      setSources(list);
    } catch (e) {
      setReadError(e instanceof Error ? e.message : "Couldn't read that.");
    } finally {
      setReading(false);
    }
  }

  async function runImport() {
    setRunning(true);
    setFinished(false);
    const supabase = createClient();
    const todo = queue.filter((f) => status[f.path]?.state !== "done" && status[f.path]?.state !== "skipped");
    setStatus((s) => ({ ...s, ...Object.fromEntries(todo.map((f) => [f.path, { state: "waiting" } as Status])) }));

    let next = 0;
    async function worker() {
      while (next < todo.length) {
        const f = todo[next++];
        const set = (st: Status) => setStatus((s) => ({ ...s, [f.path]: st }));
        set({ state: "working" });
        try {
          const fileName = f.path.split("/").at(-1)!;
          const type = mimeFor(fileName);
          const fd = new FormData();
          fd.set("category_id", f.categoryId);
          if (f.collection) fd.set("collection", f.collection);
          fd.set("source_path", f.path);
          fd.set("title", f.title);
          fd.set("file_name", fileName);
          fd.set("file_size", String(f.size));
          fd.set("file_type", type);
          fd.set("with_thumb", String(f.isImage));
          const prepared = await prepareAssetImport(fd);
          if (!prepared.ok) throw new Error(prepared.error);
          if (prepared.skipped) {
            set({ state: "skipped" });
            continue;
          }
          const blob = await blobFor.get(f.path)!();
          const bucket = supabase.storage.from("assets");
          if (prepared.thumb) {
            const thumb = await makeThumb(blob);
            if (thumb) await bucket.uploadToSignedUrl(prepared.thumb.path, prepared.thumb.token, thumb, { contentType: "image/jpeg" });
          }
          const { error } = await bucket.uploadToSignedUrl(prepared.upload.path, prepared.upload.token, blob, { contentType: type });
          if (error) throw new Error(error.message);
          const published = await publishAsset(prepared.assetId);
          if (!published.ok) throw new Error(published.error);
          set({ state: "done" });
        } catch (e) {
          set({ state: "failed", message: e instanceof Error ? e.message : "Failed" });
        }
      }
    }
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    setRunning(false);
    setFinished(true);
  }

  return (
    <section className="card space-y-5">
      <div>
        <h2 className="font-display text-xl font-extrabold">Import Resources from Onehub</h2>
        <p className="mt-1 text-sm text-muted">
          Brings the Onehub Assets workspace into Resources: each folder goes to a category, and its sub-folders (one per
          event, product line or catalog set) become groups. Photos get previews for the galleries. Running it again
          skips files already imported, so it&apos;s safe to stop and start.
        </p>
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
          <p className="font-display text-lg font-extrabold">{reading ? "Reading files…" : "Drop the unzipped Onehub Assets folder here"}</p>
          <p className="mt-1 text-sm text-muted">
            The export is too big to open as a zip in the browser, so unzip it first and drop the folder. Nothing uploads
            until you review and click Import.
          </p>
          <div className="mt-5">
            <button type="button" className="btn-primary" disabled={reading} onClick={() => folderInput.current?.click()}>
              Choose folder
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
          {readError ? <p role="alert" className="mt-4 text-sm font-semibold text-red-800">{readError}</p> : null}
        </div>
      )}

      {sources && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-mist px-4 py-3 text-sm">
            <span>
              <strong>{rootName ?? "Your files"}</strong>: {queue.length} files to import ({formatBytes(queueBytes)})
              {unmatched.length ? <span className="ml-2 font-semibold text-amber-800">· {unmatched.length} folder(s) need a category</span> : null}
              {tooLarge.length ? (
                <span className="ml-2 font-semibold text-amber-800">
                  · {tooLarge.length} file(s) over {formatBytes(limit)}
                </span>
              ) : null}
            </span>
            <span className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={allowLarge} disabled={running} onChange={(e) => setAllowLarge(e.target.checked)} />
                Supabase Pro (files up to 500 MB)
              </label>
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
            </span>
          </div>

          <ul className="divide-y divide-line rounded-xl border border-line">
            {plan.map((f) => {
              const target = targetOf(f.folder, f.categoryId);
              const off = isOff(f.folder, f.skip);
              const importing = f.files.filter((x) => !x.skip && !x.tooLarge);
              const groups = new Map<string, number>();
              for (const x of importing) groups.set(x.collection ?? "(no group)", (groups.get(x.collection ?? "(no group)") ?? 0) + 1);
              const left = f.files.filter((x) => x.skip);
              const folderDone = importing.filter((x) => ["done", "skipped"].includes(status[x.path]?.state ?? "")).length;
              const folderFailed = importing.filter((x) => status[x.path]?.state === "failed");
              return (
                <li key={f.folder}>
                  <details>
                    <summary className="flex cursor-pointer flex-wrap items-center gap-3 px-4 py-3">
                      <span className="min-w-56 flex-1 font-semibold">
                        {f.folder === TOP_LEVEL ? "Loose files (top of the export)" : f.folder}
                        <span className="ml-2 text-xs font-normal text-muted">
                          {off
                            ? `${plural(f.files.length, "file")} · not imported`
                            : `${plural(importing.length, "file")} · ${formatBytes(importing.reduce((n, x) => n + x.size, 0))}`}
                          {!off && (running || finished) ? ` · ${folderDone} done` : ""}
                          {folderFailed.length ? <span className="font-semibold text-red-800"> · {folderFailed.length} failed</span> : null}
                        </span>
                      </span>
                      <span aria-hidden className="text-muted">→</span>
                      <select
                        aria-label={`Category for ${f.folder}`}
                        className={`field w-56 py-1.5 ${!target && !off ? "border-amber-500" : ""}`}
                        value={target}
                        disabled={running || off}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setFolderTarget((m) => ({ ...m, [f.folder]: e.target.value }))}
                      >
                        <option value="">Choose a category…</option>
                        {categories.map((c) => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                      <label className="flex items-center gap-1.5 text-xs" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={!off}
                          disabled={running}
                          onChange={(e) => setSkipFolder((m) => ({ ...m, [f.folder]: !e.target.checked }))}
                        />
                        Import
                      </label>
                    </summary>
                    <div className="space-y-3 px-4 pb-4 text-sm">
                      {f.skip ? <p className="font-semibold text-muted">{f.skip}</p> : null}
                      {!off && groups.size > 0 ? (
                        <div>
                          <p className="label">Groups members will see</p>
                          <ul className="flex flex-wrap gap-2">
                            {[...groups].map(([name, n]) => (
                              <li key={name} className="pill bg-mist text-navy">
                                {name} · {n}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                      {[...new Set(left.map((x) => x.skip!))].map((reason) => {
                        const names = left.filter((x) => x.skip === reason).map((x) => x.path.split("/").at(-1));
                        return (
                          <p key={reason} className="text-muted">
                            Left out, {plural(names.length, "file")}: {reason} {names.join(", ")}
                          </p>
                        );
                      })}
                      {!off && f.files.some((x) => !x.skip && x.tooLarge) ? (
                        <p className="font-semibold text-amber-800">
                          Over the upload limit: {f.files.filter((x) => !x.skip && x.tooLarge).map((x) => `${x.title} (${formatBytes(x.size)})`).join(", ")}
                        </p>
                      ) : null}
                      {folderFailed.length ? (
                        <ul className="space-y-1 text-red-800">
                          {folderFailed.map((x) => (
                            <li key={x.path}>
                              {x.title}: {status[x.path]?.message}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>

          <div className="flex flex-wrap items-center gap-4">
            <button type="button" className="btn-primary" disabled={running || queue.length === 0 || unmatched.length > 0} onClick={runImport}>
              {running
                ? `Importing… ${progressed} of ${queue.length}`
                : counts.failed
                  ? `Retry ${counts.failed} failed`
                  : `Import ${queue.length} files`}
            </button>
            {unmatched.length > 0 ? (
              <span className="text-sm font-semibold text-amber-800">Choose a category (or untick Import) for every folder first.</span>
            ) : null}
            {running || finished ? (
              <div className="min-w-64 flex-1">
                <div className="h-2.5 rounded-full bg-line">
                  <div
                    className="h-2.5 rounded-full bg-ragco-blue transition-all"
                    style={{ width: `${queue.length ? (progressed / queue.length) * 100 : 0}%` }}
                  />
                </div>
                <p className="mt-1 text-xs text-muted">
                  {counts.done} imported · {counts.skipped} already there · {counts.failed} failed
                  {running ? " · keep this tab open" : ""}
                </p>
              </div>
            ) : null}
          </div>

          {finished ? (
            <p role="status" className={`rounded-lg px-3 py-2 text-sm font-medium ${counts.failed ? "bg-amber-50 text-amber-900" : "bg-green-50 text-green-800"}`}>
              {counts.failed ? `Finished with ${counts.failed} failed. Open the folders above to see why, then click Retry.` : "All done."}{" "}
              <Link href="/resources">Open Resources</Link>
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
