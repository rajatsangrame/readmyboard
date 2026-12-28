// Turning engine numbers into "here is what you keep getting wrong".
//
// Two deliberate choices shape this file:
//
//  * We judge a move by how much *win probability* it threw away, not by raw
//    centipawns. Dropping 300cp while +900 is noise; dropping 300cp from level
//    is the game. The conversion below is the one Lichess uses, so the labels
//    line up with what you see on an analysis board you already trust.
//
//  * The opening is always analyzed: it answers "which of my openings leaks
//    rating", and costs ~5s a game. The middlegame and endgame take longer, so
//    they are checked in every game only when the user asks for them.

import { Chess } from "chess.js";
import { sharedEngine, type Engine } from "./engine";
import {
  getAccount,
  getEvals,
  getAnalysis,
  listAnalysis,
  putAnalysis,
  putEvals,
  listGames,
  LOCAL_OWNER,
} from "./db";
import { isBookPly } from "./openings";
import { checkedPhases, needsAnalysis, PHASES, phaseOfMistake, phasesOf } from "./phases";
import type { EvalRec, GameAnalysis, GameRec, Mistake, Phase, Severity } from "./types";

/** Engine budget per position. ~250ms reaches depth ~18 in the opening. */
export const DEFAULT_MOVETIME = 250;

/** Win% thresholds, matching Lichess's inaccuracy / mistake / blunder bands. */
const BANDS: Array<[number, Severity]> = [
  [30, "blunder"],
  [20, "mistake"],
  [10, "inaccuracy"],
];

/** A mate score, expressed in centipawns so one scale covers everything. */
const MATE_CP = 10_000;

/**
 * Centipawns → win probability, from the side the score belongs to.
 * The constant is Lichess's fit over millions of games.
 */
export function winPct(cp: number): number {
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

function toCp(e: { cp: number | null; mate: number | null }): number {
  if (e.mate !== null) return e.mate > 0 ? MATE_CP : -MATE_CP;
  return e.cp ?? 0;
}

function severityOf(loss: number): Severity | null {
  for (const [floor, name] of BANDS) if (loss >= floor) return name;
  return null;
}

/** Cache key: the FEN without the halfmove/fullmove counters, plus the budget. */
function evalKey(fen: string, movetime: number): string {
  return `${fen.split(" ").slice(0, 4).join(" ")}|${movetime}`;
}

/** Every position of the game, as FENs, index 0 = start. */
function positionsOf(game: GameRec): string[] {
  const chess = new Chess();
  const fens = [chess.fen()];
  for (const san of game.moves) {
    try {
      chess.move(san);
    } catch {
      break;
    }
    fens.push(chess.fen());
  }
  return fens;
}

/**
 * A finished position's score, for the side to move: mated, or drawn. Null
 * while there is still a game to play; the engine has nothing to search here.
 */
export function finishedScore(fen: string): { cp: number | null; mate: number | null; best: string } | null {
  const chess = new Chess(fen);
  if (chess.isCheckmate()) return { cp: null, mate: 0, best: "" };
  if (chess.isStalemate() || chess.isInsufficientMaterial()) return { cp: 0, mate: null, best: "" };
  return null;
}

/** UCI ("g1f3") → SAN ("Nf3") in the given position. */
function uciToSan(fen: string, uci: string): string {
  if (!uci) return "";
  try {
    const chess = new Chess(fen);
    const move = chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.length > 4 ? uci[4] : undefined,
    });
    return move.san;
  } catch {
    return "";
  }
}

export interface AnalyzeOptions {
  /** Phases to check, on top of those already checked. Default: the opening. */
  phases?: Phase[];
  movetime?: number;
  signal?: AbortSignal;
  /** Called as positions finish, for the progress bar inside one game. */
  onPosition?: (done: number, total: number) => void;
}

/**
 * Analyzes one game and returns the verdict (also written to the cache).
 *
 * Every position is evaluated exactly once and reused twice: as the "after" of
 * the move that reached it and the "before" of the move played from it.
 */
