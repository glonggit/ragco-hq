// Reading what an admin dropped on an import page: a .zip, a folder, or files
// picked with a button. Browser-only.
import { unzip } from "fflate";
import { isJunk, mimeFor } from "@/lib/onehub-import";

export type Source = { path: string; size: number; blob: () => Promise<Blob> };

export async function readZip(file: File): Promise<Source[]> {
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

export function fromFiles(files: File[]): Source[] {
  return files.map((f) => ({
    path: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
    size: f.size,
    blob: async () => f,
  }));
}

export async function readEntry(entry: FileSystemEntry, prefix: string): Promise<Source[]> {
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

/** Everything dropped on the page, as a flat file list. */
export async function readDrop(e: React.DragEvent): Promise<Source[]> {
  const files = [...e.dataTransfer.files];
  if (files.length === 1 && files[0].name.toLowerCase().endsWith(".zip")) return readZip(files[0]);
  const entries = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry()).filter((x): x is FileSystemEntry => Boolean(x));
  if (entries.length) return (await Promise.all(entries.map((en) => readEntry(en, "")))).flat();
  return fromFiles(files);
}
