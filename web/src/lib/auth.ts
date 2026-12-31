import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { bearer } from "better-auth/plugins";
import { prisma } from "@/lib/db";

/** The iPhone app's webview origin. Everything else must match BETTER_AUTH_URL. */
const NATIVE_ORIGIN = "capacitor://localhost";

const isProduction = () => process.env.NODE_ENV === "production";

/**
 * Who may create an account. Every account can spend the owner's AI credit, so
 * in production nobody can until addresses are listed.
 */
function maySignUp(email: string): boolean {
  const listed = (process.env.SIGNUP_EMAILS ?? "").toLowerCase().split(",").map((e) => e.trim()).filter(Boolean);
  if (listed.length === 0) return !isProduction();
  return listed.includes(email.toLowerCase());
}

async function sendVerificationEmail({ user, url }: { user: { email: string }; url: string }) {
  if (!process.env.RESEND_API_KEY) {
    // Sign-up is closed in production without a mail key, so this is dev only.
    if (!isProduction()) console.log(`\n  Confirm ${user.email}: ${url}\n`);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: process.env.RESEND_FROM_EMAIL,
      to: user.email,
      subject: "Confirm your Bonsai account",
      text: `Open this link to confirm your email address:\n\n${url}\n\nIf you didn't create a Bonsai account, ignore this message.`,
    }),
  });
  if (!res.ok) throw new Error(`Could not send the confirmation email (${res.status})`);
}

function createAuth() {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, APPLE_CLIENT_ID, APPLE_CLIENT_SECRET, RESEND_API_KEY } = process.env;

  return betterAuth({
    database: prismaAdapter(prisma, { provider: "postgresql" }),
    trustedOrigins: [NATIVE_ORIGIN],
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      // Unconfirmed accounts could spend the AI budget, so without a way to
      // send confirmations nobody can sign up.
      disableSignUp: isProduction() && !RESEND_API_KEY,
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail,
    },
    socialProviders: {
      ...(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET
        ? { google: { clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET } }
        : {}),
      ...(APPLE_CLIENT_ID && APPLE_CLIENT_SECRET
        ? { apple: { clientId: APPLE_CLIENT_ID, clientSecret: APPLE_CLIENT_SECRET } }
        : {}),
    },
    // Linking by email would let someone pre-register another person's address
    // with a password and keep access after the owner signs in with Google.
    account: { accountLinking: { enabled: false } },
    // Here rather than on the sign-up form, so it covers Google and Apple too.
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            if (!maySignUp(user.email)) throw new APIError("FORBIDDEN", { message: "Sign-up is by invitation only." });
          },
        },
      },
    },
    // Serverless instances don't share memory, so the counters live in Postgres.
    rateLimit: { enabled: isProduction(), storage: "database" },
    advanced: {
      database: { generateId: "uuid" },
      // On by default, except when the tests run.
      disableOriginCheck: false,
    },
    // The native app has no cookie jar and sends the signed session token instead.
    plugins: [bearer({ requireSignature: true })],
  });
}

let auth: ReturnType<typeof createAuth> | null = null;

/** Built on first use: `next build` loads this module without any secrets. */
export function getAuth() {
  return (auth ??= createAuth());
}

/**
 * Resolve the calling user from the session cookie (web) or a Bearer token
 * (native). Returns null when unauthenticated -- callers must 401.
 */
export async function getUser(req: Request): Promise<{ id: string; email: string } | null> {
  const session = await getAuth().api.getSession({ headers: req.headers });
  return session ? { id: session.user.id, email: session.user.email } : null;
}

export function unauthorized() {
  return Response.json({ error: "unauthorized" }, { status: 401 });
}

export function notFound() {
  // Deliberately 404 rather than 403 for resources the caller doesn't own:
  // a 403 confirms the id exists, which leaks the existence of other users' plants.
  return Response.json({ error: "not_found" }, { status: 404 });
}
