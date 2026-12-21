/**
 * Turns a supplier report file (Excel, CSV or PDF) into grids of cells for
 * report-reader. Runs in the browser; the libraries load only when needed.
 */
import type { Cell, Grid } from "./report-reader";

export const REPORT_FILE_TYPES = ".xlsx,.xlsm,.csv,.pdf";

export async function readReportFile(file: Blob, fileName: string): Promise<Grid[]> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".xls")) {
    throw new Error("This is the older .xls format. Open it in Excel, choose File → Save As → Excel Workbook (.xlsx), and load that instead.");
  }
  if (lower.endsWith(".csv")) return [{ name: "CSV", rows: parseCsv(await file.text()) }];
  if (lower.endsWith(".pdf")) return [await readPdf(file)];
  if (lower.endsWith(".xlsx") || lower.endsWith(".xlsm")) return readExcel(await file.arrayBuffer());
  throw new Error("Use an Excel (.xlsx), CSV or PDF file.");
}

// ---------------------------------------------------------------------------
// Excel: read straight from the file's XML (values only). Fast even for
// supplier exports with tens of thousands of rows.
// ---------------------------------------------------------------------------

export const readExcel = readExcelPlain;

const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function xmlText(s: string) {
  return s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (XML_ENTITIES[e.toLowerCase()] ?? _),
  );
}
/** Text of every <t> inside a fragment, any namespace prefix. */
function tTexts(fragment: string) {
  return [...fragment.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => xmlText(m[1])).join("");
}
function colIndex(ref: string) {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

/** Which cell styles show a date. */
function dateStyleIndexes(styles: string) {
  const custom = new Map<number, string>();
  for (const m of styles.matchAll(/<(?:\w+:)?numFmt\b([^>]*)\/?>/g)) {
    const id = Number(/\bnumFmtId="(\d+)"/.exec(m[1])?.[1]);
    const code = xmlText(/\bformatCode="([^"]*)"/.exec(m[1])?.[1] ?? "");
    custom.set(id, code);
  }
  const out = new Set<number>();
  const xfs = /<(?:\w+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/.exec(styles)?.[1] ?? "";
  let i = 0;
  for (const m of xfs.matchAll(/<(?:\w+:)?xf\b([^>]*?)(?:\/>|>)/g)) {
    const id = Number(/\bnumFmtId="(\d+)"/.exec(m[1])?.[1] ?? 0);
    const code = (custom.get(id) ?? "").replace(/"[^"]*"|\[[^\]]*\]/g, "").toLowerCase();
    if (BUILTIN_DATE_FORMATS.has(id) || (/[dmy]/.test(code) && !/[0#?]/.test(code))) out.add(i);
    i++;
  }
  return out;
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** An Excel date serial as text: "Jan 2026" for the 1st of a month (column headings), else 2026-01-15. */
function excelDate(serial: number) {
  const d = new Date(Math.round((serial - 25569) * 86400000));
  if (d.getUTCDate() === 1) return `${SHORT_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  return d.toISOString().slice(0, 10);
}

/** Reads .xlsx files (values only). */
export async function readExcelPlain(data: ArrayBuffer): Promise<Grid[]> {
  const { unzipSync, strFromU8 } = await import("fflate");
  const files = unzipSync(new Uint8Array(data));
  const get = (name: string) => {
    const key = Object.keys(files).find((k) => k.replace(/^\//, "").toLowerCase() === name.replace(/^\//, "").toLowerCase());
    return key ? strFromU8(files[key]) : "";
  };
  const dateStyles = dateStyleIndexes(get("xl/styles.xml"));
  const shared = [...get("xl/sharedStrings.xml").matchAll(/<(?:\w+:)?si[\s>][\s\S]*?<\/(?:\w+:)?si>/g)].map((m) => tTexts(m[0]));
  const rels = new Map<string, string>();
  for (const m of get("xl/_rels/workbook.xml.rels").matchAll(/<(?:\w+:)?Relationship\b([^>]*)>/g)) {
    const id = /\bId="([^"]+)"/.exec(m[1])?.[1];
    const target = /\bTarget="([^"]+)"/.exec(m[1])?.[1];
    if (id && target) rels.set(id, target.startsWith("/") ? target.slice(1) : `xl/${target}`);
  }
  const grids: Grid[] = [];
  for (const m of get("xl/workbook.xml").matchAll(/<(?:\w+:)?sheet\b([^>]*)\/?>/g)) {
    const name = xmlText(/\bname="([^"]*)"/.exec(m[1])?.[1] ?? "Sheet");
    const rid = /\br:id="([^"]+)"/.exec(m[1])?.[1] ?? /\bid="([^"]+)"/.exec(m[1])?.[1];
    if (/\bstate="(hidden|veryHidden)"/.test(m[1])) continue;
    const xml = rid && rels.has(rid) ? get(rels.get(rid)!) : "";
    const rows: Cell[][] = [];
    for (const r of xml.matchAll(/<(?:\w+:)?row\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
      const rn = Number(/\br="(\d+)"/.exec(r[1])?.[1] ?? rows.length + 1);
      const cells: Cell[] = [];
      let next = 0;
      for (const c of r[2].matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const ref = /\br="([A-Z]+\d+)"/.exec(c[1])?.[1];
        const idx = ref ? colIndex(ref) : next;
        next = idx + 1;
        const type = /\bt="(\w+)"/.exec(c[1])?.[1] ?? "n";
        const body = c[2] ?? "";
        const v = /<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/.exec(body)?.[1];
        let value: Cell = null;
        if (type === "s" && v !== undefined) value = shared[Number(v)] ?? null;
        else if (type === "inlineStr") value = tTexts(body);
        else if (type === "str" || type === "e") value = v !== undefined ? xmlText(v) : null;
        else if (type === "b") value = v === "1" ? "TRUE" : "FALSE";
        else if (v !== undefined) {
          const n = Number(v);
          const style = Number(/\bs="(\d+)"/.exec(c[1])?.[1] ?? -1);
          value = dateStyles.has(style) && n > 20000 && n < 80000 ? excelDate(n) : n;
        }
        cells[idx] = value;
      }
      for (let i = 0; i < cells.length; i++) if (cells[i] === undefined) cells[i] = null;
      rows[rn - 1] = cells;
    }
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    grids.push({ name, rows: rows.slice(0, 20000) });
  }
  return grids;
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

export function parseCsv(src: string): Cell[][] {
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

// ---------------------------------------------------------------------------
// PDF: each line of text becomes a row: the words, then the numbers at the
// right of the line as their own columns (aligned from the right, so every row
// with the same count lines up with the heading's last words).
// ---------------------------------------------------------------------------

type Word = { x: number; y: number; w: number; s: string; h: number };

export async function readPdf(file: Blob): Promise<Grid> {
  const pdfjs = await import("pdfjs-dist");
  if (typeof window !== "undefined") pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  const lines: string[][] = [];
  try {
    for (let p = 1; p <= Math.min(doc.numPages, 60); p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const words: Word[] = [];
      for (const it of content.items) {
        if (!("str" in it) || !it.str.trim()) continue;
        words.push({ x: it.transform[4], y: it.transform[5], w: it.width, s: it.str, h: Math.abs(it.transform[3]) || 8 });
      }
      lines.push(...linesFromWords(words));
    }
  } finally {
    await task.destroy();
  }
  return { name: "PDF", rows: alignPdfLines(lines) };
}

/** Groups words into lines (top to bottom), splitting cells at wide gaps. */
export function linesFromWords(words: Word[]): string[][] {
  const sorted = [...words].sort((a, b) => b.y - a.y || a.x - b.x);
  const groups: Word[][] = [];
  for (const w of sorted) {
    const g = groups[groups.length - 1];
    if (g && Math.abs(g[0].y - w.y) <= Math.max(2, w.h * 0.4)) g.push(w);
    else groups.push([w]);
  }
  return groups.map((g) => {
    g.sort((a, b) => a.x - b.x);
    const cells: string[] = [];
    let prevEnd = -Infinity;
    for (const w of g) {
      const gap = w.x - prevEnd;
      if (cells.length && gap < w.h * 0.9) cells[cells.length - 1] += (gap > w.h * 0.15 ? " " : "") + w.s.trim();
      else cells.push(w.s.trim());
      prevEnd = w.x + w.w;
    }
    return cells.map((c) => c.replace(/\s+/g, " ").trim()).filter(Boolean);
  });
}

const PDF_NUMBER = /^\(?-?\$?\s?-?[\d,]*\.?\d+\)?$/;

/** Rows as [name text, ...numbers], with the numbers aligned from the right. */
export function alignPdfLines(lines: string[][]): Cell[][] {
  const counts = new Map<number, number>();
  const split = lines.map((cells) => {
    let k = cells.length;
    while (k > 0 && PDF_NUMBER.test(cells[k - 1].replace(/\s/g, ""))) k--;
    const nums = cells.slice(k);
    if (nums.length) counts.set(nums.length, (counts.get(nums.length) ?? 0) + 1);
    return { words: cells.slice(0, k), nums };
  });
  // The usual count of numbers on a data line.
  let width = 0;
  let best = 0;
  for (const [n, c] of counts) if (c > best || (c === best && n > width)) [width, best] = [n, c];
  return split.map(({ words, nums }) => {
    if (nums.length === 0) {
      // A heading line: its last cells label the number columns.
      if (width && words.length > width) return [words.slice(0, words.length - width).join(" "), ...words.slice(-width)];
      return [words.join(" ")];
    }
    const extra = nums.length > width ? nums.slice(0, nums.length - width) : [];
    const kept = nums.slice(-width);
    const name = [...words, ...extra].join(" ");
    const padded: Cell[] = Array(width - kept.length).fill(null);
    return [name, ...padded, ...kept];
  });
}
