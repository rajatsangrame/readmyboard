// chess.com public API client.
//
// The /pub endpoints need no key and send CORS headers, so the browser talks to
// them directly — there is no server in this app and nothing here needs one.
// Each user's browser calls with its own IP, which is also what keeps us clear
// of the rate limiter: a shared proxy would funnel everyone into one address.

import { Chess } from "chess.js";
import type { Account, GameRec, GameResult, SyncRec } from "./types";
import { classifyOpening } from "./openings";
import { LOCAL_OWNER } from "./db";

const API = "https://api.chess.com/pub";

export class ChessComError extends Error {}

async function getJson<T>(url: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: "application/json" } });
  } catch {
    throw new ChessComError(
      "Could not reach chess.com. Check your connection and try again.",
    );
  }
  if (res.status === 404) throw new ChessComError("No such chess.com user.");
  if (res.status === 429)
    throw new ChessComError(
      "chess.com is rate-limiting us. Wait a minute and sync again.",
    );
  if (!res.ok)
    throw new ChessComError(`chess.com returned ${res.status}. Try again later.`);
  return (await res.json()) as T;
}

interface ProfileJson {
  player_id: number;
  username: string;
  avatar?: string;
}

/** Looks up the stable numeric id, so a later rename doesn't orphan the games. */
export async function fetchAccount(
  username: string,
  kind: "mine" | "scouted",
): Promise<Account> {
  const clean = username.trim().toLowerCase().replace(/^@/, "");
  if (!/^[a-z0-9_-]{3,25}$/.test(clean))
    throw new ChessComError("That doesn't look like a chess.com username.");

  const p = await getJson<ProfileJson>(`${API}/player/${clean}`);
  return {
    id: `chesscom:${p.player_id}`,
    site: "chesscom",
    playerId: String(p.player_id),
    username: p.username?.toLowerCase() ?? clean,
    avatar: p.avatar,
    kind,
    addedAt: Date.now(),
    owner: LOCAL_OWNER,
  };
}

interface ArchivesJson {
  archives: string[];
}

interface ArchiveGameJson {
  url: string;
  pgn?: string;
  time_control: string;
  end_time: number;
  rated: boolean;
  time_class: string;
  rules: string;
  uuid: string;
  initial_setup?: string;
  white: { rating?: number; result: string; username: string };
  black: { rating?: number; result: string; username: string };
}

/** Monthly archive URLs, oldest first. */
export async function fetchArchives(username: string): Promise<string[]> {
  const j = await getJson<ArchivesJson>(
    `${API}/player/${username}/games/archives`,
  );
  return j.archives ?? [];
}

const DRAW_RESULTS = new Set([
  "agreed",
  "repetition",
  "stalemate",
  "insufficient",
  "50move",
  "timevsinsufficient",
]);

function toResult(raw: string): GameResult {
  if (raw === "win") return "win";
  if (DRAW_RESULTS.has(raw)) return "draw";
  return "loss";
}

function pgnHeaders(pgn: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of pgn.matchAll(/^\[(\w+)\s+"([^"]*)"\]$/gm)) out[m[1]] = m[2];
  return out;
}

/**
 * Normalizes one archive entry. Returns null for anything we can't study:
 * variants, games with no PGN, and games too short to have an opening.
 */
function toGameRec(
  g: ArchiveGameJson,
  account: Account,
): GameRec | null {
  if (g.rules !== "chess" || !g.pgn) return null;
  // A set-up position isn't an opening we can learn anything from.
  if (g.initial_setup && !g.initial_setup.startsWith("rnbqkbnr/pppppppp")) {
    return null;
  }

  const headers = pgnHeaders(g.pgn);
  let moves: string[];
  try {
    const chess = new Chess();
    chess.loadPgn(g.pgn);
    moves = chess.history();
  } catch {
    return null;
  }
  if (moves.length < 6) return null;

  // If neither side is this account, the username changed since the game was
  // played and we can't tell which colour was ours — better to skip it than to
  // file every move under the wrong player.
  const isWhite = g.white.username.toLowerCase() === account.username;
  const isBlack = g.black.username.toLowerCase() === account.username;
  if (!isWhite && !isBlack) return null;
  const myColor: "w" | "b" = isWhite ? "w" : "b";
  const me = myColor === "w" ? g.white : g.black;
  const opening = classifyOpening(headers, moves);

  return {
    id: `${account.id}:${g.uuid}`,
    accountId: account.id,
    uuid: g.uuid,
    url: g.url,
    pgn: g.pgn,
    moves,
    white: g.white.username,
    black: g.black.username,
    whiteElo: g.white.rating,
    blackElo: g.black.rating,
    myColor,
    result: toResult(me.result),
    resultRaw: me.result,
    timeClass: g.time_class,
    timeControl: g.time_control,
    rated: g.rated,
    endTime: g.end_time * 1000,
    eco: opening.eco,
    ecoUrl: opening.ecoUrl,
    openingName: opening.name,
    openingFamily: opening.family,
    owner: LOCAL_OWNER,
  };
}

/** `https://api.chess.com/pub/.../games/2024/07` → `2024-07`. */
function monthOf(archiveUrl: string): string {
  const parts = archiveUrl.split("/");
  return `${parts[parts.length - 2]}-${parts[parts.length - 1]}`;
}

export interface SyncOptions {
  /** Which time classes to keep, e.g. ["rapid", "blitz"]. */
  timeClasses: string[];
  /** Cap on how many months back to walk, newest first. */
  months: number;
  /** Already-synced months that can be skipped (past months never change). */
  done: Set<string>;
  onProgress?: (done: number, total: number, label: string) => void;
  signal?: AbortSignal;
}

export interface SyncResult {
  games: GameRec[];
  sync: SyncRec[];
}

/**
 * Walks the monthly archives newest-first and returns the matching games.
 *
 * Archives for past months are immutable, so a month already in `done` is
 * skipped entirely; only the current month is ever refetched. Requests are
 * serial on purpose — chess.com rate-limits bursts far more readily than it
 * does a steady sequence.
 */
export async function syncGames(
  account: Account,
  opts: SyncOptions,
): Promise<SyncResult> {
  const archives = await fetchArchives(account.username);
  const thisMonth = new Date().toISOString().slice(0, 7);

  const wanted = archives
    .slice()
    .reverse()
    .slice(0, opts.months)
    .filter((url) => {
      const m = monthOf(url);
      return m === thisMonth || !opts.done.has(m);
    });

  const games: GameRec[] = [];
  const sync: SyncRec[] = [];
  const keep = new Set(opts.timeClasses);

  for (let i = 0; i < wanted.length; i++) {
    if (opts.signal?.aborted) break;
    const url = wanted[i];
    const month = monthOf(url);
    opts.onProgress?.(i, wanted.length, month);

    const j = await getJson<{ games: ArchiveGameJson[] }>(url);
    let kept = 0;
    for (const raw of j.games ?? []) {
      if (!keep.has(raw.time_class)) continue;
      const rec = toGameRec(raw, account);
      if (rec) {
        games.push(rec);
        kept++;
      }
    }
    sync.push({
      key: `${account.id}:${month}`,
      accountId: account.id,
      month,
      fetchedAt: Date.now(),
      games: kept,
      final: month !== thisMonth,
    });
  }

  opts.onProgress?.(wanted.length, wanted.length, "done");
  return { games, sync };
}
