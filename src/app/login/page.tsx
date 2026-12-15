import { Suspense } from "react";
import type { Metadata } from "next";
import { AuthShell } from "@/components/brand";
import { safeNextPath } from "@/lib/permissions";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

const NOTICES: Record<string, string> = {
  "link-expired": "That link has expired or was already used. Sign in, or request a new link.",
  "signed-out": "You're signed out.",
};

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <AuthShell title="Sign in" subtitle="Ragco members, suppliers and staff">
      <Suspense fallback={<div className="h-64" />}>
        <LoginFormWithParams searchParams={searchParams} />
      </Suspense>
    </AuthShell>
  );
}

async function LoginFormWithParams({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === "string" ? params.next : null);
  const notice = typeof params.notice === "string" ? (NOTICES[params.notice] ?? null) : null;
  return <LoginForm next={next} notice={notice} />;
}
