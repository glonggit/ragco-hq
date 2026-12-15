import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/brand";
import { getViewer } from "@/lib/auth";
import { SetPasswordForm } from "./set-password-form";

export const metadata: Metadata = { title: "Set your password" };

export default function SetPasswordPage() {
  return (
    <AuthShell title="Welcome to Ragco HQ" subtitle="Add your name and choose a password to finish setting up.">
      <Suspense fallback={<div className="h-72" />}>
        <FormForViewer />
      </Suspense>
    </AuthShell>
  );
}

async function FormForViewer() {
  const viewer = await getViewer();
  if (!viewer) redirect("/auth/no-access");
  return <SetPasswordForm email={viewer.email} fullName={viewer.fullName ?? ""} />;
}
