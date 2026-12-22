// "Analyse this game", after a Play game ends: accuracy, and which moves were
// inaccuracies, mistakes and blunders — as Lichess judges them.
//
// Lichess's own computer analysis is used when the game has one (requested on
// lichess.org). Otherwise Stockfish runs here, in the browser, and the numbers
// go through Lichess's formulas: the same win% curve, the same judgement
// thresholds, the same accuracy (AccuracyPercent.scala in lila).
//
// Nothing is kept: the result lives as long as the game is on screen. No
// engine runs before the game is over (Lichess fair play).

import { Chess } from "chess.js";
import { sharedEngine } from "../games/engine";
import type { Severity } from "../games/types";
import { LICHESS, type Color } from "./lichessApi";
import { errorText, HttpError } from "./ndjson";

/** One position's score, from White's side. */
export interface Score {
  /** Centipawns, capped at ±1000 (a mate counts as ±1000). */
  cp: number;
  /** Who is mating, when a mate is seen (or on the board). */
  mateFor: Color | null;
}

export interface MoveVerdict {
  /** 0-based index into the game's moves. */
  ply: number;
  san: string;
  color: Color;
  severity: Severity | null;
  /** The engine's choice in the position before the move, as SAN, when it differs. */
  bestSan: string;
  /** The same, in UCI, for the arrow. */
  bestUci: string;
}

export interface PlayerSummary {
  /** 0–100, or null when there were no moves to judge. */
  accuracy: number | null;
  inaccuracy: number;
  mistake: number;
  blunder: number;
}

export interface Review {
  source: "lichess" | "browser";
  moves: MoveVerdict[];
  white: PlayerSummary;
  black: PlayerSummary;
}

// ── Lichess's formulas ─────────────────────────────────────────────────────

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
function stdDev(xs: number[]): number {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
}

/**
 * Each side's game accuracy from White's win% at every position (index 0 =
 * the start). Lichess's method: per-move accuracies averaged twice — once
 * weighted by how sharp the game was around the move, once harmonically (so a
 * blunder isn't washed out by easy moves) — and the two averaged.
 */
