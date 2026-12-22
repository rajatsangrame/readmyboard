// The slice of the Lichess API the Play area needs: the Board API.
// https://lichess.org/api#tag/Board
//
// Types follow the official OpenAPI spec (github.com/lichess-org/api), trimmed
// to the fields used here. Times are milliseconds.

import type { TokenProvider } from "./auth";
import { errorText, HttpError, streamNdjson, type StreamHandle } from "./ndjson";

export const LICHESS = "https://lichess.org";

export type Color = "white" | "black";
export type SeekColor = Color | "random";
export type Speed =
  | "ultraBullet"
  | "bullet"
  | "blitz"
  | "rapid"
  | "classical"
  | "correspondence";

export type GameStatus =
  | "created"
  | "started"
  | "aborted"
  | "mate"
  | "resign"
  | "stalemate"
  | "timeout"
  | "draw"
  | "outoftime"
  | "cheat"
  | "noStart"
  | "unknownFinish"
  | "insufficientMaterialClaim"
  | "variantEnd";

// ── /api/stream/event ──────────────────────────────────────────────────────

export interface GameEventInfo {
  gameId: string;
  fullId: string;
  color?: Color;
  fen?: string;
  speed?: Speed;
  rated?: boolean;
  isMyTurn?: boolean;
  variant?: { key: string; name: string };
  opponent?: { id: string | null; username: string; rating?: number; ai?: number };
  /** Whether the game can be played with the Board / Bot API. */
  compat?: { board?: boolean; bot?: boolean };
  winner?: Color;
  status?: { id: number; name: GameStatus };
}

export type AccountEvent =
  | { type: "gameStart"; game: GameEventInfo }
  | { type: "gameFinish"; game: GameEventInfo }
  // Challenges arrive here too; this page leaves them to lichess.org.
  | { type: "challenge" | "challengeCanceled" | "challengeDeclined"; challenge?: unknown };

// ── /api/board/game/stream/{gameId} ────────────────────────────────────────

export interface GamePlayer {
  id: string;
  name: string;
  rating?: number;
  title?: string | null;
  aiLevel?: number;
  provisional?: boolean;
}

export interface GameState {
  type: "gameState";
  /** Every move so far, in UCI, space-separated (castling may be king→rook). */
  moves: string;
  wtime: number;
  btime: number;
  winc: number;
  binc: number;
  status: GameStatus;
  winner?: Color;
  wdraw?: boolean;
  bdraw?: boolean;
  wtakeback?: boolean;
  btakeback?: boolean;
}

export interface GameFull {
  type: "gameFull";
  id: string;
  variant: { key: string; name: string };
  speed: Speed;
  rated: boolean;
  clock?: { initial: number; increment: number } | null;
  white: GamePlayer;
  black: GamePlayer;
  initialFen: string; // "startpos" for the normal start
  state: GameState;
  daysPerTurn?: number;
}

export interface ChatLine {
  type: "chatLine";
  room: "player" | "spectator";
  username: string;
  text: string;
}

export interface OpponentGone {
  type: "opponentGone";
  gone: boolean;
  /** Seconds until you may claim the win; 0 once you can. */
  claimWinInSeconds?: number;
}

export type GameStreamEvent = GameFull | GameState | ChatLine | OpponentGone;

export interface Account {
  id: string;
  username: string;
}

// ── /api/user/{username}, /api/games/user/{username} ───────────────────────

export interface UserPerf {
  rating: number;
  games: number;
  prov?: boolean;
}

export interface RecentGamePlayer {
  user?: { id: string; name: string };
  rating?: number;
  ratingDiff?: number;
  aiLevel?: number;
}

export interface RecentGame {
  id: string;
  rated: boolean;
  speed: Speed;
  status: GameStatus;
  createdAt: number;
  lastMoveAt?: number;
  players: Record<Color, RecentGamePlayer>;
  winner?: Color;
  /** SAN moves, space-separated. */
  moves?: string;
  clock?: { initial: number; increment: number };
  pgn?: string;
}

/** Callbacks shared by both streams. */
export interface StreamCallbacks<T> {
  onEvent: (e: T) => void;
  onOpen?: () => void;
  onClose?: (info: { err?: unknown; willRetry: boolean }) => void;
  shouldReconnect?: (err?: unknown) => boolean;
}

