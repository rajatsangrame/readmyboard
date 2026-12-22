// Finds the board in one camera picture, so its corners needn't be clicked.
//
// 1. Saddle points: where four squares meet, the picture is light–dark–
//    light–dark around the point. That shape is a saddle in the brightness,
//    found with second derivatives at a few blur sizes (squares come in any
//    size). Piece edges make some too; the next step ignores them.
// 2. A lattice: four saddles that make one square, extended square by square
//    to every saddle that fits, as a perspective grid (a homography). The
//    grid with the most saddles wins. In the starting position the middle of
//    the board is empty, so its corners are seen even with every piece on.
// 3. The board: an 8×8 board has 7×7 inner corners; the lattice found is
//    widened to that (centred where rows are hidden under pieces) and its
//    outer corners taken, rooks or not.
// 4. Which corner is a1: a1 is a dark square and h1 a light one, which leaves
//    two ways round; the side with the light pieces is White's, which
//    settles it. On an empty board only the first is known (`sure` false).
//
// Pure: a Frame in, corners out. Runs in the browser on one still picture.

import { apply, type Mat3, type Pt } from "./homography";
import type { Frame } from "./squares";

export interface FoundBoard {
  /** a1, h1, h8, a8 as fractions of the picture (the reader's corner format). */
  corners: Pt[];
  /** Whether the pieces told which side is White (else a1 may be a quarter or half turn out). */
  sure: boolean;
  /** Saddles on the grid: how much it rests on. */
  support: number;
}

/** Longest side the picture is shrunk to before looking (enough for squares, quick). */
const WORK = 480;

interface Gray {
  g: Float32Array;
  w: number;
  h: number;
}

function toGray(f: Frame): Gray {
  const s = Math.min(1, WORK / Math.max(f.width, f.height));
  const w = Math.max(8, Math.round(f.width * s));
  const h = Math.max(8, Math.round(f.height * s));
  const g = new Float32Array(w * h);
  // Box average over the source pixels each work pixel covers.
  const sx = f.width / w;
  const sy = f.height / h;
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let sum = 0;
      let n = 0;
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) {
          const k = (yy * f.width + xx) * 4;
          sum += 0.299 * f.data[k] + 0.587 * f.data[k + 1] + 0.114 * f.data[k + 2];
          n++;
        }
      g[y * w + x] = sum / n;
    }
  }
  return { g, w, h };
}

function blur(src: Gray, sigma: number): Float32Array {
  const r = Math.ceil(sigma * 3);
  const k = new Float32Array(2 * r + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) sum += k[i + r] = Math.exp((-i * i) / (2 * sigma * sigma));
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const { w, h } = src;
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let a = 0;
      for (let i = -r; i <= r; i++) a += k[i + r] * src.g[y * w + Math.min(w - 1, Math.max(0, x + i))];
      tmp[y * w + x] = a;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let a = 0;
      for (let i = -r; i <= r; i++) a += k[i + r] * tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x];
      out[y * w + x] = a;
    }
  return out;
}

type Saddle = Pt & { s: number };

/** Saddle points at one blur size: strongest first, at most `max`. */
function saddles(gray: Gray, sigma: number, max = 260): Saddle[] {
  const { w, h } = gray;
  const b = blur(gray, sigma);
  const R = new Float32Array(w * h);
  let top = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const xx = b[i - 1] - 2 * b[i] + b[i + 1];
      const yy = b[i - w] - 2 * b[i] + b[i + w];
      const xy = (b[i - w - 1] + b[i + w + 1] - b[i - w + 1] - b[i + w - 1]) / 4;
      // A saddle curves up one way and down the other: negative determinant.
      const v = Math.max(0, xy * xy - xx * yy) * sigma ** 4;
      R[i] = v;
      if (v > top) top = v;
    }
  if (!top) return [];
  const rad = Math.max(2, Math.round(sigma * 1.5));
  const out: Saddle[] = [];
  for (let y = rad; y < h - rad; y++)
    for (let x = rad; x < w - rad; x++) {
      const v = R[y * w + x];
      if (v < top * 0.04) continue;
      let peak = true;
      for (let dy = -rad; dy <= rad && peak; dy++)
        for (let dx = -rad; dx <= rad; dx++)
          if ((dx || dy) && R[(y + dy) * w + x + dx] > v) {
            peak = false;
            break;
          }
      if (!peak) continue;
      // Sub-pixel: the top of a parabola through the neighbours, each way.
      const l = R[y * w + x - 1];
      const r = R[y * w + x + 1];
      const u = R[(y - 1) * w + x];
      const d = R[(y + 1) * w + x];
      const ox = l + r - 2 * v ? (l - r) / (2 * (l + r - 2 * v)) : 0;
      const oy = u + d - 2 * v ? (u - d) / (2 * (u + d - 2 * v)) : 0;
      out.push({ x: x + Math.max(-0.5, Math.min(0.5, ox)), y: y + Math.max(-0.5, Math.min(0.5, oy)), s: v });
    }
  out.sort((a, b) => b.s - a.s);
  return out.slice(0, max);
}

