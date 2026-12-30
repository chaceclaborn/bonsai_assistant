"use client";

import { createBrowserClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;

/**
 * True when running inside the Capacitor webview rather than a browser tab.
 * Native origins are capacitor://localhost (iOS) or http://localhost (Android).
 */
export function isNativePlatform(): boolean {
  if (typeof window === "undefined") return false;
  return (
    (window as any).Capacitor?.isNativePlatform?.() === true ||
    window.location.protocol === "capacitor:"
  );
}

/**
 * Browser Supabase client. Memoized singleton, two very different shapes.
 *
 * ⚠️ NATIVE: the cookie-based @supabase/ssr client cannot reliably persist a
 * session at capacitor://localhost in WKWebView. Symptom is that sign-in
 * appears to succeed, the app reloads, the session is gone, and it bounces
 * back to the sign-in screen with no error. Use plain supabase-js backed by
 * localStorage there — that IS stable across the post-login navigation.
 *
 * detectSessionInUrl is false on native because there is no redirect to parse.
 *
 * Returns null (cast) when env vars are absent so a build/SSG pass doesn't
 * crash — every caller must null-check `supabase?.auth`.
 */
export function createSupabaseBrowserClient(): SupabaseClient {
  if (client) return client;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !key) return null as unknown as SupabaseClient;

  if (isNativePlatform()) {
    client = createClient(url, key, {
      auth: {
        storage: window.localStorage,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
    return client;
  }

  client = createBrowserClient(url, key) as unknown as SupabaseClient;
  return client;
}

/** Current access token, or null. Used to attach Bearer auth on native. */
export async function getAccessToken(): Promise<string | null> {
  const supabase = createSupabaseBrowserClient();
  if (!supabase?.auth) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}
