import Link from "next/link";
import { Wordmark } from "@/components/brand";
import { NavLinks } from "@/components/nav-links";
import { getViewer } from "@/lib/auth";
import { navFor } from "@/lib/permissions";

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

export function HeaderFrame({ children }: { children?: React.ReactNode }) {
  return (
    <header className="border-b-4 border-ragco-red bg-navy">
      <div className="mx-auto flex max-w-[1280px] flex-wrap items-center gap-6 px-6 py-3">
        <Link href="/" className="no-underline" aria-label="Ragco HQ home">
          <Wordmark />
        </Link>
        {children}
      </div>
    </header>
  );
}

/** Reads the session, so it renders inside a Suspense boundary. */
export async function SiteHeaderContent() {
  const viewer = await getViewer();
  if (!viewer) return null;
  const name = viewer.fullName || viewer.email;
  const org = viewer.companyName ?? viewer.supplierName ?? "Ragco";

  return (
    <>
      <NavLinks items={navFor(viewer)} />
      <div className="flex items-center gap-3">
        <Link href="/account" className="text-right no-underline">
          <div className="text-sm font-semibold text-white">{name}</div>
          <div className="text-xs text-[#8fb8e8]">{org}</div>
        </Link>
        <div aria-hidden className="flex h-10 w-10 items-center justify-center rounded-full bg-ragco-red font-bold text-white">
          {initials(name)}
        </div>
        <form action="/auth/signout" method="post">
          <button className="rounded-lg px-2 py-2 text-xs font-semibold text-nav-text hover:bg-white/10 hover:text-white">
            Sign out
          </button>
        </form>
      </div>
    </>
  );
}
