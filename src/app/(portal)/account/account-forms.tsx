"use client";
import { useActionState } from "react";
import { FormMessage } from "@/components/brand";
import { changePassword, updateName } from "./actions";

export function AccountForms({ fullName }: { fullName: string }) {
  const [nameState, nameAction, namePending] = useActionState(updateName, null);
  const [pwState, pwAction, pwPending] = useActionState(changePassword, null);
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <form action={nameAction} className="card space-y-4">
        <h2 className="font-display text-lg font-extrabold">Name</h2>
        <div>
          <label className="label" htmlFor="full_name">Your name</label>
          <input className="field" id="full_name" name="full_name" defaultValue={fullName} required maxLength={200} />
        </div>
        <FormMessage state={nameState} />
        <button className="btn-primary" disabled={namePending}>{namePending ? "Saving…" : "Save name"}</button>
      </form>
      <form action={pwAction} className="card space-y-4">
        <h2 className="font-display text-lg font-extrabold">Password</h2>
        <div>
          <label className="label" htmlFor="password">New password</label>
          <input className="field" id="password" name="password" type="password" autoComplete="new-password" minLength={10} required />
        </div>
        <div>
          <label className="label" htmlFor="confirm">Confirm password</label>
          <input className="field" id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={10} required />
        </div>
        <FormMessage state={pwState} />
        <button className="btn-primary" disabled={pwPending}>{pwPending ? "Saving…" : "Change password"}</button>
      </form>
    </div>
  );
}
