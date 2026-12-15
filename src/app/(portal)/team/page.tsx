import type { Metadata } from "next";
import { PageHero } from "@/components/page-hero";
import { InviteForm } from "@/components/invite-form";
import { PeopleTable } from "@/components/people-table";
import { requireViewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { Company, Profile } from "@/lib/types";
import { setAgreementVisibilityAction } from "./actions";

export const metadata: Metadata = { title: "My Team" };

export default async function TeamPage() {
  const viewer = await requireViewer(["company_admin"]);
  const supabase = await createClient();

  const [{ data: company }, { data: people }, { data: locations }] = await Promise.all([
    supabase.from("companies").select("id, name, users_see_agreements").eq("id", viewer.companyId!).single<Company>(),
    supabase
      .from("profiles")
      .select("id, email, full_name, role, company_id, supplier_id, can_view_rebates, status, last_seen_at, created_at")
      .eq("company_id", viewer.companyId!)
      .order("status")
      .order("full_name"),
    supabase.from("locations").select("id, name, address").eq("company_id", viewer.companyId!).order("name"),
  ]);

  return (
    <>
      <PageHero eyebrow={company?.name ?? "Your company"} title="My Team">
        Add and remove your employees, and decide who can see your company&apos;s rebate numbers.
      </PageHero>

      <div className="flex flex-wrap items-start gap-6">
        <section className="card min-w-0 flex-[999_1_640px] p-0">
          <div className="px-6 pb-4 pt-5">
            <h2 className="font-display text-xl font-extrabold">People</h2>
            <p className="mt-1 text-sm text-muted">
              Removing someone signs them out of Ragco HQ for good. You can restore them later.
            </p>
          </div>
          <PeopleTable
            people={(people ?? []) as Profile[]}
            viewerId={viewer.id}
            manageable={(p) => p.role === "member_user"}
          />
        </section>

        <aside className="flex flex-[1_1_320px] flex-col gap-6">
          <section className="card">
            <h2 className="mb-1 font-display text-lg font-extrabold">Add an employee</h2>
            <p className="mb-4 text-sm text-muted">They&apos;ll get an email to set their password.</p>
            <InviteForm roles={["member_user"]} />
          </section>

          {company ? (
            <section className="card">
              <h2 className="mb-1 font-display text-lg font-extrabold">Pricing agreements</h2>
              <p className="text-sm text-muted">
                {company.users_see_agreements
                  ? "Your employees can view and download Ragco's pricing agreements."
                  : "Only company admins can see Ragco's pricing agreements."}
              </p>
              <form action={setAgreementVisibilityAction} className="mt-4">
                <input type="hidden" name="company_id" value={company.id} />
                <input type="hidden" name="users_see_agreements" value={String(!company.users_see_agreements)} />
                <button className="btn-secondary">
                  {company.users_see_agreements ? "Hide from employees" : "Show to employees"}
                </button>
              </form>
            </section>
          ) : null}

          <section className="card">
            <h2 className="mb-3 font-display text-lg font-extrabold">Locations</h2>
            <ul className="space-y-2 text-sm">
              {(locations ?? []).map((l) => (
                <li key={l.id}>
                  <div className="font-semibold">{l.name}</div>
                  <div className="text-muted">{l.address}</div>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-muted">To change a location, contact the Ragco office.</p>
          </section>
        </aside>
      </div>
    </>
  );
}
