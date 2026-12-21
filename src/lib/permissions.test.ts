import { describe, expect, it } from "vitest";
import { canEditAsset, canEditDocument, homePathFor, invitableRoles, navFor, safeNextPath } from "./permissions";
import { cleanFileName, formatBytes, validateUpload, MAX_UPLOAD_BYTES } from "./files";
import { buildSeed, slugify, sqlText } from "../../scripts/generate-seed.mjs";
import setupLists from "../../supabase/data/setup-lists.json";

const base = { id: "u1", companyId: "c1", supplierId: null, supplierSlug: null, canSeeAgreements: true };

describe("navFor", () => {
  it("gives group admins the admin area", () => {
    expect(navFor({ ...base, role: "group_admin" }).map((n) => n.href)).toEqual(["/", "/pricing-agreements", "/resources", "/webinars", "/rebates", "/admin"]);
  });
  it("gives company admins My Team", () => {
    expect(navFor({ ...base, role: "company_admin" }).map((n) => n.href)).toContain("/team");
  });
  it("hides Pricing Agreements from member users their admin has not allowed", () => {
    const hrefs = navFor({ ...base, role: "member_user", canSeeAgreements: false }).map((n) => n.href);
    expect(hrefs).not.toContain("/pricing-agreements");
    expect(hrefs).toContain("/resources");
  });
  it("gives supplier users only their own page", () => {
    expect(navFor({ ...base, role: "supplier_user", supplierSlug: "dixon" })).toEqual([
      { href: "/pricing-agreements/dixon", label: "Our supplier page" },
    ]);
  });
});

describe("canEditDocument", () => {
  it("lets group admins edit both areas", () => {
    expect(canEditDocument({ role: "group_admin", supplierId: null }, "s1", "pricing_agreements")).toBe(true);
    expect(canEditDocument({ role: "group_admin", supplierId: null }, "s1", "supplier_page")).toBe(true);
  });
  it("lets a supplier edit only its own page", () => {
    const sup = { role: "supplier_user" as const, supplierId: "s1" };
    expect(canEditDocument(sup, "s1", "supplier_page")).toBe(true);
    expect(canEditDocument(sup, "s1", "pricing_agreements")).toBe(false);
    expect(canEditDocument(sup, "s2", "supplier_page")).toBe(false);
  });
  it("never lets members edit documents", () => {
    expect(canEditDocument({ role: "company_admin", supplierId: null }, "s1", "supplier_page")).toBe(false);
    expect(canEditDocument({ role: "member_user", supplierId: null }, "s1", "pricing_agreements")).toBe(false);
  });
});

describe("canEditAsset", () => {
  const asset = { uploaded_by: "u2", company_id: "c1" };
  it("lets the uploader and their company admin edit", () => {
    expect(canEditAsset({ id: "u2", role: "member_user", companyId: "c1" }, asset)).toBe(true);
    expect(canEditAsset({ id: "u3", role: "company_admin", companyId: "c1" }, asset)).toBe(true);
  });
  it("stops other members and suppliers", () => {
    expect(canEditAsset({ id: "u3", role: "member_user", companyId: "c1" }, asset)).toBe(false);
    expect(canEditAsset({ id: "u4", role: "company_admin", companyId: "c2" }, asset)).toBe(false);
    expect(canEditAsset({ id: "u2", role: "supplier_user", companyId: null }, asset)).toBe(false);
  });
});

describe("invitableRoles and redirects", () => {
  it("limits company admins to member users", () => {
    expect(invitableRoles("company_admin")).toEqual(["member_user"]);
    expect(invitableRoles("member_user")).toEqual([]);
    expect(invitableRoles("supplier_user")).toEqual([]);
  });
  it("sends suppliers to their page", () => {
    expect(homePathFor({ role: "supplier_user", supplierSlug: "proco" })).toBe("/pricing-agreements/proco");
    expect(homePathFor({ role: "member_user", supplierSlug: null })).toBe("/");
  });
  it("only allows same-site redirects", () => {
    expect(safeNextPath("/resources?category=brand")).toBe("/resources?category=brand");
    expect(safeNextPath("https://evil.example")).toBe("/");
    expect(safeNextPath("//evil.example")).toBe("/");
    expect(safeNextPath("/\\evil.example")).toBe("/");
    expect(safeNextPath(null, "/x")).toBe("/x");
  });
});

describe("files", () => {
  it("formats sizes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2.79 * 1024 * 1024)).toBe("2.8 MB");
    expect(formatBytes(577.54 * 1024 * 1024)).toBe("578 MB");
  });
  it("cleans file names the same way the database does", () => {
    expect(cleanFileName("../../evil name?.xlsx")).toBe(".._.._evil name_.xlsx");
    expect(cleanFileName("Dixon (2027) price sheet.pdf")).toBe("Dixon (2027) price sheet.pdf");
  });
  it("validates uploads", () => {
    expect(validateUpload({ name: "a.pdf", size: 0 })).toMatch(/empty/);
    expect(validateUpload({ name: "a.pdf", size: MAX_UPLOAD_BYTES + 1 })).toMatch(/up to/);
    expect(validateUpload({ name: "a.pdf", size: 10 })).toBeNull();
  });
});

describe("seed generator", () => {
  it("slugs supplier names", () => {
    expect(slugify("US Hose & Coupling")).toBe("us-hose-and-coupling");
    expect(slugify("Big River / Gore")).toBe("big-river-gore");
    expect(slugify("Dupage (Precision Brand)")).toBe("dupage-precision-brand");
  });
  it("escapes SQL text", () => {
    expect(sqlText("O'Brien")).toBe("'O''Brien'");
    expect(sqlText(null)).toBe("null");
    expect(sqlText("  ")).toBe("null");
  });
  it("builds the seed from the setup lists", () => {
    const { counts, sql } = buildSeed(setupLists);
    expect(counts).toEqual({ companies: 55, locations: 68, suppliers: 47 });
    expect(sql).toContain("'geoff@ragco.com'");
    expect(sql).toContain("'suzette@ragco.com'");
  });
});
