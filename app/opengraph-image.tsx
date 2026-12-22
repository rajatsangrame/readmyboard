// The picture shown when the site's link is shared (WhatsApp, Reddit, X…):
// the headline beside the step 2 photo, a hand playing e4. Built at build time.

import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { APP_NAME } from "../src/brand";

export const alt = "A hand playing e4 on a wooden chessboard, seen from above by the camera";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function Image() {
  const photo = await readFile(join(process.cwd(), "app/_site/step-send.jpg"));
  const src = `data:image/jpeg;base64,${photo.toString("base64")}`;

  return new ImageResponse(
    (
      <div style={{ display: "flex", width: "100%", height: "100%", background: "#1b1a18", color: "#f2efe9" }}>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", flex: 1, padding: "0 56px 0 72px" }}>
          <div style={{ fontSize: 28, color: "#a8a29a", marginBottom: 28 }}>{APP_NAME}</div>
          <div style={{ fontSize: 60, fontWeight: 700, lineHeight: 1.1, letterSpacing: -1 }}>Play online chess on your physical board.</div>
          <div style={{ fontSize: 28, color: "#a8a29a", marginTop: 28, lineHeight: 1.35 }}>
            Works with Lichess. A computer and a phone or webcam is all you need.
          </div>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse draws plain <img> */}
        <img src={src} width={630} height={630} alt="" style={{ objectFit: "cover" }} />
      </div>
    ),
    size,
  );
}
