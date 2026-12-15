import type { Metadata } from "next";
import Link from "next/link";
import { PageHero } from "@/components/page-hero";
import { requireViewer } from "@/lib/auth";
import { canEditAsset } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { formatBytes, formatDate } from "@/lib/files";
import type { Asset, AssetCategory } from "@/lib/types";
import { AssetControls, UploadAssetForm } from "./asset-forms";

export const metadata: Metadata = { title: "Assets" };

type AssetRow = Asset & { companies: { name: string } | null };

export default async function AssetsPage({ searchParams }: PageProps<"/assets">) {
  const viewer = await requireViewer(["group_admin", "company_admin", "member_user"]);
  const params = await searchParams;
  const categorySlug = typeof params.category === "string" ? params.category : null;
  const q = typeof params.q === "string" ? params.q.trim() : "";

  const supabase = await createClient();
  const { data: categoryData } = await supabase.from("asset_categories").select("id, slug, name, description, sort").order("sort");
  const categories = (categoryData ?? []) as AssetCategory[];
  const current = categories.find((c) => c.slug === categorySlug) ?? null;

  const { data: countRows } = await supabase.from("assets").select("category_id").eq("status", "ready").is("deleted_at", null);
  const counts = new Map<string, number>();
  for (const r of countRows ?? []) counts.set(r.category_id, (counts.get(r.category_id) ?? 0) + 1);

  let query = supabase
    .from("assets")
    .select("id, category_id, title, description, file_name, mime_type, size_bytes, status, uploaded_by, company_id, created_at, updated_at, companies(name)")
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(200);
  if (current) query = query.eq("category_id", current.id);
  if (q) query = query.or(`title.ilike.%${q.replace(/[%,()]/g, " ")}%,description.ilike.%${q.replace(/[%,()]/g, " ")}%`);
  const { data: assetData } = await query;
  const assets = (assetData ?? []) as unknown as AssetRow[];
  const byId = new Map(categories.map((c) => [c.id, c]));

  return (
    <>
      <PageHero
        eyebrow="Ragco HQ"
        title={current ? `Assets: ${current.name}` : "Assets"}
        actions={<UploadAssetForm categories={categories} defaultCategoryId={current?.id} />}
      >
        Catalogs, spec sheets, marketing and brand files, product images and event photos. Any member can upload and
        share files here.
      </PageHero>

      <div className="flex flex-wrap items-start gap-6">
        <nav aria-label="Asset categories" className="card flex-[1_1_220px] p-3">
          <ul className="space-y-1 text-sm">
            <li>
              <Link
                href="/assets"
                aria-current={!current ? "page" : undefined}
                className={`flex justify-between rounded-lg px-3 py-2 font-semibold no-underline ${!current ? "bg-mist text-gray-900" : "text-gray-700"}`}
              >
                All files <span className="text-muted">{countRows?.length ?? 0}</span>
              </Link>
            </li>
            {categories.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/assets?category=${c.slug}`}
                  aria-current={current?.id === c.id ? "page" : undefined}
                  className={`flex justify-between rounded-lg px-3 py-2 font-semibold no-underline ${current?.id === c.id ? "bg-mist text-gray-900" : "text-gray-700"}`}
                >
                  {c.name} <span className="text-muted">{counts.get(c.id) ?? 0}</span>
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-3 border-t border-line px-3 pt-3 text-xs text-muted">Webinars move to a video host in a later phase.</p>
        </nav>

        <section className="card min-w-0 flex-[999_1_600px] p-0">
          <form className="flex flex-wrap items-end gap-3 px-6 pb-4 pt-5" role="search">
            {current ? <input type="hidden" name="category" value={current.slug} /> : null}
            <div className="min-w-56 flex-1">
              <label className="label" htmlFor="q">Search {current ? current.name.toLowerCase() : "all files"}</label>
              <input className="field" id="q" name="q" defaultValue={q} />
            </div>
            <button className="btn-secondary">Search</button>
          </form>
          {assets.length === 0 ? (
            <p className="border-t border-line px-6 py-5 text-sm text-muted">{q ? `No files match “${q}”.` : "No files here yet."}</p>
          ) : (
            <ul className="divide-y divide-line border-t border-line">
              {assets.map((a) => (
                <li key={a.id} className="px-6 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-semibold">
                        {a.title}
                        {a.status === "pending" ? <span className="pill ml-2 bg-amber-100 text-amber-900">Upload not finished</span> : null}
                      </div>
                      {a.description ? <p className="mt-0.5 text-sm text-muted">{a.description}</p> : null}
                      <p className="mt-1 text-xs text-muted">
                        {!current ? <>{byId.get(a.category_id)?.name} · </> : null}
                        {a.file_name} · {formatBytes(a.size_bytes)} · shared by {a.companies?.name ?? "Ragco"} · {formatDate(a.created_at)}
                      </p>
                    </div>
                    {a.status === "ready" ? (
                      <a className="btn-secondary btn-sm" href={`/api/files/asset/${a.id}`}>Download</a>
                    ) : null}
                  </div>
                  {canEditAsset(viewer, a) ? (
                    <AssetControls asset={{ id: a.id, title: a.title, description: a.description, category_id: a.category_id }} categories={categories} />
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
