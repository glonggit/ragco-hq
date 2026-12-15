import type { Metadata } from "next";
import { AuthShell } from "@/components/brand";

export const metadata: Metadata = { title: "No access" };

export default function NoAccessPage() {
  return (
    <AuthShell
      title="This account doesn't have access"
      subtitle="Your account may have been removed, or it was never invited to Ragco HQ."
    >
      <p className="text-sm text-muted">
        Member employees: ask your company admin to add you. Suppliers and company admins: contact the Ragco office.
      </p>
      <form action="/auth/signout" method="post" className="mt-6">
        <button className="btn-secondary w-full">Sign out</button>
      </form>
    </AuthShell>
  );
}
