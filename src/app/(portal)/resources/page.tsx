import type { Metadata } from "next";
import Link from "next/link";
import { PageHero } from "@/components/page-hero";
import { requireViewer } from "@/lib/auth";
import { canEditAsset } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { formatBytes, formatDate, ASSETS_BUCKET } from "@/lib/files";
import { signedViewUrls } from "@/lib/storage";
import { isGallery } from "@/lib/assets-import";
import type { Asset, AssetCategory, Viewer } from "@/lib/types";
import { AssetControls, UploadAssetForm } from "./asset-forms";

export const metadata: Metadata = { title: "Resources" };

type AssetRow = Asset & { storage_path: string; companies: { name: string } | null };
type Group = { collection: string; files: number; cover_path: string | null; latest: string };

const ASSET_COLUMNS =
  "id, category_id, collection, title, description, file_name, mime_type, size_bytes, status, has_thumb, storage_path, uploaded_by, company_id, created_at, updated_at, companies(name)";

/** Newest events first ("2026 Marketing Conference" before "2021 ..."), then A–Z. */
function sortGroups(groups: Group[]) {
  const year = (s: string) => Number(/^(\d{4})\b/.exec(s)?.[1] ?? 0);
  return [...groups].sort((a, b) => year(b.collection) - year(a.collection) || a.collection.localeCompare(b.collection));
}

const assetsHref = (p: { category?: string; group?: string; list?: boolean }) => {
  const q = new URLSearchParams();
  if (p.category) q.set("category", p.category);
  if (p.group) q.set("group", p.group);
  if (p.list) q.set("view", "list");
  const s = q.toString();
  return s ? `/resources?${s}` : "/resources";
};

