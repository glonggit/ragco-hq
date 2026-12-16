// Turns a Onehub export (a zip, or the unzipped folder) into a plan:
// which file goes to which supplier page, under what title, and which
// files to skip. Pure functions, so the plan can be tested without a browser.

export type ImportSupplier = { id: string; name: string; slug: string; kind: string };

export type ImportFile = {
  /** Path inside the export, without the workspace folder, e.g. "Dixon/Dixon Agreement 2026.pdf". */
  path: string;
  size: number;
};

export type PlannedFile = ImportFile & {
  folder: string;
  title: string;
  description: string | null;
  possiblyOutdated: boolean;
  tooLarge: boolean;
};

export type FolderPlan = {
  folder: string;
  supplierId: string | null;
  files: PlannedFile[];
};

/** Files nobody meant to upload. */
export function isJunk(path: string) {
  const parts = path.split("/");
  const base = parts.at(-1) ?? "";
  return (
    parts.some((p) => p === "__MACOSX") ||
    base === ".DS_Store" ||
    base === "Thumbs.db" ||
    base === "desktop.ini" ||
    base.startsWith("._") ||
    base === ""
  );
}

/** Drops the workspace folder ("Contracts & Agreements/") when every file sits inside the same one. */
export function stripCommonRoot(paths: string[]) {
  const clean = paths.map((p) => p.replace(/\\/g, "/").replace(/^\/+/, ""));
  const firsts = new Set(clean.map((p) => (p.includes("/") ? p.split("/")[0] : "")));
  if (firsts.size === 1 && !firsts.has("")) {
    const root = [...firsts][0];
    return { root, paths: clean.map((p) => p.slice(root.length + 1)) };
  }
  return { root: null, paths: clean };
}

const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * Onehub folder names that differ from the supplier's name in Ragco HQ
 * (checked against the Dec 2026 "Contracts & Agreements" export).
 * Loose files at the top of the export go to "ragco" (general documents).
 */
export const FOLDER_ALIASES: Record<string, string> = {
  "continental": "continental-contitech",
  "loctite": "henkel-loctite",
  "precision brand": "dupage-precision-brand",
  "mechanical resource corp": "mrcis",
  "gore big river rubber": "big-river-gore",
  "shf stainless hose fittings": "shf-omega",
  "gasket resources durlon": "gasket-resources-durlon",
  "global o ring and seal": "global-o-ring",
  "hannay": "hannay-reels",
  "guardair allpax": "guardair",
  "titeflex": "titeflex-us-hose",
  "proco products": "proco",
  "atp tubing": "atp",
  "jomar": "jomar-valve",
  "thermoid": "thermoid-hose",
  "uip aic": "uip-aic",
  "klinger thermoseal": "klinger-thermoseal",
  "pacific echo sun flow": "pacific-echo-sun-flow",
  "pci pressure components": "pci-pressure-components",
  "quality hydraulics crimpers": "quality-hydraulics",
  "banjo valve cir": "banjo-valve-cir",
};

export const GENERAL_FOLDER = "(Top of the export)";

export function matchSupplier(folder: string, suppliers: ImportSupplier[]): ImportSupplier | null {
  const bySlug = new Map(suppliers.map((s) => [s.slug, s]));
  if (folder === GENERAL_FOLDER) return bySlug.get("ragco") ?? null;
  const key = normalize(folder);
  const alias = FOLDER_ALIASES[key];
  if (alias && bySlug.has(alias)) return bySlug.get(alias)!;
  const exact = suppliers.find((s) => normalize(s.name) === key || s.slug === key.replace(/ /g, "-"));
  if (exact) return exact;
  // Last resort: one name contains the other, only if that picks exactly one supplier.
  const loose = suppliers.filter((s) => {
    const n = normalize(s.name);
    return n.length > 3 && key.length > 3 && (n.includes(key) || key.includes(n));
  });
  return loose.length === 1 ? loose[0] : null;
}

/** Years before 2024 in a file name (2021, 2022, 2023) suggest an old file. */
export function looksOutdated(fileName: string, currentYear = 2026) {
  const years = [...fileName.matchAll(/(?<!\d)(20\d\d)(?!\d)/g)].map((m) => Number(m[1]));
  if (years.length === 0) return false;
  return Math.max(...years) <= currentYear - 3;
}

export function titleFor(fileName: string) {
  const base = fileName.replace(/\.[A-Za-z0-9]{1,5}$/, "");
  return base.replace(/_/g, " ").replace(/\s+/g, " ").trim().slice(0, 200) || fileName.slice(0, 200);
}

const MIME: Record<string, string> = {
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ppt: "application/vnd.ms-powerpoint",
  csv: "text/csv",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  eps: "application/postscript",
  ai: "application/postscript",
  mp4: "video/mp4",
  zip: "application/zip",
};

export function mimeFor(fileName: string) {
  const ext = fileName.split(".").at(-1)?.toLowerCase() ?? "";
  return MIME[ext] ?? "application/octet-stream";
}

/** Builds the import plan, grouped by top-level folder, alphabetically. */
export function planImport(files: ImportFile[], suppliers: ImportSupplier[], maxBytes: number): FolderPlan[] {
  const groups = new Map<string, PlannedFile[]>();
  for (const f of files) {
    if (isJunk(f.path)) continue;
    const parts = f.path.split("/");
    const folder = parts.length > 1 ? parts[0] : GENERAL_FOLDER;
    const fileName = parts.at(-1)!;
    const sub = parts.length > 2 ? parts.slice(1, -1).join(" / ") : null;
    const planned: PlannedFile = {
      ...f,
      folder,
      title: titleFor(fileName),
      description: sub ? `From the Onehub folder “${sub}”` : null,
      possiblyOutdated: looksOutdated(fileName),
      tooLarge: f.size > maxBytes,
    };
    groups.set(folder, [...(groups.get(folder) ?? []), planned]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === GENERAL_FOLDER ? -1 : b === GENERAL_FOLDER ? 1 : a.localeCompare(b)))
    .map(([folder, list]) => ({
      folder,
      supplierId: matchSupplier(folder, suppliers)?.id ?? null,
      files: list.sort((a, b) => a.path.localeCompare(b.path)),
    }));
}
