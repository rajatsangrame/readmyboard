// Where tall pieces show in the picture: which neighbouring squares a piece's
// top covers, as the camera sees it.
//
// A piece stands up from the board, so its top shows away from the point on
// the table straight below the camera (the camera's "foot"): straight up the
// picture for a camera at your side of the table, outward from the middle for
// one looking straight down — sideways or corner-wise too, not only "in
// front". The further the square from the foot, the taller the piece and the
// lower the camera, the further it leans: a queen landing on g5 can show over
// h5 when the camera is above the middle of the board.
//
// The four corners give the board→picture map; from it (and a guess at the
// lens, when the map can't tell) comes the camera's place above the board,
// in squares. From that, for every square and piece, the neighbours its top
// reaches into the middle of (the part of a square that's sampled).

import type { PieceSymbol } from "chess.js";
import type { Mat3, Pt } from "./homography";
import { leanFromFront, type Lean } from "./infer";
import { frontNeighbours, squareName } from "./squares";

/** The camera's place, in squares: the point below it on the board's plane, and its height above it. */
export interface CameraPose {
  foot: Pt;
  height: number;
  /** The lens's focal length in pixels, as estimated or guessed. */
  focal: number;
  /** The focal length came from the picture (a tilted camera), not a guess. */
  measured: boolean;
}

/**
 * Rough heights of a Staunton set, in squares (a 95 mm king on 57 mm
 * squares), and the radius of each piece's top.
 */
export const PIECE_HEIGHT: Record<PieceSymbol, number> = { k: 1.7, q: 1.5, b: 1.25, n: 1.05, r: 0.95, p: 0.85 };
const TOP_RADIUS: Record<PieceSymbol, number> = { k: 0.2, q: 0.25, b: 0.15, n: 0.25, r: 0.25, p: 0.15 };

/**
 * The lean worked out from the camera's place, times this: crowns and
 * shoulders are wider than a point, and a set can be taller than Staunton's;
 * more when the lens is only a guess (a camera straight overhead can't show
 * it). Erring wide is the safe side: a lean only ever explains a change next
 * to a move that already fits on its own squares.
 */
export const LEAN_GAIN = { measured: 1.3, guessed: 2 };

/** The part of a square that's sampled (see samplePoints' inset): its half-width, in squares. */
const SAMPLED_HALF = 0.5 - 0.22;

/** A phone or webcam's usual lens, when the picture can't say: about 64° across the longer side. */
const guessFocal = (width: number, height: number) => 0.8 * Math.max(width, height);

/**
 * The camera's place from `H` (board → picture pixels, board in squares as in
 * homography.ts) and the picture's size. The lens's centre is taken as the
 * picture's middle. Null if the map makes no sense as a camera.
 */
export function cameraPose(H: Mat3, width: number, height: number): CameraPose | null {
  const cx = width / 2;
  const cy = height / 2;
  // Columns of H with the picture's middle moved to 0, 0.
  const col = (j: number) => {
    const c = H[6 + j];
    return { a: H[j] - cx * c, b: H[3 + j] - cy * c, c };
  };
  const h1 = col(0);
  const h2 = col(1);
  const h3 = col(2);

  const guess = guessFocal(width, height);
  const poseWith = (f: number) => {
    const m = (h: { a: number; b: number; c: number }) => [h.a / f, h.b / f, h.c];
    let r1 = m(h1);
    let r2 = m(h2);
    let t = m(h3);
    const n1 = Math.hypot(...r1);
    const n2 = Math.hypot(...r2);
    if (!(n1 > 0 && n2 > 0)) return null;
    const lambda = 2 / (n1 + n2);
    const s = t[2] * lambda < 0 ? -lambda : lambda; // the board is in front of the camera
    r1 = r1.map((v) => v * s);
    r2 = r2.map((v) => v * s);
    t = t.map((v) => v * s);
    const r3 = [r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]];
    const dot = (u: number[], v: number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    // Camera centre C = -Rᵀt, in board coordinates (x, y on the board, z off it).
    const C = [-dot(r1, t), -dot(r2, t), -dot(r3, t)];
    // How far the camera is turned from looking straight down: r3's tilt.
    const tilt = Math.acos(Math.min(1, Math.abs(r3[2]) / (Math.hypot(...r3) || 1)));
    return { foot: { x: C[0], y: C[1] }, height: Math.abs(C[2]), tilt };
  };

  // The lens, from the board's square corners: two columns of a camera's map
  // must be at right angles and equally long. Only a tilted camera shows it;
  // straight down, both say nothing (0 / 0).
  let focal = guess;
  let measured = false;
  const first = poseWith(guess);
  if (!first) return null;
  if (first.tilt > (15 * Math.PI) / 180) {
    const est: number[] = [];
    const d1 = h1.c * h2.c;
    if (Math.abs(d1) > 1e-12) est.push(-(h1.a * h2.a + h1.b * h2.b) / d1);
    const d2 = h1.c * h1.c - h2.c * h2.c;
    if (Math.abs(d2) > 1e-12) est.push(-(h1.a * h1.a + h1.b * h1.b - h2.a * h2.a - h2.b * h2.b) / d2);
    const fs = est.filter((f2) => f2 > 0).map(Math.sqrt).filter((f) => f > 0.3 * guess && f < 3 * guess);
    if (fs.length) {
      focal = fs.reduce((x, y) => x + y, 0) / fs.length;
      measured = true;
    }
  }
  const pose = measured ? poseWith(focal) : first;
  if (!pose || !Number.isFinite(pose.height) || pose.height < 1) return null;
  return { foot: pose.foot, height: pose.height, focal, measured };
}