/** Least-squares homography lattice → picture through many point pairs (h33 = 1). */
function fitHomography(from: Pt[], to: Pt[]): Mat3 | null {
  // Normal equations of the usual 8-unknown form; picture coordinates scaled down for conditioning.
  const S = 1 / WORK;
  const N = Array.from({ length: 8 }, () => new Float64Array(9));
  for (let i = 0; i < from.length; i++) {
    const { x, y } = from[i];
    const u = to[i].x * S;
    const v = to[i].y * S;
    const rows = [
      [x, y, 1, 0, 0, 0, -u * x, -u * y, u],
      [0, 0, 0, x, y, 1, -v * x, -v * y, v],
    ];
    for (const a of rows)
      for (let r = 0; r < 8; r++) {
        if (!a[r]) continue;
        for (let c = 0; c < 9; c++) N[r][c] += a[r] * a[c];
      }
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(N[r][c]) > Math.abs(N[p][c])) p = r;
    if (Math.abs(N[p][c]) < 1e-12) return null;
    [N[c], N[p]] = [N[p], N[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = N[r][c] / N[c][c];
      for (let k = c; k < 9; k++) N[r][k] -= f * N[c][k];
    }
  }
  const h = N.map((row, i) => row[8] / row[i]);
  // Undo the scaling on the picture side.
  return [h[0] / S, h[1] / S, h[2] / S, h[3] / S, h[4] / S, h[5] / S, h[6], h[7], 1];
}

/** Saddles in buckets, for "the nearest one to here" in constant time. */
class Index {
  private cell: number;
  private map = new Map<number, number[]>();
  constructor(
    private pts: Pt[],
    cell: number,
  ) {
    this.cell = Math.max(4, cell);
    pts.forEach((p, i) => {
      const k = this.key(Math.floor(p.x / this.cell), Math.floor(p.y / this.cell));
      const a = this.map.get(k);
      if (a) a.push(i);
      else this.map.set(k, [i]);
    });
  }
  private key(cx: number, cy: number) {
    return (cx + 1000) * 4096 + (cy + 1000);
  }
  nearest(p: Pt, within: number): number {
    const cx = Math.floor(p.x / this.cell);
    const cy = Math.floor(p.y / this.cell);
    const span = Math.ceil(within / this.cell);
    let best = -1;
    let bestD = within;
    for (let dy = -span; dy <= span; dy++)
      for (let dx = -span; dx <= span; dx++)
        for (const i of this.map.get(this.key(cx + dx, cy + dy)) ?? []) {
          const d = Math.hypot(this.pts[i].x - p.x, this.pts[i].y - p.y);
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        }
    return best;
  }
}

interface Lattice {
  H: Mat3;
  /** Lattice coordinates of each saddle on it, and the saddle. */
  on: { i: number; j: number; p: Pt }[];
}

