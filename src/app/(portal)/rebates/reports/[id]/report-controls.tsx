"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { publishReport, removeReport, reportFileLink } from "../../actions";

export function ReportControls({
  reportId,
  published,
  hasFile,
  fileName,
  reloadHref,
}: {
  reportId: string;
  published: boolean;
  hasFile: boolean;
  fileName: string | null;
  reloadHref: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  function run(fn: () => Promise<{ ok: true; message?: string } | { ok: false; error: string }>, after?: () => void) {
    setMessage(null);
    start(async () => {
      const r = await fn();
      if (r.ok) {
        setMessage({ ok: true, text: r.message ?? "Done." });
        after?.();
      } else setMessage({ ok: false, text: r.error });
    });
  }

  return (
    <section className={`card flex flex-wrap items-center justify-between gap-4 border-l-4 ${published ? "border-green-600" : "border-amber-500"}`}>
      <div>
        <div className="font-display text-lg font-extrabold">{published ? "Published" : "Draft: members can't see this yet"}</div>
        <p className="text-sm text-muted">
          {published
            ? "Members see their own purchases from this report. Unpublish to hide them again."
            : "Check the totals against the supplier's report, then publish."}
        </p>
        {message && <p className={`mt-2 text-sm ${message.ok ? "text-green-800" : "text-red-700"}`}>{message.text}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {hasFile && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await reportFileLink(reportId);
                if (r.ok) window.location.href = r.url;
                else setMessage({ ok: false, text: r.error });
              })
            }
          >
            Download {fileName ? "original" : "file"}
          </button>
        )}
        <Link href={reloadHref} className="btn btn-secondary btn-sm no-underline">
          Load a newer report
        </Link>
        <button
          type="button"
          className="btn btn-sm border border-red-300 bg-white text-red-700"
          disabled={pending}
          onClick={() => {
            if (window.confirm("Remove this report? Its purchases stop counting.")) run(() => removeReport(reportId), () => router.push("/rebates"));
          }}
        >
          Remove
        </button>
        <button type="button" className={`btn btn-sm ${published ? "btn-secondary" : "btn-primary"}`} disabled={pending} onClick={() => run(() => publishReport(reportId, !published))}>
          {published ? "Unpublish" : "Publish"}
        </button>
      </div>
    </section>
  );
}
