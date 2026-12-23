/**
 * Reads a supplier's purchase report (already turned into grids of cells) into
 * purchase lines: who bought, how much, for which months, and in which product
 * line. Each supplier's way of reading is a Layout, saved after the first
 * report so the next one reads the same way.
 *
 * Pure functions only, so they run in the browser and in tests.
 */

export type Cell = string | number | null;
export type Grid = { name: string; rows: Cell[][] };

/** What a column holds. Months and quarters are in the report's year. */
export type ColumnUse =
  | "skip"
  | "ytd" // this year, January through the report's last month
  | "pytd" // last year, January through the same month
  | "py" // all of last year
  | "rebate" // a rebate the supplier states (this year)
  | `m${number}`
  | `q${number}`;

export type Part = {
  sheet: string;
  /** 1-based row number of the column headings (0: none). */
  headerRow: number;
  /** 0-based column with the customer's name. */
  nameCol: number;
  /** The name sits in a heading row above the numbers (e.g. Klinger). */
  nameFromHeading?: boolean;
  /** Only rows whose cell in this column contains this text. */
  filter?: { col: number; text: string } | null;
  /** Product line for everything on this sheet (e.g. "Belts"). */
  productLine?: string | null;
  /** Or a column that names the product line. */
  productLineCol?: number | null;
  /** Rows with these names are product-line splits of the customer above (e.g. Texcel). */
  subRows?: string[];
  /** How to use each column, by its heading (or "#<index>" when it has none). */
  columns: Record<string, ColumnUse>;
};

export type Layout = { parts: Part[] };

export type ReportContext = { year: number; through: number /* 1..12 */ };

export type Line = {
  sourceName: string;
  productLine: string | null;
  periodStart: string; // YYYY-MM-DD
  periodEnd: string;
  amount: number;
  reportedRebate: number | null;
};

// ---------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------

export function text(c: Cell | undefined): string {
  if (c === null || c === undefined) return "";
  return String(c).replace(/\s+/g, " ").trim();
}

