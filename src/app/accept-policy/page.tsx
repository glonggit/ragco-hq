import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/brand";
import { getViewer } from "@/lib/auth";
import { homePathFor } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Use policy" };

async function acceptPolicy(formData: FormData) {
  "use server";
  const viewer = await getViewer();
  if (!viewer) redirect("/auth/no-access");
  const policyId = String(formData.get("policy_id") ?? "");
  const supabase = await createClient();
  const { data: current } = await supabase.rpc("current_policy_id");
  if (policyId && policyId === current) {
    await supabase.from("policy_acceptances").upsert({ user_id: viewer.id, policy_id: policyId });
  }
  redirect(homePathFor(viewer));
}

export default function AcceptPolicyPage() {
  return (
    <AuthShell title="Before you continue" subtitle="Please read and accept the Ragco HQ use policy.">
      <Suspense fallback={<div className="h-72" />}>
        <PolicyBody />
      </Suspense>
    </AuthShell>
  );
}

async function PolicyBody() {
  const viewer = await getViewer();
  if (!viewer) redirect("/auth/no-access");
  const supabase = await createClient();
  const { data: policyId } = await supabase.rpc("current_policy_id");
  if (!policyId) redirect(homePathFor(viewer));

  const [{ data: policy }, { data: accepted }] = await Promise.all([
    supabase.from("site_policies").select("id, version, title, body_markdown").eq("id", policyId).single(),
    supabase.from("policy_acceptances").select("policy_id").eq("user_id", viewer.id).eq("policy_id", policyId).maybeSingle(),
  ]);
  if (!policy || accepted) redirect(homePathFor(viewer));

  return (
    <form action={acceptPolicy} className="space-y-4">
      <input type="hidden" name="policy_id" value={policy.id} />
      <h2 className="font-display text-lg font-extrabold">
        {policy.title} <span className="text-sm font-semibold text-muted">({policy.version})</span>
      </h2>
      <div className="max-h-80 space-y-3 overflow-y-auto rounded-lg border border-line p-4 text-sm leading-relaxed">
        {String(policy.body_markdown)
          .split(/\n\s*\n/)
          .map((para, i) => (
            <p key={i} className="whitespace-pre-line">{para}</p>
          ))}
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" required className="mt-1" />
        <span>I have read and accept this policy.</span>
      </label>
      <button className="btn-primary w-full">Accept and continue</button>
    </form>
  );
}
