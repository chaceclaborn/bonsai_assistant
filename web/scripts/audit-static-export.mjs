#!/usr/bin/env node
/**
 * Guards the mobile build against failures that are silent at build time and
 * only surface as a blank screen or an infinite spinner on a real device.
 *
 * The server-only check walks the actual import graph from client entrypoints
 * rather than guessing from file paths: the thing that breaks a static export
 * is a server-only module being REACHABLE from the client bundle, not merely
 * living outside src/app/api.
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = path.join(root, "src");
const problems = [];
const warn = (m) => problems.push(m);

const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

function walk(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const entry of readdirSync(dir)) {
    if (["node_modules", ".next", "out"].includes(entry)) continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, acc);
    else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry)) acc.push(full);
  }
  return acc;
}

const files = walk(srcDir);
const read = new Map(files.map((f) => [f, readFileSync(f, "utf8")]));

/** Resolve an `@/...` specifier to a concrete file. */
function resolveAlias(spec) {
  if (!spec.startsWith("@/")) return null;
  const base = path.join(srcDir, spec.slice(2));
  for (const cand of [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (read.has(cand)) return cand;
  }
  return null;
}

function importsOf(file) {
  const out = [];
  const src = read.get(file) ?? "";
  for (const m of src.matchAll(/from\s+["']([^"']+)["']/g)) {
    const r = resolveAlias(m[1]);
    if (r) out.push(r);
  }
  return out;
}

const isRouteHandler = (f) => /route\.tsx?$/.test(f);
const isClientEntry = (f) => {
  const src = read.get(f) ?? "";
  if (isRouteHandler(f)) return false;
  // Pages and layouts ship to the client bundle whether or not they say so.
  return /^\s*["']use client["']/.test(src) || /[\\/](page|layout|template|error|loading)\.tsx?$/.test(f);
};

const SERVER_ONLY = /from\s+["'](next\/headers|@\/lib\/auth|@\/lib\/db)["']/;

// Walk out from every client entrypoint; report the path that reaches a
// server-only module, so the fix is obvious.
for (const entry of files.filter(isClientEntry)) {
  const seen = new Set();
  const stack = [[entry, [entry]]];
  while (stack.length) {
    const [file, trail] = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);

    if (SERVER_ONLY.test(stripComments(read.get(file) ?? ""))) {
      warn(
        `server-only module reachable from the client bundle:\n      ${trail
          .map((f) => path.relative(root, f))
          .join("\n        → ")}\n      Sign-in, the database and next/headers are unavailable under output:'export'.`,
      );
      break;
    }
    for (const dep of importsOf(file)) stack.push([dep, [...trail, dep]]);
  }
}

// CapacitorHttp must be enabled, or every cross-origin API call hangs.
const capConfig = path.join(root, "capacitor.config.ts");
if (!existsSync(capConfig)) {
  warn("capacitor.config.ts is missing.");
} else {
  const cfg = stripComments(readFileSync(capConfig, "utf8"));
  if (!/CapacitorHttp\s*:\s*{[^}]*enabled\s*:\s*true/.test(cfg)) {
    warn("capacitor.config.ts: CapacitorHttp is not enabled — cross-origin /api calls hang silently in WKWebView.");
  }
  if (/server\s*:\s*{[^}]*url\s*:/.test(cfg)) {
    warn("capacitor.config.ts: server.url is set. Apple rejects remote-webview wrappers under Guideline 4.2.");
  }
}

// middleware/proxy cannot exist in a static export.
for (const name of ["middleware.ts", "proxy.ts", "src/middleware.ts", "src/proxy.ts"]) {
  if (existsSync(path.join(root, name))) {
    warn(`${name} exists — unsupported under output:'export'. Authorize inside route handlers instead.`);
  }
}

// The native build needs an absolute API origin; relative /api has no server.
const envExample = path.join(root, ".env.example");
if (existsSync(envExample) && !readFileSync(envExample, "utf8").includes("NEXT_PUBLIC_API_ORIGIN")) {
  warn(".env.example does not document NEXT_PUBLIC_API_ORIGIN, which the native build requires.");
}

if (problems.length) {
  console.error("Static-export audit FAILED:\n");
  for (const p of problems) console.error(`  • ${p}`);
  process.exit(1);
}
console.log("Static-export audit passed.");
