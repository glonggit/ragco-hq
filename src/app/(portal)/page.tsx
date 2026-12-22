import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHero } from "@/components/page-hero";
import { requireViewer } from "@/lib/auth";
import { homePathFor } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/files";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const viewer = await requireViewer();
  if (viewer.role === "supplier_user") redirect(homePathFor(viewer));
  const supabase = await createClient();

  const [docsRes, assetsRes, recentDocsRes, recentAssetsRes, alertsRes, teamRes, reportsRes] = await Promise.all([
    viewer.canSeeAgreements
      ? supabase.from("documents").select("id", { count: "exact", head: true }).is("deleted_at", null).not("current_version_id", "is", null)
      : Promise.resolve({ count: 0 }),
    supabase.from("assets").select("id", { count: "exact", head: true }).eq("status", "ready").is("deleted_at", null),
    viewer.canSeeAgreements
      ? supabase
          .from("documents")
          .select("id, title, area, updated_at, suppliers(name, slug)")
          .is("deleted_at", null)
          .not("current_version_id", "is", null)
          .order("updated_at", { ascending: false })
          .limit(6)
      : Promise.resolve({ data: [] as never[] }),
    supabase
      .from("assets")
      .select("id, title, created_at, companies(name)")
      .eq("status", "ready")
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(6),
    viewer.role === "group_admin"
      ? supabase.from("admin_alerts").select("id", { count: "exact", head: true }).is("read_at", null)
      : Promise.resolve({ count: 0 }),
    viewer.role === "company_admin"
      ? supabase.from("profiles").select("id", { count: "exact", head: true }).eq("company_id", viewer.companyId!).eq("status", "active")
      : Promise.resolve({ count: 0 }),
    viewer.role === "group_admin"
      ? supabase.from("supplier_reports").select("status, supplier_id").is("deleted_at", null)
      : Promise.resolve({ data: [] as { status: string; supplier_id: string }[] }),
  ]);
  const reports = (reportsRes.data ?? []) as { status: string; supplier_id: string }[];
  const drafts = reports.filter((r) => r.status === "draft").length;
  const suppliersLoaded = new Set(reports.map((r) => r.supplier_id)).size;

  const firstName = (viewer.fullName ?? "").split(" ")[0];
  const tiles = [
    viewer.canSeeAgreements && {
      href: "/pricing-agreements",
      label: "Pricing Agreements",
      value: `${docsRes.count ?? 0}`,
      note: "documents across supplier folders",
      accent: "border-ragco-red",
    },
    { href: "/resources", label: "Resources", value: `${assetsRes.count ?? 0}`, note: "shared files", accent: "border-ragco-blue" },
    viewer.role === "group_admin" && {
      href: "/admin",
      label: "Supplier changes",
      value: `${alertsRes.count ?? 0}`,
      note: "not yet reviewed",
      accent: "border-sky",
    },
    viewer.role === "group_admin" && {
      href: "/rebates",
      label: "Rebates",
      value: `${suppliersLoaded}`,
      note:
        drafts > 0
          ? `suppliers loaded · ${drafts} draft${drafts === 1 ? "" : "s"} to publish`
          : suppliersLoaded > 0
            ? "suppliers loaded · all published"
            : "suppliers loaded · load the first report",
      accent: "border-green-600",
    },
    viewer.role === "company_admin" && {
      href: "/team",
      label: "My Team",
      value: `${teamRes.count ?? 0}`,
      note: "people with access",
      accent: "border-sky",
    },
  ].filter(Boolean) as { href: string; label: string; value: string; note: string; accent: string }[];

  return (
    <>
      <PageHero eyebrow={viewer.companyName ?? "Ragco office"} title={firstName ? `Welcome, ${firstName}` : "Welcome to Ragco HQ"}>
        Ragco&apos;s pricing agreements, supplier price sheets and shared member files, in one place.
      </PageHero>

      <section aria-label="Summary" className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4">
        {tiles.map((t) => (
          <Link key={t.href} href={t.href} className={`card border-t-4 ${t.accent} text-gray-900 no-underline hover:shadow-md`}>
            <div className="text-sm font-semibold text-muted">{t.label}</div>
            <div className="mt-1.5 font-display text-4xl font-extrabold">{t.value}</div>
            <div className="mt-1 text-sm font-semibold text-muted">{t.note}</div>
          </Link>
        ))}
      </section>

      <div className="flex flex-wrap items-start gap-6">
        {viewer.canSeeAgreements ? (
          <section className="card flex-[1_1_420px]">
            <h2 className="mb-3 font-display text-lg font-extrabold">Recently updated agreements</h2>
            {recentDocsRes.data?.length ? (
              <ul className="space-y-3 text-sm">
                {recentDocsRes.data.map((d) => {
                  const s = d.suppliers as unknown as { name: string; slug: string } | null;
                  return (
                    <li key={d.id} className="flex gap-2.5">
                      <span aria-hidden className={`mt-1.5 h-2 w-2 flex-none rounded-full ${d.area === "supplier_page" ? "bg-ragco-red" : "bg-ragco-blue"}`} />
                      <span>
                        <Link href={`/pricing-agreements/${s?.slug}`} className="font-semibold">{s?.name}</Link>: {d.title}
                        <span className="block text-xs text-muted">
                          {d.area === "supplier_page" ? "Posted by supplier" : "Ragco agreement"} · {formatDate(d.updated_at)}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted">Nothing posted yet.</p>
            )}
          </section>
        ) : null}

        <section className="card flex-[1_1_420px]">
          <h2 className="mb-3 font-display text-lg font-extrabold">New in Resources</h2>
          {recentAssetsRes.data?.length ? (
            <ul className="space-y-3 text-sm">
              {recentAssetsRes.data.map((a) => (
                <li key={a.id} className="flex gap-2.5">
                  <span aria-hidden className="mt-1.5 h-2 w-2 flex-none rounded-full bg-sky" />
                  <span>
                    <a href={`/api/files/asset/${a.id}`} className="font-semibold">{a.title}</a>
                    <span className="block text-xs text-muted">
                      Shared by {(a.companies as unknown as { name: string } | null)?.name ?? "Ragco"} · {formatDate(a.created_at)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No files yet.</p>
          )}
        </section>
      </div>
    </>
  );
}
