// UI-side permission helpers. These decide what to show; the database (RLS
// and the functions in supabase/migrations) decides what is allowed.
import type { AppRole, DocArea, Viewer } from "./types";

export const ROLE_LABELS: Record<AppRole, string> = {
  group_admin: "Ragco admin",
  company_admin: "Company admin",
  member_user: "Member user",
  supplier_user: "Supplier user",
};

export type NavItem = { href: string; label: string };

export function navFor(viewer: Pick<Viewer, "role" | "canSeeAgreements" | "supplierSlug">): NavItem[] {
  switch (viewer.role) {
    case "group_admin":
      return [
        { href: "/", label: "Dashboard" },
        { href: "/pricing-agreements", label: "Pricing Agreements" },
        { href: "/resources", label: "Resources" },
        { href: "/webinars", label: "Webinars" },
        { href: "/rebates", label: "Rebates" },
        { href: "/admin", label: "Admin" },
      ];
    case "company_admin":
      return [
        { href: "/", label: "Dashboard" },
        { href: "/pricing-agreements", label: "Pricing Agreements" },
        { href: "/resources", label: "Resources" },
        { href: "/webinars", label: "Webinars" },
        { href: "/team", label: "My Team" },
      ];
    case "member_user":
      return [
        { href: "/", label: "Dashboard" },
        ...(viewer.canSeeAgreements ? [{ href: "/pricing-agreements", label: "Pricing Agreements" }] : []),
        { href: "/resources", label: "Resources" },
        { href: "/webinars", label: "Webinars" },
      ];
    case "supplier_user":
      return viewer.supplierSlug
        ? [{ href: `/pricing-agreements/${viewer.supplierSlug}`, label: "Our supplier page" }]
        : [];
  }
}

export function isMember(role: AppRole) {
  return role === "company_admin" || role === "member_user";
}

/** Mirrors public.can_edit_document(). */
export function canEditDocument(viewer: Pick<Viewer, "role" | "supplierId">, supplierId: string, area: DocArea) {
  if (viewer.role === "group_admin") return true;
  return area === "supplier_page" && viewer.role === "supplier_user" && viewer.supplierId === supplierId;
}

/** Mirrors public.can_edit_asset(). */
export function canEditAsset(
  viewer: Pick<Viewer, "id" | "role" | "companyId">,
  asset: { uploaded_by: string; company_id: string | null },
) {
  if (viewer.role === "group_admin") return true;
  if (!isMember(viewer.role)) return false;
  if (asset.uploaded_by === viewer.id) return true;
  return viewer.role === "company_admin" && asset.company_id !== null && asset.company_id === viewer.companyId;
}

/** Which roles a viewer may invite, and into what. */
export function invitableRoles(role: AppRole): AppRole[] {
  if (role === "group_admin") return ["group_admin", "company_admin", "member_user", "supplier_user"];
  if (role === "company_admin") return ["member_user"];
  return [];
}

/** Where to send someone after they sign in. */
export function homePathFor(viewer: Pick<Viewer, "role" | "supplierSlug">) {
  if (viewer.role === "supplier_user" && viewer.supplierSlug) return `/pricing-agreements/${viewer.supplierSlug}`;
  return "/";
}

/** Only allow same-site relative redirects. */
export function safeNextPath(next: string | null | undefined, fallback = "/") {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  return next;
}
