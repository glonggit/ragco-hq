"use client";
import { useActionState } from "react";
import { FormMessage } from "@/components/brand";
import { setPassword } from "./actions";

export function SetPasswordForm({ email, fullName }: { email: string; fullName: string }) {
  const [state, action, pending] = useActionState(setPassword, null);
  return (
    <form action={action} className="space-y-4">
      <p className="text-sm text-muted">
        Signing in as <strong className="text-gray-900">{email}</strong>
      </p>
      <div>
        <label className="label" htmlFor="full_name">Your name</label>
        <input className="field" id="full_name" name="full_name" defaultValue={fullName} autoComplete="name" required />
      </div>
      <div>
        <label className="label" htmlFor="password">New password</label>
        <input className="field" id="password" name="password" type="password" autoComplete="new-password" minLength={10} required />
        <p className="mt-1 text-xs text-muted">At least 10 characters.</p>
      </div>
      <div>
        <label className="label" htmlFor="confirm">Confirm password</label>
        <input className="field" id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={10} required />
      </div>
      <FormMessage state={state} />
      <button className="btn-primary w-full" disabled={pending}>
        {pending ? "Saving…" : "Save and continue"}
      </button>
    </form>
  );
}
