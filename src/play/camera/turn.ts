// Finding the board again after the picture turns.
//
// An iPhone used as a camera picks portrait or landscape from gravity; aimed
// straight down at a board it can flip at any moment. The board hasn't moved,
// only the picture has — so the clicked corners are turned each possible way,
// and the way under which the board looks as it did before is the one.

import { boardToImage, type Pt } from "./homography";
import { DEFAULT_CHANGE, sample, samplePoints, squareDiffs, type Frame } from "./squares";

/** How a point moves (as fractions of the picture) when the picture turns. */
export const TURNS: Record<"none" | "cw" | "ccw" | "flip", (p: Pt) => Pt> = {
  none: (p) => p,
  cw: (p) => ({ x: 1 - p.y, y: p.x }), // a quarter turn clockwise
  ccw: (p) => ({ x: p.y, y: 1 - p.x }), // a quarter turn anticlockwise
  flip: (p) => ({ x: 1 - p.x, y: 1 - p.y }), // upside down
};

/**
 * `corners`: a1, h1, h8, a8 as fractions of the old picture. `base`: how the
 * squares looked then. Returns the corners in `img`, or null if no turn makes
 * the board look as it did (a move's few squares aside).
 */
export function findTurn(img: Frame, base: Float32Array, corners: Pt[]): Pt[] | null {
  let best: { corners: Pt[]; n: number; mean: number } | null = null;
  for (const turn of Object.values(TURNS)) {
    const c = corners.map(turn);
    let H;
    try {
      H = boardToImage(c.map((p) => ({ x: p.x * img.width, y: p.y * img.height })));
    } catch {
      continue;
    }
    const d = squareDiffs(base, sample(img, samplePoints(H, img.width, img.height)));
    // A fixed bar, not the usual one relative to the typical square: under a
    // wrong turn *every* square differs, which would make "different" look normal.
    const n = d.filter((v) => v >= DEFAULT_CHANGE.min).length;
    const mean = d.reduce((a, b) => a + b, 0) / 64;
    if (!best || n < best.n || (n === best.n && mean < best.mean)) best = { corners: c, n, mean };
  }
  return best && best.n <= 4 ? best.corners : null;
}
