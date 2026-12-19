import type { Metadata } from "next";
import Link from "next/link";
import { PageHero } from "@/components/page-hero";
import { InviteForm } from "@/components/invite-form";
import { PeopleTable } from "@/components/people-table";
import { requireViewer } from "@/lib/auth";
import { ROLE_LABELS, invitableRoles } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/files";
import type { AppRole, Profile } from "@/lib/types";
import { markAlertsRead } from "./actions";
import { ImportPanel } from "./import-panel";
import { AssetsImportPanel } from "./assets-import-panel";
import { WebinarsImportPanel } from "./webinars-import-panel";
import { signingKey, streamConfigured } from "@/lib/cloudflare-stream";

export const metadata: Metadata = { title: "Admin" };

const TABS = [
  { key: "alerts", label: "Supplier changes" },
  { key: "people", label: "People" },
  { key: "invite", label: "Invite" },
  { key: "companies", label: "Companies" },
  { key: "import", label: "Import" },
  { key: "activity", label: "Activity log" },
] as const;
type Tab = (typeof TABS)[number]["key"];

export default async function AdminPage({ searchParams }: PageProps<"/admin">) {
  const viewer = await requireViewer(["group_admin"]);
  const params = await searchParams;
  const tab: Tab = TABS.some((t) => t.key === params.tab) ? (params.tab as Tab) : "alerts";
  const supabase = await createClient();
  const { count: unread } = await supabase.from("admin_alerts").select("id", { count: "exact", head: true }).is("read_at", null);

  return (
    <>
      <PageHero eyebrow="Ragco office" title="Admin">
        Invite and remove people, see what suppliers change on their pages, and review the activity log.
      </PageHero>

      <nav aria-label="Admin sections" className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`/admin?tab=${t.key}`}
            aria-current={tab === t.key ? "page" : undefined}
            className={`rounded-lg px-4 py-2 text-sm font-semibold no-underline ${tab === t.key ? "bg-navy text-white hover:text-white" : "bg-white text-gray-800"}`}
          >
            {t.label}
            {t.key === "alerts" && unread ? <span className="pill ml-2 bg-ragco-red text-white">{unread}</span> : null}
          </Link>
        ))}
      </nav>

      {tab === "alerts" && <Alerts />}
      {tab === "people" && <People viewerId={viewer.id} role={typeof params.role === "string" ? params.role : ""} q={typeof params.q === "string" ? params.q : ""} />}
      {tab === "invite" && <Invite />}
      {tab === "companies" && <Companies />}
      {tab === "activity" && <Activity />}
      {tab === "import" && <Import what={params.what === "assets" || params.what === "webinars" ? params.what : "agreements"} />}
    </>
  );
}

