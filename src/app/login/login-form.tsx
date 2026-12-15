"use client";
import { useActionState, useState } from "react";
import { FormMessage } from "@/components/brand";
import { sendPasswordReset, sendSignInLink, signIn } from "./actions";

type Mode = "password" | "link" | "reset";

export function LoginForm({ next, notice }: { next: string; notice: string | null }) {
  const [mode, setMode] = useState<Mode>("password");
  const [pwState, pwAction, pwPending] = useActionState(signIn, null);
  const [linkState, linkAction, linkPending] = useActionState(sendSignInLink, null);
  const [resetState, resetAction, resetPending] = useActionState(sendPasswordReset, null);

  return (
    <div className="space-y-5">
      {notice ? (
        <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
          {notice}
        </p>
      ) : null}

      {mode === "password" && (
        <form action={pwAction} className="space-y-4">
          <input type="hidden" name="next" value={next} />
          <div>
            <label className="label" htmlFor="email">Email</label>
            <input className="field" id="email" name="email" type="email" autoComplete="email" required />
          </div>
          <div>
            <label className="label" htmlFor="password">Password</label>
            <input className="field" id="password" name="password" type="password" autoComplete="current-password" required />
          </div>
          <FormMessage state={pwState} />
          <button className="btn-primary w-full" disabled={pwPending}>
            {pwPending ? "Signing in…" : "Sign in"}
          </button>
        </form>
      )}

      {mode === "link" && (
        <form action={linkAction} className="space-y-4">
          <input type="hidden" name="next" value={next} />
          <div>
            <label className="label" htmlFor="link-email">Email</label>
            <input className="field" id="link-email" name="email" type="email" autoComplete="email" required />
          </div>
          <FormMessage state={linkState} />
          <button className="btn-primary w-full" disabled={linkPending}>
            {linkPending ? "Sending…" : "Email me a sign-in link"}
          </button>
        </form>
      )}

      {mode === "reset" && (
        <form action={resetAction} className="space-y-4">
          <div>
            <label className="label" htmlFor="reset-email">Email</label>
            <input className="field" id="reset-email" name="email" type="email" autoComplete="email" required />
          </div>
          <FormMessage state={resetState} />
          <button className="btn-primary w-full" disabled={resetPending}>
            {resetPending ? "Sending…" : "Send a password reset link"}
          </button>
        </form>
      )}

      <div className="flex flex-wrap justify-between gap-2 border-t border-line pt-4 text-sm">
        {mode !== "password" && (
          <button type="button" className="font-semibold text-ragco-blue" onClick={() => setMode("password")}>
            Sign in with password
          </button>
        )}
        {mode !== "link" && (
          <button type="button" className="font-semibold text-ragco-blue" onClick={() => setMode("link")}>
            Email me a sign-in link
          </button>
        )}
        {mode !== "reset" && (
          <button type="button" className="font-semibold text-ragco-blue" onClick={() => setMode("reset")}>
            Forgot password?
          </button>
        )}
      </div>
    </div>
  );
}
