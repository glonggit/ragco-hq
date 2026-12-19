// Turns the Onehub Assets export (the unzipped "RAGCO" folder) into a plan:
// which category and group each file goes to, and which files to leave out.
// Pure functions, so the plan can be tested without a browser.

import { isJunk, stripCommonRoot, titleFor } from "@/lib/onehub-import";

export type ImportCategory = { id: string; slug: string; name: string };
export type AssetSourceFile = { path: string; size: number };

export type PlannedAsset = AssetSourceFile & {
  folder: string;
  collection: string | null;
  title: string;
  /** Why this file is left out (null = import it). */
  skip: string | null;
  tooLarge: boolean;
  isImage: boolean;
};

export type AssetFolderPlan = {
  folder: string;
  categoryId: string | null;
  /** Folder left out entirely (e.g. Webinars, which go to the video host). */
  skip: string | null;
  files: PlannedAsset[];
};

export const TOP_LEVEL = "(Top of the export)";

/**
 * Onehub Assets folders → asset category slugs (checked against the Dec 2026
 * export). Folders not listed here are matched by name, or chosen by hand.
 */
export const FOLDER_CATEGORIES: Record<string, string> = {
  "braddy award": "events",
  "equipment for sale": "surplus",
  "event image galleries": "events",
  "marketing materials": "marketing",
  "ragco pump catalog": "catalogs",
  "ragco catalogs": "catalogs",
  "ragco gasket material spec sheets": "spec-sheets",
  "ragco hose images": "product-images",
  "ragco industrial hose spec sheets": "spec-sheets",
  "ragco logos": "brand",
  "ragco ptfe joint sealant": "spec-sheets",
  "surplus inventory": "surplus",
  [TOP_LEVEL.toLowerCase()]: "brand",
};

/** Folders that are not imported into Assets, with the reason shown. */
export const SKIPPED_FOLDERS: Record<string, string> = {
  webinars: "Webinars go to the Webinars section (video host), not Resources.",
};

/**
 * Folders whose sub-folders are already the groups members browse by
 * (one per event, per product line...). Files directly inside get no group.
 * In other folders, the folder's own name is the group.
 */
const GROUP_BY_SUBFOLDER = new Set(["event image galleries", "marketing materials", "ragco catalogs"]);

const VIDEO = /\.(mov|mp4|m4v|avi|wmv|mkv)$/i;
const IMAGE = /\.(jpe?g|png|webp|gif)$/i;

const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9()]+/g, " ")
    .trim();

export function categoryFor(folder: string, categories: ImportCategory[]): ImportCategory | null {
  const bySlug = new Map(categories.map((c) => [c.slug, c]));
  const slug = FOLDER_CATEGORIES[normalize(folder)] ?? FOLDER_CATEGORIES[folder.toLowerCase()];
  if (slug && bySlug.has(slug)) return bySlug.get(slug)!;
  const key = normalize(folder);
  return categories.find((c) => normalize(c.name) === key || c.slug === key.replace(/ /g, "-")) ?? null;
}

/** "2024 Marketing Conference Gallery" → "2024 Marketing Conference". Tidy, not clever. */
export function tidyCollection(name: string) {
  return name
    .replace(/[’]/g, "'")
    .replace(/\s+gallery$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

export function collectionFor(parts: string[]): string | null {
  // parts = [topFolder, ...subFolders, fileName]
  if (parts.length < 2) return null;
  const top = parts[0];
  const subs = parts.slice(1, -1);
  // Two levels are enough to browse by; deeper folders join their parent group.
  if (GROUP_BY_SUBFOLDER.has(normalize(top))) return subs.length ? tidyCollection(subs.slice(0, 2).join(" / ")) : null;
  return tidyCollection([top, ...subs].slice(0, 2).join(" / "));
}

export function planAssetsImport(files: AssetSourceFile[], categories: ImportCategory[], maxBytes: number): AssetFolderPlan[] {
  const { paths } = stripCommonRoot(files.map((f) => f.path));
  const groups = new Map<string, PlannedAsset[]>();
  files.forEach((f, i) => {
    const path = paths[i];
    if (isJunk(path)) return;
    const parts = path.split("/");
    const folder = parts.length > 1 ? parts[0] : TOP_LEVEL;
    const fileName = parts.at(-1)!;
    const skip = VIDEO.test(fileName)
      ? "Video (videos go to the Webinars section, not Resources)."
      : /\.zip$/i.test(fileName)
        ? "Zip bundle (its files are imported individually)."
        : null;
    const planned: PlannedAsset = {
      path,
      size: f.size,
      folder,
      collection: parts.length > 1 ? collectionFor(parts) : null,
      title: titleFor(fileName),
      skip,
      tooLarge: f.size > maxBytes,
      isImage: IMAGE.test(fileName),
    };
    groups.set(folder, [...(groups.get(folder) ?? []), planned]);
  });
  return [...groups.entries()]
    .sort(([a], [b]) => (a === TOP_LEVEL ? 1 : b === TOP_LEVEL ? -1 : a.localeCompare(b)))
    .map(([folder, list]) => ({
      folder,
      categoryId: categoryFor(folder, categories)?.id ?? null,
      skip: SKIPPED_FOLDERS[normalize(folder)] ?? null,
      files: list.sort((a, b) => a.path.localeCompare(b.path)),
    }));
}

/** Most files in a group are photos → show it as a gallery. */
export function isGallery(items: { mime_type: string | null; file_name: string }[]) {
  if (items.length === 0) return false;
  const images = items.filter((i) => i.mime_type?.startsWith("image/") || IMAGE.test(i.file_name)).length;
  return images / items.length >= 0.6;
}