/** A cell as a dollar amount, or null. Handles "$1,234.50", "(12.00)", "-30.24". */
export function money(c: Cell | undefined): number | null {
  if (typeof c === "number") return Number.isFinite(c) ? c : null;
  const s = text(c);
  if (!s) return null;
  const t = s.replace(/\$\s*-/, "-$");
  const m = /^(\(?)-?\s*\$?\s*(-?[\d,]*\.?\d+)\s*(\)?)$/.exec(t);
  if (!m) return null;
  const n = Number(m[2].replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  const negative = (m[1] === "(" && m[3] === ")") || /^-|-\$/.test(t) || m[2].startsWith("-");
  return negative ? -Math.abs(n) : n;
}

export function columnKey(grid: Grid, headerRow: number, col: number): string {
  const row = headerRow > 0 ? (grid.rows[headerRow - 1] ?? []) : [];
  const h = text(row[col]);
  if (!h) return `#${col + 1}`;
  // The same heading twice ("Name", "Name"): number the later ones.
  let seen = 0;
  for (let c = 0; c < col; c++) if (text(row[c]) === h) seen++;
  return seen ? `${h} (${seen + 1})` : h;
}

export function columnCount(grid: Grid): number {
  return grid.rows.reduce((n, r) => Math.max(n, r.length), 0);
}

// ---------------------------------------------------------------------------
// Periods
// ---------------------------------------------------------------------------

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_RE = /(?:^|[^a-z])(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?![a-z])/i;

function pad(n: number) {
  return String(n).padStart(2, "0");
}
function lastDay(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
export function monthRange(year: number, from: number, to: number) {
  return { start: `${year}-${pad(from)}-01`, end: `${year}-${pad(to)}-${pad(lastDay(year, to))}` };
}

/** The dates a column covers, or null for "skip"/"rebate" handled by the caller. */
export function periodFor(use: ColumnUse, ctx: ReportContext) {
  const { year, through } = ctx;
  if (use === "ytd" || use === "rebate") return monthRange(year, 1, through);
  if (use === "pytd") return monthRange(year - 1, 1, through);
  if (use === "py") return monthRange(year - 1, 1, 12);
  if (use.startsWith("m")) {
    const m = Number(use.slice(1));
    return m >= 1 && m <= 12 ? monthRange(year, m, m) : null;
  }
  if (use.startsWith("q")) {
    const q = Number(use.slice(1));
    return q >= 1 && q <= 4 ? monthRange(year, q * 3 - 2, q * 3) : null;
  }
  return null;
}

/** The years a header mentions ("2025", "Sep-25", "FY 2026"). */
function yearsIn(h: string): number[] {
  const out: number[] = [];
  for (const m of h.matchAll(/(?<!\d)(20\d\d)(?!\d)/g)) out.push(Number(m[1]));
  const short = /(?:[a-z]{3}[-' ]|'|q[1-4][-' ])(\d\d)(?!\d)/i.exec(h);
  if (short && out.length === 0) out.push(2000 + Number(short[1]));
  return out;
}

/** A first guess at what a column holds, from its heading. */
export function guessUse(header: string, ctx: ReportContext): ColumnUse {
  const h = header.toLowerCase();
  if (!h || h.startsWith("#")) return "skip";
  if (/%|growth|diff|\bvs\b|trend|var|change|pace|proj|avg|average|qty|quantity|count|units|price|cost|margin|commission/.test(h)) return "skip";
  if (/rebate/.test(h) && !/sales|purchas/.test(h)) return "rebate";
  const years = yearsIn(h);
  const prior = years.some((y) => y === ctx.year - 1) || /\bpytd\b|prior|last year|\bpy\b|\bpyr\b|\bly\b/.test(h);
  const otherYear = years.some((y) => y !== ctx.year && y !== ctx.year - 1);
  if (otherYear) return "skip";
  if (/\bpytd\b/.test(h)) return "pytd";
  if (/\bpyr\b/.test(h)) return "py";
  const month = MONTH_RE.exec(h);
  const quarter = /(?:^|[^a-z0-9])q([1-4])(?![0-9])/i.exec(h);
  // Ranges like "Jan - Sep 26" are the whole period.
  const range = /(jan|january)\w*\s*(-|–|to|thru|through)\s*[a-z]{3}/i.test(h);
  const upTo = new RegExp(`(thru|through|to date|ytd)\\s*${MONTH_RE.source.replace("(?:^|[^a-z])", "")}`, "i").test(h);
  if (range || upTo) return prior ? "pytd" : "ytd";
  if (prior) {
    if (month || quarter) return "skip";
    return /ytd|to date|thru|through/.test(h) ? "pytd" : "py";
  }
  if (month) {
    const m = MONTHS.indexOf(month[1].slice(0, 3).toLowerCase()) + 1;
    return `m${m}` as ColumnUse;
  }
  if (quarter) {
    const q = Number(quarter[1]);
    return `q${q}` as ColumnUse;
  }
  if (/total|ytd|to date|sales|amount|purchases|\$|thru|through|year|net|invoiced/.test(h) || years.length > 0) return "ytd";
  return "skip";
}

/**
 * Guesses for every column. Where months or quarters are present, totals are
 * skipped so nothing is counted twice; quarters are skipped when months are
 * there too.
 */
export function guessColumns(grid: Grid, headerRow: number, nameCol: number, ctx: ReportContext) {
  const n = columnCount(grid);
  const uses: Record<string, ColumnUse> = {};
  const numeric = numericColumns(grid, headerRow);
  for (let c = 0; c < n; c++) {
    if (c === nameCol) continue;
    const key = columnKey(grid, headerRow, c);
    uses[key] = numeric.has(c) ? guessUse(key, ctx) : "skip";
  }
  const vals = Object.values(uses);
  const hasMonths = vals.some((u) => /^m\d+$/.test(u));
  const hasQuarters = vals.some((u) => /^q\d$/.test(u));
  for (const k of Object.keys(uses)) {
    if ((hasMonths || hasQuarters) && uses[k] === "ytd") uses[k] = "skip";
    if (hasMonths && /^q\d$/.test(uses[k])) uses[k] = "skip";
  }
  // One unnamed numeric column on its own is the total.
  if (!Object.values(uses).some((u) => u !== "skip" && u !== "rebate") && numeric.size === 1) {
    const only = [...numeric][0];
    const key = columnKey(grid, headerRow, only);
    if (only !== nameCol && key.startsWith("#")) uses[key] = "ytd";
  }
  return uses;
}

function numericColumns(grid: Grid, headerRow: number) {
  const counts = new Map<number, number>();
  for (const row of grid.rows.slice(headerRow)) {
    row.forEach((c, i) => {
      if (money(c) !== null && !(typeof c === "string" && /^\d{5,}$/.test(c.trim()))) counts.set(i, (counts.get(i) ?? 0) + 1);
    });
  }
  const out = new Set<number>();
  for (const [i, k] of counts) if (k >= 2) out.add(i);
  return out;
}

// ---------------------------------------------------------------------------
// Guessing a layout
// ---------------------------------------------------------------------------

const HEADER_WORDS = /customer|name|location|account|cust|member|ship|sold|bill|jan|feb|mar|q[1-4]|total|ytd|sales|amount|item|month/i;

export function guessHeaderRow(grid: Grid): number {
  const limit = Math.min(grid.rows.length, 40);
  let best = 0;
  let bestScore = 0;
  for (let r = 0; r < limit; r++) {
    const row = grid.rows[r] ?? [];
    const texts = [...new Set(row.filter((c) => text(c) && money(c) === null).map((c) => text(c).toLowerCase()))];
    const hits = texts.filter((t) => HEADER_WORDS.test(t)).length;
    if (texts.length < 2 || hits < 1) continue;
    // A heading sits just above rows of numbers.
    const below = grid.rows.slice(r + 1, r + 4).filter((x) => x.some((c) => money(c) !== null)).length;
    if (below === 0) continue;
    // Prefer the heading over the longest run of rows with numbers.
    let run = 0;
    for (const x of grid.rows.slice(r + 1, r + 300)) {
      if (x.some((c) => money(c) !== null)) run++;
      else if (x.some((c) => text(c))) break;
    }
    const score = hits * 2 + texts.length + Math.min(run, 60) / 5;
    if (score > bestScore) {
      bestScore = score;
      best = r + 1;
    }
  }
  return best;
}

export function guessNameCol(grid: Grid, headerRow: number): number {
  const n = columnCount(grid);
  const header = grid.rows[headerRow - 1] ?? [];
  let best = 0;
  let bestScore = -1;
  for (let c = 0; c < n; c++) {
    let score = 0;
    for (const row of grid.rows.slice(headerRow, headerRow + 200)) {
      const t = text(row[c]);
      if (t && money(row[c]) === null && /[a-z]{3}/i.test(t) && t.split(" ").length >= 2) score += 1;
    }
    const h = text(header[c]).toLowerCase();
    if (/name|customer|location|member|account|sold|bill/.test(h)) score *= 1.5;
    if (/city|state|address|manager|contact|description|item|product|district|agent|rep/.test(h)) score *= 0.2;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

export function guessPart(grid: Grid, ctx: ReportContext): Part {
  const sectioned = guessSectioned(grid, ctx);
  if (sectioned) return sectioned;
  const headerRow = guessHeaderRow(grid);
  const nameCol = guessNameCol(grid, headerRow);
  const part: Part = { sheet: grid.name, headerRow, nameCol, columns: guessColumns(grid, headerRow, nameCol, ctx) };
  // Subtotal layouts (customer, then "Total" in the next column, then the
  // breakdown, e.g. Garlock): count only each customer's total row.
  const next = nameCol + 1;
  const totals = grid.rows.slice(headerRow).filter((r) => /^total$/i.test(text(r[next]))).length;
  if (totals >= 3) part.filter = { col: next, text: "total" };
  const subRows = guessSubRows(grid, part);
  if (subRows.length) part.subRows = subRows;
  return part;
}

/**
 * Rows that split the customer above them by product line (Texcel: a
 * customer row, then FLAT, HYDRAUL, IND). Found as labels that repeat down the
 * name column where, for most customers, the rows beneath add up to the
 * customer's own row.
 */
export function guessSubRows(grid: Grid, part: Part): string[] {
  const rows = grid.rows.slice(part.headerRow);
  const counts = new Map<string, number>();
  for (const r of rows) {
    const n = text(r[part.nameCol]);
    if (n && !TOTAL_NAME.test(n)) counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  const repeated = new Set([...counts].filter(([, c]) => c >= 2).map(([n]) => n));
  if (repeated.size === 0 || repeated.size > 12) return [];
  const cols = Object.entries(part.columns)
    .filter(([, u]) => u !== "skip" && u !== "rebate")
    .map(([k]) => k);
  const colIdx = Array.from({ length: columnCount(grid) }, (_, c) => c).filter((c) => cols.includes(columnKey(grid, part.headerRow, c)));
  if (colIdx.length === 0) return [];
  const sum = (r: Cell[]) => colIdx.reduce((s, c) => s + (money(r[c]) ?? 0), 0);

  let parents = 0;
  let matching = 0;
  for (let i = 0; i < rows.length; i++) {
    const name = text(rows[i][part.nameCol]);
    if (!name || repeated.has(name) || TOTAL_NAME.test(name)) continue;
    let j = i + 1;
    let children = 0;
    while (j < rows.length && repeated.has(text(rows[j][part.nameCol]))) children += sum(rows[j++]);
    if (j === i + 1) continue;
    parents++;
    const own = sum(rows[i]);
    if (Math.abs(own - children) <= Math.max(1, Math.abs(own) * 0.01)) matching++;
  }
  return parents >= 3 && matching / parents >= 0.8 ? [...repeated] : [];
}

/**
 * Reports that list each customer's items under a heading and end with a
 * "Customer Total" row (e.g. Klinger): read only those total rows, named by the
 * heading above.
 */
function guessSectioned(grid: Grid, ctx: ReportContext): Part | null {
  const hits = new Map<number, number>();
  for (const row of grid.rows) row.forEach((c, i) => {
    if (/^(customer|account|cust\.?) total:?$/i.test(text(c))) hits.set(i, (hits.get(i) ?? 0) + 1);
  });
  const found = [...hits].sort((a, b) => b[1] - a[1])[0];
  if (!found || found[1] < 3) return null;
  const nameCol = found[0];
  const headerRow = guessHeaderRow(grid);
  // The amount is the right-most number on the total rows.
  let amountCol = -1;
  for (const row of grid.rows) {
    if (!/total/i.test(text(row[nameCol]))) continue;
    row.forEach((c, i) => {
      if (i !== nameCol && money(c) !== null) amountCol = Math.max(amountCol, i);
    });
  }
  if (amountCol < 0) return null;
  const columns: Record<string, ColumnUse> = {};
  for (let c = 0; c < columnCount(grid); c++) if (c !== nameCol) columns[columnKey(grid, headerRow, c)] = c === amountCol ? "ytd" : "skip";
  void ctx;
  return { sheet: grid.name, headerRow, nameCol, nameFromHeading: true, filter: { col: nameCol, text: "total" }, columns };
}

/**
 * The saved layout fitted to a new file: same sheets (by name), same columns
 * (by heading). Headings it hasn't seen (a new month) are guessed.
 */
export function fitLayout(saved: Layout | null, grids: Grid[], ctx: ReportContext, supplierName?: string): Layout {
  if (!saved || saved.parts.length === 0) {
    // Start from the first sheet that reads a few customers (summary or
    // cover sheets often come first).
    const readsCustomers = (g: Grid) =>
      g.rows.length > 1 && totalsByName(readReport([g], { parts: [guessPart(g, ctx)] }, ctx).lines, ctx).size >= 3;
    // A file with several suppliers' sheets ("Texcel YTD", "SHF YTD"): the
    // chosen supplier's sheet first.
    const word = (supplierName ?? "").toLowerCase().split(/[^a-z0-9]+/).find((w) => w.length >= 3) ?? "";
    const named = word ? grids.filter((g) => g.name.toLowerCase().includes(word)) : [];
    const first =
      named.find((g) => /ytd|summary|total|customer|member|sales/i.test(g.name) && readsCustomers(g)) ??
      named.find(readsCustomers) ??
      named.find((g) => g.rows.length > 1) ??
      grids.find(readsCustomers) ??
      grids.find((g) => g.rows.length > 1) ??
      grids[0];
    if (!first) return { parts: [] };
    // Sheets named alike but for the period ("Q1 '26 Sales", "Q2 '26 Sales") are read together.
    const shape = (n: string) => n.toLowerCase().replace(/[0-9']+|\bq\b/g, "").replace(/\s+/g, " ").trim();
    const alike = grids.filter((g) => g === first || (shape(g.name) === shape(first.name) && g.rows.length > 1));
    return { parts: alike.map((g) => guessPart(g, ctx)) };
  }
  const parts: Part[] = [];
  for (const p of saved.parts) {
    const grid = grids.find((g) => g.name === p.sheet) ?? (saved.parts.length === 1 ? grids[0] : undefined);
    if (!grid) continue;
    const guessed = guessColumns(grid, p.headerRow, p.nameCol, ctx);
    const columns: Record<string, ColumnUse> = {};
    for (const key of Object.keys(guessed)) columns[key] = key in p.columns ? p.columns[key] : guessed[key];
    parts.push({ ...p, sheet: grid.name, columns });
  }
  return { parts: parts.length ? parts : fitLayout(null, grids, ctx, supplierName).parts };
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

const TABLE_END = /^(grand |report )?totals?\b|^all$/i;
const TOTAL_NAME = /(^|\b)(grand )?totals?\b|^sum\b|^subtotal|report total|customer total/i;

export type ReadResult = { lines: Line[]; skippedRows: number; problems: string[] };

export function readReport(grids: Grid[], layout: Layout, ctx: ReportContext): ReadResult {
  const lines: Line[] = [];
  const problems: string[] = [];
  let skippedRows = 0;

  // Months after the report's last month are left out (empty future columns,
  // or figures the admin wants to wait on).
  const limit = monthRange(ctx.year, 1, ctx.through).end;

  for (const part of layout.parts) {
    const grid = grids.find((g) => g.name === part.sheet);
    if (!grid) {
      problems.push(`The sheet "${part.sheet}" isn't in this file.`);
      continue;
    }
    const n = columnCount(grid);
    const used: { col: number; use: ColumnUse }[] = [];
    for (let c = 0; c < n; c++) {
      const use = part.columns[columnKey(grid, part.headerRow, c)];
      if (use && use !== "skip" && c !== part.nameCol) used.push({ col: c, use });
    }
    if (used.length === 0) problems.push(`No columns are chosen to count on "${part.sheet}".`);
    const subRows = new Set((part.subRows ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean));
    let heading = "";
    let parent = "";
    let read = 0;

    for (const row of grid.rows.slice(part.headerRow)) {
      const rawName = text(row[part.nameCol]);
      const amounts = used.map((u) => ({ ...u, value: money(row[u.col]) }));
      const hasNumbers = amounts.some((a) => a.value !== null);

      if (part.nameFromHeading && rawName && !hasNumbers) heading = rawName;
      if (!hasNumbers) continue;
      // The table's own total ends it; anything below is a different table.
      // ("TOTAL PURCHASES", "Grand Total"). Below it come separate figures,
      // like a group-wide import subtotal, that belong to no member.
      if (!part.nameFromHeading && !part.filter && read > 0 && TABLE_END.test(rawName)) break;

      if (part.filter && part.filter.text) {
        const v = text(row[part.filter.col]).toLowerCase();
        if (!v.includes(part.filter.text.toLowerCase())) {
          skippedRows++;
          continue;
        }
      }

      let name = rawName.replace(/\s*\d+ associated cust(omer)? ids?$/i, "");
      let productLine = part.productLineCol != null ? text(row[part.productLineCol]) || null : (part.productLine ?? null);
      if (subRows.size) {
        if (subRows.has(rawName.toLowerCase())) {
          if (!parent) continue;
          name = parent;
          productLine = rawName;
        } else {
          // A customer row: its numbers are the sum of the rows below it.
          parent = rawName;
          continue;
        }
      }
      if (part.nameFromHeading && (TOTAL_NAME.test(rawName) || !rawName || part.filter)) name = heading;
      if (!name || (!part.nameFromHeading && TOTAL_NAME.test(name)) || (productLine && TOTAL_NAME.test(productLine) && part.productLineCol != null && !part.filter)) {
        skippedRows++;
        continue;
      }

      read++;
      for (const a of amounts) {
        if (a.value === null || a.value === 0) continue;
        const period = periodFor(a.use, ctx);
        if (!period) continue;
        if (period.start > limit) continue;
        if (period.end > limit) period.end = limit;
        if (a.use === "rebate") {
          lines.push({ sourceName: name, productLine, periodStart: period.start, periodEnd: period.end, amount: 0, reportedRebate: round(a.value) });
        } else {
          lines.push({ sourceName: name, productLine, periodStart: period.start, periodEnd: period.end, amount: round(a.value), reportedRebate: null });
        }
      }
    }
  }
  return { lines: mergeLines(lines), skippedRows, problems };
}

function round(n: number) {
  return Math.round(n * 100) / 100;
}

/** One line per name, product line and period. */
export function mergeLines(lines: Line[]): Line[] {
  const map = new Map<string, Line>();
  for (const l of lines) {
    const k = [l.sourceName, l.productLine ?? "", l.periodStart, l.periodEnd].join("\u0000");
    const prev = map.get(k);
    if (!prev) map.set(k, { ...l });
    else {
      prev.amount = round(prev.amount + l.amount);
      if (l.reportedRebate !== null) prev.reportedRebate = round((prev.reportedRebate ?? 0) + l.reportedRebate);
    }
  }
  return [...map.values()];
}

/** This year's purchases (not last year's) per name, for the review screen. */
export function totalsByName(lines: Line[], ctx: ReportContext) {
  const out = new Map<string, { thisYear: number; lastYear: number; rebate: number }>();
  for (const l of lines) {
    const t = out.get(l.sourceName) ?? { thisYear: 0, lastYear: 0, rebate: 0 };
    if (l.periodStart.startsWith(String(ctx.year))) t.thisYear = round(t.thisYear + l.amount);
    else t.lastYear = round(t.lastYear + l.amount);
    t.rebate = round(t.rebate + (l.reportedRebate ?? 0));
    out.set(l.sourceName, t);
  }
  return out;
}

/** The months a report covers, from its earliest to latest line. */
export function coverage(lines: Line[], ctx: ReportContext) {
  if (lines.length === 0) return monthRange(ctx.year, 1, ctx.through);
  const start = lines.reduce((a, l) => (l.periodStart < a ? l.periodStart : a), lines[0].periodStart);
  const end = lines.reduce((a, l) => (l.periodEnd > a ? l.periodEnd : a), lines[0].periodEnd);
  return { start, end };
}

export const COLUMN_USE_LABELS: { value: ColumnUse; label: string }[] = [
  { value: "skip", label: "Don't count" },
  { value: "ytd", label: "This year to date" },
  ...MONTHS.map((m, i) => ({ value: `m${i + 1}` as ColumnUse, label: m[0].toUpperCase() + m.slice(1) })),
  { value: "q1", label: "Q1" },
  { value: "q2", label: "Q2" },
  { value: "q3", label: "Q3" },
  { value: "q4", label: "Q4" },
  { value: "pytd", label: "Last year, same months" },
  { value: "py", label: "All of last year" },
  { value: "rebate", label: "Rebate they state" },
];

/**
 * The last month with figures in a report that names its months or quarters
 * (null when it only has totals: then the admin says).
 */
export function guessThrough(grids: Grid[], layout: Layout, year: number): number | null {
  const wide: Layout = {
    parts: layout.parts.map((p) => {
      const grid = grids.find((g) => g.name === p.sheet);
      return grid ? { ...p, columns: { ...guessColumns(grid, p.headerRow, p.nameCol, { year, through: 12 }), ...onlyKept(p.columns) } } : p;
    }),
  };
  const { lines } = readReport(grids, wide, { year, through: 12 });
  let last = 0;
  for (const l of lines) {
    if (!l.periodStart.startsWith(String(year)) || l.amount === 0) continue;
    const startMonth = Number(l.periodStart.slice(5, 7));
    const endMonth = Number(l.periodEnd.slice(5, 7));
    if (startMonth === 1 && endMonth === 12) continue; // a year-to-date column says nothing
    last = Math.max(last, endMonth);
  }
  return last || null;
}

/** Choices the admin made that aren't about months (kept when re-guessing). */
function onlyKept(columns: Record<string, ColumnUse>) {
  const out: Record<string, ColumnUse> = {};
  for (const [k, v] of Object.entries(columns)) if (v === "rebate" || v === "py" || v === "pytd") out[k] = v;
  return out;
}

/** The last completed quarter before a date: the usual "purchases through" month. */
export function lastQuarterEnd(today: Date) {
  const m = today.getMonth() + 1; // 1..12
  const q = Math.floor((m - 1) / 3); // completed quarters this year
  return q === 0 ? { year: today.getFullYear() - 1, through: 12 } : { year: today.getFullYear(), through: q * 3 };
}
