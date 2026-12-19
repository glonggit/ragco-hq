"use client";
import { useActionState, useState } from "react";
import { FileUploadForm } from "@/components/file-upload-form";
import { FormMessage } from "@/components/brand";
import type { AssetCategory } from "@/lib/types";
import { prepareAsset, publishAsset, removeAsset, updateAsset } from "./actions";

export function UploadAssetForm({
  categories,
  defaultCategoryId,
  defaultCollection,
  collections = [],
}: {
  categories: AssetCategory[];
  defaultCategoryId?: string;
  defaultCollection?: string;
  collections?: string[];
}) {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button type="button" className="btn-primary" onClick={() => setOpen(true)}>
        Upload a file
      </button>
    );
  return (
    <div className="card w-full">
      <h2 className="mb-4 font-display text-lg font-extrabold">Upload a file</h2>
      <FileUploadForm prepare={prepareAsset} publish={publishAsset} submitLabel="Upload" onDone={() => setOpen(false)}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="asset-category">Category</label>
            <select className="field" id="asset-category" name="category_id" defaultValue={defaultCategoryId ?? ""} required>
              <option value="" disabled>Choose…</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="asset-title">Title</label>
            <input className="field" id="asset-title" name="title" required maxLength={200} />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="asset-group">Group (optional)</label>
          <input
            className="field"
            id="asset-group"
            name="collection"
            maxLength={200}
            defaultValue={defaultCollection}
            list="asset-groups"
            placeholder="e.g. 2027 Marketing Conference"
          />
          <datalist id="asset-groups">
            {collections.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </div>
        <div>
          <label className="label" htmlFor="asset-desc">Description (optional)</label>
          <textarea className="field" id="asset-desc" name="description" rows={2} maxLength={2000} />
        </div>
      </FileUploadForm>
      <button type="button" className="mt-3 text-sm font-semibold text-ragco-blue" onClick={() => setOpen(false)}>
        Cancel
      </button>
    </div>
  );
}

export function AssetControls({
  asset,
  categories,
}: {
  asset: { id: string; title: string; description: string | null; category_id: string; collection: string | null };
  categories: AssetCategory[];
}) {
  const [editing, setEditing] = useState(false);
  const [state, action, pending] = useActionState(updateAsset, null);

  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary btn-sm" onClick={() => setEditing(!editing)}>
          Edit
        </button>
        <form
          action={removeAsset}
          onSubmit={(e) => {
            if (!confirm(`Remove “${asset.title}”?`)) e.preventDefault();
          }}
        >
          <input type="hidden" name="asset_id" value={asset.id} />
          <button className="btn-danger btn-sm">Remove</button>
        </form>
      </div>
      {editing && (
        <form action={action} className="space-y-3 rounded-xl border border-line bg-mist/50 p-4">
          <input type="hidden" name="asset_id" value={asset.id} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor={`cat-${asset.id}`}>Category</label>
              <select className="field" id={`cat-${asset.id}`} name="category_id" defaultValue={asset.category_id}>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor={`t-${asset.id}`}>Title</label>
              <input className="field" id={`t-${asset.id}`} name="title" defaultValue={asset.title} required maxLength={200} />
            </div>
          </div>
          <div>
            <label className="label" htmlFor={`g-${asset.id}`}>Group</label>
            <input className="field" id={`g-${asset.id}`} name="collection" defaultValue={asset.collection ?? ""} maxLength={200} />
          </div>
          <div>
            <label className="label" htmlFor={`d-${asset.id}`}>Description</label>
            <textarea className="field" id={`d-${asset.id}`} name="description" defaultValue={asset.description ?? ""} rows={2} maxLength={2000} />
          </div>
          <FormMessage state={state} />
          <button className="btn-primary btn-sm" disabled={pending}>{pending ? "Saving…" : "Save"}</button>
        </form>
      )}
    </div>
  );
}
