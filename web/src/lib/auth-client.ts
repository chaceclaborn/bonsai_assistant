"use client";

import { createAuthClient } from "better-auth/react";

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

const TOKEN_KEY = "bonsai.session";

/**
 * Session token for the native app, or null. The browser uses an httpOnly
 * cookie instead and never stores a token where scripts can read it.
 */
export function getAccessToken(): string | null {
  return isNativePlatform() ? window.localStorage.getItem(TOKEN_KEY) : null;
}

export function clearAccessToken() {
  if (isNativePlatform()) window.localStorage.removeItem(TOKEN_KEY);
}

/**
 * ⚠️ NATIVE: cookies don't reliably persist at capacitor://localhost in
 * WKWebView. Sign-in appears to succeed, the app reloads, and the session is
 * gone. A Bearer token in localStorage is stable across that navigation.
 */
export const authClient = createAuthClient(
  isNativePlatform()
    ? {
        baseURL: process.env.NEXT_PUBLIC_API_ORIGIN,
        fetchOptions: {
          credentials: "omit",
          auth: { type: "Bearer", token: () => getAccessToken() ?? "" },
          onSuccess: (ctx) => {
            const token = ctx.response.headers.get("set-auth-token");
            if (token) window.localStorage.setItem(TOKEN_KEY, token);
          },
        },
      }
    : {},
);
