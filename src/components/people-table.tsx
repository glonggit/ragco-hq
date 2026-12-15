import { setAccessAction } from "@/app/(portal)/team/actions";
import { ROLE_LABELS } from "@/lib/permissions";
import { formatDate } from "@/lib/files";
import type { Profile } from "@/lib/types";
import { ResendInviteButton } from "./resend-invite-button";

type Row = Profile & { org?: string | null };

function statusPill(p: Row) {
  if (p.status === "disabled") return <span className="pill bg-red-100 text-red-800">Removed</span>;
  if (!p.last_seen_at) return <span className="pill bg-amber-100 text-amber-900">Invite sent</span>;
  return <span className="pill bg-green-100 text-green-800">Active</span>;
}

/**
 * `manageable(p)` says whether the viewer may change this person. The
 * database checks again on every change.
 */
export function PeopleTable({
  people,
  viewerId,
  manageable,
  showOrg = false,
}: {
  people: Row[];
  viewerId: string;
  manageable: (p: Row) => boolean;
  showOrg?: boolean;
}) {
  if (people.length === 0) return <p className="px-6 py-5 text-sm text-muted">No one yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-sm">
        <thead className="table-head">
          <tr>
            <th scope="col">Name</th>
            {showOrg ? <th scope="col">Company / supplier</th> : null}
            <th scope="col">Role</th>
            <th scope="col">Status</th>
            <th scope="col">Rebates</th>
            <th scope="col">Last signed in</th>
            <th scope="col"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody className="table-body">
          {people.map((p) => {
            const canManage = manageable(p) && p.id !== viewerId;
            const rebatesFixed = p.role !== "member_user";
            return (
              <tr key={p.id}>
                <th scope="row" className="font-semibold">
                  {p.full_name || "—"}
                  <div className="text-xs font-normal text-muted">{p.email}</div>
                </th>
                {showOrg ? <td className="text-muted">{p.org ?? "Ragco"}</td> : null}
                <td>{ROLE_LABELS[p.role]}</td>
                <td>{statusPill(p)}</td>
                <td>
                  {rebatesFixed ? (
                    <span className="text-muted">{p.role === "supplier_user" ? "Never" : "Always"}</span>
                  ) : canManage ? (
                    <form action={setAccessAction}>
                      <input type="hidden" name="user_id" value={p.id} />
                      <input type="hidden" name="can_view_rebates" value={String(!p.can_view_rebates)} />
                      <button className="btn-secondary btn-sm" aria-label={`${p.can_view_rebates ? "Hide" : "Show"} rebates for ${p.email}`}>
                        {p.can_view_rebates ? "Allowed · turn off" : "Hidden · allow"}
                      </button>
                    </form>
                  ) : (
                    <span>{p.can_view_rebates ? "Allowed" : "Hidden"}</span>
                  )}
                </td>
                <td className="text-muted">{p.last_seen_at ? formatDate(p.last_seen_at) : "Not yet"}</td>
                <td>
                  <div className="flex flex-wrap justify-end gap-2">
                    {canManage && p.status === "active" && !p.last_seen_at ? <ResendInviteButton email={p.email} /> : null}
                    {canManage ? (
                      <form action={setAccessAction}>
                        <input type="hidden" name="user_id" value={p.id} />
                        <input type="hidden" name="status" value={p.status === "active" ? "disabled" : "active"} />
                        <button className={p.status === "active" ? "btn-danger btn-sm" : "btn-secondary btn-sm"}>
                          {p.status === "active" ? "Remove" : "Restore"}
                        </button>
                      </form>
                    ) : null}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
