// The position index behind the analysis board.
//
// Games are stored as SAN move lists, which says nothing about *positions* —
// so "which of my games reached this?" would mean replaying every game on
// every move you play. Instead each game is walked once and every position it
// passed through is written as a row keyed by FEN, giving an indexed lookup
// that stays instant however many games pile up.
//
// Only the first MAX_PLY half-moves are indexed. That is what the analysis
// board is for — openings and early middlegames, where games actually
// transpose into each other — and it keeps the store to ~MAX_PLY rows a game
// instead of one per move of a 90-move blitz game.

import { Chess } from "chess.js";
import { LOCAL_OWNER, STORES, openDb, putAll, tx, wrap } from "./db";
import type { GameRec } from "./types";

export const MAX_PLY = 40;

/** FEN without the halfmove/fullmove counters — two games reaching the same
 * position by different routes must match, and the counters would stop them. */
export const fen4 = (fen: string): string =>
  fen.split(" ").slice(0, 4).join(" ");

export interface PositionRow {
  /** `${fen4}|${gameId}|${ply}` — unique even when a game repeats a position. */
  key: string;
  fen4: string;
  gameId: string;
  accountId: string;
  /** Half-moves played before this position, so 1 is "after White's first". */
  ply: number;
  owner: string;
}

/**
 * Rows for one game. The starting position is skipped on purpose: it matches
 * every game ever played, so listing it would be noise.
 */
export function rowsForGame(game: GameRec): PositionRow[] {
  const chess = new Chess();
  const rows: PositionRow[] = [];
  const moves = game.moves.slice(0, MAX_PLY);
  for (let i = 0; i < moves.length; i++) {
    try {
      chess.move(moves[i]);
    } catch {
      // A move the position won't allow means the stored list is off; whatever
      // was indexed up to here is still correct, so keep it and stop.
      break;
    }
    const f = fen4(chess.fen());
    rows.push({
      key: `${f}|${game.id}|${i + 1}`,
      fen4: f,
      gameId: game.id,
      accountId: game.accountId,
      ply: i + 1,
      owner: LOCAL_OWNER,
    });
  }
  return rows;
}

/** Game ids that already have rows — one cursor, not one query per game. */
async function indexedGameIds(): Promise<Set<string>> {
  const db = await openDb();
  const t = db.transaction(STORES.positions, "readonly");
  const idx = t.objectStore(STORES.positions).index("gameId");
  const out = new Set<string>();
  // `nextunique` visits each distinct gameId once rather than all ~40 rows.
  const req = idx.openKeyCursor(null, "nextunique");
  req.onsuccess = () => {
    const cur = req.result;
    if (!cur) return;
    out.add(String(cur.key));
    cur.continue();
  };
  await new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
  return out;
}

/**
 * Indexes these games, whether or not they already have rows.
 *
 * Rows are keyed by position *and* game, so re-indexing a game it already
 * covers rewrites the same keys — which is what makes this safe to call after
 * a sync that refetched the current month.
 *
 * Writes go in chunks so a run over a big archive doesn't hold one
 * transaction — or the main thread — for seconds at a time.
 */
export async function indexGames(
  games: GameRec[],
  onProgress?: (done: number, total: number) => void,
): Promise<number> {
  if (games.length === 0) return 0;
  const CHUNK = 25;
  for (let i = 0; i < games.length; i += CHUNK) {
    const rows = games.slice(i, i + CHUNK).flatMap(rowsForGame);
    await putAll(STORES.positions, rows);
    onProgress?.(Math.min(i + CHUNK, games.length), games.length);
    // Let whatever is on screen repaint between chunks.
    await new Promise((r) => setTimeout(r, 0));
  }
  return games.length;
}

/**
 * Indexes whatever isn't indexed yet and returns how many games that was.
 *
 * Sync indexes each game as it arrives, so on a normal visit this finds
 * nothing and costs one cursor walk. It is the backstop that covers games
 * synced before the index existed, and anything a failed sync left behind.
 */
export async function ensureIndexed(
  games: GameRec[],
  onProgress?: (done: number, total: number) => void,
): Promise<number> {
  const have = await indexedGameIds();
  return indexGames(
    games.filter((g) => !have.has(g.id)),
    onProgress,
  );
}

export interface PositionHit {
  gameId: string;
  accountId: string;
  /** Earliest ply at which this game stood here. */
  ply: number;
}

/**
 * Which games reached `fen`, earliest occurrence first.
 *
 * A game that repeats the position (a repetition, or a transposition back)
 * yields one hit at the first ply it got there — that is where you want the
 * board to land when you open it.
 */
export async function gamesAtPosition(fen: string): Promise<PositionHit[]> {
  const rows = await tx(STORES.positions, "readonly", (s) =>
    wrap(
      s.index("fen4").getAll(IDBKeyRange.only(fen4(fen))) as IDBRequest<
        PositionRow[]
      >,
    ),
  );
  const first = new Map<string, PositionHit>();
  for (const r of rows) {
    const seen = first.get(r.gameId);
    if (!seen || r.ply < seen.ply) {
      first.set(r.gameId, { gameId: r.gameId, accountId: r.accountId, ply: r.ply });
    }
  }
  return [...first.values()];
}
