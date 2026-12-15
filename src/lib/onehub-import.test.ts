import { describe, expect, it } from "vitest";
import {
  GENERAL_FOLDER,
  isJunk,
  looksOutdated,
  matchSupplier,
  mimeFor,
  planImport,
  stripCommonRoot,
  titleFor,
} from "./onehub-import";
import { slugify } from "../../scripts/generate-seed.mjs";
import setupLists from "../../supabase/data/setup-lists.json";

// Suppliers as they stand after migration 4.
const ADDED: [string, string, string][] = [
  ["ABL Materials", "abl-materials", "supplier"],
  ["Adaptall", "adaptall", "supplier"],
  ["Banjo Valve (CIR)", "banjo-valve-cir", "supplier"],
  ["Donit", "donit", "supplier"],
  ["GRT Rubber", "grt-rubber", "supplier"],
  ["LGV Coupling", "lgv-coupling", "supplier"],
  ["Omax", "omax", "supplier"],
  ["Pacific Echo / Sun Flow", "pacific-echo-sun-flow", "supplier"],
  ["PCI (Pressure Components)", "pci-pressure-components", "supplier"],
  ["Piranha", "piranha", "supplier"],
  ["Quality Hydraulics", "quality-hydraulics", "supplier"],
  ["Specialty Saw", "specialty-saw", "supplier"],
  ["Thermodyn", "thermodyn", "supplier"],
  ["Upson Maybach", "upson-maybach", "supplier"],
  ["UPS", "ups", "partner"],
  ["Dreadnought Consultancy", "dreadnought-consultancy", "partner"],
  ["Ragco", "ragco", "general"],
];
const suppliers = [
  ...setupLists.suppliers.map((s) => ({ id: slugify(s[0] as string), name: s[0] as string, slug: slugify(s[0] as string), kind: "supplier" })),
  ...ADDED.map(([name, slug, kind]) => ({ id: slug, name, slug, kind })),
];

// The 57 folders in the Onehub "Contracts & Agreements" export (Dec 2026).
const ONEHUB_FOLDERS: Record<string, string> = {
  "3S Gasket": "3s-gasket", "ABL Materials": "abl-materials", "Adaptall": "adaptall",
  "American Biltrite": "american-biltrite", "American Braiding": "american-braiding", "APG": "apg",
  "ATP Tubing": "atp", "Banjo Valve (CIR)": "banjo-valve-cir", "Beltservice": "beltservice",
  "Continental": "continental-contitech", "Dixon": "dixon", "Donit": "donit",
  "Dreadnought Consultancy": "dreadnought-consultancy", "Flexaust": "flexaust", "Flexco": "flexco",
  "Flexfab": "flexfab", "Garlock": "garlock", "Gasket Resources DURLON": "gasket-resources-durlon",
  "Global O-Ring & Seal": "global-o-ring", "Gore (Big River Rubber)": "big-river-gore", "GRT Rubber": "grt-rubber",
  "Guardair Allpax": "guardair", "Hannay": "hannay-reels", "Hose Master": "hose-master",
  "Jomar": "jomar-valve", "Klinger Thermoseal": "klinger-thermoseal", "Kuriyama": "kuriyama",
  "LGV Coupling": "lgv-coupling", "Loctite": "henkel-loctite", "Mechanical Resource Corp": "mrcis",
  "Midland Industries": "midland-industries", "Omax": "omax", "Pacific Echo-Sun Flow": "pacific-echo-sun-flow",
  "PCI - Pressure Components": "pci-pressure-components", "Piranha": "piranha", "Polymer Industries": "polymer-industries",
  "Precision Brand": "dupage-precision-brand", "Proco Products": "proco", "Propulse": "propulse",
  "PT Coupling": "pt-coupling", "Quality Hydraulics - Crimpers": "quality-hydraulics", "Rawhide Fire Hose": "rawhide-fire-hose",
  "Reelcraft": "reelcraft", "SHF - Stainless Hose Fittings": "shf-omega", "Silco": "silco",
  "Specialty Saw": "specialty-saw", "Texcel": "texcel", "Thermodyn": "thermodyn",
  "Thermoid": "thermoid-hose", "Titeflex": "titeflex-us-hose", "Tompkins": "tompkins",
  "TOPOG-E": "topog-e", "UIP - AIC": "uip-aic", "UPS": "ups",
  "Upson Maybach": "upson-maybach", "US Hose & Coupling": "us-hose-and-coupling", "World Wide Fittings": "world-wide-fittings",
};

describe("matchSupplier", () => {
  it("matches every folder in the Onehub export", () => {
    for (const [folder, slug] of Object.entries(ONEHUB_FOLDERS)) {
      expect(matchSupplier(folder, suppliers)?.slug, folder).toBe(slug);
    }
  });
  it("sends loose files to Ragco's general documents", () => {
    expect(matchSupplier(GENERAL_FOLDER, suppliers)?.slug).toBe("ragco");
  });
  it("leaves unknown folders unmatched", () => {
    expect(matchSupplier("Some New Vendor", suppliers)).toBeNull();
  });
});

describe("planImport", () => {
  const { root, paths } = stripCommonRoot([
    "Contracts & Agreements/Dixon/Dixon Agreement Pricing 2026.xlsx",
    "Contracts & Agreements/Proco Products/Proco Marketing Materials/Flyer 2123.pdf",
    "Contracts & Agreements/Jomar/Ragco Rebate 2021.pdf",
    "Contracts & Agreements/UPS/Agreement.mp4",
    "Contracts & Agreements/Ragco Agreement Reference Guide.pdf",
    "Contracts & Agreements/__MACOSX/Dixon/._x.pdf",
    "Contracts & Agreements/.DS_Store",
  ]);
  const sizes = [1_000, 2_000, 3_000, 111_000_000, 4_000, 10, 10];
  const plan = planImport(paths.map((p, i) => ({ path: p, size: sizes[i] })), suppliers, 50 * 1024 * 1024);
  const file = (title: string) => plan.flatMap((f) => f.files).find((f) => f.title === title)!;

  it("drops the workspace folder and junk files", () => {
    expect(root).toBe("Contracts & Agreements");
    expect(plan.flatMap((f) => f.files)).toHaveLength(5);
  });
  it("puts the top-level file first, under Ragco", () => {
    expect(plan[0].folder).toBe(GENERAL_FOLDER);
    expect(plan[0].supplierId).toBe("ragco");
  });
  it("notes subfolders and old years, and holds back files over the limit", () => {
    expect(file("Flyer 2123").description).toContain("Proco Marketing Materials");
    expect(file("Ragco Rebate 2021").possiblyOutdated).toBe(true);
    expect(file("Dixon Agreement Pricing 2026").possiblyOutdated).toBe(false);
    expect(file("Agreement").tooLarge).toBe(true);
  });
});

describe("helpers", () => {
  it("spots old years only when no recent year is present", () => {
    expect(looksOutdated("Hannay Parts June, 2022.xlsx")).toBe(true);
    expect(looksOutdated("2021-PCI-Catalog.pdf")).toBe(true);
    expect(looksOutdated("RAGCO - AB Contract 2024-2026.pdf")).toBe(false);
    expect(looksOutdated("Training 03082024.pptx")).toBe(false);
    expect(looksOutdated("PCI PRICELIST 1_24_RAGCO_4.21.25.xlsx")).toBe(false);
  });
  it("makes readable titles and content types", () => {
    expect(titleFor("Customer_Service_Product_Group_Contact_Sheet.pdf")).toBe("Customer Service Product Group Contact Sheet");
    expect(mimeFor("Garlock Price Book 2027.xlsx")).toContain("spreadsheetml");
    expect(mimeFor("GRT Pricing 2026.xls")).toBe("application/vnd.ms-excel");
    expect(isJunk("__MACOSX/a/b.pdf")).toBe(true);
  });
});
