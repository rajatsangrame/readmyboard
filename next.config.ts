import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Books not published yet (#private-books) are left out of production: the
  // import loads an empty list instead. Vercel sets VERCEL_ENV to "production"
  // only for the production deploy.
  // For testing, so previews and local dev only: the camera feed's hand dots,
  // and "Hear a move" on Play's Speech tab.
  env: {
    NEXT_PUBLIC_HAND_POINTS: process.env.VERCEL_ENV === "production" ? "" : "1",
    NEXT_PUBLIC_HEAR_MOVE: process.env.VERCEL_ENV === "production" ? "" : "1",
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
