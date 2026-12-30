import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

/**
 * Cookie-backed Supabase client for the WEB build only.
 *
 * ⚠️ Must never be reachable from anything that ends up in the static export.
 * `cookies()` is unsupported under `output: 'export'`, so importing this from a
 * component that ships to Capacitor breaks the mobile build. Keep it confined
 * to route handlers and server components; scripts/build-mobile.mjs stashes
 * src/app/api out of the tree before building for native.
 */
export async function createSupabaseServerClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (toSet) => {
          try {
            toSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // Called from a Server Component, where cookies are read-only.
            // Safe to ignore: the session is refreshed in route handlers.
          }
        },
      },
    },
  );
}
