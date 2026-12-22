// Which legal move explains the squares that changed on the real board.
//
// The position is always known (from Lichess or the test's own game), so the
// camera never has to recognise a piece: a move touches a known set of squares
// (two; three for en passant; four for castling), and the changes have to fit
// exactly one legal move. Anything less certain is "unclear" — nothing is
// ever guessed.
//
// Changes come graded, as a ratio to the "changed" bar: 1 or more is a clear
// change, a little under is a weak one. A weak change is common for the square
// a piece *left*: a tall piece in front of it can still cover part of it in
// the picture, and a cream piece on a light square is hard to see anyway. So a
// move may rest on weak evidence for some of its squares — but only if no
// other legal move fits at all.
//
// Some squares the camera can't see at all: a knight's square with a bishop
// standing in front of it, from where the camera is. The position says what
// stands where, so a square whose piece was shorter than the one in front of
// it may show no change and still have been left — again, only if no other
// legal move fits.

import { Chess, type Move, type PieceSymbol, type Square } from "chess.js";

export type Inference =
  /**
   * `sure`: every square the move touches clearly changed. Otherwise it rests
   * on a weak or hidden square — the only legal move that fits, but in a game
   * it should be confirmed before it's sent.
   */
  | { kind: "move"; san: string; uci: string; sure: boolean }
  /** The same changes fit several moves (a promotion: which piece?). */
  | { kind: "ambiguous"; options: string[] }
  | { kind: "none"; reason: string };

/** How changed each square looks, as a ratio to the "changed" bar (square name → ratio). */
export type Changes = Record<string, number>;

/** A clear change. */
export const STRONG = 1;
/** Enough, for a square the move must touch, when the rest of the evidence is clear. */
export const WEAK = 0.45;

/** The squares a move changes on the board. */
export function touched(m: Move): string[] {
  const sq: string[] = [m.from, m.to];
  if (m.flags.includes("k")) sq.push(`h${m.from[1]}`, `f${m.from[1]}`);
  if (m.flags.includes("q")) sq.push(`a${m.from[1]}`, `d${m.from[1]}`);
  if (m.flags.includes("e")) sq.push(`${m.to[0]}${m.from[1]}`);
  return sq;
}

/** Changes from a plain list of clearly changed squares (tests, simple callers). */
export function clearly(...squares: string[]): Changes {
  return Object.fromEntries(squares.map((s) => [s, 2]));
}

/**
 * Where tall pieces show besides their own square, as the camera sees it: for
 * a piece of type `p` on `from`, the neighbouring squares its top covers in the
 * picture (lean.ts works them out from the camera's place). A change there
 * can be that piece arriving or leaving; a piece shorter than it, there, can
 * be hidden by it.
 */
export type Lean = (from: string, p: PieceSymbol) => readonly string[];

/** A camera that shows every piece on its own square only. */
export const noLean: Lean = () => [];

/**
 * The older, simpler rule as a Lean: each square has one neighbour "in front"
 * of it (lower in the picture) whose piece, whatever it is, shows over it.
 */
export function leanFromFront(front: (sq: string) => string | null): Lean {
  const into = new Map<string, string[]>();
  for (const f of "abcdefgh")
    for (let r = 1; r <= 8; r++) {
      const s = `${f}${r}`;
      const by = front(s);
      if (by) into.set(by, [...(into.get(by) ?? []), s]);
    }
  return (from) => into.get(from) ?? [];
}

/**
 * Is the change on `s` a lean-in from the move's squares `t`: does the piece
 * on one of them, before the move or after it, show over `s`?
 */
export function leanExplains(lean: Lean, before: Chess, after: Chess, t: readonly string[], s: string): boolean {
  return t.some((x) =>
    [before.get(x as Square), after.get(x as Square)].some((pc) => !!pc && lean(x, pc.type).includes(s)),
  );
}

/**
 * The squares some piece in `chess` shows over, besides its own: an empty one
 * of these can look occupied (a queen's crown leaning in from g5 over h5).
 */
export function coveredSquares(lean: Lean, chess: Chess): (sq: string) => boolean {
  const out = new Set<string>();
  for (const row of chess.board()) for (const pc of row) if (pc) for (const s of lean(pc.square, pc.type)) out.add(s);
  return (sq) => out.has(sq);
}

/** Rough heights, for what can hide what. */
const HEIGHT: Record<PieceSymbol, number> = { p: 1, n: 2, r: 2, b: 3, q: 4, k: 5 };

interface Fit {
  m: Move;
  /** Every square the move touches changed clearly. */
  allStrong: boolean;
  /** Clear changes elsewhere, put down to a piece leaning into view. */
  extras: number;
}

/**
 * `changes`: how changed each square looks. `lean`: where tall pieces show
 * besides their own square — a change there may be a piece next to it.
 */
export function inferMove(fen: string, changes: Changes, lean: Lean = noLean): Inference {
  const chess = new Chess(fen);
  return fit(chess, chess.moves({ verbose: true }).map((m) => ({ m, t: touched(m) })), changes, lean);
}

/**
 * Like inferMove, but with `first` (moves already known, e.g. your opponent's
 * move you were to copy) played on the real board before one more move: which
 * move, after them, explains the changes? Used when you copy your opponent's
 * move and play your own before the board has been still in between.
 */
