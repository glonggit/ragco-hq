// Copies pdf.js's worker into public/ so the browser can load it for PDF
// previews. Runs after every install (local and on Vercel), so it always
// matches the installed pdfjs-dist version.
import { copyFileSync, existsSync } from "node:fs";
const from = "node_modules/pdfjs-dist/build/pdf.worker.min.mjs";
if (existsSync(from)) copyFileSync(from, "public/pdf.worker.min.mjs");