export async function analyzeGame(
  game: GameRec,
  engine: Engine = sharedEngine(),
  opts: AnalyzeOptions = {},
): Promise<GameAnalysis> {
  const movetime = opts.movetime ?? DEFAULT_MOVETIME;
  // Adding a phase keeps the ones checked before; their evals are cached.
  const have = checkedPhases(await getAnalysis(game.id));
  const want = opts.phases ?? ["opening"];
  const phases = PHASES.filter((p) => have.includes(p) || want.includes(p));

  const fens = positionsOf(game);
  const phaseAt = phasesOf(fens);
  const myTurn = game.myColor === "w" ? 0 : 1;
  const myPlies: number[] = [];
  for (let ply = myTurn; ply + 1 < fens.length; ply += 2) {
    if (phases.includes(phaseAt[ply])) myPlies.push(ply);
  }
  // My move needs the position before it and the one after.
  const needed = myPlies.flatMap((ply) => [ply, ply + 1]);
  const keys = needed.map((i) => evalKey(fens[i], movetime));

  // One read for the whole game. After a few dozen games in the same opening
  // this returns almost everything and the engine barely runs.
  const cached = await getEvals(keys);
  const fresh: EvalRec[] = [];
  const evals = new Map<number, EvalRec>();

  for (let i = 0; i < needed.length; i++) {
    opts.onPosition?.(i, needed.length);
    if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");

    const hit = cached.get(keys[i]);
    if (hit) {
      evals.set(needed[i], hit);
      continue;
    }
    const raw = finishedScore(fens[needed[i]]) ?? (await engine.evaluate(fens[needed[i]], movetime));
    const rec: EvalRec = {
      key: keys[i],
      cp: raw.cp,
      mate: raw.mate,
      best: raw.best,
      movetime,
    };
    evals.set(needed[i], rec);
    fresh.push(rec);
  }
  if (fresh.length) await putEvals(fresh);

  const mistakes: Mistake[] = [];
  const cpLoss: Partial<Record<Phase, { total: number; moves: number }>> = {};

  for (const ply of myPlies) {
    const before = evals.get(ply)!;
    const after = evals.get(ply + 1)!;
    const phase = phaseAt[ply];

    // `before` is scored for me (I'm to move); `after` is scored for my
    // opponent, so it flips.
    const cpBefore = toCp(before);
    const cpAfter = -toCp(after);

    const sum = (cpLoss[phase] ??= { total: 0, moves: 0 });
    sum.moves++;
    sum.total += Math.min(Math.max(cpBefore - cpAfter, 0), 1000);

    const wBefore = winPct(cpBefore);
    const wAfter = winPct(cpAfter);
    const loss = wBefore - wAfter;
    const severity = severityOf(loss);
    if (!severity) continue;

    const san = game.moves[ply];
    const bestSan = uciToSan(fens[ply], before.best);
    // The engine's pick and yours agreeing means the drop came from the depth
    // of the search, not from your move. Not a mistake.
    if (bestSan && bestSan === san) continue;

    mistakes.push({
      ply,
      moveNumber: Math.floor(ply / 2) + 1,
      san,
      bestSan,
      fenBefore: fens[ply],
      winBefore: Math.round(wBefore * 10) / 10,
      winAfter: Math.round(wAfter * 10) / 10,
      loss: Math.round(loss * 10) / 10,
      severity,
      inBook: isBookPly(game.moves, ply),
      phase,
    });
  }

  const phaseAcpl: Partial<Record<Phase, number>> = {};
  for (const p of PHASES) {
    const sum = cpLoss[p];
    if (sum) phaseAcpl[p] = Math.round(sum.total / sum.moves);
  }

  const analysis: GameAnalysis = {
    gameId: game.id,
    accountId: game.accountId,
    openingFamily: game.openingFamily,
    acpl: phaseAcpl.opening ?? 0,
    phases,
    phaseAcpl,
    mistakes,
    pliesAnalyzed: myPlies.length,
    movetime,
    analyzedAt: Date.now(),
    owner: LOCAL_OWNER,
  };
  await putAnalysis(analysis);
  return analysis;
}

export interface QueueProgress {
  done: number;
  total: number;
  game?: GameRec;
}

/**
 * Analyzes every game in this account that lacks a wanted phase, oldest first.
 *
 * Resumable by construction: each game's result is written before the next one
 * starts, and the queue is recomputed from the saved verdicts every
 * time it runs, so closing the tab mid-way costs at most one game.
 */
export async function runQueue(
  accountId: string,
  opts: AnalyzeOptions & { onProgress?: (p: QueueProgress) => void } = {},
): Promise<number> {
  const todo = (await pendingGames(accountId, opts.phases ?? ["opening"])).reverse();
  const engine = sharedEngine();

  for (let i = 0; i < todo.length; i++) {
    if (opts.signal?.aborted) return i;
    // The account can be removed mid-run; writing a verdict for a game that no
    // longer exists would leave an orphan row behind.
    if (!(await getAccount(accountId))) return i;
    opts.onProgress?.({ done: i, total: todo.length, game: todo[i] });
    try {
      await analyzeGame(todo[i], engine, opts);
    } catch (err) {
      if ((err as Error).name === "AbortError") return i;
      // One unparseable game shouldn't stall the whole queue.
      console.warn("analysis failed for", todo[i].id, err);
    }
    // Yield so clicks and renders get a turn between games.
    await new Promise((r) => setTimeout(r, 0));
  }
  opts.onProgress?.({ done: todo.length, total: todo.length });
  return todo.length;
}

