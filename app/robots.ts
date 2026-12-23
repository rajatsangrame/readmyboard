import type { MetadataRoute } from "next";

/**
 * Every crawler is welcome, AI ones included: someone asking an assistant how
 * to play Lichess on a real board should be able to find this site. The
 * sitemap lists the public pages; /llms.txt (public/llms.txt) sums the site
 * up for AI tools.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/" },
    sitemap: "https://readmyboard.com/sitemap.xml",
  };
}
