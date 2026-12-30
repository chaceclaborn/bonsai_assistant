import type { NextConfig } from "next";

// BUILD_TARGET=mobile switches to a static export for Capacitor.
// scripts/build-mobile.mjs sets it and stashes src/app/api plus every
// dynamic [param] route out of the tree first, because `output: 'export'`
// forbids route handlers that read Request, cookies(), Server Actions,
// Proxy/middleware, rewrites, and ISR.
const isMobile = process.env.BUILD_TARGET === "mobile";

const nextConfig: NextConfig = {
  ...(isMobile
    ? {
        output: "export" as const,
        // no server means no image optimiser
        images: { unoptimized: true },
        // /plants/ must resolve to /plants/index.html inside the webview
        trailingSlash: true,
      }
    : {
        headers: async () => [
          {
            source: "/:path*",
            headers: [
              { key: "X-Content-Type-Options", value: "nosniff" },
              { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
              { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
            ],
          },
        ],
      }),
  // typedRoutes validates every href against the routes that exist in THIS
  // build. The mobile build deliberately stashes dynamic routes out of the
  // tree, so links to them are unresolvable at build time even though they
  // work fine at runtime via client-side navigation.
  typedRoutes: !isMobile,
  // Next 16 writes AGENTS.md and CLAUDE.md into the project on dev start.
  // The repo already has its own CLAUDE.md at the root; a second generated
  // one in web/ is noise.
  agentRules: false,
};

export default nextConfig;
