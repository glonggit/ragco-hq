import type { Metadata } from "next";
// Self-hosted fonts (no request to Google at build or page load).
import "@fontsource-variable/inter/wght.css";
import "@fontsource/archivo/latin-700.css";
import "@fontsource/archivo/latin-800.css";
import "@fontsource/archivo/latin-900.css";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Ragco HQ", template: "%s · Ragco HQ" },
  description: "The Ragco member portal",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full font-sans">{children}</body>
    </html>
  );
}
