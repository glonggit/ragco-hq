import type { Metadata } from "next";
import Link from "next/link";
import { PageHero } from "@/components/page-hero";
import { requireViewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/files";
import { fetchAll } from "@/lib/fetch-all";
import { formatMoney, formatMonths } from "@/lib/rebate-format";

export const metadata: Metadata = { title: "Rebates" };

type ReportRow = {
  id: string;
  title: string;
  covers_start: string;
  covers_end: string;
  status: "draft" | "published";
  created_at: string;
  published_at: string | null;
  suppliers: { id: string; name: string } | null;
};

export default async function RebatesPage() {
  await requireViewer(["group_admin"]);
  const supabase = await createClient();
  const [{ data: reports }, { data: suppliers }, totals] = await Promise.all([
    supabase
      .from("supplier_reports")
      .select("id, title, covers_start, covers_end, status, created_at, published_at, suppliers(id, name)")
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(500),
    supabase.from("suppliers").select("id, name").order("name"),
    fetchAll((from, to) =>
      supabase
        .from("purchases")
        .select("id, report_id, amount, period_start, supplier_reports!inner(covers_end, deleted_at)")
        .is("supplier_reports.deleted_at", null)
        .order("id")
        .range(from, to),
    ),
  ]);
  const rows = (reports ?? []) as unknown as ReportRow[];

  // This year's purchases in each report (prior-year columns aside).
  const totalByReport = new Map<string, number>();
  for (const p of totals as unknown as { report_id: string; amount: number; period_start: string; supplier_reports: { covers_end: string } }[]) {
    if (p.period_start.slice(0, 4) !== p.supplier_reports.covers_end.slice(0, 4)) continue;
    totalByReport.set(p.report_id, (totalByReport.get(p.report_id) ?? 0) + Number(p.amount));
  }

  const latest = new Map<string, ReportRow>();
  for (const r of rows) if (r.suppliers && !latest.has(r.suppliers.id)) latest.set(r.suppliers.id, r);
  const missing = (suppliers ?? []).filter((s) => !latest.has(s.id));

  return (
    <>
      <PageHero
        eyebrow="Ragco office"
        title="Rebates"
        actions={
          <Link href="/rebates/load" className="btn btn-primary no-underline">
            Load a report
          </Link>
        }
      >
        Load each supplier&apos;s purchase report, check it, and publish it. Members see their own purchases and projected rebates only from published reports.
      </PageHero>

      <section className="card p-0">
        <div className="px-6 pb-4 pt-5">
          <h2 className="font-display text-xl font-extrabold">Reports</h2>
          <p className="mt-1 text-sm text-muted">
            Where a newer published report from the same supplier covers the same months, the newer one counts.
          </p>
        </div>
        {rows.length === 0 ? (
          <p className="border-t border-line px-6 py-8 text-center text-muted">No reports yet. Click <strong>Load a report</strong> to add the first one.</p>
        ) : (
          <table className="w-full text-left">
            <thead className="table-head">
              <tr>
                <th className="px-6 py-3">Supplier</th>
                <th className="px-3 py-3">Report</th>
                <th className="px-3 py-3">Months</th>
                <th className="px-3 py-3 text-right">Purchases</th>
                <th className="px-6 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="table-body">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="px-6 py-3 font-semibold">{r.suppliers?.name ?? "—"}</td>
                  <td className="px-3 py-3">
                    <Link href={`/rebates/reports/${r.id}`}>{r.title}</Link>
                    <div className="text-xs text-muted">Loaded {formatDate(r.created_at)}</div>
                  </td>
                  <td className="px-3 py-3 text-sm">{formatMonths(r.covers_start, r.covers_end)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{formatMoney(totalByReport.get(r.id) ?? 0)}</td>
                  <td className="px-6 py-3">
                    {r.status === "published" ? (
                      <span className="pill bg-green-100 text-green-800">Published</span>
                    ) : (
                      <span className="pill bg-amber-100 text-amber-900">Draft: members can&apos;t see it</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {missing.length > 0 && rows.length > 0 && (
        <section className="card">
          <h2 className="font-display text-lg font-extrabold">No report yet</h2>
          <p className="mt-2 text-sm text-muted">{missing.map((s) => s.name).join(", ")}</p>
        </section>
      )}
    </>
  );
}
