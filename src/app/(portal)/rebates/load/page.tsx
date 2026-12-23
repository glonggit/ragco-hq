import type { Metadata } from "next";
import Link from "next/link";
import { PageHero } from "@/components/page-hero";
import { requireViewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/fetch-all";
import { lastQuarterEnd, type Layout } from "@/lib/report-reader";
import { ReportLoader, type LoaderCompany } from "./report-loader";
import { EXITED } from "./choices";

export const metadata: Metadata = { title: "Load a supplier report" };

export default async function LoadReportPage({ searchParams }: PageProps<"/rebates/load">) {
  await requireViewer(["group_admin"]);
  const params = await searchParams;
  const supabase = await createClient();
  const [{ data: suppliers }, { data: companies }, { data: layouts }, names] = await Promise.all([
    supabase.from("suppliers").select("id, name").order("name"),
    supabase.from("companies").select("id, name, locations(name)").eq("is_test", false).order("name"),
    supabase.from("supplier_report_layouts").select("supplier_id, layout"),
    fetchAll((from, to) =>
      supabase
        .from("supplier_customer_names")
        .select("supplier_id, source_name, company_id, is_member, exited")
        .order("supplier_id")
        .order("source_name")
        .range(from, to),
    ),
  ]);

  const loaderCompanies: LoaderCompany[] = ((companies ?? []) as unknown as { id: string; name: string; locations: { name: string }[] }[]).map((c) => ({
    id: c.id,
    name: c.name,
    aliases: [...new Set((c.locations ?? []).map((l) => l.name).filter((n) => n && n !== c.name))],
  }));
  const savedLayouts: Record<string, Layout> = {};
  for (const l of layouts ?? []) savedLayouts[l.supplier_id] = l.layout as Layout;
  const remembered: Record<string, Record<string, string | null>> = {};
  for (const n of names) {
    (remembered[n.supplier_id] ??= {})[n.source_name] = n.exited ? EXITED : n.is_member ? n.company_id : null;
  }

  return (
    <>
      <PageHero eyebrow="Rebates" title="Load a supplier report">
        Choose the supplier and drop in their report (Excel, CSV or PDF). You&apos;ll check how it reads and who each customer is, then save it as a draft to review before publishing.
      </PageHero>
      <Link href="/rebates" className="text-sm">
        ← All reports
      </Link>
      <ReportLoader
        suppliers={suppliers ?? []}
        companies={loaderCompanies}
        savedLayouts={savedLayouts}
        remembered={remembered}
        initialSupplierId={typeof params.supplier === "string" ? params.supplier : ""}
        defaultPeriod={lastQuarterEnd(new Date())}
      />
    </>
  );
}
