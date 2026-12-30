"use client";

import { authClient, clearAccessToken } from "@/lib/auth-client";

/** Sign-in buttons to show, e.g. "google,apple". Each also needs its server keys. */
export const SOCIAL_PROVIDERS = (process.env.NEXT_PUBLIC_AUTH_PROVIDERS ?? "").split(",").map((p) => p.trim());

export function useAuth() {
  const { data, isPending } = authClient.useSession();

  const signInWith = (provider: "google" | "apple") =>
    authClient.signIn.social({ provider, callbackURL: "/", errorCallbackURL: "/login" });

  /**
   * Email + password. This is the reliable path inside the native shell, where
   * the OAuth redirect can't return to the app. It is also the demo path to
   * hand to App Review.
   */
  async function signInWithEmail(email: string, password: string): Promise<string | null> {
    const { error } = await authClient.signIn.email({ email, password });
    if (error) {
      return error.code === "EMAIL_NOT_VERIFIED"
        ? "Confirm your email first. We've sent you a new link."
        : error.message || "Invalid email or password.";
    }
    window.location.href = "/";
    return null;
  }

  async function signUpWithEmail(email: string, password: string): Promise<string | null> {
    const { error } = await authClient.signUp.email({
      email,
      password,
      name: email.split("@")[0],
      callbackURL: "/",
    });
    return error ? error.message || "Could not create the account." : null;
  }

  async function signOut() {
    await authClient.signOut();
    clearAccessToken();
    window.location.href = "/login";
  }

  return {
    user: data?.user ?? null,
    loading: isPending,
    signInWithGoogle: () => signInWith("google"),
    signInWithApple: () => signInWith("apple"),
    signInWithEmail,
    signUpWithEmail,
    signOut,
  };
}
