// "Check for blunders" on the Analysis board: Stockfish, in this browser, over
// the main line, and every move labelled as Lichess would label it.
//
// Lichess's rules (lila's Advice): a move is an inaccuracy, mistake or blunder
// when it throws away 0.1 / 0.2 / 0.3 of the mover's winning chances (on a
// −1…1 scale, so 5 / 10 / 15 win%), or when it walks into a forced mate or
// lets one go. Win% is Lichess's curve, with scores capped at ±1000cp.
//
// Accuracy is Lichess's too (lila's AccuracyPercent): Stockfish only gives a
// score per position; accuracy is a formula over those scores.
//
// Nothing is stored: not the verdicts, not the engine's numbers.

import { Chess } from "chess.js";
import { sharedEngine } from "../games/engine";
import { isBookPly } from "../games/openings";
import type { Severity } from "../games/types";

type Side = "white" | "black";

/** One position's score, from White's side. */
export interface Score {
  /** Centipawns, capped at ±1000 (a mate counts as ±1000). */
  cp: number;
  /** Who is mating, when a mate is seen (or on the board). */
  mateFor: Side | null;
}

export interface Blunder {
  /** 0-based index into the main line. */
  ply: number;
  color: Side;
  san: string;
  /** The position the move was played in. */
  fenBefore: string;
  severity: Severity;
  /** The mover's win%, before and after the move. */
  winBefore: number;
  winAfter: number;
  /** The engine's choice instead, as SAN ("" when unknown). */
  bestSan: string;
}

