import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * OAuth PKCE code exchange. Google and Apple both redirect here.
 *
 * ⚠️ Web-only. scripts/build-mobile.mjs stashes src/app/api and dynamic routes
 * out of the static export, and this route cannot exist there either — which
 * is exactly why the sign-in page hides the OAuth buttons on native and offers
 * email + password instead.
 *
 * The profile row is created by the on_auth_user_created trigger in Postgres
 * rather than here, so it fires identically for every provider and for signups
 * that never touch this route.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const oauthError = searchParams.get("error");

  if (oauthError) {
    return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent(oauthError)}`);
  }
  if (!code) {
    return NextResponse.redirect(`${origin}/login?error=session_expired`);
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    const reason = error.message?.toLowerCase().includes("expired") ? "session_expired" : "auth";
    return NextResponse.redirect(`${origin}/login?error=${reason}`);
  }

  return NextResponse.redirect(`${origin}/`);
}
