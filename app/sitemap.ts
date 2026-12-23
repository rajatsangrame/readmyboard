import type { MetadataRoute } from "next";

const SITE = "https://readmyboard.com";

/**
 * The public pages a crawler can read: the landing page (server-rendered, it
 * explains the whole app), Play's start page, and Terms and Privacy. The
 * app's other screens are drawn in the browser, so there is little for a
 * crawler to read there.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: SITE, changeFrequency: "weekly", priority: 1 },
    { url: `${SITE}/play`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${SITE}/terms`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${SITE}/privacy`, changeFrequency: "yearly", priority: 0.3 },
  ];
}