/** This account's games that still need one of these phases checked. */
export async function pendingGames(accountId: string, phases: Phase[]): Promise<GameRec[]> {
  const [games, analyses] = await Promise.all([listGames(accountId), listAnalysis(accountId)]);
  const byId = new Map(analyses.map((a) => [a.gameId, a]));
  return games.filter((g) => needsAnalysis(byId.get(g.id), phases));
}

// ── Aggregation: the part that actually helps you prepare ────────────────

export interface LeakRow {
  /** Half-move index of the mistake, for slicing the game's moves. */
  ply: number;
  fenBefore: string;
  san: string;
  bestSan: string;
  moveNumber: number;
  severity: Severity;
  /** How many games you reached this position and played this move. */
  count: number;
  /** Average win% thrown away. */
  avgLoss: number;
  openingFamily: string;
  gameIds: string[];
  inBook: boolean;
}

export interface OpeningRow {
  family: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  /** Points per game as a percentage — 50 is breaking even. */
  score: number;
  analyzed: number;
  /** Average centipawn loss over the opening phase. */
  acpl: number;
  blunders: number;
  mistakes: number;
  leaks: LeakRow[];
}

/**
 * Groups every analyzed mistake by the position it was made in.
 *
 * The position is the key, not the move number: the same error reached by two
 * different move orders is one leak to fix, and a leak you've repeated four
 * times outranks one you made once. That ranking is the whole product.
 */
export function buildOpeningRows(
  games: GameRec[],
  analyses: GameAnalysis[],
): OpeningRow[] {
  // This report is about openings: later mistakes have no place in it.
  const byId = new Map(
    analyses.map((a) => [a.gameId, { ...a, mistakes: a.mistakes.filter((m) => phaseOfMistake(m) === "opening") }]),
  );
  const rows = new Map<string, OpeningRow>();

  for (const g of games) {
    let row = rows.get(g.openingFamily);
    if (!row) {
      row = {
        family: g.openingFamily,
        games: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        score: 0,
        analyzed: 0,
        acpl: 0,
        blunders: 0,
        mistakes: 0,
        leaks: [],
      };
      rows.set(g.openingFamily, row);
    }
    row.games++;
    if (g.result === "win") row.wins++;
    else if (g.result === "draw") row.draws++;
    else row.losses++;

    const a = byId.get(g.id);
    if (!a) continue;
    row.analyzed++;
    row.acpl += a.acpl;
    for (const m of a.mistakes) {
      if (m.severity === "blunder") row.blunders++;
      else if (m.severity === "mistake") row.mistakes++;
    }
  }

  // Leaks are grouped across games, so they're collected in a second pass.
  const leaks = new Map<string, LeakRow>();
  for (const g of games) {
    const a = byId.get(g.id);
    if (!a) continue;
    for (const m of a.mistakes) {
      const key = `${m.fenBefore}|${m.san}`;
      const cur = leaks.get(key);
      if (cur) {
        cur.count++;
        cur.avgLoss += m.loss;
        cur.gameIds.push(g.id);
        continue;
      }
      leaks.set(key, {
        ply: m.ply,
        fenBefore: m.fenBefore,
        san: m.san,
        bestSan: m.bestSan,
        moveNumber: m.moveNumber,
        severity: m.severity,
        count: 1,
        avgLoss: m.loss,
        openingFamily: g.openingFamily,
        gameIds: [g.id],
        inBook: m.inBook,
      });
    }
  }

  for (const leak of leaks.values()) {
    leak.avgLoss = Math.round((leak.avgLoss / leak.count) * 10) / 10;
    const row = rows.get(leak.openingFamily);
    row?.leaks.push(leak);
  }

  for (const row of rows.values()) {
    row.acpl = row.analyzed ? Math.round(row.acpl / row.analyzed) : 0;
    row.score = row.games
      ? Math.round(((row.wins + row.draws / 2) / row.games) * 100)
      : 0;
    // Frequency first, then damage: a leak repeated four times is the one to
    // fix before a one-off horror.
    row.leaks.sort(
      (a, b) => b.count * b.avgLoss - a.count * a.avgLoss,
    );
  }

  return [...rows.values()].sort((a, b) => b.games - a.games);
}
