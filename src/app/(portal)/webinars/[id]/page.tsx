import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireViewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { playbackToken, playerUrl } from "@/lib/cloudflare-stream";
import { formatDay, formatDuration, WEBINAR_COLUMNS, type Webinar } from "@/lib/webinars";
import { WebinarAdmin } from "./webinar-admin";

export const metadata: Metadata = { title: "Webinar" };

export default async function WebinarPage({ params }: PageProps<"/webinars/[id]">) {
  const viewer = await requireViewer(["group_admin", "company_admin", "member_user"]);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  // RLS: members only see finished webinars.
  const { data } = await supabase.from("webinars").select(WEBINAR_COLUMNS).eq("id", id).is("deleted_at", null).maybeSingle();
  const w = data as unknown as Webinar | null;
  if (!w) notFound();

  let player: string | null = null;
  let playerError: string | null = null;
  if (w.status === "ready" && w.stream_uid && w.stream_host) {
    try {
      player = playerUrl(w.stream_host, await playbackToken(w.stream_uid));
    } catch {
      playerError = "The video couldn't be loaded right now. Please try again in a minute.";
    }
  }

  let suppliers: { id: string; name: string }[] = [];
  if (viewer.role === "group_admin") {
    const { data: s } = await supabase.from("suppliers").select("id, name").neq("kind", "general").order("name");
    suppliers = s ?? [];
  }

  return (
    <>
      <div className="text-sm">
        <Link href="/webinars">← All webinars</Link>
      </div>
      <section className="card space-y-4 p-0">
        <div className="aspect-video overflow-hidden rounded-t-2xl bg-navy">
          {player ? (
            <iframe
              src={player}
              title={w.title}
              className="h-full w-full border-0"
              allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
            />
          ) : (
            <div className="flex h-full items-center justify-center p-6 text-center text-white">
              {playerError ?? (w.status === "failed" ? "Cloudflare couldn't process this video." : "This video is still being prepared.")}
            </div>
          )}
        </div>
        <div className="px-6 pb-6">
          <h1 className="font-display text-3xl font-black">{w.title}</h1>
          <p className="mt-1 text-sm text-muted">
            {[
              w.suppliers ? (
                <Link key="s" href={`/pricing-agreements/${w.suppliers.slug}`}>{w.suppliers.name}</Link>
              ) : null,
              w.recorded_on ? formatDay(w.recorded_on) : null,
              w.duration_seconds ? formatDuration(w.duration_seconds) : null,
            ]
              .filter(Boolean)
              .flatMap((x, i) => (i ? [" · ", x] : [x]))}
          </p>
          {w.description ? <p className="mt-3 max-w-3xl whitespace-pre-line">{w.description}</p> : null}
          {viewer.role === "group_admin" ? (
            <WebinarAdmin
              webinar={{ id: w.id, title: w.title, description: w.description, supplier_id: w.supplier_id, recorded_on: w.recorded_on }}
              suppliers={suppliers}
            />
          ) : null}
        </div>
      </section>
    </>
  );
}
