"use client";
import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { unzip } from "fflate";
import { createClient } from "@/lib/supabase/browser";
import { formatBytes } from "@/lib/files";
import {
  GENERAL_FOLDER,
  type ImportSupplier,
  isJunk,
  mimeFor,
  planImport,
  stripCommonRoot,
} from "@/lib/onehub-import";
import { prepareImportFile, publishVersion } from "../pricing-agreements/actions";

type Source = { path: string; size: number; blob: () => Promise<Blob> };
type Status = { state: "waiting" | "working" | "done" | "skipped" | "failed"; message?: string };

const FREE_LIMIT = 50 * 1024 * 1024;
const PRO_LIMIT = 500 * 1024 * 1024;
const PARALLEL = 3;

// ---------------------------------------------------------------------------
// Reading what was dropped: a .zip, a folder, or files picked with a button
// ---------------------------------------------------------------------------
async function readZip(file: File): Promise<Source[]> {
  const data = new Uint8Array(await file.arrayBuffer());
  const entries = await new Promise<Record<string, Uint8Array>>((resolve, reject) =>
    unzip(data, { filter: (f) => !f.name.endsWith("/") && !isJunk(f.name) }, (err, out) => (err ? reject(err) : resolve(out))),
  );
  return Object.entries(entries).map(([path, bytes]) => ({
    path,
    size: bytes.byteLength,
    blob: async () => new Blob([bytes as BlobPart], { type: mimeFor(path) }),
  }));
}

function fromFiles(files: File[]): Source[] {
  return files.map((f) => ({
    path: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
    size: f.size,
    blob: async () => f,
  }));
}

async function readEntry(entry: FileSystemEntry, prefix: string): Promise<Source[]> {
  if (entry.isFile) {
    const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
    return [{ path: `${prefix}${entry.name}`, size: file.size, blob: async () => file }];
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const all: FileSystemEntry[] = [];
  // readEntries returns batches until it returns an empty one.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
    if (batch.length === 0) break;
    all.push(...batch);
  }
  const nested = await Promise.all(all.map((e) => readEntry(e, `${prefix}${entry.name}/`)));
  return nested.flat();
}

// ---------------------------------------------------------------------------

