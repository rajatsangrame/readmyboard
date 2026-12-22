// What each square looks like in a camera frame, and how much that changed.
//
// For every square a small grid of points inside it (away from the edges,
// where neighbouring pieces lean in) is sampled through the board→image map.
// Comparing two such samplings says which squares changed: a piece left,
// arrived, or was replaced by one of the other colour.

import { apply, type Mat3 } from "./homography";

/** Samples per side of each square. */
export const PATCH = 6;
const PER_SQ = PATCH * PATCH * 3;

export interface Frame {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Square index 0…63: a1 = 0, h1 = 7, a8 = 56. */
export const squareName = (i: number) => "abcdefgh"[i % 8] + (Math.floor(i / 8) + 1);
export const squareIndex = (name: string) => "abcdefgh".indexOf(name[0]) + (Number(name[1]) - 1) * 8;

/** Precomputed pixel offsets of every sample point (so each frame is just lookups). */
export function samplePoints(H: Mat3, width: number, height: number, inset = 0.22): Int32Array {
  const out = new Int32Array(64 * PATCH * PATCH);
  let k = 0;
  for (let sq = 0; sq < 64; sq++) {
    const f = sq % 8;
    const r = Math.floor(sq / 8);
    for (let i = 0; i < PATCH; i++)
      for (let j = 0; j < PATCH; j++) {
        const u = f + inset + ((j + 0.5) / PATCH) * (1 - 2 * inset);
        const v = r + inset + ((i + 0.5) / PATCH) * (1 - 2 * inset);
        const p = apply(H, { x: u, y: v });
        const x = Math.min(width - 1, Math.max(0, Math.round(p.x)));
        const y = Math.min(height - 1, Math.max(0, Math.round(p.y)));
        out[k++] = (y * width + x) * 4;
      }
  }
  return out;
}

/** RGB of every sample point, square by square. */
export function sample(frame: Frame, points: Int32Array): Float32Array {
  const out = new Float32Array(64 * PER_SQ);
  const d = frame.data;
  for (let k = 0, o = 0; k < points.length; k++) {
    const p = points[k];
    out[o++] = d[p];
    out[o++] = d[p + 1];
    out[o++] = d[p + 2];
  }
  return out;
}

/**
 * How different each square looks between two samplings (mean absolute
 * difference per channel, 0–255). The second is first scaled to the first's
 * overall brightness, so a cloud or the camera's auto-exposure doesn't read
 * as every square changing.
 */
export function squareDiffs(a: Float32Array, b: Float32Array): Float32Array {
  let sa = 0;
  let sb = 0;
  for (let i = 0; i < a.length; i++) {
    sa += a[i];
    sb += b[i];
  }
  const gain = sb > 0 ? sa / sb : 1;
  const out = new Float32Array(64);
  for (let sq = 0; sq < 64; sq++) {
    let s = 0;
    const o = sq * PER_SQ;
    for (let i = 0; i < PER_SQ; i++) s += Math.abs(a[o + i] - b[o + i] * gain);
    out[sq] = s / PER_SQ;
  }
  return out;
}

export interface ChangeOptions {
  /** Never "changed" below this (noise floor), 0–255. */
  min: number;
  /** …and at least this many times the typical square's change. */
  factor: number;
}
export const DEFAULT_CHANGE: ChangeOptions = { min: 22, factor: 3 };

/** The cut-off between "changed" and "just noise" for these differences. */
export function changeThreshold(d: Float32Array, opts: ChangeOptions = DEFAULT_CHANGE): number {
  const sorted = Array.from(d).sort((x, y) => x - y);
  const median = sorted[32];
  return Math.max(opts.min, median * opts.factor);
}

/** Names of the squares that changed, most changed first. */
export function changedSquares(d: Float32Array, opts: ChangeOptions = DEFAULT_CHANGE): string[] {
  const t = changeThreshold(d, opts);
  return Array.from(d, (v, i) => ({ v, i }))
    .filter((x) => x.v >= t)
    .sort((x, y) => y.v - x.v)
    .map((x) => squareName(x.i));
}

/**
 * For each square, the neighbour just in front of it as the camera sees it
 * (lower in the picture). A piece standing there leans into this square's
 * view, so this square can seem to change when only that one did.
 */
export function frontNeighbours(H: Mat3): (string | null)[] {
  const centre = (f: number, r: number) => apply(H, { x: f + 0.5, y: r + 0.5 });
  const out: (string | null)[] = [];
  for (let sq = 0; sq < 64; sq++) {
    const f = sq % 8;
    const r = Math.floor(sq / 8);
    const c = centre(f, r);
    let best: { name: string; dy: number } | null = null;
    for (const [df, dr] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nf = f + df;
      const nr = r + dr;
      if (nf < 0 || nf > 7 || nr < 0 || nr > 7) continue;
      const dy = centre(nf, nr).y - c.y;
      if (dy > 0 && (!best || dy > best.dy)) best = { name: squareName(nr * 8 + nf), dy };
    }
    out.push(best?.name ?? null);
  }
  return out;
}

/** Like `sample`, with every point moved by (dx, dy) pixels (clamped to the picture). */
export function sampleShifted(frame: Frame, points: Int32Array, dx: number, dy: number): Float32Array {
  if (!dx && !dy) return sample(frame, points);
  const out = new Float32Array(64 * PER_SQ);
  const d = frame.data;
  const w = frame.width;
  const h = frame.height;
  for (let k = 0, o = 0; k < points.length; k++) {
    const p = points[k] >> 2;
    const x = Math.min(w - 1, Math.max(0, (p % w) + dx));
    const y = Math.min(h - 1, Math.max(0, Math.floor(p / w) + dy));
    const q = (y * w + x) * 4;
    out[o++] = d[q];
    out[o++] = d[q + 1];
    out[o++] = d[q + 2];
  }
  return out;
}

/**
 * How well a sampling matches the reference, ignoring the squares a move may
 * have changed: the mean change of the 48 least-changed squares.
 */
function settledness(ref: Float32Array, cur: Float32Array): number {
  const d = Array.from(squareDiffs(ref, cur)).sort((a, b) => a - b);
  let s = 0;
  for (let i = 0; i < 48; i++) s += d[i];
  return s / 48;
}

/**
 * Did the camera move a little (bumped, or the phone settling)? Looks for the
 * small shift of the picture that makes it match the reference best. Pieces
 * have edges, so a shift of a few pixels shows on nearly every occupied
 * square, while a move only changes two to four squares.
 *
 * Returns the shift in pixels, or null when the picture hasn't moved (or a
 * shift doesn't explain the change clearly enough to trust).
 */
export function findShift(frame: Frame, points: Int32Array, ref: Float32Array, range = 10): { dx: number; dy: number } | null {
  const at = (dx: number, dy: number) => settledness(ref, sampleShifted(frame, points, dx, dy));
  const still = at(0, 0);
  // Noise alone: nothing to fix.
  if (still < 4) return null;
  // Coarse search, then refine around the best.
  let best = { dx: 0, dy: 0, v: still };
  for (let dy = -range; dy <= range; dy += 2)
    for (let dx = -range; dx <= range; dx += 2) {
      const v = at(dx, dy);
      if (v < best.v) best = { dx, dy, v };
    }
  const c = { ...best };
  for (let dy = c.dy - 1; dy <= c.dy + 1; dy++)
    for (let dx = c.dx - 1; dx <= c.dx + 1; dx++) {
      const v = at(dx, dy);
      if (v < best.v) best = { dx, dy, v };
    }
  if (!best.dx && !best.dy) return null;
  // The shift has to explain most of the change, not just shave a little off.
  return best.v < still * 0.6 ? { dx: best.dx, dy: best.dy } : null;
}
