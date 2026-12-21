#!/usr/bin/env node
/**
 * `yarn dev` entry point.
 *
 * The old stack needed `concurrently` to run a local FastAPI server alongside
 * Next. Supabase is the backend now, so there is only one process -- but the
 * preflight below matters more than it used to, because a missing DATABASE_URL
 * fails at request time inside a route handler rather than at startup, which
 * looks like a broken app rather than missing config.
 */

import { execFile, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shouldOpen = !process.argv.includes("--no-open");

const dim = (s) => `\x1b[2m${s}\x1b[0m`;
const yellow = (s) => `\x1b[33m${s}\x1b[0m`;
const red = (s) => `\x1b[31m${s}\x1b[0m`;
const green = (s) => `\x1b[32m${s}\x1b[0m`;

// ---------------------------------------------------------------- preflight

if (!existsSync(path.join(root, "node_modules"))) {
  console.error(red("Dependencies are not installed.") + `\n  cd web && npm install\n`);
  process.exit(1);
}

const envPath = path.join(root, ".env.local");
if (!existsSync(envPath)) {
  console.error(
    red(".env.local is missing.") +
      `\n  cp web/.env.example web/.env.local, then fill in the blanks.\n`,
  );
  process.exit(1);
}

const env = Object.fromEntries(
  readFileSync(envPath, "utf8")
    .split("\n")
    .filter((l) => l.trim() && !l.trim().startsWith("#"))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
);

const missing = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"].filter((k) => !env[k]);
if (missing.length) {
  console.error(red(`Missing required env: ${missing.join(", ")}`) + `\n  Set them in web/.env.local\n`);
  process.exit(1);
}

const unset = (v) => !v || v.includes("[PASSWORD]") || v.includes("placeholder");
const warnings = [];

if (unset(env.DATABASE_URL)) {
  warnings.push(
    "DATABASE_URL is not set, so anything that reads your data will fail.\n" +
      "    Sign-in still works (that goes straight to Supabase), but the plant list will error.\n" +
      "    Get the password from Supabase → Project Settings → Database → Connection string.",
  );
}
if (!env.ANTHROPIC_API_KEY) {
  warnings.push("ANTHROPIC_API_KEY is not set — chat and photo diagnosis will return 500.");
}

if (warnings.length) {
  console.log(yellow("\n  Heads up:"));
  for (const w of warnings) console.log(yellow(`  • ${w}`));
  console.log();
} else {
  console.log(green("\n  Config looks complete.\n"));
}

// -------------------------------------------------------------------- serve

const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
const child = spawn(process.execPath, [nextBin, "dev"], { cwd: root, stdio: ["inherit", "pipe", "inherit"] });

let opened = false;
child.stdout.on("data", (chunk) => {
  const text = chunk.toString();
  process.stdout.write(text);

  // Wait for Next to report its actual URL rather than guessing the port --
  // it silently picks a different one when 3000 is taken.
  const match = text.match(/(?:Local|▲?\s*ready).*?(http:\/\/localhost:\d+)/i) ?? text.match(/(http:\/\/localhost:\d+)/);
  if (!opened && shouldOpen && match) {
    opened = true;
    const url = match[1];
    const [cmd, args] =
      process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : process.platform === "darwin"
          ? ["open", [url]]
          : ["xdg-open", [url]];
    // execFile with an argv array: no shell, nothing interpolated.
    execFile(cmd, args, (err) => {
      if (err) console.log(dim(`  (couldn't open a browser automatically — visit ${url})`));
    });
  }
});

const forward = (sig) => () => child.kill(sig);
process.on("SIGINT", forward("SIGINT"));
process.on("SIGTERM", forward("SIGTERM"));
child.on("close", (code) => process.exit(code ?? 0));
