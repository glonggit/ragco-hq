import type { Metadata } from "next";
import { PageHero } from "@/components/page-hero";
import { requireViewer } from "@/lib/auth";
import { ROLE_LABELS } from "@/lib/permissions";
import { AccountForms } from "./account-forms";

export const metadata: Metadata = { title: "Your account" };

export default async function AccountPage() {
  const viewer = await requireViewer();
  return (
    <>
      <PageHero eyebrow={viewer.companyName ?? viewer.supplierName ?? "Ragco office"} title="Your account">
        {viewer.email} · {ROLE_LABELS[viewer.role]}
      </PageHero>
      <AccountForms fullName={viewer.fullName ?? ""} />
    </>
  );
}
