export function Wordmark({ size = "md" }: { size?: "md" | "lg" }) {
  return (
    <span
      className={`font-display font-black tracking-[0.08em] text-white ${size === "lg" ? "text-3xl" : "text-[22px]"}`}
    >
      RAGCO <span className="text-sky">HQ</span>
    </span>
  );
}

/** Centered card on the navy background, used by sign-in and account pages. */
export function AuthShell({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-navy px-4 py-12">
      <div className="mb-8 border-b-4 border-ragco-red pb-3">
        <Wordmark size="lg" />
      </div>
      <main className="w-full max-w-md rounded-2xl bg-white p-8 shadow-xl">
        <h1 className="font-display text-2xl font-extrabold">{title}</h1>
        {subtitle ? <p className="mt-1.5 text-sm text-muted">{subtitle}</p> : null}
        <div className="mt-6">{children}</div>
      </main>
      <p className="mt-6 text-xs text-nav-text">The Ragco member portal. Access is by invitation.</p>
    </div>
  );
}

export function FormMessage({ state }: { state: { ok: boolean; error?: string; message?: string } | null | undefined }) {
  if (!state) return null;
  if (!state.ok && state.error)
    return (
      <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
        {state.error}
      </p>
    );
  if (state.ok && state.message)
    return (
      <p role="status" className="rounded-lg bg-green-50 px-3 py-2 text-sm font-medium text-green-800">
        {state.message}
      </p>
    );
  return null;
}
