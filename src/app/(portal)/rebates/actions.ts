"use server";
import { z } from "zod";
import { refresh } from "next/cache";
import { getViewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { signedDownloadFor, signedUploadFor } from "@/lib/storage";
import { cleanFileName } from "@/lib/files";
import type { ActionResult } from "@/lib/types";

const REPORTS_BUCKET = "reports";
const MAX_REPORT_BYTES = 50 * 1024 * 1024;

function friendly(message: string | undefined) {
  if (!message) return "Something went wrong. Please try again.";
  if (/row-level security|not allowed|permission/i.test(message)) return "You don't have permission to do that.";
  return message;
}

async function requireAdmin() {
  const viewer = await getViewer();
  return viewer && viewer.role === "group_admin" ? viewer : null;
}

/** Step 1: somewhere to keep the original file. */
export async function prepareReportFile(supplierId: string, fileName: string, size: number) {
  if (!(await requireAdmin())) return { ok: false as const, error: "Only Ragco admins load supplier reports." };
  if (!z.string().uuid().safeParse(supplierId).success) return { ok: false as const, error: "Choose the supplier." };
  if (!(size > 0 && size <= MAX_REPORT_BYTES)) return { ok: false as const, error: "Report files can be up to 50 MB." };
  // Confirms the supplier exists for this admin (row access applies).
  const supabase = await createClient();
  const { data: supplier } = await supabase.from("suppliers").select("id").eq("id", supplierId).maybeSingle();
  if (!supplier) return { ok: false as const, error: "That supplier wasn't found." };
  const path = `${supplierId}/${crypto.randomUUID()}-${cleanFileName(fileName)}`;
  try {
    const upload = await signedUploadFor(REPORTS_BUCKET, path);
    return { ok: true as const, path: upload.path, token: upload.token };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : "Could not prepare the upload." };
  }
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const line = z.object({
  sourceName: z.string().trim().min(1).max(300),
  productLine: z.string().trim().max(100).nullable(),
  periodStart: day,
  periodEnd: day,
  amount: z.number().finite(),
  reportedRebate: z.number().finite().nullable(),
});
const nameChoice = z.object({
  sourceName: z.string().trim().min(1).max(300),
  companyId: z.string().uuid().nullable(),
  // A former member: counts toward group totals, belongs to no current member.
  exited: z.boolean().default(false),
});
const report = z.object({
  supplierId: z.string().uuid(),
  title: z.string().trim().min(1).max(200),
  coversStart: day,
  coversEnd: day,
  fileName: z.string().trim().max(200).nullable(),
  filePath: z.string().trim().max(500).nullable(),
  layout: z.object({ parts: z.array(z.record(z.string(), z.unknown())).max(20) }),
  lines: z.array(line).min(1, "No purchases were read from this report.").max(20000),
  names: z.array(nameChoice).max(5000),
});
export type SaveReportInput = z.infer<typeof report>;

/**
 * Step 2: the report as a draft, with its purchases by member. Names the
 * admin matched are remembered for this supplier; non-member accounts are
 * left out.
 */
export async function saveReport(input: SaveReportInput): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (!(await requireAdmin())) return { ok: false, error: "Only Ragco admins load supplier reports." };
  const parsed = report.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const r = parsed.data;
  if (r.coversEnd < r.coversStart) return { ok: false, error: "The report's last month is before its first." };
  if (r.filePath && !r.filePath.startsWith(`${r.supplierId}/`)) return { ok: false, error: "That file doesn't belong to this supplier." };

  const choice = new Map(r.names.map((n) => [n.sourceName, n]));
  const unmatched = [...new Set(r.lines.map((l) => l.sourceName))].filter((n) => !choice.has(n));
  if (unmatched.length) return { ok: false, error: `Choose a member (or "Not a member") for ${unmatched.length} name${unmatched.length === 1 ? "" : "s"}.` };

  const supabase = await createClient();
  const { data: created, error } = await supabase
    .from("supplier_reports")
    .insert({
      supplier_id: r.supplierId,
      title: r.title,
      covers_start: r.coversStart,
      covers_end: r.coversEnd,
      file_name: r.fileName,
      file_path: r.filePath,
    })
    .select("id")
    .single();
  if (error || !created) return { ok: false, error: friendly(error?.message) };

  const rows = r.lines.flatMap((l) => {
    const c = choice.get(l.sourceName);
    if (!c || (!c.companyId && !c.exited)) return [];
    return [
      {
        report_id: created.id,
        company_id: c.exited ? null : c.companyId,
        product_line: l.productLine,
        period_start: l.periodStart,
        period_end: l.periodEnd,
        amount: l.amount,
        reported_rebate: l.reportedRebate,
        source_name: l.sourceName,
      },
    ];
  });
  for (let i = 0; i < rows.length; i += 500) {
    const { error: e } = await supabase.from("purchases").insert(rows.slice(i, i + 500));
    if (e) {
      await supabase.from("supplier_reports").delete().eq("id", created.id);
      return { ok: false, error: friendly(e.message) };
    }
  }

  const now = new Date().toISOString();
  const remembered = r.names.map((n) => ({
    supplier_id: r.supplierId,
    source_name: n.sourceName,
    company_id: n.exited ? null : n.companyId,
    is_member: !n.exited && n.companyId !== null,
    exited: n.exited,
    updated_at: now,
  }));
  for (let i = 0; i < remembered.length; i += 500) {
    await supabase.from("supplier_customer_names").upsert(remembered.slice(i, i + 500), { onConflict: "supplier_id,source_name" });
  }
  await supabase
    .from("supplier_report_layouts")
    .upsert({ supplier_id: r.supplierId, layout: r.layout, updated_at: now }, { onConflict: "supplier_id" });

  refresh();
  return { ok: true, id: created.id };
}

export async function publishReport(reportId: string, publish: boolean): Promise<ActionResult> {
  if (!(await requireAdmin())) return { ok: false, error: "Only Ragco admins publish reports." };
  if (!z.string().uuid().safeParse(reportId).success) return { ok: false, error: "Report not found." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("publish_supplier_report", { p_report_id: reportId, p_publish: publish });
  if (error) return { ok: false, error: friendly(error.message) };
  refresh();
  return { ok: true, message: publish ? "Published. Members now see these purchases." : "Unpublished. Members no longer see these purchases." };
}

export async function removeReport(reportId: string): Promise<ActionResult> {
  if (!(await requireAdmin())) return { ok: false, error: "Only Ragco admins remove reports." };
  if (!z.string().uuid().safeParse(reportId).success) return { ok: false, error: "Report not found." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("supplier_reports")
    .update({ deleted_at: new Date().toISOString(), status: "draft", published_at: null, published_by: null })
    .eq("id", reportId)
    .select("id");
  if (error) return { ok: false, error: friendly(error.message) };
  if (!data?.length) return { ok: false, error: "Report not found." };
  refresh();
  return { ok: true, message: "Report removed." };
}

/** A short-lived link to the original file, for admins. */
export async function reportFileLink(reportId: string): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  if (!(await requireAdmin())) return { ok: false, error: "Only Ragco admins can open report files." };
  if (!z.string().uuid().safeParse(reportId).success) return { ok: false, error: "Report not found." };
  const supabase = await createClient();
  const { data } = await supabase.from("supplier_reports").select("file_path, file_name").eq("id", reportId).maybeSingle();
  if (!data?.file_path) return { ok: false, error: "This report has no file." };
  try {
    return { ok: true, url: await signedDownloadFor(REPORTS_BUCKET, data.file_path, data.file_name ?? "report") };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not open the file." };
  }
}