/**
 * For a piece of type `p` on square index `sq`: the neighbouring squares whose
 * sampled middle its top reaches, seen from `pose`.
 */
export function leansFrom(pose: CameraPose, sq: number, p: PieceSymbol): string[] {
  const f = sq % 8;
  const r = Math.floor(sq / 8);
  const c = { x: f + 0.5, y: r + 0.5 };
  const ux = c.x - pose.foot.x;
  const uy = c.y - pose.foot.y;
  const d = Math.hypot(ux, uy);
  const h = PIECE_HEIGHT[p];
  if (d < 1e-6) return [];
  // Its top, seen from the camera, lands this far out along the ground (no
  // further than a neighbour's far side matters).
  const gain = pose.measured ? LEAN_GAIN.measured : LEAN_GAIN.guessed;
  const reach = Math.min(2, ((d * h) / Math.max(pose.height - h, 0.5)) * gain);
  const rad = TOP_RADIUS[p];
  // The piece as the camera sees it: from its base out to its top, as points.
  const along = Array.from({ length: 11 }, (_, i) => {
    const k = (reach * i) / 10;
    return { x: c.x + (ux / d) * k, y: c.y + (uy / d) * k };
  });
  const out: string[] = [];
  for (let df = -1; df <= 1; df++)
    for (let dr = -1; dr <= 1; dr++) {
      if (!df && !dr) continue;
      const nf = f + df;
      const nr = r + dr;
      if (nf < 0 || nf > 7 || nr < 0 || nr > 7) continue;
      // Does the piece, that wide, reach into the neighbour's sampled box?
      const hits = along.some((q) => {
        const bx = Math.max(0, Math.abs(q.x - (nf + 0.5)) - SAMPLED_HALF);
        const by = Math.max(0, Math.abs(q.y - (nr + 0.5)) - SAMPLED_HALF);
        return Math.hypot(bx, by) < rad;
      });
      if (hits) out.push(squareName(nr * 8 + nf));
    }
  return out;
}

/** Every square's leans, for every piece, worked out once from the corners. */
export function leanMap(H: Mat3, width: number, height: number): Lean {
  const pose = cameraPose(H, width, height);
  // No sense to be made of the map as a camera: the old rule, "the square in front".
  if (!pose) return leanFromFront((() => {
    const front = frontNeighbours(H);
    return (sq: string) => front["abcdefgh".indexOf(sq[0]) + (Number(sq[1]) - 1) * 8] ?? null;
  })());
  const table = new Map<string, string[]>();
  for (let sq = 0; sq < 64; sq++)
    for (const p of ["k", "q", "b", "n", "r", "p"] as PieceSymbol[]) table.set(squareName(sq) + p, leansFrom(pose, sq, p));
  return (from, p) => table.get(from + p) ?? [];
}
