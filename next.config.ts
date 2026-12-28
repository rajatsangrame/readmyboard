import { execFileSync } from "node:child_process";
import type { NextConfig } from "next";

/** When the app last changed: the latest commit's date, or now without git. */
function lastUpdated(): string {
  try {
    return execFileSync("git", ["log", "-1", "--format=%cI"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || new Date().toISOString();
  } catch {
    return new Date().toISOString();
  }
}

const nextConfig: NextConfig = {
  // Books not published yet (#private-books) are left out of production: the
  // import loads an empty list instead. Vercel sets VERCEL_ENV to "production"
  // only for the production deploy.
  // The camera feed's hand dots are for testing: previews and local dev only.
  env: {
    NEXT_PUBLIC_HAND_POINTS: process.env.VERCEL_ENV === "production" ? "" : "1",
    NEXT_PUBLIC_UPDATED: lastUpdated(), // shown at the top of the Library page
  },
  ...(process.env.VERCEL_ENV === "production" && {
    turbopack: { resolveAlias: { "#private-books": "./src/data/no-private-books.ts" } },
  }),
  // Browsers get minified code only: no source maps that would rebuild the
  // original TypeScript in DevTools. (This is Next's default; stated so it
  // isn't switched on by accident.)
  productionBrowserSourceMaps: false,
  // The dev-only "N" badge sits bottom-left by default, over the sidebar's
  // last item. Bottom-right is clear on every page.
  devIndicators: { position: "bottom-right" },
};

export default nextConfig;