/** Grows a one-square guess to every saddle the grid passes near, refitting as it goes. */
function grow(H0: Mat3, pts: Pt[], index: Index): Lattice | null {
  let H = H0;
  let on: Lattice["on"] = [];
  for (const reach of [2, 4, 7, 10]) {
    on = [];
    const used = new Set<number>();
    for (let i = -reach; i <= reach; i++)
      for (let j = -reach; j <= reach; j++) {
        const p = apply(H, { x: i, y: j });
        // How big a square is here: the tolerance follows the perspective.
        const px = apply(H, { x: i + 1, y: j });
        const py = apply(H, { x: i, y: j + 1 });
        const size = Math.min(Math.hypot(px.x - p.x, px.y - p.y), Math.hypot(py.x - p.x, py.y - p.y));
        // Squares smaller than this are noise, larger than a third of the picture a bad guess.
        if (!(size > 6 && size < WORK / 3)) continue;
        const k = index.nearest(p, size * 0.22);
        if (k < 0 || used.has(k)) continue;
        used.add(k);
        on.push({ i, j, p: pts[k] });
      }
    // Too little near the start: not a grid worth growing (and it saves the time).
    if (on.length < (reach === 2 ? 7 : reach === 4 ? 12 : 4)) return null;
    const next = fitHomography(
      on.map((o) => ({ x: o.i, y: o.j })),
      on.map((o) => o.p),
    );
    if (!next) return null;
    H = next;
  }
  return { H, on };
}

