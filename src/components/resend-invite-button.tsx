"use client";
import { useActionState } from "react";
import { resendInviteAction } from "@/app/(portal)/team/actions";

export function ResendInviteButton({ email }: { email: string }) {
  const [state, action, pending] = useActionState(resendInviteAction, null);
  if (state?.ok) return <span className="text-xs font-semibold text-green-800">Link sent</span>;
  return (
    <form action={action}>
      <input type="hidden" name="email" value={email} />
      <button className="btn-secondary btn-sm" disabled={pending} title={state && !state.ok ? state.error : undefined}>
        {pending ? "Sending…" : state && !state.ok ? "Retry link" : "Resend link"}
      </button>
    </form>
  );
}
