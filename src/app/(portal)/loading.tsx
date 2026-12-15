export default function Loading() {
  return (
    <div aria-busy="true" aria-live="polite" className="space-y-4">
      <span className="sr-only">Loading…</span>
      <div className="h-32 animate-pulse rounded-2xl bg-white/70" />
      <div className="h-64 animate-pulse rounded-2xl bg-white/70" />
    </div>
  );
}
