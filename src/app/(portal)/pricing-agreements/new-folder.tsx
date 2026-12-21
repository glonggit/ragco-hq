"use client";
import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { FormMessage } from "@/components/brand";
import { createFolder } from "./actions";

/** Ragco admins: add a supplier or partner folder, then go straight to it to add files and a logo. */
export function NewFolderButton() {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(createFolder, null);
  const router = useRouter();

  useEffect(() => {
    if (state?.ok && state.slug) router.push(`/pricing-agreements/${state.slug}`);
  }, [state, router]);

  if (!open) {
    return (
      <button type="button" className="btn bg-white text-ragco-blue hover:bg-mist" onClick={() => setOpen(true)}>
        New folder
      </button>
    );
  }
  return (
    <form action={action} className="w-80 space-y-3 rounded-xl bg-white p-4 text-gray-900 shadow-lg">
      <div>
        <label className="label" htmlFor="folder-name">Name</label>
        <input className="field" id="folder-name" name="name" required maxLength={120} placeholder="e.g. Acme Hose" autoFocus />
      </div>
      <fieldset>
        <legend className="label">Type</legend>
        <div className="flex gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input type="radio" name="kind" value="supplier" defaultChecked /> Supplier
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="kind" value="partner" /> Partner program
          </label>
        </div>
      </fieldset>
      <FormMessage state={state} />
      <div className="flex gap-2">
        <button className="btn-primary btn-sm" disabled={pending}>{pending ? "Adding…" : "Add folder"}</button>
        <button type="button" className="btn-secondary btn-sm" onClick={() => setOpen(false)}>Cancel</button>
      </div>
      <p className="text-xs text-muted">Next you&apos;ll go to the new folder to add files and a logo.</p>
    </form>
  );
}
