"use client";
import { useActionState, useState } from "react";
import { FormMessage } from "@/components/brand";
import { inviteAction } from "@/app/(portal)/team/actions";
import { ROLE_LABELS } from "@/lib/permissions";
import type { AppRole } from "@/lib/types";

type Option = { id: string; name: string };

/**
 * Group admins pick any role, company or supplier. Company admins get a
 * fixed form for their own employees (the server enforces the same).
 */
export function InviteForm({
  roles,
  companies = [],
  suppliers = [],
}: {
  roles: AppRole[];
  companies?: Option[];
  suppliers?: Option[];
}) {
  const [state, action, pending] = useActionState(inviteAction, null);
  const [role, setRole] = useState<AppRole>(roles[0]);
  const memberRole = role === "company_admin" || role === "member_user";

  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="inv-email">Email</label>
          <input className="field" id="inv-email" name="email" type="email" required autoComplete="off" />
        </div>
        <div>
          <label className="label" htmlFor="inv-name">Name</label>
          <input className="field" id="inv-name" name="full_name" maxLength={200} autoComplete="off" />
        </div>
      </div>

      {roles.length > 1 ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="inv-role">Role</label>
            <select className="field" id="inv-role" name="role" value={role} onChange={(e) => setRole(e.target.value as AppRole)}>
              {roles.map((r) => (
                <option key={r} value={r}>{ROLE_LABELS[r]}</option>
              ))}
            </select>
          </div>
          {memberRole && (
            <div>
              <label className="label" htmlFor="inv-company">Member company</label>
              <select className="field" id="inv-company" name="company_id" required defaultValue="">
                <option value="" disabled>Choose…</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          )}
          {role === "supplier_user" && (
            <div>
              <label className="label" htmlFor="inv-supplier">Supplier</label>
              <select className="field" id="inv-supplier" name="supplier_id" required defaultValue="">
                <option value="" disabled>Choose…</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
          )}
        </div>
      ) : (
        <input type="hidden" name="role" value={roles[0]} />
      )}

      {role === "member_user" && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="can_view_rebates" />
          Can see the company&apos;s rebate numbers
        </label>
      )}

      <FormMessage state={state} />
      <button className="btn-primary" disabled={pending}>{pending ? "Sending…" : "Send invitation"}</button>
    </form>
  );
}
