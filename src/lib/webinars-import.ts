// Plans the webinar upload from the Onehub "Webinars" folder: which files are
// recordings, their titles, and the supplier who presented each (a guess the
// admin can change). Pure functions, so they can be tested without a browser.

import { isJunk, titleFor } from "@/lib/onehub-import";

export type PresenterOption = { id: string; name: string; kind: string };
export type WebinarSourceFile = { path: string; size: number };
export type PlannedWebinar = WebinarSourceFile & { title: string; supplierId: string | null };

const VIDEO = /\.(mp4|mov|m4v)$/i;

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);

/** "Dixon Agreement & PTFE Joint Sealant Meeting" → Dixon. Null when unsure. */
export function guessPresenter(title: string, suppliers: PresenterOption[]): string | null {
  const t = words(title);
  const text = ` ${t.join(" ")} `;
  const pool = suppliers.filter((s) => s.kind !== "general");
  // 1. The supplier's whole name appears in the title (longest wins).
  const whole = pool
    .map((s) => ({ s, w: words(s.name) }))
    .filter(({ w }) => w.length && text.includes(` ${w.join(" ")} `))
    .sort((a, b) => b.w.join(" ").length - a.w.join(" ").length);
  if (whole.length) return whole[0].s.id;
  // 1b. The title is the start of exactly one supplier's name ("Gasket Resources" → Gasket Resources (Durlon)).
  if (t.length >= 2) {
    const prefix = pool.filter((s) => words(s.name).slice(0, t.length).join(" ") === t.join(" "));
    if (prefix.length === 1) return prefix[0].id;
  }
  // 2. The title starts with a distinctive word of exactly one supplier's name
  //    ("Continental" → Continental ContiTech, "LOCTITE" → Henkel Loctite), and
  //    what follows isn't another company name ("Polymer Engineering" ≠ Polymer Industries).
  if (!t[0] || (t.length > 1 && !GENERIC.has(t[1]) && !/^\d/.test(t[1]))) return null;
  const fits = pool.filter((s) => {
    const w = words(s.name);
    return w[0] === t[0] ? t[0].length >= 2 : t[0].length >= 5 && w.slice(1).includes(t[0]);
  });
  return fits.length === 1 ? fits[0].id : null;
}

/** Words that describe a recording rather than name a company. */
const GENERIC = new Set(["webinar", "virtual", "tour", "agreement", "presentation", "meeting", "demo", "training", "overview", "spring", "summer", "fall", "winter", "update", "and"]);

export function webinarTitle(fileName: string) {
  return titleFor(fileName).replace(/\s+webinar$/i, "").replace(/^webinar\s*[-:]\s*/i, "").trim() || titleFor(fileName);
}

export function planWebinars(files: WebinarSourceFile[], suppliers: PresenterOption[]) {
  const videos: PlannedWebinar[] = [];
  const other: WebinarSourceFile[] = [];
  for (const f of files) {
    if (isJunk(f.path)) continue;
    const name = f.path.split("/").at(-1)!;
    if (!VIDEO.test(name)) {
      other.push(f);
      continue;
    }
    const title = webinarTitle(name);
    videos.push({ ...f, title, supplierId: guessPresenter(title, suppliers) });
  }
  videos.sort((a, b) => a.title.localeCompare(b.title));
  return { videos, other };
}
