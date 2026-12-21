"use client";
// Small JPEG previews, made in the browser (no server cost): photos are
// scaled down, PDFs show their first page. Used for galleries, file lists and
// folder covers.

export const PREVIEW_SIZE = 480;

export const canPreview = (fileName: string, type?: string | null) =>
  /\.(jpe?g|png|webp|gif|pdf)$/i.test(fileName) || /^image\/(jpeg|png|webp|gif)$|^application\/pdf$/.test(type ?? "");

const isPdf = (fileName: string, type?: string | null) => /\.pdf$/i.test(fileName) || type === "application/pdf";

function toJpeg(canvas: HTMLCanvasElement) {
  return new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.8));
}

function blankCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#fff"; // transparent images and PDFs get a white background
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, ctx };
}

async function imagePreview(blob: Blob) {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, PREVIEW_SIZE / Math.max(bitmap.width, bitmap.height));
  const c = blankCanvas(bitmap.width * scale, bitmap.height * scale);
  if (!c) return null;
  c.ctx.drawImage(bitmap, 0, 0, c.canvas.width, c.canvas.height);
  bitmap.close();
  return toJpeg(c.canvas);
}

/** First page of a PDF. A URL lets pdf.js fetch only the parts it needs. */
async function pdfPreview(source: Blob | string) {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const task =
    typeof source === "string"
      ? pdfjs.getDocument({ url: source, disableAutoFetch: true, disableStream: true })
      : pdfjs.getDocument({ data: new Uint8Array(await source.arrayBuffer()) });
  const doc = await task.promise;
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(2, PREVIEW_SIZE / Math.max(base.width, base.height)) });
    const c = blankCanvas(viewport.width, viewport.height);
    if (!c) return null;
    await page.render({ canvas: c.canvas, canvasContext: c.ctx, viewport }).promise;
    return toJpeg(c.canvas);
  } finally {
    await task.destroy();
  }
}

/** A preview for a file, or null if it can't be made (the file still uploads without one). */
export async function makePreview(source: Blob | string, fileName: string, type?: string | null): Promise<Blob | null> {
  try {
    if (isPdf(fileName, type)) return await pdfPreview(source);
    const blob = typeof source === "string" ? await (await fetch(source)).blob() : source;
    return await imagePreview(blob);
  } catch {
    return null;
  }
}
