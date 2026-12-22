import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHero } from "@/components/page-hero";
import { requireViewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/files";
import { fetchAll } from "@/lib/fetch-all";
import { formatMoney, formatMonths } from "@/lib/rebate-format";
import { ReportControls } from "./report-controls";

export const metadata: Metadata = { title: "Supplier report" };

type Purchase = {
  company_id: string | null;
  product_line: string | null;
  period_start: string;
  period_end: string;
  amount: number;
  reported_rebate: number | null;
  source_name: string | null;
  companies: { name: string } | null;
};

export default async function ReportPage({ params }: PageProps<"/rebates/reports/[id]">) {
  await requireViewer(["group_admin"]);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const { data: report } = await supabase
    .from("supplier_reports")
    .select("id, title, covers_start, covers_end, status, file_name, file_path, created_at, published_at, deleted_at, suppliers(id, name)")
    .eq("id", id)
    .maybeSingle();
  if (!report || report.deleted_at) notFound();
  const purchases = (await fetchAll((from, to) =>
    supabase
      .from("purchases")
      .select("id, company_id, product_line, period_start, period_end, amount, reported_rebate, source_name, companies(name)")
      .eq("report_id", id)
      .order("id")
      .range(from, to),
  )) as unknown as Purchase[];
  const supplier = report.suppliers as unknown as { id: string; name: string } | null;

  const year = report.covers_end.slice(0, 4);
  const byCompany = new Map<string, { name: string; exited: boolean; thisYear: number; lastYear: number; rebate: number; lines: Set<string>; names: Set<string> }>();
  const months = new Map<string, number>();
  let hasRebate = false;
  let hasLastYear = false;
  for (const p of purchases) {
    // Former members are listed by the name the report uses.
    const key = p.company_id ?? `exited:${p.source_name ?? ""}`;
    const label = p.company_id ? (p.companies?.name ?? "—") : `EXITED: ${p.source_name ?? "former member"}`;
    const row = byCompany.get(key) ?? { name: label, exited: !p.company_id, thisYear: 0, lastYear: 0, rebate: 0, lines: new Set(), names: new Set() };
    const amount = Number(p.amount);
    if (p.period_start.startsWith(year)) {
      row.thisYear += amount;
      const key = `${p.period_start}|${p.period_end}`;
      months.set(key, (months.get(key) ?? 0) + amount);
    } else {
      row.lastYear += amount;
      hasLastYear = true;
    }
    if (p.reported_rebate !== null) {
      row.rebate += Number(p.reported_rebate);
      hasRebate = true;
    }
    if (p.product_line) row.lines.add(p.product_line);
    if (p.source_name) row.names.add(p.source_name);
    byCompany.set(key, row);
  }
  const rows = [...byCompany.values()].sort((a, b) => Number(a.exited) - Number(b.exited) || b.thisYear - a.thisYear);
  const current = rows.filter((r) => !r.exited);
  const total = rows.reduce((s, r) => s + r.thisYear, 0);
  const lastTotal = rows.reduce((s, r) => s + r.lastYear, 0);
  const periods = [...months.entries()].sort(([a], [b]) => a.localeCompare(b));

  return (
    <>
      <PageHero eyebrow={`Rebates · ${supplier?.name ?? ""}`} title={report.title}>
        {formatMonths(report.covers_start, report.covers_end)} · loaded {formatDate(report.created_at)}
        {report.status === "published" && report.published_at ? ` · published ${formatDate(report.published_at)}` : ""}
      </PageHero>
      <Link href="/rebates" className="text-sm">
        ← All reports
      </Link>

      <ReportControls
        reportId={report.id}
        published={report.status === "published"}
        hasFile={!!report.file_path}
        fileName={report.file_name}
        reloadHref={supplier ? `/rebates/load?supplier=${supplier.id}` : "/rebates/load"}
      />

      <section className="grid gap-3 sm:grid-cols-3">
        <div className="card">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted">Group {year} purchases</div>
          <div className="mt-1 font-display text-3xl font-black tabular-nums">{formatMoney(total)}</div>
        </div>
        <div className="card">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted">Members</div>
          <div className="mt-1 font-display text-3xl font-black tabular-nums">{current.length}</div>
          {rows.length > current.length && <div className="text-xs text-muted">+ {rows.length - current.length} former</div>}
        </div>
        <div className="card">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted">{hasLastYear ? `Last year (same report)` : "By period"}</div>
          <div className="mt-1 text-sm">
            {hasLastYear ? (
              <span className="font-display text-3xl font-black tabular-nums">{formatMoney(lastTotal)}</span>
            ) : (
              periods.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3 tabular-nums">
                  <span>{formatMonths(k.slice(0, 10), k.slice(11))}</span>
                  <span>{formatMoney(v)}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      <section className="card p-0">
        <div className="px-6 pb-4 pt-5">
          <h2 className="font-display text-xl font-extrabold">Purchases by member</h2>
          <p className="mt-1 text-sm text-muted">Each member sees only their own row, after you publish. Former members count toward the group total and appear to no one.</p>
        </div>
        <table className="w-full text-left">
          <thead className="table-head">
            <tr>
              <th className="px-6 py-3">Member</th>
              <th className="px-3 py-3">As the report names them</th>
              <th className="px-3 py-3 text-right">{year}</th>
              {hasLastYear && <th className="px-3 py-3 text-right">{Number(year) - 1}</th>}
              {hasRebate && <th className="px-6 py-3 text-right">Rebate they state</th>}
            </tr>
          </thead>
          <tbody className="table-body">
            {rows.map((r) => (
              <tr key={r.name} className={r.exited ? "text-muted" : ""}>
                <td className="px-6 py-2 font-semibold">
                  {r.name}
                  {r.lines.size > 0 && <div className="text-xs font-normal text-muted">{[...r.lines].join(", ")}</div>}
                </td>
                <td className="px-3 py-2 text-xs text-muted">{[...r.names].slice(0, 4).join(" · ")}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatMoney(r.thisYear)}</td>
                {hasLastYear && <td className="px-3 py-2 text-right tabular-nums">{formatMoney(r.lastYear)}</td>}
                {hasRebate && <td className="px-6 py-2 text-right tabular-nums">{formatMoney(r.rebate, true)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
