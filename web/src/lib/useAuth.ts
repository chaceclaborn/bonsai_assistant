"use client";

import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function useAuth() {
  const supabase = createSupabaseBrowserClient();
  const [user, setUser] = useState<User | null>(null);
  // Derive the initial value rather than calling setLoading(false) in the
  // effect body — React 19 lints the latter.
  const [loading, setLoading] = useState(() => Boolean(supabase?.auth));

  useEffect(() => {
    if (!supabase?.auth) return;

    (async () => {
      const { data } = await supabase.auth.getUser();
      setUser(data.user);
      setLoading(false);
    })();

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });

    return () => listener.subscription.unsubscribe();
  }, [supabase]);

  async function signInWithGoogle() {
    if (!supabase?.auth) return;
    await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin + "/auth/callback" },
    });
  }

  async function signInWithApple() {
    if (!supabase?.auth) return;
    await supabase.auth.signInWithOAuth({
      provider: "apple",
      options: { redirectTo: window.location.origin + "/auth/callback" },
    });
  }

  /**
   * Email + password. This is the reliable path inside the native shell: the
   * OAuth buttons redirect through /auth/callback, a route handler that only
   * exists on the web deploy and is stashed out of the static export bundled
   * into the app. It is also the demo path to hand to App Review.
   */
  async function signInWithEmail(email: string, password: string): Promise<string | null> {
    if (!supabase?.auth) return "Sign-in is unavailable right now. Please try again later.";
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return error.message || "Invalid email or password.";
    window.location.href = "/";
    return null;
  }

  async function signUpWithEmail(email: string, password: string): Promise<string | null> {
    if (!supabase?.auth) return "Sign-up is unavailable right now. Please try again later.";
    const { error } = await supabase.auth.signUp({ email, password });
    if (error) return error.message || "Could not create the account.";
    return null;
  }

  async function signOut() {
    if (!supabase?.auth) return;
    await supabase.auth.signOut();
    window.location.href = "/login";
  }

  return { user, loading, signInWithGoogle, signInWithApple, signInWithEmail, signUpWithEmail, signOut };
}