export function ImportPanel({ suppliers }: { suppliers: ImportSupplier[] }) {
  const [sources, setSources] = useState<Source[] | null>(null);
  const [rootName, setRootName] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [allowLarge, setAllowLarge] = useState(false);
  const [folderTarget, setFolderTarget] = useState<Record<string, string>>({});
  const [skipFolder, setSkipFolder] = useState<Record<string, boolean>>({});
  const [skipFile, setSkipFile] = useState<Record<string, boolean>>({});
  const [outdated, setOutdated] = useState<Record<string, boolean>>({});
  const [status, setStatus] = useState<Record<string, Status>>({});
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const zipInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  const limit = allowLarge ? PRO_LIMIT : FREE_LIMIT;
  const stripped = useMemo(() => {
    if (!sources) return null;
    const { root, paths } = stripCommonRoot(sources.map((s) => s.path));
    return { root, items: sources.map((s, i) => ({ ...s, path: paths[i] })) };
  }, [sources]);
  const plan = useMemo(
    () => (stripped ? planImport(stripped.items.map((s) => ({ path: s.path, size: s.size })), suppliers, limit) : []),
    [stripped, suppliers, limit],
  );
  const blobFor = useMemo(() => new Map(stripped?.items.map((s) => [s.path, s.blob]) ?? []), [stripped]);

  const targetOf = (folder: string, matched: string | null) => folderTarget[folder] ?? matched ?? "";
  const isOutdated = (path: string, guess: boolean) => outdated[path] ?? guess;

  const queue = plan.flatMap((f) => {
    const target = targetOf(f.folder, f.supplierId);
    if (!target || skipFolder[f.folder]) return [];
    return f.files.filter((x) => !x.tooLarge && !skipFile[x.path]).map((x) => ({ ...x, supplierId: target }));
  });
  const unmatched = plan.filter((f) => !targetOf(f.folder, f.supplierId) && !skipFolder[f.folder]);
  const queueBytes = queue.reduce((n, f) => n + f.size, 0);
  const done = Object.values(status).filter((s) => s.state === "done").length;
  const skipped = Object.values(status).filter((s) => s.state === "skipped").length;
  const failed = Object.values(status).filter((s) => s.state === "failed").length;

  async function load(get: () => Promise<Source[]>) {
    setReadError(null);
    setReading(true);
    setStatus({});
    setFinished(false);
    try {
      const list = (await get()).filter((s) => !isJunk(s.path));
      if (list.length === 0) throw new Error("No files found in what you dropped.");
      setSources(list);
      setRootName(stripCommonRoot(list.map((s) => s.path)).root);
    } catch (e) {
      setReadError(e instanceof Error ? e.message : "Couldn't read that.");
    } finally {
      setReading(false);
    }
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const items = [...e.dataTransfer.items];
    const files = [...e.dataTransfer.files];
    if (files.length === 1 && files[0].name.toLowerCase().endsWith(".zip")) return load(() => readZip(files[0]));
    const entries = items.map((i) => i.webkitGetAsEntry()).filter((x): x is FileSystemEntry => Boolean(x));
    if (entries.length) return load(async () => (await Promise.all(entries.map((en) => readEntry(en, "")))).flat());
    return load(async () => fromFiles(files));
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
          const fd = new FormData();
          fd.set("supplier_id", f.supplierId);
          fd.set("source_path", f.path);
          fd.set("title", f.title);
          if (f.description) fd.set("description", f.description);
          fd.set("possibly_outdated", String(isOutdated(f.path, f.possiblyOutdated)));
          fd.set("file_name", fileName);
          fd.set("file_size", String(f.size));
          fd.set("file_type", mimeFor(fileName));
          const prepared = await prepareImportFile(fd);
          if (!prepared.ok) throw new Error(prepared.error);
          if ("skipped" in prepared) {
            set({ state: "skipped", message: "Already imported" });
            continue;
          }
          const blob = await blobFor.get(f.path)!();
          const { error } = await supabase.storage
            .from(prepared.bucket)
            .uploadToSignedUrl(prepared.path, prepared.token, blob, { contentType: mimeFor(fileName) });
          if (error) throw new Error(error.message);
          const published = await publishVersion(prepared.publishId);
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

  const supplierOptions = (
    <>
      <option value="">Choose a supplier…</option>
      {(["general", "supplier", "partner"] as const).map((kind) => (
        <optgroup key={kind} label={kind === "general" ? "Ragco" : kind === "partner" ? "Partner programs" : "Suppliers"}>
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
      <div>
        <h2 className="font-display text-xl font-extrabold">Import from Onehub</h2>
        <p className="mt-1 text-sm text-muted">
          Brings a Onehub workspace into Pricing Agreements, one folder per supplier. Files are posted as Ragco
          agreements. Running it again skips files already imported.
        </p>
      </div>

      {!sources && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          className={`rounded-2xl border-2 border-dashed p-10 text-center ${dragOver ? "border-ragco-blue bg-mist" : "border-[#c9d7ea]"}`}
        >
          <p className="font-display text-lg font-extrabold">{reading ? "Reading files…" : "Drop the Onehub zip or folder here"}</p>
          <p className="mt-1 text-sm text-muted">
            The zip Onehub gave you works as-is; there&apos;s no need to unzip it. Nothing uploads until you review and click Import.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button type="button" className="btn-primary" disabled={reading} onClick={() => zipInput.current?.click()}>
              Choose zip file
            </button>
            <button type="button" className="btn-secondary" disabled={reading} onClick={() => folderInput.current?.click()}>
              Choose folder
            </button>
          </div>
          <input
            ref={zipInput}
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            onChange={(e) => e.target.files?.[0] && load(() => readZip(e.target.files![0]))}
          />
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
              <strong>{rootName ?? "Your files"}</strong>: {plan.length} folders, {queue.length} files to import ({formatBytes(queueBytes)})
              {unmatched.length ? <span className="ml-2 font-semibold text-amber-800">· {unmatched.length} folder(s) need a supplier</span> : null}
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
              const target = targetOf(f.folder, f.supplierId);
              const off = Boolean(skipFolder[f.folder]);
              return (
                <li key={f.folder}>
                  <details>
                    <summary className="flex cursor-pointer flex-wrap items-center gap-3 px-4 py-3">
                      <span className="min-w-56 flex-1 font-semibold">
                        {f.folder === GENERAL_FOLDER ? "Loose files (top of the export)" : f.folder}
                        <span className="ml-2 text-xs font-normal text-muted">{f.files.length} file{f.files.length === 1 ? "" : "s"}</span>
                      </span>
                      <span aria-hidden className="text-muted">→</span>
                      <select
                        aria-label={`Supplier for ${f.folder}`}
                        className={`field w-72 py-1.5 ${!target && !off ? "border-amber-500" : ""}`}
                        value={target}
                        disabled={running || off}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setFolderTarget((m) => ({ ...m, [f.folder]: e.target.value }))}
                      >
                        {supplierOptions}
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
                    <table className="mb-2 w-full text-sm">
                      <thead className="table-head">
                        <tr>
                          <th scope="col" className="w-16">Import</th>
                          <th scope="col">File</th>
                          <th scope="col" className="w-24">Size</th>
                          <th scope="col" className="w-36">Possibly outdated</th>
                          <th scope="col" className="w-40">Status</th>
                        </tr>
                      </thead>
                      <tbody className="table-body">
                        {f.files.map((x) => {
                          const st = status[x.path];
                          return (
                            <tr key={x.path}>
                              <td>
                                <input
                                  type="checkbox"
                                  aria-label={`Import ${x.title}`}
                                  checked={!x.tooLarge && !skipFile[x.path]}
                                  disabled={running || x.tooLarge || off}
                                  onChange={(e) => setSkipFile((m) => ({ ...m, [x.path]: !e.target.checked }))}
                                />
                              </td>
                              <td>
                                {x.title}
                                {x.description ? <div className="text-xs text-muted">{x.description}</div> : null}
                                {x.tooLarge ? (
                                  <div className="text-xs font-semibold text-amber-800">
                                    Too large for the current upload limit ({formatBytes(limit)})
                                  </div>
                                ) : null}
                              </td>
                              <td className="text-muted">{formatBytes(x.size)}</td>
                              <td>
                                <input
                                  type="checkbox"
                                  aria-label={`Mark ${x.title} as possibly outdated`}
                                  checked={isOutdated(x.path, x.possiblyOutdated)}
                                  disabled={running}
                                  onChange={(e) => setOutdated((m) => ({ ...m, [x.path]: e.target.checked }))}
                                />
                              </td>
                              <td className="text-xs">
                                {!st ? null : st.state === "done" ? (
                                  <span className="pill bg-green-100 text-green-800">Imported</span>
                                ) : st.state === "skipped" ? (
                                  <span className="pill bg-mist text-muted">Already there</span>
                                ) : st.state === "failed" ? (
                                  <span className="font-semibold text-red-800" title={st.message}>Failed: {st.message}</span>
                                ) : st.state === "working" ? (
                                  "Uploading…"
                                ) : (
                                  "Waiting"
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </details>
                </li>
              );
            })}
          </ul>

          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              className="btn-primary"
              disabled={running || queue.length === 0 || unmatched.length > 0}
              onClick={runImport}
            >
              {running ? `Importing… ${done + skipped + failed} of ${queue.length}` : failed ? `Retry ${failed} failed` : `Import ${queue.length} files`}
            </button>
            {unmatched.length > 0 ? (
              <span className="text-sm font-semibold text-amber-800">Choose a supplier (or untick Import) for every folder first.</span>
            ) : null}
            {running || finished ? (
              <div className="min-w-64 flex-1">
                <div className="h-2.5 rounded-full bg-line">
                  <div
                    className="h-2.5 rounded-full bg-ragco-blue transition-all"
                    style={{ width: `${queue.length ? ((done + skipped + failed) / queue.length) * 100 : 0}%` }}
                  />
                </div>
                <p className="mt-1 text-xs text-muted">
                  {done} imported · {skipped} already there · {failed} failed
                </p>
              </div>
            ) : null}
          </div>

          {finished ? (
            <p role="status" className={`rounded-lg px-3 py-2 text-sm font-medium ${failed ? "bg-amber-50 text-amber-900" : "bg-green-50 text-green-800"}`}>
              {failed
                ? `Finished with ${failed} failed. Open the folders above to see why, then click Retry.`
                : "All done."}{" "}
              <Link href="/pricing-agreements">Open Pricing Agreements</Link>
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
