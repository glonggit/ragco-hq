import { SUPABASE_URL } from "@/lib/env";

// Supplier logos in public/logos/<slug>.png, from the MFG Logos folder
// (Dec 2026), trimmed and resized. Add a file and its slug here to show
// a new logo.
const SUPPLIER_LOGOS = new Set<string>([
  "3s-gasket",
  "adaptall",
  "american-biltrite",
  "american-braiding",
  "apg",
  "atlantex",
  "atp",
  "banjo-valve-cir",
  "beltservice",
  "big-river-gore",
  "brennan",
  "continental-contitech",
  "coxreels",
  "dixon",
  "donit",
  "dupage-precision-brand",
  "flexaust",
  "flexco",
  "flexfab",
  "garlock",
  "gasket-resources-durlon",
  "global-o-ring",
  "grt-rubber",
  "guardair",
  "hannay-reels",
  "henkel-loctite",
  "hose-master",
  "jomar-valve",
  "kadant",
  "klinger-thermoseal",
  "kuriyama",
  "lgv-coupling",
  "midland-industries",
  "mrcis",
  "omax",
  "optibelt",
  "pacific-echo-sun-flow",
  "pci-pressure-components",
  "piranha",
  "polymer-industries",
  "proco",
  "propulse",
  "pt-coupling",
  "ragco",
  "rawhide-fire-hose",
  "reelcraft",
  "shf-omega",
  "silco",
  "specialty-saw",
  "texcel",
  "thermodyn",
  "thermoid-belting",
  "thermoid-hose",
  "titeflex-us-hose",
  "tompkins",
  "topog-e",
  "uip-aic",
  "ups",
  "us-hose-and-coupling",
  "world-wide-fittings",
]);

export const LOGOS_BUCKET = "logos";

/** An uploaded logo (Supabase "logos" bucket) wins over the built-in one. */
export function logoFor(supplier: { slug: string; logo_path?: string | null }): string | null {
  if (supplier.logo_path) return `${SUPABASE_URL}/storage/v1/object/public/${LOGOS_BUCKET}/${supplier.logo_path}`;
  return SUPPLIER_LOGOS.has(supplier.slug) ? `/logos/${supplier.slug}.png` : null;
}