/** Win% for White, 0–100 (lila's WinPercent). */
export function winPercent(cp: number): number {
  const c = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

/** How good one move was, from the mover's win% before and after it (0–100). */
export function moveAccuracy(before: number, after: number): number {
  if (after >= before) return 100;
  const raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * (before - after)) - 3.166924740191411;
  // +1: the engine isn't perfect either.
  return Math.max(0, Math.min(100, raw + 1));
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const stdDev = (xs: number[]) => {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
};

/**
 * Each side's accuracy, 0–100, from White's win% at every position (index 0
 * = before the first move; `firstMover` played move 1). Lichess's method: the
 * per-move accuracies averaged twice — weighted by how sharp the game was
 * around each move, and harmonically, so one blunder isn't washed out by easy
 * moves — and the two averaged.
 */
export function gameAccuracy(wins: number[], firstMover: Side = "white"): Record<Side, number | null> {
  const moves = wins.length - 1;
  const out: Record<Side, number | null> = { white: null, black: null };
  if (moves < 1) return out;
  const size = Math.max(2, Math.min(8, Math.floor(moves / 10)));
  const windows: number[][] = [];
  for (let i = 0; i < Math.min(size - 2, moves); i++) windows.push(wins.slice(0, size));
  for (let i = 0; i + size <= wins.length; i++) windows.push(wins.slice(i, i + size));
  const weights = windows.map((w) => Math.max(0.5, Math.min(12, stdDev(w))));

  const acc: Record<Side, { a: number; w: number }[]> = { white: [], black: [] };
  for (let i = 0; i < moves; i++) {
    const color: Side = (i % 2 === 0) === (firstMover === "white") ? "white" : "black";
    const [prev, next] = color === "white" ? [wins[i], wins[i + 1]] : [100 - wins[i], 100 - wins[i + 1]];
    acc[color].push({ a: moveAccuracy(prev, next), w: weights[i] ?? 1 });
  }
  for (const c of ["white", "black"] as const) {
    const xs = acc[c];
    if (!xs.length) continue;
    const weighted = xs.reduce((s, x) => s + x.a * x.w, 0) / xs.reduce((s, x) => s + x.w, 0);
    const harmonic = xs.length / xs.reduce((s, x) => s + 1 / Math.max(x.a, 1), 0);
    out[c] = (weighted + harmonic) / 2;
  }
  return out;
}

/** Each side's moves, sorted into kinds, for the side-by-side scorecard. */
export interface Tally {
  /** Still in the bundled opening book (from the usual start only). */
  book: number;
  /** The engine's own choice. */
  best: number;
  /** Not the engine's choice, but nothing lost. */
  good: number;
  inaccuracy: number;
  mistake: number;
  blunder: number;
}

export interface CheckResult {
  found: Blunder[];
  accuracy: Record<Side, number | null>;
  tally: Record<Side, Tally>;
}

const START_FEN = new Chess().fen();
const emptyTally = (): Tally => ({ book: 0, best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 });

/**
 * Every move counted once, by what it was: book while the game is still in the
 * book (from the usual start), then the verdict if it lost something, else best
 * when it was the engine's pick, else good. Pure, so it can be tested.
 */
export function tallyMoves(fens: string[], sans: string[], best: string[], found: Blunder[]): Record<Side, Tally> {
  const out: Record<Side, Tally> = { white: emptyTally(), black: emptyTally() };
  const verdict = new Map(found.map((b) => [b.ply, b.severity]));
  let inBook = fens[0] === START_FEN;
  for (let i = 0; i < sans.length; i++) {
    const color: Side = fens[i].split(" ")[1] === "w" ? "white" : "black";
    const t = out[color];
    inBook = inBook && isBookPly(sans, i);
    const sev = verdict.get(i);
    if (inBook) t.book++;
    else if (sev) t[sev]++;
    else if (uciToSan(fens[i], best[i] ?? "") === sans[i]) t.best++;
    else t.good++;
  }
  return out;
}

/** What a move was, by Lichess's rules, or null for a fine move. */
export function judge(before: Score, after: Score, mover: Side): Severity | null {
  const sign = mover === "white" ? 1 : -1;
  const them: Side = mover === "white" ? "black" : "white";
  const cpBefore = before.cp * sign;
  const cpAfter = after.cp * sign;
  // Walked into a forced mate.
  if (after.mateFor === them && before.mateFor !== them) {
    return cpBefore < -999 ? "inaccuracy" : cpBefore < -700 ? "mistake" : "blunder";
  }
  // Had a forced mate, and let it go.
  if (before.mateFor === mover && after.mateFor !== mover) {
    return cpAfter > 999 ? "inaccuracy" : cpAfter > 700 ? "mistake" : "blunder";
  }
  if (before.mateFor || after.mateFor) return null;
  const drop = (winPercent(cpBefore) - winPercent(cpAfter)) / 50;
  return drop >= 0.3 ? "blunder" : drop >= 0.2 ? "mistake" : drop >= 0.1 ? "inaccuracy" : null;
}

function uciToSan(fen: string, uci: string): string {
  if (!uci) return "";
  try {
    return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
  } catch {
    return "";
  }
}

/**
 * The verdicts, from a score and the engine's pick for every position
 * (index 0 = before the first move). Pure, so it can be tested.
 */
export function findBlunders(fens: string[], sans: string[], scores: Score[], best: string[]): Blunder[] {
  const out: Blunder[] = [];
  for (let i = 0; i < sans.length && i + 1 < scores.length; i++) {
    const color: Side = fens[i].split(" ")[1] === "w" ? "white" : "black";
    const severity = judge(scores[i], scores[i + 1], color);
    if (!severity) continue;
    const bestSan = uciToSan(fens[i], best[i] ?? "");
    // The engine's pick and the move agreeing: the drop is search noise.
    if (bestSan === sans[i]) continue;
    const pov = (s: Score) => (color === "white" ? winPercent(s.cp) : 100 - winPercent(s.cp));
    out.push({
      ply: i,
      color,
      san: sans[i],
      fenBefore: fens[i],
      severity,
      winBefore: pov(scores[i]),
      winAfter: pov(scores[i + 1]),
      bestSan,
    });
  }
  return out;
}

/** A finished position's score: mated, or drawn. */
function terminalScore(pos: Chess): Score | null {
  if (pos.isCheckmate()) {
    const whiteMated = pos.turn() === "w";
    return { cp: whiteMated ? -1000 : 1000, mateFor: whiteMated ? "black" : "white" };
  }
  if (pos.isGameOver()) return { cp: 0, mateFor: null };
  return null;
}

/** Engine time per position: a 40-move game takes about half a minute. */
export const MOVETIME = 350;

/** Runs the engine over the line: what it found, in move order, and each side's accuracy. */
export async function checkBlunders(
  startFen: string,
  sans: string[],
  opts: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<CheckResult> {
  const chess = new Chess(startFen);
  const fens = [chess.fen()];
  const played: string[] = [];
  for (const san of sans) {
    try {
      played.push(chess.move(san).san);
    } catch {
      break;
    }
    fens.push(chess.fen());
  }

  const engine = sharedEngine();
  const scores: Score[] = [];
  const best: string[] = [];
  for (let i = 0; i < fens.length; i++) {
    if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    opts.onProgress?.(i, fens.length);
    const pos = new Chess(fens[i]);
    const done = terminalScore(pos);
    if (done) {
      scores.push(done);
      best.push("");
      continue;
    }
    const r = await engine.evaluate(fens[i], MOVETIME);
    // The engine scores for the side to move; turn it to White's side.
    const whiteToMove = pos.turn() === "w";
    if (r.mate !== null) {
      const white = r.mate > 0 === whiteToMove;
      scores.push({ cp: white ? 1000 : -1000, mateFor: white ? "white" : "black" });
    } else {
      const cp = (r.cp ?? 0) * (whiteToMove ? 1 : -1);
      scores.push({ cp: Math.max(-1000, Math.min(1000, cp)), mateFor: null });
    }
    best.push(r.best);
  }
  if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");
  opts.onProgress?.(fens.length, fens.length);
  const firstMover: Side = fens[0].split(" ")[1] === "w" ? "white" : "black";
  const found = findBlunders(fens, played, scores, best);
  return {
    found,
    accuracy: gameAccuracy(scores.map((s) => winPercent(s.cp)), firstMover),
    tally: tallyMoves(fens, played, best, found),
  };
}
