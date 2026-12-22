// Is a square empty or does a piece stand on it? Used to tell a piece that was
// only straightened (or knocked over and put back) from a real move: after an
// adjustment every square is still occupied or empty just as the game says.
//
// The camera learns what each square looks like empty as the game goes on:
// whenever the board is still, no hand is over it and the game says a square is
// empty, its look is remembered. A square not yet seen empty (a piece has stood
// there since the start) is compared with the nearest learned square of the
// same colour instead, which is rougher, so its bands are wider.

import { Chess } from "chess.js";
import { coveredSquares, leanExplains, noLean, STRONG, touched, WEAK, type Changes, type Lean } from "./infer";
import { PATCH } from "./squares";

const N = PATCH * PATCH;
const PER_SQ = N * 3;

interface Look {
  /** The square's samples, as sampled. */
  px: Float32Array;
  r: number;
  g: number;
  b: number;
  /** How uneven the square is (mean deviation of brightness): a piece adds edges and shading. */
  tex: number;
}

function lookAt(samples: Float32Array, sq: number): Look {
  const px = samples.slice(sq * PER_SQ, (sq + 1) * PER_SQ);
  let r = 0;
  let g = 0;
  let b = 0;
  const lum = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    r += px[i * 3];
    g += px[i * 3 + 1];
    b += px[i * 3 + 2];
    lum[i] = (px[i * 3] + px[i * 3 + 1] + px[i * 3 + 2]) / 3;
  }
  let mean = 0;
  for (const v of lum) mean += v;
  mean /= N;
  let tex = 0;
  for (const v of lum) tex += Math.abs(v - mean);
  return { px, r: r / N, g: g / N, b: b / N, tex: tex / N };
}

const lightSquare = (sq: number) => ((sq % 8) + Math.floor(sq / 8)) % 2 === 1;

export type SquareState = "empty" | "occupied" | "unsure";

/** How far a square looks from empty, and the bands that say empty / occupied. */
export const BANDS = {
  /** Compared with this very square's empty look. */
  learned: { empty: 10, occupied: 18 },
  /** Compared with another square of the same colour (colour shift + extra unevenness). */
  estimated: { empty: 16, occupied: 28 },
};

export class EmptyModel {
  private learned: (Look | null)[] = new Array(64).fill(null);

  clear(): void {
    this.learned.fill(null);
  }

  /**
   * Remember the look of every square the game says is empty. `occupied(sq)`
   * from the game; `covered(sq)`: a piece next to it shows over it (leaning
   * in), so its look now isn't its empty look — what was learned before is kept.
   */
  learn(samples: Float32Array, occupied: (sq: number) => boolean, covered: (sq: number) => boolean = () => false): void {
    for (let sq = 0; sq < 64; sq++) if (!occupied(sq) && !covered(sq)) this.learned[sq] = lookAt(samples, sq);
  }

  /** The learned square to compare with: this one, or the nearest of the same colour. */
  private reference(sq: number): { look: Look; own: boolean } | null {
    const own = this.learned[sq];
    if (own) return { look: own, own: true };
    let best: Look | null = null;
    let bestD = Infinity;
    const f = sq % 8;
    const r = Math.floor(sq / 8);
    for (let o = 0; o < 64; o++) {
      const l = this.learned[o];
      if (!l || lightSquare(o) !== lightSquare(sq)) continue;
      // Same file first (light changes least along it as the camera sees it).
      const d = Math.abs((o % 8) - f) * 1.5 + Math.abs(Math.floor(o / 8) - r);
      if (d < bestD) {
        bestD = d;
        best = l;
      }
    }
    return best ? { look: best, own: false } : null;
  }

  /** Empty, occupied, or can't tell — for one square of a sampling. */
  state(samples: Float32Array, sq: number): SquareState {
    return this.judge(samples, sq).state;
  }

  /** The state, and whether it rests on this square's own empty look (`own`) or another square's (rough). */
  judge(samples: Float32Array, sq: number): { state: SquareState; own: boolean } {
    const ref = this.reference(sq);
    if (!ref) return { state: "unsure", own: false };
    const now = lookAt(samples, sq);
    let d: number;
    let band: { empty: number; occupied: number };
    if (ref.own) {
      let s = 0;
      for (let i = 0; i < PER_SQ; i++) s += Math.abs(now.px[i] - ref.look.px[i]);
      d = s / PER_SQ;
      band = BANDS.learned;
    } else {
      const colour = (Math.abs(now.r - ref.look.r) + Math.abs(now.g - ref.look.g) + Math.abs(now.b - ref.look.b)) / 3;
      d = colour + Math.max(0, now.tex - ref.look.tex);
      band = BANDS.estimated;
    }
    return { state: d <= band.empty ? "empty" : d >= band.occupied ? "occupied" : "unsure", own: ref.own };
  }
}

