import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { signedDownloadFor, signedViewUrl } from "@/lib/storage";
import { ASSETS_BUCKET } from "@/lib/files";

/** Download an asset (?view=1 opens it in the browser instead). */
export async function GET(request: Request, ctx: RouteContext<"/api/files/asset/[assetId]">) {
  const { assetId } = await ctx.params;
  const supabase = await createClient();

  const { data: asset } = await supabase
    .from("assets")
    .select("id, storage_path, file_name")
    .eq("id", assetId)
    .eq("status", "ready")
    .is("deleted_at", null)
    .maybeSingle();
  if (!asset) return new NextResponse("Not found", { status: 404 });

  await supabase.from("download_log").insert({ item_kind: "asset", item_id: asset.id });
  const view = new URL(request.url).searchParams.get("view") === "1";
  const url = view
    ? await signedViewUrl(ASSETS_BUCKET, asset.storage_path)
    : await signedDownloadFor(ASSETS_BUCKET, asset.storage_path, asset.file_name);
  return NextResponse.redirect(url, { status: 302, headers: { "Cache-Control": "private, no-store" } });
}
