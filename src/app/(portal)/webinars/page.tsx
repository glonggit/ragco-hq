import type { Metadata } from "next";
import Link from "next/link";
import { PageHero } from "@/components/page-hero";
import { requireViewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { playbackToken, signingKey, thumbnailUrl } from "@/lib/cloudflare-stream";
import { formatDate } from "@/lib/files";
import { formatDay, formatDuration, WEBINAR_COLUMNS, type Webinar } from "@/lib/webinars";
import { checkWebinars, syncWebinarStatus } from "./actions";

export const metadata: Metadata = { title: "Webinars" };

const STATUS_LABEL: Record<Webinar["status"], string> = {
  uploading: "Upload not finished",
  processing: "Processing at Cloudflare",
  ready: "Ready",
  failed: "Failed at Cloudflare",
};

export default async function WebinarsPage({ searchParams }: PageProps<"/webinars">) {
  const viewer = await requireViewer(["group_admin", "company_admin", "member_user"]);
  const isAdmin = viewer.role === "group_admin";
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.trim() : "";
  if (isAdmin) await syncWebinarStatus();

  const supabase = await createClient();
  let query = supabase.from("webinars").select(WEBINAR_COLUMNS).is("deleted_at", null);
  if (q) {
    const term = q.replace(/[%,()]/g, " ");
    query = query.or(`title.ilike.%${term}%,description.ilike.%${term}%`);
  }
  const { data } = await query.order("recorded_on", { ascending: false, nullsFirst: false }).order("title").limit(500);
  const webinars = (data ?? []) as unknown as Webinar[];
  const ready = webinars.filter((w) => w.status === "ready");
  const pending = webinars.filter((w) => w.status !== "ready");

  // Previews need the signing key (one locally signed link per card, no API calls).
  const previews = new Map<string, string>();
  if (await signingKey()) {
    await Promise.all(
      ready.map(async (w) => {
        if (!w.stream_uid || !w.stream_host) return;
        previews.set(w.id, thumbnailUrl(w.stream_host, await playbackToken(w.stream_uid)));
      }),
    );
  }

  return (
    <>
      <PageHero
        eyebrow="Ragco HQ"
        title="Webinars"
        actions={
          isAdmin ? (
            <Link href="/admin?tab=import&what=webinars" className="btn bg-white text-ragco-blue no-underline hover:bg-mist">
              Add webinars
            </Link>
          ) : undefined
        }
      >
        Recorded supplier webinars, plant tours and Ragco meetings. Watch them any time; they play at the quality your
        connection allows.
      </PageHero>

      <form className="card flex flex-wrap items-end gap-3" role="search">
        <div className="min-w-56 flex-1">
          <label className="label" htmlFor="q">Search webinars</label>
          <input className="field" id="q" name="q" defaultValue={q} />
        </div>
        <button className="btn-secondary">Search</button>
      </form>

      {isAdmin && pending.length > 0 ? (
        <section className="card space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-extrabold">Not visible to members yet ({pending.length})</h2>
              <p className="text-sm text-muted">Cloudflare takes a few minutes per hour of video to get a recording ready.</p>
            </div>
            <form action={checkWebinars}>
              <button className="btn-secondary btn-sm">Check again</button>
            </form>
          </div>
          <ul className="divide-y divide-line text-sm">
            {pending.map((w) => (
              <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <Link href={`/webinars/${w.id}`} className="font-semibold">{w.title}</Link>
                <span className={`pill ${w.status === "failed" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-900"}`}>{STATUS_LABEL[w.status]}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {ready.length === 0 ? (
        <p className="card text-sm text-muted">{q ? `No webinars match “${q}”.` : "No webinars yet."}</p>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-4">
          {ready.map((w) => (
            <li key={w.id}>
              <Link href={`/webinars/${w.id}`} className="card block h-full overflow-hidden p-0 no-underline hover:ring-2 hover:ring-sky">
                <span className="relative block aspect-video bg-navy">
                  {previews.get(w.id) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={previews.get(w.id)} alt="" loading="lazy" className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex h-full items-center justify-center px-4 text-center font-display text-xl font-extrabold text-white">
                      {w.suppliers?.name ?? w.title}
                    </span>
                  )}
                  <span aria-hidden className="absolute inset-0 flex items-center justify-center">
                    <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/90 text-ragco-blue shadow">▶</span>
                  </span>
                  {w.duration_seconds ? (
                    <span className="absolute bottom-2 right-2 rounded bg-black/70 px-1.5 py-0.5 text-xs font-semibold text-white">
                      {formatDuration(w.duration_seconds)}
                    </span>
                  ) : null}
                </span>
                <span className="block px-4 py-3">
                  <span className="block font-semibold text-gray-900">{w.title}</span>
                  <span className="text-xs text-muted">
                    {[w.suppliers?.name, w.recorded_on ? formatDay(w.recorded_on) : `Added ${formatDate(w.created_at)}`].filter(Boolean).join(" · ")}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
