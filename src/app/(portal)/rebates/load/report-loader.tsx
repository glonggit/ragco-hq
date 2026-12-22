"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/browser";
import {
  COLUMN_USE_LABELS,
  columnCount,
  columnKey,
  coverage,
  fitLayout,
  guessColumns,
  guessPart,
  guessThrough,
  readReport,
  text,
  totalsByName,
  type ColumnUse,
  type Grid,
  type Layout,
  type Part,
  type ReportContext,
} from "@/lib/report-reader";
import { readReportFile, REPORT_FILE_TYPES } from "@/lib/report-files";
import { makeMatcher } from "@/lib/name-match";
import { formatMoney, formatMonths, MONTH_NAMES } from "@/lib/rebate-format";
import { prepareReportFile, saveReport } from "../actions";
import { EXITED, NOT_MEMBER } from "./choices";

export type LoaderCompany = { id: string; name: string; aliases: string[] };

type Props = {
  suppliers: { id: string; name: string }[];
  companies: LoaderCompany[];
  savedLayouts: Record<string, Layout>;
  remembered: Record<string, Record<string, string | null>>;
  initialSupplierId: string;
  /** The usual "purchases through" month: the last finished quarter. */
  defaultPeriod: ReportContext;
};

type Choice = { value: string; how: "remembered" | "suggested" | "chosen" | "" };

