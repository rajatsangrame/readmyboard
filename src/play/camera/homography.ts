// A perspective map between the board's own coordinates and the camera image.
//
// Board coordinates: x across the files (a = 0 … h-edge = 8), y up the ranks
// (rank 1's edge = 0 … rank 8's edge = 8). Four clicked corners are enough to
// map any board point to where it shows in the picture, whatever the angle.

export type Pt = { x: number; y: number };
/** Row-major 3×3. */
export type Mat3 = number[];

/** The homography taking each `from[i]` to `to[i]` (exactly four points). */
export function homography(from: Pt[], to: Pt[]): Mat3 {
  if (from.length !== 4 || to.length !== 4) throw new Error("homography needs four points");
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i];
    const { x: u, y: v } = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solve(A, b);
  return [...h, 1];
}

/** Where `p` lands under `H`. */
export function apply(H: Mat3, p: Pt): Pt {
  const w = H[6] * p.x + H[7] * p.y + H[8];
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / w, y: (H[3] * p.x + H[4] * p.y + H[5]) / w };
}

/** Gaussian elimination with partial pivoting. */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) throw new Error("Those corners don't make a board shape.");
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/** The board corners in board coordinates, in the order they are clicked: a1, h1, h8, a8. */
export const BOARD_CORNERS: Pt[] = [
  { x: 0, y: 0 },
  { x: 8, y: 0 },
  { x: 8, y: 8 },
  { x: 0, y: 8 },
];

/** Board → image, from the four clicked corners (a1, h1, h8, a8) in image pixels. */
export function boardToImage(corners: Pt[]): Mat3 {
  return homography(BOARD_CORNERS, corners);
}
