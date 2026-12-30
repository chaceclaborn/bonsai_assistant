import { createClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Resolve the calling user from EITHER an Authorization: Bearer token (native,
 * where there is no cookie jar) OR the session cookie (web).
 *
 * One helper, deliberately. Sprinkling two auth paths through the route
 * handlers is how the native and web builds drift apart.
 *
 * Returns null when unauthenticated -- callers must 401.
 */
export async function getUser(req: Request): Promise<{ id: string; email?: string } | null> {
  const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();

  if (bearer) {
    // Validate the JWT against Supabase rather than decoding it locally.
    const anon = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const { data, error } = await anon.auth.getUser(bearer);
    if (error || !data.user) return null;
    return { id: data.user.id, email: data.user.email ?? undefined };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return { id: data.user.id, email: data.user.email ?? undefined };
}

export function unauthorized() {
  return Response.json({ error: "unauthorized" }, { status: 401 });
}

export function notFound() {
  // Deliberately 404 rather than 403 for resources the caller doesn't own:
  // a 403 confirms the id exists, which leaks the existence of other users' plants.
  return Response.json({ error: "not_found" }, { status: 404 });
}
