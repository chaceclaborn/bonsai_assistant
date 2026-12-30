#!/usr/bin/env node
/**
 * Static-export build for Capacitor.
 *
 * `output: 'export'` cannot coexist with route handlers, cookies(), Server
 * Actions, Proxy/middleware, or dynamic routes lacking generateStaticParams.
 * Rather than crippling the web build to satisfy the mobile one, this stashes
 * the incompatible parts out of the tree, builds, and puts them back.
 *
 * The restore runs in a finally block AND on SIGINT, because leaving the repo
 * with src/app/api missing is a genuinely alarming thing to walk back into.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appDir = path.join(root, "src", "app");
const stashDir = path.join(root, ".mobile-build-stash");

/** Every dynamic-segment directory under src/app, e.g. plants/[id]. */
function findDynamicDirs(dir, acc = []) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (!statSync(full).isDirectory()) continue;
    if (/^\[.+\]$/.test(entry)) acc.push(full);
    else findDynamicDirs(full, acc);
  }
  return acc;
}

/**
 * Every directory containing a route handler, wherever it lives. One left
 * outside src/app/api would break the static export too, so find them by
 * looking for route.ts rather than by path convention.
 */
function findRouteHandlerDirs(dir, acc = []) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) findRouteHandlerDirs(full, acc);
    else if (/^route\.(ts|tsx|js|jsx)$/.test(entry)) acc.push(dir);
  }
  return acc;
}

const moved = [];

/** Blocking sleep — this script is strictly sequential, so this is fine. */
function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function stash(absPath) {
  if (!existsSync(absPath)) return;
  const rel = path.relative(root, absPath);
  const dest = path.join(stashDir, rel);
  mkdirSync(path.dirname(dest), { recursive: true });

  // On Windows a rename fails with EPERM/EBUSY while any process holds a
  // handle on the directory. The usual culprit is a running `next dev`, whose
  // file watcher keeps src/app open. Retry briefly for a transient lock, then
  // explain the likely cause instead of surfacing a bare errno.
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(absPath, dest);
      break;
    } catch (e) {
      const code = e?.code;
      if ((code === "EPERM" || code === "EBUSY" || code === "EACCES") && attempt < 4) {
        sleep(250 * (attempt + 1));
        continue;
      }
      if (code === "EPERM" || code === "EBUSY" || code === "EACCES") {
        throw new Error(
          `Could not move ${rel} out of the way (${code}).\n` +
            `      A dev server is almost certainly running and holding a lock on it.\n` +
            `      Stop \`yarn dev\` and run this again.`,
        );
      }
      throw e;
    }
  }

  moved.push([absPath, dest]);
  console.log(`  stashed  ${rel}`);
}

function restore() {
  for (const [orig, dest] of moved.reverse()) {
    if (!existsSync(dest)) continue;
    mkdirSync(path.dirname(orig), { recursive: true });
    renameSync(dest, orig);
    console.log(`  restored ${path.relative(root, orig)}`);
  }
  moved.length = 0;
  if (existsSync(stashDir)) rmSync(stashDir, { recursive: true, force: true });
}

process.on("SIGINT", () => {
  console.log("\ninterrupted — restoring stashed routes");
  restore();
  process.exit(130);
});

let failed = false;
try {
  if (existsSync(stashDir)) {
    console.error("A previous mobile build left .mobile-build-stash behind. Inspect and remove it before continuing.");
    process.exit(1);
  }

  console.log("Preparing static export…");
  stash(path.join(appDir, "api"));
  // The tests import those routes, and the build type-checks them too.
  stash(path.join(root, "tests"));
  // Route handlers outside src/app/api must go too.
  // Deduped and sorted deepest-first so nesting can't double-stash.
  const handlerDirs = [...new Set(findRouteHandlerDirs(appDir))]
    .filter((d) => !d.startsWith(path.join(appDir, "api")))
    .sort((a, b) => b.length - a.length);
  for (const dir of handlerDirs) stash(dir);
  for (const dir of findDynamicDirs(appDir)) stash(dir);

  console.log("Building…");
  // execFileSync with an argv array and no shell: nothing here is
  // interpolated, and invoking Next's bin through node keeps it portable
  // across platforms without relying on npx resolution.
  const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
  execFileSync(process.execPath, [nextBin, "build"], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, BUILD_TARGET: "mobile" },
  });
} catch (e) {
  failed = true;
  console.error("\nMobile build failed:", e instanceof Error ? e.message : e);
} finally {
  console.log("Restoring…");
  restore();
}

process.exit(failed ? 1 : 0);
