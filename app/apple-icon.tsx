// The icon an iPhone uses when the site is added to the home screen: the
// logo mark (app/icon.svg) on white. Built at build time.

import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default async function AppleIcon() {
  // Brackets in the logo's dark brown: drop the dark-mode rule, which only suits a tab.
  const svg = (await readFile(join(process.cwd(), "app/icon.svg"), "utf8")).replace(/<style>.*?<\/style>/s, "").replace('class="f"', 'stroke="#2e1f17"');
  const src = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
  return new ImageResponse(
    (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: "100%", height: "100%", background: "#ffffff" }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse draws plain <img> */}
        <img src={src} width={124} height={124} alt="" />
      </div>
    ),
    size,
  );
}
