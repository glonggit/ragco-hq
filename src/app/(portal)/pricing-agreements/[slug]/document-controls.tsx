"use client";
import { useActionState, useState } from "react";
import { FileUploadForm } from "@/components/file-upload-form";
import { FormMessage } from "@/components/brand";
import { DOC_CATEGORIES, type DocCategory } from "@/lib/types";
import {
  prepareNewDocument,
  prepareNewVersion,
  publishVersion,
  removeDocument,
  setPossiblyOutdated,
  updateDocumentDetails,
} from "../actions";

type Doc = { id: string; title: string; description: string | null; category: DocCategory; possiblyOutdated?: boolean };

function CategorySelect({ id, defaultValue }: { id: string; defaultValue?: DocCategory }) {
  return (
    <div>
      <label className="label" htmlFor={id}>Type of file</label>
      <select className="field" id={id} name="category" defaultValue={defaultValue ?? ""} required>
        {defaultValue ? null : <option value="" disabled>Choose…</option>}
        {DOC_CATEGORIES.map((c) => (
          <option key={c.value} value={c.value}>{c.value === "other" ? "Other (brochures, catalogs, maps…)" : c.label.replace(/s$/, "")}</option>
        ))}
      </select>
    </div>
  );
}

/** Editor tools for one document: new version, edit details, remove. */
export function DocumentControls({ doc, isAdmin = false }: { doc: Doc; isAdmin?: boolean }) {
  const [open, setOpen] = useState<"none" | "version" | "details">("none");
  const [state, action, pending] = useActionState(updateDocumentDetails, null);

  return (
    <div className="mt-3 space-y-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary btn-sm" onClick={() => setOpen(open === "version" ? "none" : "version")}>
          Upload new version
        </button>
        <button type="button" className="btn-secondary btn-sm" onClick={() => setOpen(open === "details" ? "none" : "details")}>
          Edit details
        </button>
        <form
          action={removeDocument}
          onSubmit={(e) => {
            if (!confirm(`Remove “${doc.title}”? Its history is kept for Ragco admins.`)) e.preventDefault();
          }}
        >
          <input type="hidden" name="document_id" value={doc.id} />
          <button className="btn-danger btn-sm">Remove</button>
        </form>
        {isAdmin ? (
          <form action={setPossiblyOutdated}>
            <input type="hidden" name="document_id" value={doc.id} />
            <input type="hidden" name="possibly_outdated" value={String(!doc.possiblyOutdated)} />
            <button className="btn-secondary btn-sm">{doc.possiblyOutdated ? "Clear outdated label" : "Mark possibly outdated"}</button>
          </form>
        ) : null}
      </div>

      {open === "version" && (
        <div className="rounded-xl border border-line bg-mist/50 p-4">
          <FileUploadForm prepare={prepareNewVersion} publish={publishVersion} submitLabel="Upload version" onDone={() => setOpen("none")}>
            <input type="hidden" name="document_id" value={doc.id} />
            <div>
              <label className="label" htmlFor={`note-${doc.id}`}>What changed? (optional)</label>
              <input className="field" id={`note-${doc.id}`} name="note" maxLength={500} placeholder="e.g. 2027 pricing, effective Jan 1" />
            </div>
          </FileUploadForm>
        </div>
      )}

      {open === "details" && (
        <form action={action} className="space-y-3 rounded-xl border border-line bg-mist/50 p-4">
          <input type="hidden" name="document_id" value={doc.id} />
          <div>
            <label className="label" htmlFor={`title-${doc.id}`}>Title</label>
            <input className="field" id={`title-${doc.id}`} name="title" defaultValue={doc.title} required maxLength={200} />
          </div>
          <CategorySelect id={`cat-${doc.id}`} defaultValue={doc.category} />
          <div>
            <label className="label" htmlFor={`desc-${doc.id}`}>Description</label>
            <textarea className="field" id={`desc-${doc.id}`} name="description" defaultValue={doc.description ?? ""} rows={2} maxLength={2000} />
          </div>
          <FormMessage state={state} />
          <button className="btn-primary btn-sm" disabled={pending}>{pending ? "Saving…" : "Save details"}</button>
        </form>
      )}
    </div>
  );
}

export function AddDocumentForm({ supplierId, area, label }: { supplierId: string; area: "pricing_agreements" | "supplier_page"; label: string }) {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button type="button" className="btn-primary" onClick={() => setOpen(true)}>
        {label}
      </button>
    );
  return (
    <div className="rounded-xl border border-line bg-mist/50 p-4">
      <FileUploadForm prepare={prepareNewDocument} publish={publishVersion} submitLabel="Add document" onDone={() => setOpen(false)}>
        <input type="hidden" name="supplier_id" value={supplierId} />
        <input type="hidden" name="area" value={area} />
        <div>
          <label className="label" htmlFor={`new-title-${area}`}>Title</label>
          <input className="field" id={`new-title-${area}`} name="title" required maxLength={200} placeholder="e.g. 2027 price sheet" />
        </div>
        <CategorySelect id={`new-cat-${area}`} />
        <div>
          <label className="label" htmlFor={`new-desc-${area}`}>Description (optional)</label>
          <textarea className="field" id={`new-desc-${area}`} name="description" rows={2} maxLength={2000} />
        </div>
      </FileUploadForm>
      <button type="button" className="mt-3 text-sm font-semibold text-ragco-blue" onClick={() => setOpen(false)}>
        Cancel
      </button>
    </div>
  );
}