const ACCOUNT_KEY = "play.account";

/** A fingerprint of the token, to tell whether the remembered account is this token's (the token itself isn't stored here). */
function tokenKey(token: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

export class LichessApi {
  constructor(private auth: TokenProvider) {}

  hasToken(): boolean {
    return !!this.auth.getToken();
  }

  private headers(): Record<string, string> {
    const t = this.auth.getToken();
    return t ? { Authorization: `Bearer ${t}` } : {};
  }

  private async request<T>(method: "GET" | "POST", path: string, form?: Record<string, string | number | boolean>): Promise<T> {
    const res = await fetch(LICHESS + path, {
      method,
      headers: { Accept: "application/json", ...this.headers() },
      body: form ? new URLSearchParams(Object.entries(form).map(([k, v]) => [k, String(v)])) : undefined,
    });
    if (!res.ok) throw new HttpError(res.status, await errorText(res));
    return (await res.json()) as T;
  }

  // ── Starting a game ───────────────────────────────────────────────────
  // The game itself arrives on the event stream (gameStart), like any other.

  /** A game against Lichess's computer (needs the challenge:write permission). */
  challengeAi(o: { level: number; minutes: number; increment: number; color: SeekColor }) {
    return this.request<{ id: string }>("POST", "/api/challenge/ai", {
      level: o.level,
      "clock.limit": o.minutes * 60,
      "clock.increment": o.increment,
      color: o.color,
      variant: "standard",
    });
  }

  /** Challenges one player (needs challenge:write). Resolves once the challenge is made, not accepted. */
  challengeUser(username: string, o: { minutes: number; increment: number; color: SeekColor; rated: boolean }) {
    return this.request<{ id?: string; challenge?: { id: string } }>("POST", `/api/challenge/${encodeURIComponent(username)}`, {
      rated: o.rated,
      "clock.limit": o.minutes * 60,
      "clock.increment": o.increment,
      color: o.color,
      variant: "standard",
    });
  }

  cancelChallenge(id: string) {
    return this.request("POST", `/api/challenge/${encodeURIComponent(id)}/cancel`);
  }

  /**
   * Looks for an opponent in the lobby (board:play is enough). The seek stays
   * open as long as the request does: resolves when Lichess closes it (a game
   * was found) and rejects on refusal. Abort the signal to stop looking.
   */
  async seek(o: { minutes: number; increment: number; rated: boolean; color: SeekColor }, signal: AbortSignal): Promise<void> {
    const res = await fetch(`${LICHESS}/api/board/seek`, {
      method: "POST",
      headers: this.headers(),
      body: new URLSearchParams({
        rated: String(o.rated),
        time: String(o.minutes),
        increment: String(o.increment),
        variant: "standard",
        color: o.color,
      }),
      signal,
    });
    if (!res.ok) throw new HttpError(res.status, await errorText(res));
    // Keep reading until Lichess ends the seek (the game has started).
    const reader = res.body?.getReader();
    if (reader) while (!(await reader.read()).done);
  }

  /**
   * Who the token belongs to. Asked once per token and remembered: Lichess
   * refuses this endpoint ("Please don't poll") when it is asked on every page
   * load. A bad token still shows up straight away, on the event stream.
   */
  async account(): Promise<Account> {
    const key = tokenKey(this.auth.getToken() ?? "");
    try {
      const c = JSON.parse(localStorage.getItem(ACCOUNT_KEY) ?? "null") as { key: string; account: Account } | null;
      if (c && c.key === key && c.account?.id) return c.account;
    } catch {
      // fall through and ask
    }
    const account = await this.request<Account>("GET", "/api/account");
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify({ key, account }));
    return account;
  }

  /**
   * A finished game's players, with each one's rating change (`ratingDiff`,
   * only for rated games, and only once Lichess has worked it out).
   */
  async finishedPlayers(id: string): Promise<Partial<Record<Color, { rating?: number; ratingDiff?: number }>>> {
    const g = await this.request<{ players?: Partial<Record<Color, { rating?: number; ratingDiff?: number }>> }>(
      "GET",
      `/game/export/${encodeURIComponent(id)}?moves=false&clocks=false&evals=false&opening=false`,
    );
    return g.players ?? {};
  }

  /** Your Lichess preferences (needs preference:read). */
  preferences(): Promise<{ prefs?: { autoQueen?: number } }> {
    return this.request("GET", "/api/account/preferences");
  }

  /** A player's ratings by speed (public: no permission needed). */
  async userPerfs(username: string): Promise<Partial<Record<Speed, UserPerf>>> {
    const u = await this.request<{ perfs?: Partial<Record<Speed, UserPerf>> }>("GET", `/api/user/${encodeURIComponent(username)}`);
    return u.perfs ?? {};
  }

  /**
   * A player's last finished standard games, newest first, each with its PGN
   * (public: no permission needed). Aborted games are left out.
   */
  async recentGames(username: string, max = 5): Promise<RecentGame[]> {
    const q = new URLSearchParams({
      max: String(max + 3), // room for aborted games, dropped below
      finished: "true",
      perfType: "ultraBullet,bullet,blitz,rapid,classical",
      pgnInJson: "true",
      clocks: "false",
      evals: "false",
      opening: "false",
    });
    const res = await fetch(`${LICHESS}/api/games/user/${encodeURIComponent(username)}?${q}`, {
      headers: { Accept: "application/x-ndjson", ...this.headers() },
    });
    if (!res.ok) throw new HttpError(res.status, await errorText(res));
    const games = (await res.text())
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as RecentGame);
    return games.filter((g) => g.status !== "aborted" && g.status !== "noStart").slice(0, max);
  }

  /** Drop the remembered account (logged out, or the token was refused). */
  forgetAccount(): void {
    localStorage.removeItem(ACCOUNT_KEY);
  }

  /**
   * Incoming events for the account. On connect, Lichess sends a `gameStart`
   * for every game already in progress, so an open game is picked up at once.
   */
  streamEvents(cb: StreamCallbacks<AccountEvent>): StreamHandle {
    return streamNdjson({
      url: `${LICHESS}/api/stream/event`,
      headers: () => this.headers(),
      onMessage: (v) => cb.onEvent(v as AccountEvent),
      onOpen: cb.onOpen,
      onClose: cb.onClose,
      shouldReconnect: cb.shouldReconnect,
    });
  }

  /** One game's moves and clocks; the first event is always `gameFull`. */
  streamGame(gameId: string, cb: StreamCallbacks<GameStreamEvent>): StreamHandle {
    return streamNdjson({
      url: `${LICHESS}/api/board/game/stream/${encodeURIComponent(gameId)}`,
      headers: () => this.headers(),
      onMessage: (v) => cb.onEvent(v as GameStreamEvent),
      onOpen: cb.onOpen,
      onClose: cb.onClose,
      shouldReconnect: cb.shouldReconnect,
    });
  }

  private gamePost(gameId: string, action: string): Promise<{ ok: boolean }> {
    return this.request("POST", `/api/board/game/${encodeURIComponent(gameId)}/${action}`);
  }

  /** Plays `uci` (e.g. "e2e4", "e7e8q"). */
  move(gameId: string, uci: string): Promise<{ ok: boolean }> {
    return this.gamePost(gameId, `move/${uci}`);
  }

  resign(gameId: string) {
    return this.gamePost(gameId, "resign");
  }

  abort(gameId: string) {
    return this.gamePost(gameId, "abort");
  }

  /** `true` offers or accepts a draw; `false` declines the opponent's offer. */
  draw(gameId: string, yes: boolean) {
    return this.gamePost(gameId, `draw/${yes ? "yes" : "no"}`);
  }

  /** Claims the win once the opponent has been gone long enough. */
  claimVictory(gameId: string) {
    return this.gamePost(gameId, "claim-victory");
  }
}

/** Speeds the Board API accepts from a lobby seek (Blitz only via a direct challenge or vs AI). */
export const BOARD_API_RULE =
  "Lichess lets the Board API play Rapid, Classical and Correspondence games. " +
  "Blitz works only for direct challenges and games against the computer; Bullet never does.";
