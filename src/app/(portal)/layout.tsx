import { Suspense } from "react";
import { HeaderFrame, SiteHeaderContent } from "@/components/site-header";

export default function PortalLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="min-h-screen bg-mist">
      <HeaderFrame>
        <Suspense fallback={<div className="h-[52px] flex-1" />}>
          <SiteHeaderContent />
        </Suspense>
      </HeaderFrame>
      <main className="mx-auto flex max-w-[1280px] flex-col gap-6 px-6 pb-12 pt-7">{children}</main>
    </div>
  );
}
