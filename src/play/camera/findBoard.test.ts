import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { findBoard } from "./findBoard";
import type { Pt } from "./homography";

// Real pictures from the site: the board seen from above (the landing page's
// step photos) and from the side at an angle (the camera test's setup photo).
async function frame(path: string) {
  const { data, info } = await sharp(path).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8ClampedArray(data), width: info.width, height: info.height };
}

const near = (a: Pt, b: [number, number], tol = 0.015) => Math.abs(a.x - b[0]) <= tol && Math.abs(a.y - b[1]) <= tol;

describe("findBoard", () => {
  // From above, starting position (a hand over the board in one): a1 bottom left.
  // Each picture's own corners: a1, h1, h8, a8.
  const fromAbove: Record<string, [number, number][]> = {
    "step-send": [[0.126, 0.857], [0.876, 0.857], [0.876, 0.122], [0.126, 0.122]],
    "step-reply": [[0.126, 0.853], [0.874, 0.853], [0.874, 0.128], [0.126, 0.128]],
  };
  for (const [name, corners] of Object.entries(fromAbove)) {
    it(`finds the board and a1 from above (${name})`, async () => {
      const r = findBoard(await frame(`app/_site/${name}.jpg`));
      expect(r).not.toBeNull();
      expect(r!.sure).toBe(true);
      r!.corners.forEach((c, i) => expect(near(c, corners[i], 0.021), `${["a1", "h1", "h8", "a8"][i]} at ${c.x}, ${c.y}`).toBe(true));
    });
  }

  it("finds a roll-up board seen at an angle (corners in some order: few pieces to tell White)", async () => {
    const r = findBoard(await frame("public/images/camera-setup-1280.webp"));
    expect(r).not.toBeNull();
    const want: [number, number][] = [
      [0.401, 0.958],
      [0.777, 0.813],
      [0.604, 0.561],
      [0.313, 0.642],
    ];
    for (const w of want) expect(r!.corners.some((c) => near(c, w, 0.02))).toBe(true);
  });

  it("finds nothing in a picture without a board", async () => {
    const plain = { data: new Uint8ClampedArray(320 * 240 * 4).fill(200), width: 320, height: 240 };
    expect(findBoard(plain)).toBeNull();
  });
});
