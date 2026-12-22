import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import { APP_NAME } from "../src/brand";

// Vendored library CSS first (packages restrict CSS subpath imports via exports)
import "../src/vendor/cg.base.css";
import "../src/vendor/cg.brown.css";
import "../src/vendor/cg.cburnett.css";
import "../src/vendor/lpv.css";
// Tokens, type scale, themes and the shared board-page layout
import "../src/foundations.css";
// Screen styles LAST so app theming overrides the library defaults
import "../src/styles.css";
// App shell: nav, phone top bar, command palette, shortcuts sheet
import "../src/shell.css";
// Board pages: trainer screen, page header, in-board coordinates
import "../src/trainer.css";
import "../src/analysis.css";
import "../src/study.css";
import "../src/games.css";
import "../src/play.css";
import "../src/library.css";
// Landing, About, Terms and privacy
import "../src/site.css";

// One family for the whole app, self-hosted by next/font.
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = {
  // Full addresses for link previews (og:image, og:url).
  metadataBase: new URL("https://readmyboard.com"),
  // Pages give their own title ("Privacy"); the name follows it.
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Dark is the default; src/theme.ts updates the tag when the theme changes.
  themeColor: "#1b1a18",
};

// Runs before first paint: apply the saved theme (see src/theme.ts) so a
// light-theme user never sees a dark flash.
// The theme before first paint (src/theme.ts): the stored choice, or the
// computer's own light/dark setting when it's "system" or nothing is stored.
const themeScript = `(function(){try{var t=localStorage.getItem("mcs.theme");if(t!=="light"&&t!=="dark")t=window.matchMedia&&window.matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";document.documentElement.setAttribute("data-theme",t);var m=document.querySelector('meta[name="theme-color"]');if(m&&t==="light")m.setAttribute("content","#f6f5f3")}catch(e){}})()`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" className={inter.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        {children}
        <Analytics />
      </body>
    </html>
  );
}