export function gameAccuracy(wins: number[]): Record<Color, number | null> {
  const moves = wins.length - 1;
  const out: Record<Color, number | null> = { white: null, black: null };
  if (moves < 1) return out;
  const size = Math.max(2, Math.min(8, Math.floor(moves / 10)));
  const windows: number[][] = [];
  for (let i = 0; i < Math.min(size - 2, moves); i++) windows.push(wins.slice(0, size));
  for (let i = 0; i + size <= wins.length; i++) windows.push(wins.slice(i, i + size));
  const weights = windows.map((w) => Math.max(0.5, Math.min(12, stdDev(w))));

  const acc: Record<Color, { a: number; w: number }[]> = { white: [], black: [] };
  for (let i = 0; i < moves; i++) {
    const color: Color = i % 2 === 0 ? "white" : "black";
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

/**
 * What a move was, by Lichess's rules (lila's Advice): a drop of 0.1 / 0.2 /
 * 0.3 in winning chances (−1…1), so 5 / 10 / 15 win% — or a mate let in or
 * thrown away.
 */
export function judge(before: Score, after: Score, mover: Color): Severity | null {
  const sign = mover === "white" ? 1 : -1;
  const them: Color = mover === "white" ? "black" : "white";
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

function summary(verdicts: MoveVerdict[], color: Color, accuracy: number | null): PlayerSummary {
  const s: PlayerSummary = { accuracy, inaccuracy: 0, mistake: 0, blunder: 0 };
  for (const v of verdicts) if (v.color === color && v.severity) s[v.severity]++;
  return s;
}

/** Every position of the game, index 0 = the start. */
function positions(sans: string[]): Chess[] {
  const chess = new Chess();
  const out = [new Chess()];
  for (const san of sans) {
    chess.move(san);
    out.push(new Chess(chess.fen()));
  }
  return out;
}

function uciToSan(fen: string, uci: string): string {
  if (!uci) return "";
  try {
    return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
  } catch {
    return "";
  }
}

/** Builds the review from a score for every position (index 0 = the start). */
export function reviewFrom(
  sans: string[],
  scores: Score[],
  best: string[],
  source: Review["source"],
  fens: string[],
): Review {
  const moves: MoveVerdict[] = sans.map((san, i) => {
    const color: Color = i % 2 === 0 ? "white" : "black";
    const severity = judge(scores[i], scores[i + 1], color);
    const bestSan = severity ? uciToSan(fens[i], best[i] ?? "") : "";
    // The engine's pick and the move agreeing: the drop is search noise, not the move.
    const same = !!bestSan && bestSan === san;
    return {
      ply: i,
      san,
      color,
      severity: same ? null : severity,
      bestSan: same ? "" : bestSan,
      bestUci: same || !bestSan ? "" : best[i],
    };
  });
  const acc = gameAccuracy(scores.map((s) => winPercent(s.cp)));
  return { source, moves, white: summary(moves, "white", acc.white), black: summary(moves, "black", acc.black) };
}

/** A finished position's score: mated, or drawn. */
function terminalScore(pos: Chess): Score | null {
  if (pos.isCheckmate()) {
    const loser: Color = pos.turn() === "w" ? "white" : "black";
    return { cp: loser === "white" ? -1000 : 1000, mateFor: loser === "white" ? "black" : "white" };
  }
  if (pos.isGameOver()) return { cp: 0, mateFor: null };
  return null;
}

// ── From Lichess ───────────────────────────────────────────────────────────

interface LichessEval {
  eval?: number;
  mate?: number;
  best?: string;
  judgment?: { name: "Inaccuracy" | "Mistake" | "Blunder"; comment?: string };
}

interface LichessPlayer {
  analysis?: { inaccuracy: number; mistake: number; blunder: number; accuracy?: number };
}

/**
 * Lichess's own computer analysis of the game, or null when it has none (it's
 * only made when someone asks for it on lichess.org).
 */
export async function lichessReview(gameId: string, sans: string[], token: string | null): Promise<Review | null> {
  const res = await fetch(
    `${LICHESS}/game/export/${encodeURIComponent(gameId)}?moves=false&clocks=false&opening=false&evals=true&accuracy=true`,
    { headers: { Accept: "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) } },
  );
  if (!res.ok) throw new HttpError(res.status, await errorText(res));
  const g = (await res.json()) as {
    analysis?: LichessEval[];
    players?: Partial<Record<Color, LichessPlayer>>;
  };
  const a = g.analysis;
  if (!a?.length) return null;
  const fens = positions(sans).map((p) => p.fen());
  const severityOf = { Inaccuracy: "inaccuracy", Mistake: "mistake", Blunder: "blunder" } as const;
  // `analysis[i]` is the position after move i; its `best` is the move Lichess
  // wanted instead of move i.
  const moves: MoveVerdict[] = sans.map((san, i) => {
    const e = a[i];
    const severity = e?.judgment ? severityOf[e.judgment.name] ?? null : null;
    const bestUci = severity && e?.best ? e.best : "";
    return { ply: i, san, color: i % 2 === 0 ? "white" : "black", severity, bestSan: uciToSan(fens[i], bestUci), bestUci };
  });
  const player = (c: Color): PlayerSummary => {
    const p = g.players?.[c]?.analysis;
    return p
      ? { accuracy: p.accuracy ?? null, inaccuracy: p.inaccuracy, mistake: p.mistake, blunder: p.blunder }
      : summary(moves, c, null);
  };
  return { source: "lichess", moves, white: player("white"), black: player("black") };
}

// ── In the browser ─────────────────────────────────────────────────────────

/** Engine time per position: a 40-move game takes about half a minute. */
export const BROWSER_MOVETIME = 350;

export async function browserReview(
  sans: string[],
  opts: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<Review> {
  const pos = positions(sans);
  const engine = sharedEngine();
  const scores: Score[] = [];
  const best: string[] = [];
  for (let i = 0; i < pos.length; i++) {
    if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    opts.onProgress?.(i, pos.length);
    const done = terminalScore(pos[i]);
    if (done) {
      scores.push(done);
      best.push("");
      continue;
    }
    const r = await engine.evaluate(pos[i].fen(), BROWSER_MOVETIME);
    // The engine scores for the side to move; turn it to White's side.
    const sign = pos[i].turn() === "w" ? 1 : -1;
    if (r.mate !== null) {
      const forMover = r.mate > 0;
      const white = forMover === (sign === 1);
      scores.push({ cp: white ? 1000 : -1000, mateFor: white ? "white" : "black" });
    } else {
      scores.push({ cp: Math.max(-1000, Math.min(1000, (r.cp ?? 0) * sign)), mateFor: null });
    }
    best.push(r.best);
  }
  opts.onProgress?.(pos.length, pos.length);
  return reviewFrom(sans, scores, best, "browser", pos.map((p) => p.fen()));
}