export function inferAfter(fen: string, first: string[], changes: Changes, lean: Lean = noLean): Inference {
  const start = new Chess(fen);
  const mid = new Chess(fen);
  for (const s of first) mid.move(s);
  const candidates = mid.moves({ verbose: true }).map((m) => {
    const end = new Chess(m.after);
    // A square that kept a piece of the same colour (a pawn taken, the queen
    // recapturing on it) may look much the same: it can change, needn't.
    const t = diffSquares(start, end);
    const same = (sq: string) => start.get(sq as Square)?.color === end.get(sq as Square)?.color;
    return { m, t: t.filter((sq) => !same(sq)), maybe: t.filter(same) };
  });
  return fit(start, candidates, changes, lean);
}

/** Squares whose piece differs between two positions (what the camera can see change). */
export function diffSquares(a: Chess, b: Chess): string[] {
  const out: string[] = [];
  for (const f of "abcdefgh")
    for (let r = 1; r <= 8; r++) {
      const sq = `${f}${r}` as Square;
      const x = a.get(sq);
      const y = b.get(sq);
      if (x?.type !== y?.type || x?.color !== y?.color) out.push(sq);
    }
  return out;
}

/** Which candidate (a move, and the squares it changes from `chess`) fits the changes. */
function fit(chess: Chess, candidates: { m: Move; t: string[]; maybe?: string[] }[], changes: Changes, lean: Lean): Inference {
  const r = (s: string) => changes[s] ?? 0;
  const strong = Object.keys(changes).filter((s) => r(s) >= STRONG);
  if (!strong.length) return { kind: "none", reason: "Nothing changed." };

  /** A taller piece next to `s`, not part of the move, shows over it (as the camera sees it). */
  const hidden = (s: string, t: string[]) => {
    const here = chess.get(s as Square);
    if (!here) return false;
    return neighbours(s).some((f) => {
      if (t.includes(f)) return false;
      const there = chess.get(f as Square);
      return !!there && HEIGHT[there.type] > HEIGHT[here.type] && lean(f, there.type).includes(s);
    });
  };

  const fits: Fit[] = [];
  for (const { m, t, maybe = [] } of candidates) {
    if (!t.length) continue;
    // Every square the move touches has to look at least a little different —
    // or be hidden behind a taller piece (never the destination)…
    if (!t.every((s) => r(s) >= WEAK || (s !== m.to && hidden(s, t)))) continue;
    if (!t.some((s) => r(s) >= STRONG)) continue;
    // …and every clear change elsewhere has to be a lean-in from one it touched.
    const extras = strong.filter((s) => !t.includes(s) && !maybe.includes(s));
    if (extras.length) {
      const after = new Chess(m.after);
      if (!extras.every((s) => leanExplains(lean, chess, after, t, s))) continue;
    }
    fits.push({ m, allStrong: t.every((s) => r(s) >= STRONG), extras: extras.length });
  }

  if (!fits.length) {
    const weak = Object.keys(changes).filter((s) => r(s) >= WEAK && r(s) < STRONG);
    return {
      kind: "none",
      reason:
        `${strong.sort().join(", ")} changed${weak.length ? ` (${weak.sort().join(", ")} a little)` : ""}` +
        " — that isn't a legal move here.",
    };
  }

  // Clear evidence first; then fewest changes put down to leaning (castling over a lone king step).
  const clear = fits.filter((f) => f.allStrong);
  if (clear.length) {
    const best = Math.min(...clear.map((f) => f.extras));
    const top = clear.filter((f) => f.extras === best).map((f) => f.m);
    return top.length === 1 ? one(top[0], true) : { kind: "ambiguous", options: top.map((m) => m.san) };
  }
  // Weak or hidden evidence for some square: acceptable when nothing else fits at all.
  if (fits.length === 1) return one(fits[0].m, false);
  return { kind: "ambiguous", options: fits.map((f) => f.m.san) };
}

/** The up to eight squares around `s`. */
function neighbours(s: string): string[] {
  const f = s.charCodeAt(0) - 97;
  const r = Number(s[1]);
  const out: string[] = [];
  for (let df = -1; df <= 1; df++)
    for (let dr = -1; dr <= 1; dr++) {
      if ((!df && !dr) || f + df < 0 || f + df > 7 || r + dr < 1 || r + dr > 8) continue;
      out.push(String.fromCharCode(97 + f + df) + (r + dr));
    }
  return out;
}

const one = (m: Move, sure: boolean): Inference => ({
  kind: "move",
  san: m.san,
  uci: m.from + m.to + (m.promotion ?? ""),
  sure,
});

/**
 * When nothing fits: does the change fit a move by the side *not* to move?
 * (A move played out of turn, usually one side's move skipped on the board.)
 * Returns that move's SAN, or null.
 */
export function outOfTurn(fen: string, changes: Changes, lean: Lean = noLean): string | null {
  const f = fen.split(" ");
  f[1] = f[1] === "w" ? "b" : "w";
  f[3] = "-"; // no en passant for the other side
  try {
    const r = inferMove(f.join(" "), changes, lean);
    return r.kind === "move" ? r.san : null;
  } catch {
    return null; // not a position chess.js accepts (e.g. the waiting side's king in check)
  }
}

/** The change is a king-side or queen-side castling pattern: whose back rank, or null. */
export function castlingShape(changes: Changes): "White" | "Black" | null {
  const strong = Object.keys(changes).filter((s) => changes[s] >= STRONG).sort().join(" ");
  for (const [rank, side] of [["1", "White"], ["8", "Black"]] as const) {
    const k = ["e", "f", "g", "h"].map((f) => f + rank).join(" ");
    const q = ["a", "c", "d", "e"].map((f) => f + rank).join(" ");
    const q2 = ["a", "b", "c", "d", "e"].map((f) => f + rank).join(" ");
    if (strong === k || strong === q || strong === q2) return side;
  }
  return null;
}