export function ReportLoader({ suppliers, companies, savedLayouts, remembered, initialSupplierId, defaultPeriod }: Props) {
  const router = useRouter();
  const start = defaultPeriod;
  const [supplierId, setSupplierId] = useState(initialSupplierId);
  const [file, setFile] = useState<File | null>(null);
  const [grids, setGrids] = useState<Grid[] | null>(null);
  const [layout, setLayout] = useState<Layout>({ parts: [] });
  const [ctx, setCtx] = useState<ReportContext>(start);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [saving, startSaving] = useTransition();
  const [stage, setStage] = useState("");

  const supplier = suppliers.find((s) => s.id === supplierId);
  const suggest = useMemo(
    () => makeMatcher(companies.map((c) => ({ companyId: c.id, name: c.name, aliases: c.aliases }))),
    [companies],
  );

  async function load(f: File, sid: string) {
    const supplierName = suppliers.find((s) => s.id === sid)?.name;
    setError(null);
    setReading(true);
    setGrids(null);
    setChoices({});
    try {
      const g = await readReportFile(f, f.name);
      if (!g.some((x) => x.rows.length > 1)) throw new Error("No rows were found in this file.");
      const saved = savedLayouts[sid] ?? null;
      const first = fitLayout(saved, g, start, supplierName);
      const through = guessThrough(g, first, start.year);
      const c = through ? { year: start.year, through } : start;
      setCtx(c);
      setGrids(g);
      setLayout(fitLayout(saved, g, c, supplierName));
    } catch (e) {
      setError(e instanceof Error ? e.message : "This file couldn't be read.");
    } finally {
      setReading(false);
    }
  }

  const result = useMemo(() => (grids ? readReport(grids, layout, ctx) : null), [grids, layout, ctx]);
  const totals = useMemo(() => (result ? totalsByName(result.lines, ctx) : new Map()), [result, ctx]);
  const names = useMemo(() => [...totals.entries()].sort((a, b) => b[1].thisYear - a[1].thisYear), [totals]);
  const range = result ? coverage(result.lines, ctx) : null;

  // A choice for every name: what the admin picked, what's remembered, or a suggestion.
  const resolved = useMemo(() => {
    const memory = remembered[supplierId] ?? {};
    const out: Record<string, Choice> = {};
    for (const [name] of names) {
      if (choices[name]) out[name] = choices[name];
      else if (name in memory) out[name] = { value: memory[name] ?? NOT_MEMBER, how: "remembered" };
      else {
        const s = suggest(name);
        out[name] = s ? { value: s.companyId, how: "suggested" } : { value: "", how: "" };
      }
    }
    return out;
  }, [names, choices, remembered, supplierId, suggest]);
  const open = names.filter(([n]) => !resolved[n]?.value).length;

  const counted = (n: string) => !!resolved[n]?.value && resolved[n].value !== NOT_MEMBER;
  const memberTotal = names.reduce((sum, [n, t]) => (counted(n) && resolved[n].value !== EXITED ? sum + t.thisYear : sum), 0);
  const exitedTotal = names.reduce((sum, [n, t]) => (resolved[n]?.value === EXITED ? sum + t.thisYear : sum), 0);
  const allTotal = names.reduce((sum, [, t]) => sum + t.thisYear, 0);
  const defaultTitle = supplier && range ? `${supplier.name} purchases, ${formatMonths(`${ctx.year}-01-01`, range.end)}` : "";

  function updatePart(i: number, patch: Partial<Part>) {
    setLayout((l) => ({ parts: l.parts.map((p, j) => (j === i ? { ...p, ...patch } : p)) }));
  }
  function setColumn(i: number, key: string, use: ColumnUse) {
    setLayout((l) => ({ parts: l.parts.map((p, j) => (j === i ? { ...p, columns: { ...p.columns, [key]: use } } : p)) }));
  }
  function regrid(i: number, patch: Partial<Part>) {
    // Heading row or name column changed: the columns are different now.
    if (!grids) return;
    const p = { ...layout.parts[i], ...patch };
    const grid = grids.find((g) => g.name === p.sheet);
    if (!grid) return;
    updatePart(i, { ...patch, columns: guessColumns(grid, p.headerRow, p.nameCol, ctx) });
  }

  function save() {
    if (!file || !supplier || !result || !range) return;
    setError(null);
    startSaving(async () => {
      try {
        setStage("Uploading the file…");
        const prepared = await prepareReportFile(supplier.id, file.name, file.size);
        if (!prepared.ok) throw new Error(prepared.error);
        const { error: upErr } = await createClient()
          .storage.from("reports")
          .uploadToSignedUrl(prepared.path, prepared.token, file, { contentType: file.type || undefined });
        if (upErr) throw new Error(upErr.message);
        setStage("Saving the purchases…");
        const saved = await saveReport({
          supplierId: supplier.id,
          title: (title || defaultTitle).slice(0, 200),
          coversStart: range.start,
          coversEnd: range.end,
          fileName: file.name.slice(0, 200),
          filePath: prepared.path,
          layout: layout as unknown as { parts: Record<string, unknown>[] },
          lines: result.lines,
          names: names.map(([n]) => {
            const v = resolved[n].value;
            return { sourceName: n, companyId: v === NOT_MEMBER || v === EXITED ? null : v, exited: v === EXITED };
          }),
        });
        if (!saved.ok) throw new Error(saved.error);
        router.push(`/rebates/reports/${saved.id}`);
      } catch (e) {
        setError(e instanceof Error ? e.message : "The report couldn't be saved.");
        setStage("");
      }
    });
  }

  return (
    <div className="space-y-6">
      {/* 1. Supplier and file */}
      <section className="card space-y-4">
        <h2 className="font-display text-xl font-extrabold">1. Supplier and file</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="label">Supplier</span>
            <select
              className="field"
              value={supplierId}
              onChange={(e) => {
                setSupplierId(e.target.value);
                if (file && e.target.value) void load(file, e.target.value);
              }}
            >
              <option value="">Choose…</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {savedLayouts[s.id] ? " ✓" : ""}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-xs text-muted">✓ = their report layout is saved from last time.</span>
          </label>
          <label className="block">
            <span className="label">Report file</span>
            <input
              type="file"
              accept={`${REPORT_FILE_TYPES},.xls`}
              className="field"
              disabled={!supplierId}
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                setFile(f);
                setTitle("");
                if (f && supplierId) void load(f, supplierId);
              }}
            />
            <span className="mt-1 block text-xs text-muted">{supplierId ? "Excel (.xlsx), CSV or PDF." : "Choose the supplier first."}</span>
          </label>
        </div>
        {reading && <p className="text-sm text-muted">Reading the file…</p>}
        {error && !grids && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
      </section>

      {grids && result && (
        <>
          {/* 2. How it reads */}
          <section className="card space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="font-display text-xl font-extrabold">2. Check how it reads</h2>
                <p className="mt-1 text-sm text-muted">
                  Compare the total with the report&apos;s own total. If it&apos;s off, adjust the settings below; they&apos;re saved for {supplier?.name}&apos;s next report.
                </p>
              </div>
              <div className="flex items-end gap-2">
                <label className="block">
                  <span className="label">Purchases through</span>
                  <select className="field" value={ctx.through} onChange={(e) => setCtx({ ...ctx, through: Number(e.target.value) })}>
                    {MONTH_NAMES.map((m, i) => (
                      <option key={m} value={i + 1}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block w-24">
                  <span className="label">Year</span>
                  <input
                    className="field"
                    type="number"
                    min={2020}
                    max={2100}
                    value={ctx.year}
                    onChange={(e) => {
                      const y = Number(e.target.value);
                      if (y >= 2020 && y <= 2100) setCtx({ ...ctx, year: y });
                    }}
                  />
                </label>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <Stat label={`${ctx.year} purchases read`} value={formatMoney(allTotal)} />
              <Stat label="Customer names" value={String(names.length)} />
              <Stat label="Months" value={range ? formatMonths(range.start, range.end) : "—"} />
            </div>
            {result.problems.map((p) => (
              <p key={p} className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
                {p}
              </p>
            ))}

            {layout.parts.map((part, i) => (
              <PartEditor
                key={i}
                part={part}
                grids={grids}
                ctx={ctx}
                canRemove={layout.parts.length > 1}
                onSheet={(sheet) => {
                  const g = grids.find((x) => x.name === sheet);
                  if (g) setLayout((l) => ({ parts: l.parts.map((p, j) => (j === i ? { ...guessPart(g, ctx), productLine: p.productLine } : p)) }));
                }}
                onChange={(patch) => updatePart(i, patch)}
                onRegrid={(patch) => regrid(i, patch)}
                onColumn={(key, use) => setColumn(i, key, use)}
                onRemove={() => setLayout((l) => ({ parts: l.parts.filter((_, j) => j !== i) }))}
              />
            ))}
            {grids.length > 1 && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  const used = new Set(layout.parts.map((p) => p.sheet));
                  const next = grids.find((g) => !used.has(g.name) && g.rows.length > 1);
                  if (next) setLayout((l) => ({ parts: [...l.parts, guessPart(next, ctx)] }));
                }}
              >
                Also read another sheet
              </button>
            )}
          </section>

          {/* 3. Who's who */}
          <section className="card p-0">
            <div className="flex flex-wrap items-end justify-between gap-3 px-6 pb-4 pt-5">
              <div>
                <h2 className="font-display text-xl font-extrabold">3. Match each name to a member</h2>
                <p className="mt-1 text-sm text-muted">
                  Suggestions are a best guess: check them. Your choices are remembered for {supplier?.name}, so next time only new names need you.
                </p>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} />
                Only names that need a choice ({open})
              </label>
            </div>
            <table className="w-full text-left">
              <thead className="table-head">
                <tr>
                  <th className="px-6 py-3">Name in the report</th>
                  <th className="px-3 py-3 text-right">{ctx.year}</th>
                  <th className="px-6 py-3">Member</th>
                </tr>
              </thead>
              <tbody className="table-body">
                {names
                  .filter(([n]) => !onlyOpen || !resolved[n]?.value)
                  .map(([n, t]) => {
                    const c = resolved[n];
                    return (
                      <tr key={n} className={c?.value ? "" : "bg-amber-50"}>
                        <td className="px-6 py-2 text-sm">{n}</td>
                        <td className="px-3 py-2 text-right text-sm tabular-nums">{formatMoney(t.thisYear)}</td>
                        <td className="px-6 py-2">
                          <div className="flex items-center gap-2">
                            <select
                              className="field py-1.5 text-sm"
                              value={c?.value ?? ""}
                              onChange={(e) => setChoices((x) => ({ ...x, [n]: { value: e.target.value, how: "chosen" } }))}
                            >
                              <option value="">Choose…</option>
                              <option value={EXITED}>EXITED: former member (counts toward group total)</option>
                              <option value={NOT_MEMBER}>Not a member (leave out)</option>
                              {companies.map((co) => (
                                <option key={co.id} value={co.id}>
                                  {co.name}
                                </option>
                              ))}
                            </select>
                            {c?.how === "suggested" && <span className="pill shrink-0 bg-sky text-navy">Suggested</span>}
                            {c?.how === "remembered" && <span className="pill shrink-0 bg-mist text-muted">Remembered</span>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </section>

          {/* 4. Save */}
          <section className="card space-y-4">
            <h2 className="font-display text-xl font-extrabold">4. Save as a draft</h2>
            <p className="text-sm text-muted">
              Members&apos; {ctx.year} purchases: <strong className="text-gray-900">{formatMoney(memberTotal)}</strong>
              {exitedTotal > 0.5 && <>, plus {formatMoney(exitedTotal)} from former members (counted in the group total)</>}
              {allTotal - memberTotal - exitedTotal > 0.5 && <> ({formatMoney(allTotal - memberTotal - exitedTotal)} from non-members or names still to match)</>}. Nothing is visible to members until you publish.
            </p>
            <label className="block max-w-xl">
              <span className="label">Title</span>
              <input className="field" value={title || defaultTitle} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
            </label>
            {error && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
            <div className="flex items-center gap-3">
              <button type="button" className="btn btn-primary" disabled={saving || open > 0 || result.lines.length === 0} onClick={save}>
                {saving ? stage || "Saving…" : "Save as draft"}
              </button>
              {open > 0 && <span className="text-sm text-amber-900">Match the {open} highlighted name{open === 1 ? "" : "s"} first.</span>}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-mist px-4 py-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</div>
      <div className="mt-1 font-display text-2xl font-black tabular-nums">{value}</div>
    </div>
  );
}

function PartEditor({
  part,
  grids,
  ctx,
  canRemove,
  onSheet,
  onChange,
  onRegrid,
  onColumn,
  onRemove,
}: {
  part: Part;
  grids: Grid[];
  ctx: ReportContext;
  canRemove: boolean;
  onSheet: (sheet: string) => void;
  onChange: (patch: Partial<Part>) => void;
  onRegrid: (patch: Partial<Part>) => void;
  onColumn: (key: string, use: ColumnUse) => void;
  onRemove: () => void;
}) {
  const grid = grids.find((g) => g.name === part.sheet);
  if (!grid) return null;
  const n = columnCount(grid);
  const cols = Array.from({ length: n }, (_, c) => c);
  const label = (c: number) => {
    const k = columnKey(grid, part.headerRow, c);
    return k.startsWith("#") ? `Column ${c + 1}` : k;
  };
  const sample = (c: number) => {
    for (const row of grid.rows.slice(part.headerRow, part.headerRow + 60)) {
      const v = row[c];
      if (typeof v === "number") return v.toLocaleString("en-US", { maximumFractionDigits: 2 });
      const t = text(v);
      if (t) return t.length > 40 ? `${t.slice(0, 40)}…` : t;
    }
    return "";
  };
  void ctx;

  return (
    <div className="space-y-4 rounded-xl border border-line p-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {grids.length > 1 && (
          <label className="block">
            <span className="label">Sheet</span>
            <select className="field" value={part.sheet} onChange={(e) => onSheet(e.target.value)}>
              {grids.map((g) => (
                <option key={g.name} value={g.name}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="block">
          <span className="label">Column headings are on row</span>
          <input
            className="field"
            type="number"
            min={0}
            max={Math.min(grid.rows.length, 500)}
            value={part.headerRow}
            onChange={(e) => onRegrid({ headerRow: Math.max(0, Math.min(Number(e.target.value) || 0, grid.rows.length)) })}
          />
        </label>
        <label className="block">
          <span className="label">Customer name column</span>
          <select className="field" value={part.nameCol} onChange={(e) => onRegrid({ nameCol: Number(e.target.value) })}>
            {cols.map((c) => (
              <option key={c} value={c}>
                {label(c)}
                {sample(c) ? ` (e.g. ${sample(c)})` : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label">Product line (optional)</span>
          <input
            className="field"
            value={part.productLine ?? ""}
            placeholder="e.g. Hose"
            maxLength={100}
            onChange={(e) => onChange({ productLine: e.target.value || null })}
          />
        </label>
      </div>

      <div>
        <div className="label">What each column holds</div>
        <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {cols
            .filter((c) => c !== part.nameCol)
            .map((c) => {
              const key = columnKey(grid, part.headerRow, c);
              const use = part.columns[key] ?? "skip";
              return (
                <label key={c} className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm ${use === "skip" ? "bg-mist/60" : "bg-sky/40"}`}>
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{label(c)}</span>
                    <span className="block truncate text-xs text-muted">{sample(c) || "empty"}</span>
                  </span>
                  <select className="field w-44 shrink-0 py-1 text-sm" value={use} onChange={(e) => onColumn(key, e.target.value as ColumnUse)}>
                    {COLUMN_USE_LABELS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
              );
            })}
        </div>
      </div>

      <details className="text-sm">
        <summary className="cursor-pointer font-semibold text-ragco-blue">More settings for unusual reports</summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="label">Only count rows where this column…</span>
            <select
              className="field"
              value={part.filter ? part.filter.col : -1}
              onChange={(e) => {
                const col = Number(e.target.value);
                onChange({ filter: col < 0 ? null : { col, text: part.filter?.text ?? "" } });
              }}
            >
              <option value={-1}>(count every row)</option>
              {cols.map((c) => (
                <option key={c} value={c}>
                  {label(c)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label">…contains</span>
            <input
              className="field"
              value={part.filter?.text ?? ""}
              disabled={!part.filter}
              placeholder="e.g. RAGCO"
              maxLength={100}
              onChange={(e) => part.filter && onChange({ filter: { ...part.filter, text: e.target.value } })}
            />
          </label>
          <label className="block">
            <span className="label">Product line comes from a column</span>
            <select
              className="field"
              value={part.productLineCol ?? -1}
              onChange={(e) => onChange({ productLineCol: Number(e.target.value) < 0 ? null : Number(e.target.value) })}
            >
              <option value={-1}>(no)</option>
              {cols.map((c) => (
                <option key={c} value={c}>
                  {label(c)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label">Rows under each customer that split it by product line</span>
            <input
              className="field"
              value={(part.subRows ?? []).join(", ")}
              placeholder="e.g. FLAT, HYDRAUL, IND"
              maxLength={300}
              onChange={(e) => onChange({ subRows: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })}
            />
          </label>
          <label className="flex items-center gap-2 sm:col-span-2">
            <input type="checkbox" checked={!!part.nameFromHeading} onChange={(e) => onChange({ nameFromHeading: e.target.checked })} />
            Customer names are in a heading row above their figures (count only the rows chosen above, named by the heading)
          </label>
        </div>
      </details>

      {canRemove && (
        <button type="button" className="text-sm font-semibold text-red-700" onClick={onRemove}>
          Don&apos;t read this sheet
        </button>
      )}
    </div>
  );
}
