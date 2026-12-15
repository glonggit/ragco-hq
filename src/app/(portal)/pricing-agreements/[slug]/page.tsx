import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHero } from "@/components/page-hero";
import { requireViewer } from "@/lib/auth";
import { canEditDocument } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { formatBytes, formatDate } from "@/lib/files";
import { logoFor } from "@/lib/logos";
import { DOC_CATEGORIES, type AgreementDocument, type DocArea, type Supplier, type Viewer } from "@/lib/types";
import { AddDocumentForm, DocumentControls } from "./document-controls";
import { LogoControls } from "./logo-controls";

export const metadata: Metadata = { title: "Supplier" };

export default async function SupplierPage({ params }: PageProps<"/pricing-agreements/[slug]">) {
  const viewer = await requireViewer();
  const { slug } = await params;
  const supabase = await createClient();

  // RLS: supplier users can only load their own supplier.
  const { data: supplier } = await supabase
    .from("suppliers")
    .select("id, name, slug, contact_name, contact_email, logo_file, kind, logo_path")
    .eq("slug", slug)
    .maybeSingle<Supplier>();
  if (!supplier) notFound();

  const isSupplier = viewer.role === "supplier_user";
  if (!isSupplier && !viewer.canSeeAgreements) {
    return (
      <>
        <PageHero eyebrow="Pricing Agreements" title={supplier.name} />
        <div className="card text-sm">Your company admin hasn&apos;t turned on pricing agreement access for your account.</div>
      </>
    );
  }

  // documents and document_versions are linked both ways (versions belong to a
  // document; a document points at its current version), so name the link.
  const { data, error } = await supabase
    .from("documents")
    .select(
      "id, supplier_id, area, title, description, current_version_id, created_at, updated_at, deleted_at, possibly_outdated, source_path, category, document_versions!document_versions_document_id_fkey(id, document_id, version_no, file_name, mime_type, size_bytes, note, status, uploaded_by, created_at)",
    )
    .eq("supplier_id", supplier.id)
    .order("title");
  if (error) throw new Error(`Could not load documents: ${error.message}`);
  const docs = (data ?? []) as AgreementDocument[];

  let uploaderNames = new Map<string, string>();
  if (viewer.role === "group_admin") {
    const ids = [...new Set(docs.flatMap((d) => d.document_versions.map((v) => v.uploaded_by)))];
    if (ids.length) {
      const { data: people } = await supabase.from("profiles").select("id, full_name, email").in("id", ids);
      uploaderNames = new Map((people ?? []).map((p) => [p.id, p.full_name || p.email]));
    }
  }

  const live = docs.filter((d) => !d.deleted_at);
  const removed = docs.filter((d) => d.deleted_at);

  return (
    <>
      <PageHero
        eyebrow={isSupplier ? "Your supplier page" : supplier.kind === "partner" ? "Partner program" : "Pricing Agreements"}
        title={supplier.kind === "general" ? "Ragco program documents" : supplier.name}
        actions={
          logoFor(supplier) ? (
            <span className="relative block h-24 w-56 rounded-xl bg-white p-3">
              <span className="relative block h-full w-full">
                <Image src={logoFor(supplier)!} alt={`${supplier.name} logo`} fill unoptimized className="object-contain" sizes="224px" />
              </span>
            </span>
          ) : undefined
        }
      >
        {supplier.kind === "general" ? (
          <>The agreement reference guide and other documents that apply across Ragco&apos;s supplier programs.</>
        ) : supplier.kind === "partner" ? (
          <>Ragco&apos;s agreement with {supplier.name} and related documents for members.</>
        ) : isSupplier ? (
          <>Post and update your price sheets, agreements and product information here. Ragco members can view and download them. Every change is kept and the Ragco office is notified.</>
        ) : (
          <>Ragco&apos;s agreements with {supplier.name}, and the documents {supplier.name} posts for members.</>
        )}
      </PageHero>

      {viewer.role === "group_admin" || (isSupplier && viewer.supplierId === supplier.id) ? (
        <LogoControls supplierId={supplier.id} supplierName={supplier.name} hasUploadedLogo={Boolean(supplier.logo_path)} />
      ) : null}

      {!isSupplier && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <Link href="/pricing-agreements">← All suppliers</Link>
          {supplier.contact_name || supplier.contact_email ? (
            <span className="text-muted">
              Supplier contact: {supplier.contact_name ?? ""}{" "}
              {supplier.contact_email ? <a href={`mailto:${supplier.contact_email}`}>{supplier.contact_email}</a> : null}
            </span>
          ) : null}
        </div>
      )}

      <DocumentSection
        title={supplier.kind === "supplier" ? "Ragco pricing agreements" : "Documents"}
        intro={isSupplier ? "Posted by the Ragco office. View only." : "Posted by the Ragco office. View and download only."}
        area="pricing_agreements"
        docs={live.filter((d) => d.area === "pricing_agreements")}
        supplier={supplier}
        viewer={viewer}
        uploaderNames={uploaderNames}
      />
      {supplier.kind === "supplier" ? (
      <DocumentSection
        title={isSupplier ? "Your documents" : `From ${supplier.name}`}
        intro={isSupplier ? "Price sheets, agreement documents and product information you post for Ragco members." : "Price sheets and product information posted by the supplier."}
        area="supplier_page"
        docs={live.filter((d) => d.area === "supplier_page")}
        supplier={supplier}
        viewer={viewer}
        uploaderNames={uploaderNames}
      />
      ) : null}

      {viewer.role === "group_admin" && removed.length > 0 && (
        <details className="card">
          <summary className="cursor-pointer font-display text-lg font-extrabold">Removed documents ({removed.length})</summary>
          <p className="mt-1 text-sm text-muted">Only Ragco admins see these. Every version is kept.</p>
          <ul className="mt-4 divide-y divide-line">
            {removed.map((d) => (
              <li key={d.id} className="py-3">
                <DocumentRow doc={d} canEdit={false} uploaderNames={uploaderNames} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function DocumentSection({
  title,
  intro,
  area,
  docs,
  supplier,
  viewer,
  uploaderNames,
}: {
  title: string;
  intro: string;
  area: DocArea;
  docs: AgreementDocument[];
  supplier: Supplier;
  viewer: Viewer;
  uploaderNames: Map<string, string>;
}) {
  const canEdit = canEditDocument(viewer, supplier.id, area);
  // Readers only see documents with a finished upload.
  const visible = canEdit ? docs : docs.filter((d) => d.current_version_id);

  return (
    <section className="card p-0">
      <div className="flex flex-wrap items-start justify-between gap-3 px-6 pb-4 pt-5">
        <div>
          <h2 className="font-display text-xl font-extrabold">{title}</h2>
          <p className="mt-1 text-sm text-muted">{intro}</p>
        </div>
        {canEdit ? (
          <AddDocumentForm supplierId={supplier.id} area={area} label={area === "pricing_agreements" ? "Add agreement" : "Add document"} />
        ) : null}
      </div>
      {visible.length === 0 ? (
        <p className="border-t border-line px-6 py-5 text-sm text-muted">Nothing posted yet.</p>
      ) : (
        DOC_CATEGORIES.map((c) => {
          const group = visible.filter((d) => d.category === c.value);
          if (group.length === 0) return null;
          return (
            <div key={c.value} className="border-t border-line">
              <h3 className="flex items-center gap-2 bg-mist/60 px-6 py-2.5 text-xs font-bold uppercase tracking-wider text-navy">
                {c.label}
                <span className="pill bg-white text-muted">{group.length}</span>
              </h3>
              <ul className="divide-y divide-line border-t border-line">
                {group.map((d) => (
                  <li key={d.id} className="px-6 py-4">
                    <DocumentRow doc={d} canEdit={canEdit} uploaderNames={uploaderNames} isAdmin={viewer.role === "group_admin"} />
                  </li>
                ))}
              </ul>
            </div>
          );
        })
      )}
    </section>
  );
}

function DocumentRow({
  doc,
  canEdit,
  uploaderNames,
  isAdmin = false,
}: {
  doc: AgreementDocument;
  canEdit: boolean;
  uploaderNames: Map<string, string>;
  isAdmin?: boolean;
}) {
  const versions = [...doc.document_versions].filter((v) => v.status === "ready").sort((a, b) => b.version_no - a.version_no);
  const current = versions.find((v) => v.id === doc.current_version_id) ?? versions[0];

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-semibold">
            {doc.title}
            {doc.possibly_outdated ? (
              <span className="pill ml-2 bg-amber-100 align-middle text-amber-900" title="This file may be out of date. Check with the Ragco office before relying on it.">
                Possibly outdated
              </span>
            ) : null}
          </div>
          {doc.description ? <p className="mt-0.5 text-sm text-muted">{doc.description}</p> : null}
          {current ? (
            <p className="mt-1 text-xs text-muted">
              {current.file_name} · {formatBytes(current.size_bytes)} · version {current.version_no} · {formatDate(current.created_at)}
            </p>
          ) : (
            <p className="mt-1 text-xs font-semibold text-amber-800">Upload not finished. Upload a version or remove this entry.</p>
          )}
        </div>
        {current ? (
          <a className="btn-secondary btn-sm" href={`/api/files/document/${current.id}`}>
            Download
          </a>
        ) : null}
      </div>

      {versions.length > 1 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer font-semibold text-ragco-blue">Version history ({versions.length})</summary>
          <ol className="mt-2 space-y-1.5 border-l-2 border-line pl-4">
            {versions.map((v) => (
              <li key={v.id} className="text-xs text-muted">
                <a href={`/api/files/document/${v.id}`} className="font-semibold">Version {v.version_no}</a> · {v.file_name} ·{" "}
                {formatDate(v.created_at)}
                {uploaderNames.get(v.uploaded_by) ? <> · {uploaderNames.get(v.uploaded_by)}</> : null}
                {v.note ? <> · “{v.note}”</> : null}
              </li>
            ))}
          </ol>
        </details>
      )}

      {canEdit ? (
        <DocumentControls
          doc={{ id: doc.id, title: doc.title, description: doc.description, category: doc.category, possiblyOutdated: doc.possibly_outdated }}
          isAdmin={isAdmin}
        />
      ) : null}
    </div>
  );
}