async function Alerts() {
  const supabase = await createClient();
  const { data: alerts } = await supabase
    .from("admin_alerts")
    .select("id, kind, message, created_at, read_at, suppliers(slug, name)")
    .order("created_at", { ascending: false })
    .limit(100);

  return (
    <section className="card p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 pb-4 pt-5">
        <div>
          <h2 className="font-display text-xl font-extrabold">Supplier changes</h2>
          <p className="mt-1 text-sm text-muted">Every upload, edit and removal a supplier makes on its page.</p>
        </div>
        <form action={markAlertsRead}>
          <button className="btn-secondary btn-sm">Mark all read</button>
        </form>
      </div>
      {!alerts?.length ? (
        <p className="border-t border-line px-6 py-5 text-sm text-muted">No supplier changes yet.</p>
      ) : (
        <ul className="divide-y divide-line border-t border-line">
          {alerts.map((a) => {
            const sup = a.suppliers as unknown as { slug: string; name: string } | null;
            return (
              <li key={a.id} className={`flex flex-wrap items-center justify-between gap-3 px-6 py-3 ${a.read_at ? "" : "bg-[#f5f8fc]"}`}>
                <div className="text-sm">
                  {!a.read_at ? <span aria-label="Unread" className="mr-2 inline-block h-2 w-2 rounded-full bg-ragco-red" /> : null}
                  {a.message}
                  <div className="text-xs text-muted">
                    {new Date(a.created_at).toLocaleString("en-US")}
                    {sup ? <> · <Link href={`/pricing-agreements/${sup.slug}`}>Open {sup.name}</Link></> : null}
                  </div>
                </div>
                {!a.read_at ? (
                  <form action={markAlertsRead}>
                    <input type="hidden" name="alert_id" value={a.id} />
                    <button className="btn-secondary btn-sm">Mark read</button>
                  </form>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

async function People({ viewerId, role, q }: { viewerId: string; role: string; q: string }) {
  const supabase = await createClient();
  let query = supabase
    .from("profiles")
    .select("id, email, full_name, role, company_id, supplier_id, can_view_rebates, status, last_seen_at, created_at, companies(name), suppliers(name)")
    .order("email");
  if (role && role in ROLE_LABELS) query = query.eq("role", role as AppRole);
  if (q) {
    const term = q.replace(/[%,()]/g, " ");
    query = query.or(`email.ilike.%${term}%,full_name.ilike.%${term}%`);
  }
  const { data } = await query;
  const people = (data ?? []).map((p) => ({
    ...(p as unknown as Profile),
    org:
      (p.companies as unknown as { name: string } | null)?.name ??
      (p.suppliers as unknown as { name: string } | null)?.name ??
      null,
  }));

  return (
    <section className="card p-0">
      <form className="flex flex-wrap items-end gap-3 px-6 pb-4 pt-5" role="search">
        <input type="hidden" name="tab" value="people" />
        <div className="min-w-56 flex-1">
          <label className="label" htmlFor="q">Name or email</label>
          <input className="field" id="q" name="q" defaultValue={q} />
        </div>
        <div>
          <label className="label" htmlFor="role">Role</label>
          <select className="field" id="role" name="role" defaultValue={role}>
            <option value="">All roles</option>
            {Object.entries(ROLE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </div>
        <button className="btn-secondary">Filter</button>
      </form>
      <PeopleTable people={people} viewerId={viewerId} manageable={() => true} showOrg />
    </section>
  );
}

async function Invite() {
  const supabase = await createClient();
  const [{ data: companies }, { data: suppliers }] = await Promise.all([
    supabase.from("companies").select("id, name").order("name"),
    supabase.from("suppliers").select("id, name").eq("kind", "supplier").order("name"),
  ]);
  return (
    <section className="card max-w-3xl">
      <h2 className="mb-1 font-display text-xl font-extrabold">Invite someone</h2>
      <p className="mb-5 text-sm text-muted">
        Company admins are named by each member company&apos;s owner. Company admins add their own employees from My Team.
        Supplier users see only their own supplier page.
      </p>
      <InviteForm roles={invitableRoles("group_admin")} companies={companies ?? []} suppliers={suppliers ?? []} />
    </section>
  );
}

async function Import({ what }: { what: "agreements" | "assets" | "webinars" }) {
  const supabase = await createClient();
  const switcher = (
    <nav aria-label="What to import" className="flex flex-wrap gap-2 text-sm">
      {(
        [
          ["agreements", "Pricing agreements"],
          ["assets", "Resources"],
          ["webinars", "Webinars"],
        ] as const
      ).map(([key, label]) => (
        <Link
          key={key}
          href={`/admin?tab=import&what=${key}`}
          aria-current={what === key ? "page" : undefined}
          className={`rounded-full border px-3 py-1 font-semibold no-underline ${what === key ? "border-ragco-blue bg-ragco-blue text-white hover:text-white" : "border-line bg-white text-gray-800"}`}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
  if (what === "webinars") {
    const configured = streamConfigured();
    const [{ data }, key] = await Promise.all([
      supabase.from("suppliers").select("id, name, kind").neq("kind", "general").order("name"),
      configured ? signingKey() : Promise.resolve(null),
    ]);
    return (
      <>
        {switcher}
        <WebinarsImportPanel suppliers={data ?? []} configured={configured} previews={Boolean(key)} />
      </>
    );
  }
  if (what === "assets") {
    const { data } = await supabase.from("asset_categories").select("id, slug, name").order("sort");
    return (
      <>
        {switcher}
        <AssetsImportPanel categories={data ?? []} />
      </>
    );
  }
  const { data } = await supabase.from("suppliers").select("id, name, slug, kind").order("name");
  return (
    <>
      {switcher}
      <ImportPanel suppliers={data ?? []} />
    </>
  );
}

async function Companies() {
  const supabase = await createClient();
  const [{ data: companies }, { data: admins }, { data: locations }] = await Promise.all([
    supabase.from("companies").select("id, name, users_see_agreements").order("name"),
    supabase.from("profiles").select("company_id, role, status, last_seen_at").in("role", ["company_admin", "member_user"]),
    supabase.from("locations").select("company_id"),
  ]);
  const stats = new Map<string, { admins: number; users: number; locations: number }>();
  for (const c of companies ?? []) stats.set(c.id, { admins: 0, users: 0, locations: 0 });
  for (const l of locations ?? []) stats.get(l.company_id)!.locations += 1;
  for (const p of admins ?? []) {
    if (!p.company_id || p.status !== "active") continue;
    const s = stats.get(p.company_id);
    if (!s) continue;
    if (p.role === "company_admin") s.admins += 1;
    else s.users += 1;
  }
  const missing = (companies ?? []).filter((c) => stats.get(c.id)!.admins === 0).length;

  return (
    <section className="card p-0">
      <div className="px-6 pb-4 pt-5">
        <h2 className="font-display text-xl font-extrabold">Member companies</h2>
        <p className="mt-1 text-sm text-muted">
          {missing} of {companies?.length ?? 0} companies don&apos;t have a company admin yet.{" "}
          <Link href="/admin?tab=invite">Invite one</Link>.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="table-head">
            <tr>
              <th scope="col">Company</th>
              <th scope="col">Locations</th>
              <th scope="col">Company admins</th>
              <th scope="col">Employees</th>
              <th scope="col">Employees see agreements</th>
            </tr>
          </thead>
          <tbody className="table-body">
            {(companies ?? []).map((c) => {
              const s = stats.get(c.id)!;
              return (
                <tr key={c.id}>
                  <th scope="row" className="font-semibold">{c.name}</th>
                  <td>{s.locations}</td>
                  <td>{s.admins ? s.admins : <span className="pill bg-amber-100 text-amber-900">Needed</span>}</td>
                  <td>{s.users}</td>
                  <td>{c.users_see_agreements ? "Yes" : "No"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

async function Activity() {
  const supabase = await createClient();
  const [{ data: entries }, { count: downloads }] = await Promise.all([
    supabase.from("audit_log").select("id, actor_id, actor_role, action, entity, entity_id, details, created_at").order("id", { ascending: false }).limit(150),
    supabase.from("download_log").select("id", { count: "exact", head: true }),
  ]);
  const actorIds = [...new Set((entries ?? []).map((e) => e.actor_id).filter(Boolean))] as string[];
  const { data: actors } = actorIds.length
    ? await supabase.from("profiles").select("id, full_name, email").in("id", actorIds)
    : { data: [] };
  const names = new Map((actors ?? []).map((a) => [a.id, a.full_name || a.email]));

  return (
    <section className="card p-0">
      <div className="px-6 pb-4 pt-5">
        <h2 className="font-display text-xl font-extrabold">Activity log</h2>
        <p className="mt-1 text-sm text-muted">
          The latest 150 changes to people, companies, suppliers, documents and assets. {downloads ?? 0} downloads recorded so far.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="table-head">
            <tr>
              <th scope="col">When</th>
              <th scope="col">Who</th>
              <th scope="col">What</th>
              <th scope="col">Details</th>
            </tr>
          </thead>
          <tbody className="table-body">
            {(entries ?? []).map((e) => (
              <tr key={e.id}>
                <td className="whitespace-nowrap text-muted">{formatDate(e.created_at)}</td>
                <td>
                  {e.actor_id ? names.get(e.actor_id) ?? "Unknown" : "System"}
                  {e.actor_role ? <div className="text-xs text-muted">{ROLE_LABELS[e.actor_role as AppRole]}</div> : null}
                </td>
                <td className="whitespace-nowrap">
                  {e.action} {e.entity.replace(/_/g, " ")}
                </td>
                <td className="max-w-[420px] truncate font-mono text-xs text-muted" title={JSON.stringify(e.details)}>
                  {summarize(e.details as Record<string, unknown>)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function summarize(details: Record<string, unknown>) {
  if ("title" in details) return String(details.title);
  if ("email" in details) return String(details.email);
  if ("name" in details) return String(details.name);
  return Object.keys(details).join(", ");
}