export type PositionCheck =
  /** Every changed square is still as the game says: pieces were only adjusted. */
  | { kind: "same" }
  /** The board doesn't match the game on these squares. */
  | { kind: "mismatch"; missing: string[]; extra: string[]; unsure: string[] };

/**
 * After a change that isn't a move: does the board still show the game's
 * position on every square that changed?
 */
export function checkPosition(
  model: EmptyModel,
  samples: Float32Array,
  changed: string[],
  occupied: (sq: string) => boolean,
  covered: (sq: string) => boolean = () => false,
): PositionCheck {
  const missing: string[] = [];
  const extra: string[] = [];
  const unsure: string[] = [];
  for (const name of changed) {
    const sq = "abcdefgh".indexOf(name[0]) + (Number(name[1]) - 1) * 8;
    const st = model.state(samples, sq);
    const want = occupied(name);
    // Empty, but a tall piece next to it shows over it: it can look anything.
    if (!want && st !== "empty" && covered(name)) continue;
    if (st === "unsure") unsure.push(name);
    else if (want && st === "empty") missing.push(name);
    else if (!want && st === "occupied") extra.push(name);
  }
  return missing.length || extra.length || unsure.length ? { kind: "mismatch", missing, extra, unsure } : { kind: "same" };
}

/** "e5 should have a piece; e4 should be empty." */
export function mismatchText(c: { missing: string[]; extra: string[]; unsure: string[] }): string {
  const list = (a: string[]) => (a.length === 1 ? a[0] : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`);
  const parts: string[] = [];
  if (c.missing.length) parts.push(`${list(c.missing)} should have ${c.missing.length === 1 ? "a piece" : "pieces"}`);
  if (c.extra.length) parts.push(`${list(c.extra)} should be empty`);
  if (c.unsure.length) parts.push(`couldn't tell whether ${list(c.unsure)} ${c.unsure.length === 1 ? "is" : "are"} right`);
  // Never capitalised: it follows a colon, and squares are always lower case.
  return parts.join("; ") + ".";
}


export type MoveCheck =
  /** Nothing the camera sees argues against the move. */
  | { kind: "fits" }
  /** The board says otherwise: a square the move empties still has a piece, or one it fills is empty. */
  | { kind: "contradicts"; why: string };

/**
 * Does the board, as it looks now, show the position after the move? Checks
 * each square the move touches: emptied squares mustn't look occupied, filled
 * squares mustn't look empty. "Can't tell" doesn't count against it.
 */
export function checkMove(
  model: EmptyModel,
  samples: Float32Array,
  touchedSquares: string[],
  occupiedAfter: (sq: string) => boolean,
  changes: Changes = {},
  covered: (sq: string) => boolean = () => false,
): MoveCheck {
  const stillThere: string[] = [];
  const nothingThere: string[] = [];
  for (const name of touchedSquares) {
    const sq = "abcdefgh".indexOf(name[0]) + (Number(name[1]) - 1) * 8;
    const j = model.judge(samples, sq);
    // A square never seen empty is judged against another square, roughly (at
    // the board's edge, next to tall pieces, it can be well off). That rough
    // guess doesn't overrule a square that clearly changed, as the move says.
    // (The false Qxd4: the queen's square hadn't clearly changed.)
    if (!j.own && (changes[name] ?? 0) >= STRONG) continue;
    const st = j.state;
    const want = occupiedAfter(name);
    // The move emptied it, but a tall piece next to it shows over it (the
    // queen on g5 over h5, which the bishop just left): no argument against.
    if (!want && st === "occupied" && covered(name)) continue;
    if (!want && st === "occupied") stillThere.push(name);
    else if (want && st === "empty") nothingThere.push(name);
  }
  if (!stillThere.length && !nothingThere.length) return { kind: "fits" };
  const parts: string[] = [];
  if (stillThere.length) parts.push(`${stillThere.join(", ")} still ${stillThere.length === 1 ? "looks" : "look"} occupied`);
  if (nothingThere.length) parts.push(`${nothingThere.join(", ")} ${nothingThere.length === 1 ? "looks" : "look"} empty`);
  return { kind: "contradicts", why: parts.join(" and ") };
}

/**
 * Before the first look is taken as the game's position: are the pieces set
 * up? Learns the empty look from the squares the position says are empty,
 * then counts the squares that should have a piece but look empty. An empty
 * board, or one half set up, has many; a set-up board almost none (a cream
 * piece on a light square may pass as empty, so a few are allowed).
 */
export function looksSetUp(samples: Float32Array, occupied: (sq: number) => boolean): { ok: boolean; missing: number; total: number } {
  const m = new EmptyModel();
  m.learn(samples, occupied);
  let total = 0;
  let missing = 0;
  for (let sq = 0; sq < 64; sq++) {
    if (!occupied(sq)) continue;
    total++;
    if (m.state(samples, sq) === "empty") missing++;
  }
  return { ok: total > 0 && missing <= Math.max(2, Math.floor(total * 0.2)), missing, total };
}

/**
 * Copying a move Lichess already has (your opponent's): is it on the board?
 * Lenient on purpose — the move is known, so the question is only whether
 * it's been made. Its own squares must have changed (one clearly); anything
 * else that changed (a pawn bumped while lifting the piece, a piece leaning
 * into view) only has to still look as the game says — a piece where there
 * should be one, nothing where there shouldn't. "Can't tell" doesn't count
 * against it.
 */
export function copyFits(
  model: EmptyModel,
  samples: Float32Array,
  fen: string,
  san: string,
  changes: Changes,
  lean: Lean = noLean,
): boolean {
  const before = new Chess(fen);
  const after = new Chess(fen);
  const m = after.move(san);
  const t = touched(m);
  if (!t.every((sq) => (changes[sq] ?? 0) >= WEAK) || !t.some((sq) => (changes[sq] ?? 0) >= STRONG)) return false;
  const others = Object.keys(changes).filter((sq) => changes[sq] >= STRONG && !t.includes(sq) && !leanExplains(lean, before, after, t, sq));
  if (!others.length) return true;
  const r = checkPosition(model, samples, others, (sq) => !!after.get(sq as never), coveredSquares(lean, after));
  return r.kind === "same" || (!r.missing.length && !r.extra.length);
}

/**
 * Your own move, when no legal move explains every change: is there exactly
 * one that does, once a change *next to* its squares is put down to a piece
 * bumped, or leaning further than the camera's place says it should (a set
 * taller than usual)? Such a square must still look as the game says (a piece
 * where there should be one, nothing where there shouldn't), and the move's
 * own squares must look right after it. Returns the move and the squares put
 * down to it, or null when none or several fit.
 *
 * `sure` when nothing about it is in doubt: the move's own squares changed
 * clearly, and each square put down to a knock clearly shows a piece (or
 * clearly none) just as the game says — a pawn knocked over and put back.
 * Then it can be taken like any other move; otherwise ask.
 */
export function leanFit(
  model: EmptyModel,
  samples: Float32Array,
  fen: string,
  changes: Changes,
  lean: Lean = noLean,
): { san: string; leaning: string[]; sure: boolean } | null {
  const near = (a: string, b: string) =>
    Math.max(Math.abs(a.charCodeAt(0) - b.charCodeAt(0)), Math.abs(Number(a[1]) - Number(b[1]))) === 1;
  const found: { san: string; leaning: string[]; sure: boolean }[] = [];
  const before = new Chess(fen);
  for (const m of before.moves({ verbose: true })) {
    const t = touched(m);
    if (!t.every((sq) => (changes[sq] ?? 0) >= WEAK) || !t.some((sq) => (changes[sq] ?? 0) >= STRONG)) continue;
    const after = new Chess(m.after);
    const others = Object.keys(changes).filter((sq) => changes[sq] >= STRONG && !t.includes(sq) && !leanExplains(lean, before, after, t, sq));
    // At most two, each beside the move: more is a hand, or another move.
    if (!others.length || others.length > 2 || !others.every((sq) => t.some((x) => near(sq, x)))) continue;
    const occ = (sq: string) => !!after.get(sq as never);
    const covered = coveredSquares(lean, after);
    const pos = checkPosition(model, samples, others, occ, covered);
    if (pos.kind === "mismatch" && (pos.missing.length || pos.extra.length)) continue;
    if (checkMove(model, samples, t, occ, changes, covered).kind !== "fits") continue;
    const clear = t.every((sq) => (changes[sq] ?? 0) >= STRONG);
    const asTheGameSays = others.every((sq) => {
      const st = model.state(samples, "abcdefgh".indexOf(sq[0]) + (Number(sq[1]) - 1) * 8);
      return st === (occ(sq) ? "occupied" : "empty") || (!occ(sq) && covered(sq));
    });
    found.push({ san: m.san, leaning: others, sure: clear && asTheGameSays });
  }
  return found.length === 1 ? found[0] : null;
}

/**
 * Are the pieces the other way round from the corners — light pieces on the
 * squares the game gives Black, dark ones on White's? Compares how bright the
 * squares under each side's pieces are. Null when it can't tell (too few
 * pieces of a side, or too little difference).
 */
export function piecesFlipped(samples: Float32Array, colourAt: (sq: number) => "w" | "b" | null): boolean | null {
  let w = 0;
  let nw = 0;
  let b = 0;
  let nb = 0;
  for (let sq = 0; sq < 64; sq++) {
    const c = colourAt(sq);
    if (!c) continue;
    const l = lookAt(samples, sq);
    const lum = (l.r + l.g + l.b) / 3;
    if (c === "w") {
      w += lum;
      nw++;
    } else {
      b += lum;
      nb++;
    }
  }
  if (nw < 4 || nb < 4) return null;
  const d = w / nw - b / nb;
  return Math.abs(d) < 12 ? null : d < 0;
}
