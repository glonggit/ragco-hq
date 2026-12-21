/**
 * Suggests which member company a supplier's customer name means.
 * "1570-BLUEWATER RUBBER & GASKET", "UB0035 BLUEWATER RUBBER & GASK..." and
 * "CUS000954 | Bluewater Rubber & Gasket, Houma, Louisiana" all mean
 * Bluewater Rubber & Gasket. The admin confirms every suggestion once; after
 * that the name is remembered for that supplier.
 */

export type Candidate = { companyId: string; name: string; aliases?: string[] };
export type Suggestion = { companyId: string; score: number } | null;

const SYNONYMS: Record<string, string> = {
  rbr: "rubber",
  rubr: "rubber",
  gskt: "gasket",
  gskts: "gasket",
  gaskets: "gasket",
  ind: "industrial",
  indl: "industrial",
  "ind'l": "industrial",
  indust: "industrial",
  industries: "industrial",
  hyd: "hydraulics",
  hydraulic: "hydraulics",
  prod: "products",
  product: "products",
  supplies: "supply",
  sup: "supply",
  tricity: "tri city",
  "tri-city": "tri city",
  mtn: "mountain",
  intl: "international",
};
const STOP = new Set([
  "the", "and", "co", "company", "inc", "incorporated", "llc", "corp", "corporation", "ltd", "of", "ragco", "dba",
  "group", "buying", "usd", "cust", "customer", "rebate",
]);
const STATES = new Set(
  "al ak az ar ca co ct de fl ga hi id il in ia ks ky la me md ma mi mn ms mo mt ne nv nh nj nm ny nc nd oh ok or pa ri sc sd tn tx ut vt va wa wv wi wy"
    .split(" "),
);

export function tokens(name: string): string[] {
  const s = name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\(ragco\)|ragco\s*-\s*/g, " ")
    .replace(/[|,.;:()"/\\#]+/g, " ")
    .replace(/-/g, " ");
  const out: string[] = [];
  for (let t of s.split(/\s+/)) {
    t = t.replace(/^[-']+|[-']+$/g, "");
    if (!t) continue;
    if (/\d/.test(t)) continue; // account numbers, zip codes
    t = SYNONYMS[t] ?? t;
    for (const part of t.split(" ")) {
      if (part.length < 2 || STOP.has(part)) continue;
      out.push(part);
    }
  }
  return out;
}

function tokenMatch(a: string, b: string) {
  if (a === b) return 1;
  // Truncated names ("BLUEWAT", "Industrial Suu"): a long enough start counts.
  if (a.length >= 4 && b.startsWith(a)) return 0.85;
  if (b.length >= 4 && a.startsWith(b)) return 0.85;
  return 0;
}

/** Common words (rubber, gasket) count for little; distinctive ones decide. */
function weights(candidates: Candidate[]) {
  const df = new Map<string, number>();
  for (const c of candidates) {
    for (const t of new Set(tokens(c.name))) df.set(t, (df.get(t) ?? 0) + 1);
  }
  const n = Math.max(candidates.length, 1);
  // Words no member uses (cities, "supply co") count for little.
  return (t: string) => (df.has(t) ? Math.log(1 + n / df.get(t)!) : 0.3);
}

export function makeMatcher(candidates: Candidate[]) {
  const w = weights(candidates);
  const prepared = candidates.flatMap((c) =>
    [c.name, ...(c.aliases ?? [])].map((label) => ({ companyId: c.companyId, toks: [...new Set(tokens(label))] })),
  );

  function score(source: string[], target: string[]) {
    if (!target.length || !source.length) return 0;
    let got = 0;
    let total = 0;
    for (const t of target) {
      const wt = w(t);
      total += wt;
      let best = 0;
      for (const s of source) best = Math.max(best, tokenMatch(s, t));
      got += best * wt;
    }
    // And how much of the supplier's name is explained: "Quality Hydraulics"
    // is not "J&S Hydraulics" just because "hydraulics" is in both.
    let srcGot = 0;
    let srcTotal = 0;
    for (const s of source) {
      if (STATES.has(s)) continue;
      const wt = w(s);
      srcTotal += wt;
      let best = 0;
      for (const t of target) best = Math.max(best, tokenMatch(s, t));
      srcGot += best * wt;
    }
    const covered = got / total;
    const explained = srcTotal ? srcGot / srcTotal : 1;
    return Math.pow(covered, 0.65) * Math.pow(explained, 0.35);
  }

  return function suggest(sourceName: string): Suggestion {
    const src = tokens(sourceName);
    const best = new Map<string, number>();
    for (const p of prepared) {
      const sc = score(src, p.toks);
      if (sc > (best.get(p.companyId) ?? 0)) best.set(p.companyId, sc);
    }
    const ranked = [...best].sort((a, b) => b[1] - a[1]);
    const [first, second] = ranked;
    if (!first || first[1] < 0.78) return null;
    // Too close to call between two members: let the admin choose.
    if (second && first[1] - second[1] < 0.08) return null;
    return { companyId: first[0], score: Math.round(first[1] * 100) / 100 };
  };
}