export default async function ResourcesPage({ searchParams }: PageProps<"/resources">) {
  const viewer = await requireViewer(["group_admin", "company_admin", "member_user"]);
  const params = await searchParams;
  const categorySlug = typeof params.category === "string" ? params.category : null;
  const group = typeof params.group === "string" && params.group ? params.group : null;
  const listView = params.view === "list";
  const q = typeof params.q === "string" ? params.q.trim() : "";

  const supabase = await createClient();
  const [{ data: categoryData }, { data: countData }] = await Promise.all([
    supabase.from("asset_categories").select("id, slug, name, description, sort").order("sort"),
    supabase.rpc("asset_counts"),
  ]);
  const categories = (categoryData ?? []) as AssetCategory[];
  const current = categories.find((c) => c.slug === categorySlug) ?? null;
  const counts = new Map<string, number>(((countData ?? []) as { category_id: string; files: number }[]).map((r) => [r.category_id, Number(r.files)]));
  const byId = new Map(categories.map((c) => [c.id, c]));

  // Resources opens on its folders: files show only inside a folder.
  if (!current) return <FolderCards categories={categories} counts={counts} />;

  // What to show: search results, one group, a category's groups, or recent files.
  let groups: Group[] = [];
  let query = supabase.from("assets").select(ASSET_COLUMNS).is("deleted_at", null);
  let heading: string;
  if (q) {
    const term = q.replace(/[%,()]/g, " ");
    query = query.or(`title.ilike.%${term}%,description.ilike.%${term}%,collection.ilike.%${term}%`).order("created_at", { ascending: false }).limit(200);
    if (current) query = query.eq("category_id", current.id);
    heading = `Results for “${q}”`;
  } else if (current && group) {
    query = query.eq("category_id", current.id).eq("collection", group).order("file_name").limit(1000);
    heading = group;
  } else if (current) {
    const { data } = await supabase.rpc("asset_groups", { p_category_id: current.id });
    groups = sortGroups(((data ?? []) as Group[]).map((g) => ({ ...g, files: Number(g.files) })));
    query = query.eq("category_id", current.id).is("collection", null).order("created_at", { ascending: false }).limit(200);
    heading = groups.length ? "Other files" : current.name;
  } else {
    query = query.order("created_at", { ascending: false }).limit(50);
    heading = "Recently added";
  }
  const { data: assetData } = await query;
  const assets = (assetData ?? []) as unknown as AssetRow[];

  // Preview images: only after the queries above (which apply each reader's access) returned them.
  const thumbPaths = [
    ...assets.filter((a) => a.has_thumb && a.status === "ready").map((a) => `${a.storage_path}.thumb.jpg`),
    ...groups.flatMap((g) => (g.cover_path ? [g.cover_path] : [])),
  ];
  const thumbs = await signedViewUrls(ASSETS_BUCKET, thumbPaths);
  const thumbFor = (a: AssetRow) => (a.has_thumb ? thumbs.get(`${a.storage_path}.thumb.jpg`) : undefined);

  const gallery = Boolean(current && group && !listView && isGallery(assets));
  const collections = groups.map((g) => g.collection);

  return (
    <>
      <PageHero
        eyebrow="Resources"
        title={current.name}
        actions={
          <UploadAssetForm
            categories={categories}
            defaultCategoryId={current?.id}
            defaultCollection={group ?? undefined}
            collections={collections}
          />
        }
      >
        {current.description ?? "Files shared by Ragco and members."}
      </PageHero>
      <div className="text-sm">
        <Link href="/resources">← All folders</Link>
      </div>

      <div className="flex flex-wrap items-start gap-6">
        <nav aria-label="Resource folders" className="card flex-[1_1_220px] p-3">
          <ul className="space-y-1 text-sm">
            {categories.map((c) => (
              <li key={c.id}>
                <Link
                  href={assetsHref({ category: c.slug })}
                  aria-current={current?.id === c.id ? "page" : undefined}
                  className={`flex justify-between rounded-lg px-3 py-2 font-semibold no-underline ${current?.id === c.id ? "bg-mist text-gray-900" : "text-gray-700"}`}
                >
                  {c.name} <span className="text-muted">{counts.get(c.id) ?? 0}</span>
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-3 border-t border-line px-3 pt-3 text-xs text-muted">Webinar recordings are in Webinars.</p>
        </nav>

        <div className="min-w-0 flex-[999_1_600px] space-y-6">
          <form className="card flex flex-wrap items-end gap-3" role="search">
            <input type="hidden" name="category" value={current.slug} />
            <div className="min-w-56 flex-1">
              <label className="label" htmlFor="q">Search {current.name.toLowerCase()}</label>
              <input className="field" id="q" name="q" defaultValue={q} />
            </div>
            <button className="btn-secondary">Search</button>
          </form>

          {current && group && !q ? (
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <Link href={assetsHref({ category: current.slug })}>← All {current.name.toLowerCase()}</Link>
              {isGallery(assets) ? (
                <Link href={assetsHref({ category: current.slug, group, list: !listView })} className="font-semibold">
                  {listView ? "Show as photos" : "Show as a list (to edit or remove)"}
                </Link>
              ) : null}
            </div>
          ) : null}

          {groups.length > 0 && !q ? (
            <section aria-label={`${current?.name} groups`}>
              <ul className="grid auto-rows-fr grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {groups.map((g) => (
                  <li key={g.collection} className="h-full">
                    <Link
                      href={assetsHref({ category: current!.slug, group: g.collection })}
                      className="card block h-full overflow-hidden p-0 no-underline hover:ring-2 hover:ring-sky"
                    >
                      <span className="relative block h-40 overflow-hidden border-b border-line bg-mist">
                        {g.cover_path && thumbs.get(g.cover_path) ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={thumbs.get(g.cover_path)} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-contain p-2" />
                        ) : (
                          <span className="absolute inset-0 flex items-center justify-center font-display text-3xl font-extrabold text-[#c9d7ea]">
                            {g.collection.slice(0, 1)}
                          </span>
                        )}
                      </span>
                      <span className="block px-4 py-3">
                        <span className="block truncate font-semibold text-gray-900" title={g.collection}>{g.collection}</span>
                        <span className="text-xs text-muted">
                          {g.files} file{g.files === 1 ? "" : "s"}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {groups.length > 0 && assets.length === 0 && !q ? null : (
            <section className="card p-0">
              <h2 className="px-6 pb-3 pt-5 font-display text-lg font-extrabold">
                {heading}
                {current && group ? <span className="ml-2 text-sm font-normal text-muted">{assets.length} files</span> : null}
              </h2>
              {assets.length === 0 ? (
                <p className="border-t border-line px-6 py-5 text-sm text-muted">{q ? `No files match “${q}”.` : "No files here yet."}</p>
              ) : gallery ? (
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2 border-t border-line p-4">
                  {assets.map((a) => (
                    <li key={a.id}>
                      <a
                        href={`/api/files/asset/${a.id}?view=1`}
                        target="_blank"
                        rel="noreferrer"
                        title={a.title}
                        className="relative block h-40 overflow-hidden rounded-lg bg-mist"
                      >
                        {thumbFor(a) ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={thumbFor(a)} alt={a.title} loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
                        ) : (
                          <span className="absolute inset-0 flex items-center justify-center p-2 text-center text-xs text-muted">{a.file_name}</span>
                        )}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <AssetList assets={assets} viewer={viewer} categories={categories} showCategory={!current} showGroup={!group} byId={byId} thumbFor={thumbFor} />
              )}
            </section>
          )}
        </div>
      </div>
    </>
  );
}

function AssetList({
  assets,
  viewer,
  categories,
  showCategory,
  showGroup,
  byId,
  thumbFor,
}: {
  assets: AssetRow[];
  viewer: Viewer;
  categories: AssetCategory[];
  showCategory: boolean;
  showGroup: boolean;
  byId: Map<string, AssetCategory>;
  thumbFor: (a: AssetRow) => string | undefined;
}) {
  return (
    <ul className="divide-y divide-line border-t border-line">
      {assets.map((a) => (
        <li key={a.id} className="px-6 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 gap-3">
              {thumbFor(a) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={thumbFor(a)} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded-md object-cover" />
              ) : null}
              <div className="min-w-0">
                <div className="font-semibold">
                  {a.title}
                  {a.status === "pending" ? <span className="pill ml-2 bg-amber-100 text-amber-900">Upload not finished</span> : null}
                </div>
                {a.description ? <p className="mt-0.5 text-sm text-muted">{a.description}</p> : null}
                <p className="mt-1 text-xs text-muted">
                  {showCategory ? <>{byId.get(a.category_id)?.name} · </> : null}
                  {showGroup && a.collection ? <>{a.collection} · </> : null}
                  {a.file_name} · {formatBytes(a.size_bytes)} · shared by {a.companies?.name ?? "Ragco"} · {formatDate(a.created_at)}
                </p>
              </div>
            </div>
            {a.status === "ready" ? (
              <a className="btn-secondary btn-sm" href={`/api/files/asset/${a.id}`}>Download</a>
            ) : null}
          </div>
          {canEditAsset(viewer, a) ? (
            <AssetControls
              asset={{ id: a.id, title: a.title, description: a.description, category_id: a.category_id, collection: a.collection }}
              categories={categories}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** The Resources front page: one card per folder, with its description and file count. */
async function FolderCards({ categories, counts }: { categories: AssetCategory[]; counts: Map<string, number> }) {
  const supabase = await createClient();
  // A recent photo from each folder as its cover, where it has one (access rules apply to this read).
  const { data: withThumbs } = await supabase
    .from("assets")
    .select("category_id, storage_path")
    .eq("has_thumb", true)
    .eq("status", "ready")
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(300);
  const coverPath = new Map<string, string>();
  for (const a of (withThumbs ?? []) as { category_id: string; storage_path: string }[]) {
    if (!coverPath.has(a.category_id)) coverPath.set(a.category_id, `${a.storage_path}.thumb.jpg`);
  }
  const covers = await signedViewUrls(ASSETS_BUCKET, [...coverPath.values()]);

  return (
    <>
      <PageHero eyebrow="Ragco HQ" title="Resources" actions={<UploadAssetForm categories={categories} />}>
        Catalogs, spec sheets, marketing and brand files, product images and event photos. Choose a folder to see its
        files. Any member can upload and share files here.
      </PageHero>
      <ul className="grid auto-rows-fr grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {categories.map((c) => {
          const cover = coverPath.get(c.id) ? covers.get(coverPath.get(c.id)!) : undefined;
          const n = counts.get(c.id) ?? 0;
          return (
            <li key={c.id} className="h-full">
              <Link
                href={assetsHref({ category: c.slug })}
                className="card flex h-full flex-col overflow-hidden p-0 no-underline hover:ring-2 hover:ring-sky"
              >
                {/* Fixed-size preview box: the whole picture shows, and every card's text starts at the same line. */}
                <span className="relative block h-44 shrink-0 overflow-hidden border-b border-line bg-mist">
                  {cover ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={cover} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-contain p-3" />
                  ) : (
                    <span className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-navy to-ragco-blue font-display text-4xl font-black text-white/90">
                      {c.name.slice(0, 1)}
                    </span>
                  )}
                </span>
                <span className="flex flex-1 flex-col px-5 py-4">
                  <span className="truncate font-display text-lg font-extrabold text-gray-900">{c.name}</span>
                  <span className="mt-1 line-clamp-3 min-h-[3.75rem] text-sm text-muted">{c.description ?? ""}</span>
                  <span className="mt-auto pt-3 text-xs font-semibold text-ragco-blue">
                    {n} file{n === 1 ? "" : "s"} →
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <p className="text-sm text-muted">
        Looking for a webinar recording? They&apos;re in <Link href="/webinars">Webinars</Link>.
      </p>
    </>
  );
}
