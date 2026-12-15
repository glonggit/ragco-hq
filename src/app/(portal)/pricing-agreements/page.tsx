import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHero } from "@/components/page-hero";
import { requireViewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/files";

export const metadata: Metadata = { title: "Pricing Agreements" };

export default async function PricingAgreementsPage({ searchParams }: PageProps<"/pricing-agreements">) {
  const viewer = await requireViewer();
  if (viewer.role === "supplier_user") redirect(`/pricing-agreements/${viewer.supplierSlug}`);

  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.trim() : "";

  if (!viewer.canSeeAgreements) {
    return (
      <>
        <PageHero eyebrow="Ragco HQ" title="Pricing Agreements" />
        <div className="card">
          <p className="text-sm">Your company admin hasn&apos;t turned on pricing agreement access for your account.</p>
        </div>
      </>
    );
  }

  const supabase = await createClient();
  const [{ data: suppliers }, { data: docs }] = await Promise.all([
    supabase.from("suppliers").select("id, name, slug").order("name"),
    supabase.from("documents").select("supplier_id, area, updated_at, current_version_id").is("deleted_at", null),
  ]);

  const stats = new Map<string, { agreements: number; supplierDocs: number; updated: string | null }>();
  for (const d of docs ?? []) {
    if (!d.current_version_id) continue;
    const s = stats.get(d.supplier_id) ?? { agreements: 0, supplierDocs: 0, updated: null };
    if (d.area === "pricing_agreements") s.agreements += 1;
    else s.supplierDocs += 1;
    if (!s.updated || d.updated_at > s.updated) s.updated = d.updated_at;
    stats.set(d.supplier_id, s);
  }

  const list = (suppliers ?? []).filter((s) => !q || s.name.toLowerCase().includes(q.toLowerCase()));

  return (
    <>
      <PageHero eyebrow="Ragco HQ" title="Pricing Agreements">
        One folder per supplier. Ragco&apos;s negotiated agreements are posted by the Ragco office; suppliers post their own
        price sheets and product information on their page.
      </PageHero>

      <form className="flex flex-wrap items-end gap-3" role="search">
        <div className="min-w-64 flex-1">
          <label className="label" htmlFor="q">Find a supplier</label>
          <input className="field" id="q" name="q" defaultValue={q} placeholder="e.g. Dixon" />
        </div>
        <button className="btn-secondary">Search</button>
        {q ? <Link href="/pricing-agreements" className="text-sm font-semibold">Clear</Link> : null}
      </form>

      <section aria-label="Suppliers" className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-4">
        {list.map((s) => {
          const st = stats.get(s.id);
          return (
            <Link
              key={s.id}
              href={`/pricing-agreements/${s.slug}`}
              className="card flex flex-col gap-2 border-t-4 border-ragco-blue text-gray-900 no-underline hover:shadow-md"
            >
              <span className="font-display text-lg font-extrabold">{s.name}</span>
              <span className="text-sm text-muted">
                {st ? (
                  <>
                    {st.agreements} agreement{st.agreements === 1 ? "" : "s"} · {st.supplierDocs} from supplier
                  </>
                ) : (
                  "No documents yet"
                )}
              </span>
              {st?.updated ? <span className="text-xs text-muted">Updated {formatDate(st.updated)}</span> : null}
            </Link>
          );
        })}
        {list.length === 0 ? <p className="text-sm text-muted">No suppliers match “{q}”.</p> : null}
      </section>
    </>
  );
}
