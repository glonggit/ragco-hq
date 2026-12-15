import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/permissions";

const OTP_TYPES: EmailOtpType[] = ["invite", "magiclink", "recovery", "email", "signup", "email_change"];

/**
 * Landing point for links in Supabase emails (invite, sign-in link, password
 * reset). Accepts either the token-hash form used by the templates in
 * supabase/templates, or a PKCE `code`.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const code = searchParams.get("code");
  const isNewAccount = type === "invite" || type === "recovery";
  const next = safeNextPath(searchParams.get("next"), isNewAccount ? "/auth/set-password" : "/");

  const supabase = await createClient();
  let ok = false;
  if (tokenHash && type && OTP_TYPES.includes(type)) {
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    ok = !error;
  } else if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    ok = !error;
  }

  if (!ok) return NextResponse.redirect(new URL("/login?notice=link-expired", request.url));

  await supabase.rpc("mark_signed_in");
  return NextResponse.redirect(new URL(next, request.url));
}
