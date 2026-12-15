import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { signedDownloadFor } from "@/lib/storage";
import { AGREEMENTS_BUCKET } from "@/lib/files";

/** Download one version of a pricing agreement or supplier document. */
export async function GET(_request: Request, ctx: RouteContext<"/api/files/document/[versionId]">) {
  const { versionId } = await ctx.params;
  const supabase = await createClient();

  // RLS decides: no row means no access (or no such file).
  const { data: version } = await supabase
    .from("document_versions")
    .select("id, storage_path, file_name, status")
    .eq("id", versionId)
    .eq("status", "ready")
    .maybeSingle();
  if (!version) return new NextResponse("Not found", { status: 404 });

  await supabase.from("download_log").insert({ item_kind: "document_version", item_id: version.id });
  const url = await signedDownloadFor(AGREEMENTS_BUCKET, version.storage_path, version.file_name);
  return NextResponse.redirect(url, { status: 302, headers: { "Cache-Control": "private, no-store" } });
}
