"use client";
import { useActionState, useState } from "react";
import { FormMessage } from "@/components/brand";
import { removeWebinar, updateWebinar } from "../actions";

type W = { id: string; title: string; description: string | null; supplier_id: string | null; recorded_on: string | null };

export function WebinarAdmin({ webinar, suppliers }: { webinar: W; suppliers: { id: string; name: string }[] }) {
  const [editing, setEditing] = useState(false);
  const [state, action, pending] = useActionState(updateWebinar, null);
  return (
    <div className="mt-5 space-y-3 border-t border-line pt-4">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary btn-sm" onClick={() => setEditing(!editing)}>
          Edit details
        </button>
        <form
          action={removeWebinar}
          onSubmit={(e) => {
            if (!confirm(`Remove “${webinar.title}”? The video is deleted from Cloudflare and can't be brought back.`)) e.preventDefault();
          }}
        >
          <input type="hidden" name="webinar_id" value={webinar.id} />
          <button className="btn-danger btn-sm">Remove</button>
        </form>
      </div>
      {editing ? (
        <form action={action} className="grid gap-3 rounded-xl border border-line bg-mist/50 p-4 sm:grid-cols-2">
          <input type="hidden" name="webinar_id" value={webinar.id} />
          <div className="sm:col-span-2">
            <label className="label" htmlFor="w-title">Title</label>
            <input className="field" id="w-title" name="title" defaultValue={webinar.title} required maxLength={200} />
          </div>
          <div>
            <label className="label" htmlFor="w-supplier">Presented by</label>
            <select className="field" id="w-supplier" name="supplier_id" defaultValue={webinar.supplier_id ?? ""}>
              <option value="">Ragco / not a supplier</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="w-date">Recorded on</label>
            <input className="field" id="w-date" name="recorded_on" type="date" defaultValue={webinar.recorded_on ?? ""} />
          </div>
          <div className="sm:col-span-2">
            <label className="label" htmlFor="w-desc">Description</label>
            <textarea className="field" id="w-desc" name="description" rows={3} maxLength={2000} defaultValue={webinar.description ?? ""} />
          </div>
          <div className="sm:col-span-2 space-y-2">
            <FormMessage state={state} />
            <button className="btn-primary btn-sm" disabled={pending}>{pending ? "Saving…" : "Save"}</button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