/** The best lattice through one blur size's saddles, or null. */
function bestLattice(pts: Saddle[]): Lattice | null {
  if (pts.length < 9) return null;
  // Typical spacing, for the buckets: the median distance to the nearest saddle.
  const nn: number[] = [];
  for (const p of pts.slice(0, 120)) {
    let d = Infinity;
    for (const q of pts) if (q !== p) d = Math.min(d, Math.hypot(q.x - p.x, q.y - p.y));
    nn.push(d);
  }
  nn.sort((a, b) => a - b);
  const index = new Index(pts, nn[nn.length >> 1] || 10);

  let best: Lattice | null = null;
  /** Saddles already on the best grid: starting from one again finds the same grid. */
  let taken = new Set<Pt>();
  const seeds = pts.slice(0, 50);
  for (const p of seeds) {
    if (taken.has(p)) continue;
    const near = pts
      .filter((q) => q !== p)
      .map((q) => ({ q, d: Math.hypot(q.x - p.x, q.y - p.y) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 6);
    for (let a = 0; a < near.length; a++)
      for (let b = a + 1; b < near.length; b++) {
        const u = { x: near[a].q.x - p.x, y: near[a].q.y - p.y };
        const v = { x: near[b].q.x - p.x, y: near[b].q.y - p.y };
        const lu = Math.hypot(u.x, u.y);
        const lv = Math.hypot(v.x, v.y);
        // A board square is never this small in a picture the board fills enough of.
        if (lu < 10 || lv < 10) continue;
        const ratio = lu / lv;
        if (ratio < 0.55 || ratio > 1.8) continue;
        const cos = (u.x * v.x + u.y * v.y) / (lu * lv);
        if (Math.abs(cos) > 0.6) continue; // the two sides of a square: far from parallel
        const k = index.nearest({ x: p.x + u.x + v.x, y: p.y + u.y + v.y }, Math.min(lu, lv) * 0.25);
        if (k < 0) continue;
        const H0 = fitHomography(
          [
            { x: 0, y: 0 },
            { x: 1, y: 0 },
            { x: 0, y: 1 },
            { x: 1, y: 1 },
          ],
          [p, near[a].q, near[b].q, pts[k]],
        );
        if (!H0) continue;
        const L = grow(H0, pts, index);
        if (L && (!best || L.on.length > best.on.length)) {
          best = L;
          taken = new Set(L.on.map((o) => o.p));
        }
      }
    // Plenty found already: a full set of inner corners is 49.
    // (Re-read through a cast: TypeScript loses track of `best` set in the loops above.)
    if (((best as Lattice | null)?.on.length ?? 0) >= 45) break;
  }
  return best;
}

/**
 * The run of 7 lattice lines (an 8×8 board's inner corners) along one axis:
 * the 7 with the most saddles; if fewer are seen (rows under pieces), the
 * seen ones in the middle.
 */
function span7(values: number[]): number {
  const count = new Map<number, number>();
  for (const v of values) count.set(v, (count.get(v) ?? 0) + 1);
  // Lines with a single saddle are often strays.
  const lines = [...count.entries()].filter(([, n]) => n >= 2).map(([v]) => v);
  if (!lines.length) return Math.round(values.reduce((a, b) => a + b, 0) / values.length) - 3;
  const lo = Math.min(...lines);
  const hi = Math.max(...lines);
  if (hi - lo >= 6) {
    let bestStart = lo;
    let bestN = -1;
    for (let s = lo; s + 6 <= hi; s++) {
      let n = 0;
      for (let v = s; v <= s + 6; v++) n += count.get(v) ?? 0;
      if (n > bestN) {
        bestN = n;
        bestStart = s;
      }
    }
    return bestStart;
  }
  return lo - Math.floor((6 - (hi - lo)) / 2);
}

/** Mean and spread of brightness in the middle of one board square (lattice coordinates of its corner). */
function squareLook(gray: Gray, H: Mat3, i: number, j: number): { mean: number; spread: number } {
  let sum = 0;
  let sq = 0;
  let n = 0;
  for (let a = 0; a < 5; a++)
    for (let b = 0; b < 5; b++) {
      const p = apply(H, { x: i + 0.25 + a * 0.125, y: j + 0.25 + b * 0.125 });
      const x = Math.round(p.x);
      const y = Math.round(p.y);
      if (x < 0 || y < 0 || x >= gray.w || y >= gray.h) continue;
      const v = gray.g[y * gray.w + x];
      sum += v;
      sq += v * v;
      n++;
    }
  if (!n) return { mean: 0, spread: 0 };
  const mean = sum / n;
  return { mean, spread: Math.sqrt(Math.max(0, sq / n - mean * mean)) };
}

/**
 * How well the 8×8 with inner corners from (i0, j0) alternates light and
 * dark, square by square: each square against its right and upper
 * neighbours, so pieces and lighting matter less than the pattern.
 */
function checker(gray: Gray, H: Mat3, i0: number, j0: number): number {
  const m: number[][] = [];
  for (let c = 0; c < 8; c++) {
    m.push([]);
    for (let r = 0; r < 8; r++) m[c].push(squareLook(gray, H, i0 - 1 + c, j0 - 1 + r).mean);
  }
  // Neighbours differ in brightness on a board; the sign must flip square to square.
  let even = 0;
  let odd = 0;
  for (let c = 0; c < 8; c++)
    for (let r = 0; r < 8; r++) {
      if ((c + r) % 2) odd += m[c][r];
      else even += m[c][r];
    }
  let agree = 0;
  const darkEven = even < odd;
  for (let c = 0; c < 8; c++)
    for (let r = 0; r < 8; r++) {
      const dark = (c + r) % 2 === 0 ? darkEven : !darkEven;
      for (const [dc, dr] of [
        [1, 0],
        [0, 1],
      ]) {
        const c2 = c + dc;
        const r2 = r + dr;
        if (c2 > 7 || r2 > 7) continue;
        const d = m[c][r] - m[c2][r2];
        agree += dark ? -d : d; // dark minus its light neighbour: should be negative
      }
    }
  return agree;
}

/** Finds the board in `frame`, or null if no board-like grid is there. */
export function findBoard(frame: Frame): FoundBoard | null {
  const gray = toGray(frame);
  let best: Lattice | null = null;
  for (const sigma of [1.5, 2.5, 4, 6]) {
    const L = bestLattice(saddles(gray, sigma));
    if (L && (!best || L.on.length > best.on.length)) best = L;
  }
  // Fewer than a dozen corners on one grid: not a board, or not enough of one.
  if (!best || best.on.length < 12) return null;
  const { H } = best;
  // Where the 8×8 sits on the lattice: first from where the saddles are,
  // then nudged to where the squares alternate best (printed letters and
  // numbers round a board make saddles too, a square outside it).
  const si = span7(best.on.map((o) => o.i));
  const sj = span7(best.on.map((o) => o.j));
  let i0 = si;
  let j0 = sj;
  let bestChecker = -1;
  for (let di = -2; di <= 2; di++)
    for (let dj = -2; dj <= 2; dj++) {
      const v = checker(gray, H, si + di, sj + dj);
      if (v > bestChecker) {
        bestChecker = v;
        i0 = si + di;
        j0 = sj + dj;
      }
    }
  // Board square (c, r), c and r 0…7, has its low corner at lattice (i0 - 1 + c, j0 - 1 + r).
  const look: { mean: number; spread: number }[][] = [];
  for (let c = 0; c < 8; c++) {
    look.push([]);
    for (let r = 0; r < 8; r++) look[c].push(squareLook(gray, H, i0 - 1 + c, j0 - 1 + r));
  }

  // Which way the pieces lie: their ranks are the busy ones (piece edges).
  const busy = (pick: (c: number, r: number) => boolean) => {
    let s = 0;
    for (let c = 0; c < 8; c++) for (let r = 0; r < 8; r++) if (pick(c, r)) s += look[c][r].spread;
    return s;
  };
  const edge = (k: number) => k <= 1 || k >= 6;
  const middle = (k: number) => k >= 2 && k <= 5;
  const rowsBusy = busy((_, r) => edge(r)) - busy((_, r) => middle(r));
  const colsBusy = busy((c) => edge(c)) - busy((c) => middle(c));
  // Ranks along r (pieces on rows 0,1 and 6,7), else along c.
  const ranksOnR = rowsBusy >= colsBusy;
  const piecesSeen = Math.max(rowsBusy, colsBusy) > 8 * 16 * 2;

  // Square colours, from the quiet (empty) squares: which parity is dark.
  const all = look.flat().map((l) => l.spread).sort((a, b) => a - b);
  const quiet = all[Math.floor(all.length * 0.5)];
  let even = 0;
  let ne = 0;
  let odd = 0;
  let no = 0;
  for (let c = 0; c < 8; c++)
    for (let r = 0; r < 8; r++) {
      if (look[c][r].spread > quiet) continue;
      if ((c + r) % 2) {
        odd += look[c][r].mean;
        no++;
      } else {
        even += look[c][r].mean;
        ne++;
      }
    }
  const darkEven = !ne || !no ? true : even / ne < odd / no;

  // White's side: the brighter of the two ends with pieces.
  let lowEnd = 0;
  let highEnd = 0;
  for (let c = 0; c < 8; c++)
    for (let r = 0; r < 8; r++) {
      const k = ranksOnR ? r : c;
      if (k <= 1) lowEnd += look[c][r].mean;
      else if (k >= 6) highEnd += look[c][r].mean;
    }
  const sure = piecesSeen && Math.abs(lowEnd - highEnd) > 16 * 12;
  const whiteLow = lowEnd >= highEnd;

  // Corner squares in (c, r), and the lattice point at each board corner.
  const at = (c: number, r: number): Pt => {
    // The corner of the board at the outside of square (c, r).
    const i = i0 - 1 + (c === 0 ? 0 : 8);
    const j = j0 - 1 + (r === 0 ? 0 : 8);
    return apply(H, { x: i, y: j });
  };
  // Rank 1's two corner squares, then rank 8's.
  const rank1: [number, number][] = ranksOnR
    ? whiteLow
      ? [
          [0, 0],
          [7, 0],
        ]
      : [
          [0, 7],
          [7, 7],
        ]
    : whiteLow
      ? [
          [0, 0],
          [0, 7],
        ]
      : [
          [7, 0],
          [7, 7],
        ];
  const isDark = ([c, r]: [number, number]) => ((c + r) % 2 === 0) === darkEven;
  const a1 = isDark(rank1[0]) ? rank1[0] : rank1[1];
  const h1 = a1 === rank1[0] ? rank1[1] : rank1[0];
  const opposite = ([c, r]: [number, number]): [number, number] => [7 - c, 7 - r];
  const h8 = opposite(a1);
  const a8 = opposite(h1);
  const corners = [a1, h1, h8, a8].map(([c, r]) => {
    const p = at(c, r);
    return { x: (p.x / gray.w), y: (p.y / gray.h) };
  });
  return { corners, sure, support: best.on.length };
}
