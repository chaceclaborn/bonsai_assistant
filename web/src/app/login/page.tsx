"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isNativePlatform } from "@/lib/auth-client";
import { SOCIAL_PROVIDERS, useAuth } from "@/lib/useAuth";

function GoogleLogo() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1Z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.65l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z" />
      <path fill="#FBBC05" d="M5.84 14.11a6.6 6.6 0 0 1 0-4.22V7.05H2.18a11 11 0 0 0 0 9.9l3.66-2.84Z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1a11 11 0 0 0-9.82 6.05l3.66 2.84c.87-2.6 3.3-4.51 6.16-4.51Z" />
    </svg>
  );
}

function AppleLogo() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden="true">
      <path d="M17.05 12.54c-.02-2.2 1.8-3.26 1.88-3.31-1.02-1.5-2.62-1.71-3.19-1.73-1.36-.14-2.65.8-3.34.8-.69 0-1.75-.78-2.88-.76-1.48.02-2.85.86-3.61 2.18-1.54 2.67-.39 6.62 1.11 8.79.73 1.06 1.6 2.25 2.75 2.21 1.1-.05 1.52-.71 2.85-.71 1.33 0 1.71.71 2.88.69 1.19-.02 1.94-1.08 2.67-2.14.84-1.23 1.19-2.42 1.21-2.48-.03-.01-2.32-.89-2.34-3.54ZM14.88 5.6c.61-.74 1.02-1.77.91-2.8-.88.04-1.94.59-2.57 1.32-.56.65-1.05 1.7-.92 2.7.98.08 1.98-.5 2.58-1.22Z" />
    </svg>
  );
}

const ERRORS: Record<string, string> = {
  session_expired: "That sign-in link expired. Please try again.",
  auth: "Sign-in failed. Please try again.",
};

/**
 * useSearchParams() opts a component out of static prerendering unless it sits
 * under a Suspense boundary, so the form is split out and wrapped below.
 */
export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-dvh" />}>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  const params = useSearchParams();
  const { signInWithGoogle, signInWithApple, signInWithEmail, signUpWithEmail } = useAuth();

  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Detected after mount so the first render matches the prerendered HTML --
  // otherwise this is a hydration mismatch.
  const [native, setNative] = useState(false);
  useEffect(() => setNative(isNativePlatform()), []);

  const google = !native && SOCIAL_PROVIDERS.includes("google");
  const apple = !native && SOCIAL_PROVIDERS.includes("apple");

  useEffect(() => {
    const e = params.get("error");
    if (e) setError(ERRORS[e] ?? "Sign-in failed. Please try again.");
  }, [params]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);

    const msg =
      mode === "signin" ? await signInWithEmail(email, password) : await signUpWithEmail(email, password);

    setBusy(false);
    if (msg) {
      setError(msg);
      return;
    }
    if (mode === "signup") setNotice("If your address is invited, a confirmation email is on its way.");
  }

  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden px-6 py-16">
      <div className="bg-grid-faint pointer-events-none absolute inset-0 -z-10" />
      <div className="pointer-events-none absolute -top-32 left-1/2 -z-10 size-[36rem] -translate-x-1/2 rounded-full bg-primary/[0.07] blur-3xl" />

      <div className="w-full max-w-sm">
        <div className="rise-in mb-10 text-center">
          <div className="mx-auto mb-5 flex size-12 items-center justify-center rounded-2xl bg-primary/10 ring-1 ring-primary/20">
            <svg viewBox="0 0 24 24" className="size-6 text-primary" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <path d="M12 21v-7" />
              <path d="M12 14c0-2.5-2-4.5-4.5-4.5C6 9.5 5 10 5 10s.5 4 4 4.5" />
              <path d="M12 14c0-3 2.4-5.5 5.4-5.5 1.6 0 2.6.6 2.6.6s-.4 5-4.6 5.4" />
              <path d="M8 21h8" />
            </svg>
          </div>
          <h1 className="text-3xl font-semibold tracking-tight">Bonsai</h1>
          <p className="text-muted-foreground mt-1.5 text-sm">
            {mode === "signin" ? "Welcome back." : "Start monitoring your trees."}
          </p>
        </div>

        {(google || apple) && (
          <div className="rise-in flex flex-col items-center gap-3" style={{ animationDelay: "60ms" }}>
            {google && (
              <Button variant="outline" size="lg" className="w-full bg-card text-base" onClick={signInWithGoogle}>
                <GoogleLogo />
                Sign in with Google
              </Button>
            )}
            {apple && (
              <Button
                size="lg"
                className="w-full bg-black text-base text-white hover:bg-neutral-800 active:bg-neutral-900"
                onClick={signInWithApple}
              >
                <AppleLogo />
                Sign in with Apple
              </Button>
            )}
          </div>
        )}

        {(google || apple) && (
          <div className="my-6 flex items-center gap-3" aria-hidden="true">
            <span className="bg-border h-px flex-1" />
            <span className="text-muted-foreground text-xs">or</span>
            <span className="bg-border h-px flex-1" />
          </div>
        )}

        <form onSubmit={submit} className="rise-in space-y-3" style={{ animationDelay: "120ms" }}>
          <div className="space-y-1.5">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              required
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              required
              minLength={8}
              autoComplete={mode === "signin" ? "current-password" : "new-password"}
              placeholder={mode === "signup" ? "At least 8 characters" : "••••••••"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          {notice && <p className="text-primary text-sm">{notice}</p>}

          <Button type="submit" size="lg" className="w-full" disabled={busy}>
            {busy ? "…" : mode === "signin" ? "Sign in" : "Create account"}
          </Button>
        </form>

        <p className="text-muted-foreground mt-6 text-center text-sm">
          {mode === "signin" ? "New here?" : "Already have an account?"}{" "}
          <button
            type="button"
            onClick={() => {
              setMode(mode === "signin" ? "signup" : "signin");
              setError(null);
              setNotice(null);
            }}
            className="text-primary font-medium underline-offset-4 hover:underline"
          >
            {mode === "signin" ? "Create an account" : "Sign in"}
          </button>
        </p>
      </div>
    </main>
  );
}
