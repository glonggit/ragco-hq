export type AppRole = "group_admin" | "company_admin" | "member_user" | "supplier_user";
export type UserStatus = "active" | "disabled";
export type DocArea = "pricing_agreements" | "supplier_page";
export type DocCategory = "price_file" | "agreement" | "other";
export const DOC_CATEGORIES: { value: DocCategory; label: string }[] = [
  { value: "price_file", label: "Price files" },
  { value: "agreement", label: "Agreement info" },
  { value: "other", label: "Other" },
];

export type Viewer = {
  id: string;
  email: string;
  fullName: string | null;
  role: AppRole;
  companyId: string | null;
  companyName: string | null;
  supplierId: string | null;
  supplierSlug: string | null;
  supplierName: string | null;
  canViewRebates: boolean;
  canSeeAgreements: boolean;
};

export type Company = { id: string; name: string; users_see_agreements: boolean };

export type Supplier = {
  id: string;
  name: string;
  slug: string;
  contact_name: string | null;
  contact_email: string | null;
  logo_file: string | null;
  kind: "supplier" | "partner" | "general";
  logo_path: string | null;
};

export type Profile = {
  id: string;
  email: string;
  full_name: string | null;
  role: AppRole;
  company_id: string | null;
  supplier_id: string | null;
  can_view_rebates: boolean;
  status: UserStatus;
  last_seen_at: string | null;
  created_at: string;
};

export type DocumentVersion = {
  id: string;
  document_id: string;
  version_no: number;
  file_name: string;
  mime_type: string | null;
  size_bytes: number | null;
  note: string | null;
  status: "pending" | "ready";
  uploaded_by: string;
  created_at: string;
};

export type AgreementDocument = {
  id: string;
  supplier_id: string;
  area: DocArea;
  title: string;
  description: string | null;
  current_version_id: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  possibly_outdated: boolean;
  source_path: string | null;
  category: DocCategory;
  document_versions: DocumentVersion[];
};

export type AssetCategory = { id: string; slug: string; name: string; description: string | null; sort: number };

export type Asset = {
  id: string;
  category_id: string;
  title: string;
  description: string | null;
  file_name: string;
  mime_type: string | null;
  size_bytes: number | null;
  status: "pending" | "ready";
  uploaded_by: string;
  company_id: string | null;
  collection: string | null;
  has_thumb: boolean;
  created_at: string;
  updated_at: string;
};

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };
