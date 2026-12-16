import { describe, expect, it } from "vitest";
import { categoryFor, collectionFor, isGallery, planAssetsImport, tidyCollection } from "./assets-import";

const categories = ["catalogs", "spec-sheets", "marketing", "brand", "product-images", "events", "surplus"].map((slug) => ({
  id: `id-${slug}`,
  slug,
  name: slug,
}));

const files = [
  "RAGCO/Webinars/Dixon Agreement & PTFE Joint Sealant Meeting.mp4",
  "RAGCO/Webinars/Kuriyama Webinar Presentation.pdf",
  "RAGCO/Event Image Galleries/2024 Marketing Conference/IMG_0805.MOV",
  "RAGCO/Event Image Galleries/2024 Marketing Conference/IMG_0001.jpg",
  "RAGCO/Event Image Galleries/2025 Shareholder’s Meeting/IMG_1.jpeg",
  "RAGCO/Event Image Galleries/2021 Marketing Conference Gallery/a.jpg",
  "RAGCO/Marketing Materials/Marketing Materials.zip",
  "RAGCO/Marketing Materials/Ragco Branded Hose/flyer.pdf",
  "RAGCO/Ragco Catalogs/For Print/Belting.pdf",
  "RAGCO/Ragco Logos/RAGCO Logo Final.eps",
  "RAGCO/RAGCO Pump Catalog/Pumps.pdf",
  "RAGCO/Surplus Inventory/DURLON FGS95 & GPG-P/GPG-P - 1.jpg",
  "RAGCO/Equipment for Sale/Compressor for sale/Greenville Ind.pdf",
  "RAGCO/Ragco Member List 6.30.2026.xlsx",
  "RAGCO/Mystery Folder/x.pdf",
  "RAGCO/Ragco Logos/.DS_Store",
].map((path) => ({ path, size: path.includes("Belting") ? 104_000_000 : 1000 }));

const plan = planAssetsImport(files, categories, 50 * 1024 * 1024);
const byFolder = new Map(plan.map((p) => [p.folder, p]));
const file = (end: string) => plan.flatMap((p) => p.files).find((f) => f.path.endsWith(end))!;

describe("planAssetsImport", () => {
  it("strips the RAGCO root and maps every known folder", () => {
    expect(byFolder.get("Event Image Galleries")?.categoryId).toBe("id-events");
    expect(byFolder.get("Ragco Catalogs")?.categoryId).toBe("id-catalogs");
    expect(byFolder.get("RAGCO Pump Catalog")?.categoryId).toBe("id-catalogs");
    expect(byFolder.get("Surplus Inventory")?.categoryId).toBe("id-surplus");
    expect(byFolder.get("Equipment for Sale")?.categoryId).toBe("id-surplus");
    expect(byFolder.get("(Top of the export)")?.categoryId).toBe("id-brand");
    expect(byFolder.get("Mystery Folder")?.categoryId).toBeNull();
  });

  it("leaves out webinars, videos and zip bundles", () => {
    expect(byFolder.get("Webinars")?.skip).toMatch(/Webinars section/);
    expect(file("IMG_0805.MOV").skip).toMatch(/Video/);
    expect(file("Marketing Materials.zip").skip).toMatch(/Zip/);
    expect(file("IMG_0001.jpg").skip).toBeNull();
  });

  it("groups by event, product line and catalog set", () => {
    expect(file("IMG_0001.jpg").collection).toBe("2024 Marketing Conference");
    expect(file("a.jpg").collection).toBe("2021 Marketing Conference");
    expect(file("IMG_1.jpeg").collection).toBe("2025 Shareholder's Meeting");
    expect(file("flyer.pdf").collection).toBe("Ragco Branded Hose");
    expect(file("Belting.pdf").collection).toBe("For Print");
    expect(file("RAGCO Logo Final.eps").collection).toBe("Ragco Logos");
    expect(file("GPG-P - 1.jpg").collection).toBe("Surplus Inventory / DURLON FGS95 & GPG-P");
    expect(file("Ragco Member List 6.30.2026.xlsx").collection).toBeNull();
  });

  it("flags photos, oversize files and drops junk", () => {
    expect(file("IMG_0001.jpg").isImage).toBe(true);
    expect(file("Belting.pdf").tooLarge).toBe(true);
    expect(plan.flatMap((p) => p.files).some((f) => f.path.endsWith(".DS_Store"))).toBe(false);
  });
});

describe("helpers", () => {
  it("tidies collection names", () => expect(tidyCollection("2026 Marketing Conference Gallery")).toBe("2026 Marketing Conference"));
  it("puts files at the top of a grouped folder in no group", () => expect(collectionFor(["Marketing Materials", "x.pdf"])).toBeNull());
  it("matches categories by name too", () => expect(categoryFor("Brand", categories)?.slug).toBe("brand"));
  it("detects galleries", () => {
    expect(isGallery([{ mime_type: "image/jpeg", file_name: "a.jpg" }, { mime_type: null, file_name: "b.JPG" }])).toBe(true);
    expect(isGallery([{ mime_type: "application/pdf", file_name: "a.pdf" }])).toBe(false);
  });
});
