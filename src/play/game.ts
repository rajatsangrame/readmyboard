// The live game: follows the account's event stream, picks up the game in
// progress, mirrors it onto a chess.js board, and sends moves back.
//
// This is the page's whole model. The view only renders what it holds and
// listens for its events; speech (later steps) listens to the same events.

import { Chess, type Move, type Square } from "chess.js";
import type { StreamHandle } from "./ndjson";
import { HttpError } from "./ndjson";
import {
  BOARD_API_RULE,
  LICHESS,
  type Account,
  type AccountEvent,
  type ChatLine,
  type Color,
  type GameEventInfo,
  type GamePlayer,
  type GameState,
  type GameStatus,
  type GameStreamEvent,
  type LichessApi,
  type Speed,
} from "./lichessApi";

export type ConnState = "signed-out" | "connecting" | "online" | "reconnecting" | "error";

export interface LiveGame {
  id: string;
  myColor: Color;
  me: GamePlayer;
  opponent: GamePlayer;
  speed: Speed;
  rated: boolean;
  variant: string;
  clock: { initial: number; increment: number } | null;
  /** Every move so far, in SAN and in (normalised) UCI. */
  sans: string[];
  ucis: string[];
  /**
   * Seconds each move took, one per move in `sans`; null where it isn't
   * known (moves made before the page opened, or several arriving at once
   * after a reconnect).
   */
  times: (number | null)[];
  /** The position the game began from (the normal start, or a set-up one). */
  initialFen: string;
  fen: string;
  turn: Color;
  lastMove: [Square, Square] | null;
  inCheck: boolean;
  /** Clocks as Lichess last reported them, and when (performance.now()). */
  wtime: number;
  btime: number;
  receivedAt: number;
  status: GameStatus;
  winner?: Color;
  /** Which side currently has a draw offer on the table. */
  drawOffer: Color | null;
  opponentGone: boolean;
  /** performance.now() at which a win can be claimed, while the opponent is gone. */
  claimAt: number | null;
  lastChat: ChatLine | null;
}

export interface MoveEvent {
  san: string;
  uci: string;
  color: Color;
  mine: boolean;
  /** 1-based ply number. */
  ply: number;
}

interface Events {
  change: undefined;
  start: LiveGame;
  move: MoveEvent;
  end: LiveGame;
  drawOffer: Color;
  chat: ChatLine;
  error: string;
}

type Listener<T> = (v: T) => void;

export const isOver = (s: GameStatus) => s !== "created" && s !== "started";
export const other = (c: Color): Color => (c === "white" ? "black" : "white");

/**
 * A UCI move from Lichess onto `chess`. Lichess may write castling as king
 * takes own rook (e1h1); chess.js wants the king's real destination (e1g1).
 */
export function applyUci(chess: Chess, uci: string): Move {
  const from = uci.slice(0, 2) as Square;
  let to = uci.slice(2, 4) as Square;
  const promotion = uci[4];
  const piece = chess.get(from);
  const target = chess.get(to);
  if (piece?.type === "k" && target?.type === "r" && target.color === piece.color) {
    to = `${to[0] > from[0] ? "g" : "c"}${from[1]}` as Square;
  }
  return chess.move({ from, to, promotion });
}

const uciOf = (m: Move) => `${m.from}${m.to}${m.promotion ?? ""}`;

/** Milliseconds left on `color`'s clock right now (it runs only for the side to move). */
export function clockMs(g: LiveGame, color: Color, now = performance.now()): number {
  const base = color === "white" ? g.wtime : g.btime;
  // Lichess starts the clocks once both sides have made a move.
  const running = g.status === "started" && g.turn === color && g.ucis.length >= 2;
  return Math.max(0, running ? base - (now - g.receivedAt) : base);
}

const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };

/**
 * Who's ahead on material, as Lichess shows it: for each piece type, the
 * pieces one side has more of than the other (so promotions count right),
 * and the points that adds up to (White minus Black: pawn 1, knight and
 * bishop 3, rook 5, queen 9).
 */
export function materialOf(fen: string): { extra: Record<Color, string[]>; score: number } {
  const count: Record<string, number> = {};
  for (const ch of fen.split(" ")[0]) if (/[pnbrqPNBRQ]/.test(ch)) count[ch] = (count[ch] ?? 0) + 1;
  const extra: Record<Color, string[]> = { white: [], black: [] };
  let score = 0;
  for (const t of ["q", "r", "b", "n", "p"]) {
    const d = (count[t.toUpperCase()] ?? 0) - (count[t] ?? 0);
    score += d * VALUE[t];
    for (let i = 0; i < Math.abs(d); i++) extra[d > 0 ? "white" : "black"].push(t);
  }
  return { extra, score };
}

/** The PGN result: "1-0", "0-1", "1/2-1/2", or "*" while unfinished or aborted. */
export function pgnResult(g: Pick<LiveGame, "status" | "winner">): string {
  if (g.winner) return g.winner === "white" ? "1-0" : "0-1";
  const drawn: GameStatus[] = ["stalemate", "draw", "outoftime", "insufficientMaterialClaim"];
  return drawn.includes(g.status) ? "1/2-1/2" : "*";
}

/**
 * The game as a PGN, from what the stream told us: players and ratings, the
 * time control, the moves, the result, and a link to the game on Lichess.
 */
export function gamePgn(g: LiveGame, date = new Date()): string {
  const name = (p: GamePlayer) => p.name || (p.aiLevel ? `Stockfish level ${p.aiLevel}` : "Anonymous");
  const [white, black] = g.myColor === "white" ? [g.me, g.opponent] : [g.opponent, g.me];
  const result = pgnResult(g);
  const pad = (n: number) => String(n).padStart(2, "0");
  const headers: [string, string][] = [
    ["Event", `${g.rated ? "Rated" : "Casual"} ${g.speed} game`],
    ["Site", `${LICHESS}/${g.id}`],
    ["Date", `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`],
    ["White", name(white)],
    ["Black", name(black)],
    ["Result", result],
  ];
  if (white.rating) headers.push(["WhiteElo", String(white.rating)]);
  if (black.rating) headers.push(["BlackElo", String(black.rating)]);
  // Lichess gives the clock in milliseconds; PGN wants seconds.
  headers.push(["TimeControl", g.clock ? `${Math.round(g.clock.initial / 1000)}+${Math.round(g.clock.increment / 1000)}` : "-"]);

  const moves: string[] = [];
  g.sans.forEach((san, i) => moves.push(i % 2 === 0 ? `${i / 2 + 1}. ${san}` : san));
  moves.push(result);
  // Movetext wrapped at 80 columns, as PGN asks.
  const lines: string[] = [];
  let line = "";
  for (const t of moves) {
    if (line && line.length + 1 + t.length > 80) {
      lines.push(line);
      line = t;
    } else line = line ? `${line} ${t}` : t;
  }
  lines.push(line);
  const esc = (v: string) => v.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `${headers.map(([k, v]) => `[${k} "${esc(v)}"]`).join("\n")}\n\n${lines.join("\n")}\n`;
}

/** "You won · checkmate", "Draw · stalemate", … */
export function resultOf(g: LiveGame): { headline: string; detail: string } {
  const won = g.winner === g.myColor;
  const head = g.winner ? (won ? "You won" : "You lost") : "Draw";
  const W = g.winner === "white" ? "White" : "Black";
  switch (g.status) {
    case "aborted":
      return { headline: "Game aborted", detail: "" };
    case "noStart":
      return { headline: "Game cancelled", detail: "the first move wasn't played in time" };
    case "mate":
      return { headline: head, detail: `${W} wins by checkmate` };
    case "resign":
      return { headline: head, detail: `${g.winner === "white" ? "Black" : "White"} resigned` };
    case "outoftime":
      return g.winner
        ? { headline: head, detail: `${W} wins on time` }
        : { headline: "Draw", detail: "time ran out, but no mating material" };
    case "timeout":
      return { headline: head, detail: `${W} wins — the opponent left` };
    case "stalemate":
      return { headline: "Draw", detail: "stalemate" };
    case "draw":
      return { headline: "Draw", detail: "agreed or by rule" };
    case "insufficientMaterialClaim":
      return { headline: "Draw", detail: "insufficient material" };
    default:
      return { headline: g.winner ? head : "Game over", detail: "" };
  }
}

export class PlayController {
  conn: ConnState = "signed-out";
  connError = "";
  account: Account | null = null;
  game: LiveGame | null = null;
  /** Something to tell the user that isn't an error: e.g. a game the Board API can't play. */
  notice = "";
  /** A move has been sent and Lichess hasn't confirmed it yet. */
  sending = false;

  private chess = new Chess();
  /** Both clocks as of the last move, and when it arrived: a move's time is measured from here. */
  private clockAtMove = { white: 0, black: 0 };
  private lastMoveAt = 0;
  private events: StreamHandle | null = null;
  private gameStream: StreamHandle | null = null;
  private gameStreamId: string | null = null;
  private listeners = new Map<keyof Events, Set<Listener<never>>>();
  private stopped = true;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private api: LichessApi) {}

  on<K extends keyof Events>(k: K, fn: Listener<Events[K]>): () => void {
    let set = this.listeners.get(k);
    if (!set) this.listeners.set(k, (set = new Set()));
    set.add(fn as Listener<never>);
    return () => void set.delete(fn as Listener<never>);
  }

  private emit<K extends keyof Events>(k: K, v: Events[K]): void {
    this.listeners.get(k)?.forEach((fn) => (fn as Listener<Events[K]>)(v));
  }

  private changed(): void {
    this.emit("change", undefined);
  }

  /** Signs in with the current token and starts following the account. */
  async start(): Promise<void> {
    this.stop();
    this.stopped = false;
    this.connError = "";
    this.notice = "";
    if (!this.api.hasToken()) {
      this.conn = "signed-out";
      this.changed();
      return;
    }
    this.conn = "connecting";
    this.changed();
    try {
      this.account = await this.api.account();
    } catch (err) {
      if (this.stopped) return;
      this.conn = "error";
      if (err instanceof HttpError && err.status === 429) {
        // Asked too often: Lichess wants a minute's pause. Try again by itself.
        this.connError = "Lichess asked the app to slow down. Trying again in a minute…";
        this.retryTimer = setTimeout(() => void this.start(), 60_000);
      } else
        this.connError =
          err instanceof HttpError && err.status === 401
            ? "Lichess rejected the token. Create a new one with the board:play scope."
            : `Couldn't reach Lichess: ${errMsg(err)}`;
      this.changed();
      return;
    }
    if (this.stopped) return;
    this.events = this.api.streamEvents({
      onEvent: (e) => this.onAccountEvent(e),
      onOpen: () => {
        this.conn = "online";
        this.changed();
      },
      onClose: ({ err, willRetry }) => {
        this.conn = willRetry ? "reconnecting" : "error";
        if (err instanceof HttpError && err.status === 401) {
          // The remembered account was for a token Lichess no longer accepts.
          this.api.forgetAccount();
          this.connError = "Lichess rejected the token. Log in again.";
        } else if (!willRetry) this.connError = `Lost the connection to Lichess: ${errMsg(err)}`;
        this.changed();
      },
    });
  }

  /** Closes every connection. The page calls this when it is left. */
  stop(): void {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    this.events?.close();
    this.events = null;
    this.closeGameStream();
  }

  /** Put a finished game away: back to the lobby, to start another. */
  dismiss(): void {
    if (!this.game || !isOver(this.game.status)) return;
    this.closeGameStream();
    this.game = null;
    this.changed();
  }

  private closeGameStream(): void {
    this.gameStream?.close();
    this.gameStream = null;
    this.gameStreamId = null;
  }

  // ── Account events ────────────────────────────────────────────────────

  private onAccountEvent(e: AccountEvent): void {
    if (e.type === "gameStart") this.onGameStart(e.game);
    else if (e.type === "gameFinish") this.onGameFinish(e.game);
  }

  private onGameStart(info: GameEventInfo): void {
    if (info.compat && info.compat.board === false) {
      this.notice =
        `Your ${info.speed ?? ""} game against ${info.opponent?.username ?? "your opponent"} ` +
        `can't be played here. ${BOARD_API_RULE}`;
      this.changed();
      return;
    }
    const busy = this.game && !isOver(this.game.status) && this.game.id !== info.gameId;
    if (busy) {
      this.notice = `Another game (${info.gameId}) started; this page follows one game at a time.`;
      this.changed();
      return;
    }
    if (this.gameStreamId === info.gameId) return; // already following it
    this.notice = "";
    this.openGame(info.gameId);
  }

  private onGameFinish(info: GameEventInfo): void {
    const g = this.game;
    if (!g || g.id !== info.gameId || isOver(g.status)) return;
    // The game stream normally reports the end itself; this covers a stream
    // that dropped at the wrong moment.
    g.status = info.status?.name ?? "unknownFinish";
    g.winner = info.winner;
    this.emit("end", g);
    this.changed();
  }

  // ── The game stream ───────────────────────────────────────────────────

  private openGame(gameId: string): void {
    this.closeGameStream();
    this.gameStreamId = gameId;
    this.gameStream = this.api.streamGame(gameId, {
      onEvent: (e) => this.onGameEvent(gameId, e),
      // Lichess closes the stream when the game ends; only reconnect mid-game.
      shouldReconnect: () => !(this.game?.id === gameId && isOver(this.game.status)),
      onClose: ({ err, willRetry }) => {
        if (willRetry || !err) return;
        // A 400 here is usually "this game can't be played with the Board API".
        this.notice = `Lichess won't stream game ${gameId}: ${errMsg(err)}. ${BOARD_API_RULE}`;
        this.changed();
      },
    });
  }

  private onGameEvent(gameId: string, e: GameStreamEvent): void {
    if (gameId !== this.gameStreamId) return;
    switch (e.type) {
      case "gameFull": {
        const resumed = this.game?.id === e.id; // a reconnect resends gameFull
        if (!resumed) {
          const myId = this.account?.id.toLowerCase();
          const myColor: Color = e.white.id?.toLowerCase() === myId ? "white" : "black";
          this.chess = new Chess(e.initialFen === "startpos" ? undefined : e.initialFen);
          this.game = {
            id: e.id,
            myColor,
            me: myColor === "white" ? e.white : e.black,
            opponent: myColor === "white" ? e.black : e.white,
            speed: e.speed,
            rated: e.rated,
            variant: e.variant.key,
            clock: e.clock ?? null,
            sans: [],
            ucis: [],
            times: [],
            initialFen: this.chess.fen(),
            fen: this.chess.fen(),
            turn: "white",
            lastMove: null,
            inCheck: false,
            wtime: e.state.wtime,
            btime: e.state.btime,
            receivedAt: performance.now(),
            status: e.state.status,
            drawOffer: null,
            opponentGone: false,
            claimAt: null,
            lastChat: null,
          };
          this.clockAtMove = { white: e.state.wtime, black: e.state.btime };
          this.lastMoveAt = performance.now();
        }
        this.applyState(e.state, !resumed);
        if (!resumed && !isOver(this.game!.status)) this.emit("start", this.game!);
        break;
      }
      case "gameState":
        this.applyState(e, false);
        break;
      case "chatLine": {
        if (!this.game) return;
        this.game.lastChat = e;
        this.emit("chat", e);
        break;
      }
      case "opponentGone": {
        if (!this.game) return;
        this.game.opponentGone = e.gone;
        this.game.claimAt =
          e.gone && e.claimWinInSeconds != null
            ? performance.now() + e.claimWinInSeconds * 1000
            : null;
        break;
      }
    }
    this.changed();
  }

  /** Brings the game up to `s`. `silent`: don't announce moves (the initial load). */
  private applyState(s: GameState, silent: boolean): void {
    const g = this.game;
    if (!g) return;
    const ucis = s.moves ? s.moves.split(" ").filter(Boolean) : [];
    const known = g.ucis;
    const extendsKnown = ucis.length >= known.length && known.every((u, i) => u === ucis[i]);

    const fresh: MoveEvent[] = [];
    try {
      if (!extendsKnown) {
        // A takeback (or a reconnect into a different line): rebuild from scratch,
        // keeping the times of the moves both lines share.
        let same = 0;
        while (same < known.length && known[same] === ucis[same]) same++;
        g.times = g.times.slice(0, same);
        this.rebuild(ucis);
      } else {
        for (const raw of ucis.slice(known.length)) {
          const m = applyUci(this.chess, raw);
          g.sans.push(m.san);
          g.ucis.push(raw);
          g.lastMove = [m.from, m.to];
          const color: Color = m.color === "w" ? "white" : "black";
          fresh.push({ san: m.san, uci: uciOf(m), color, mine: color === g.myColor, ply: g.sans.length });
        }
      }
    } catch (err) {
      this.emit("error", `Couldn't follow the game's moves: ${errMsg(err)}`);
    }

    // How long the move took: the mover's clock at the last move, less the
    // clock now, plus the increment the move earned. Lichess starts the
    // clocks only after each side's first move, so those two are timed by
    // when the moves arrived. Only a single move can be timed; several at
    // once (a reconnect) or the initial load leave theirs unknown.
    const now = performance.now();
    const timed = fresh.length === 1 && !silent && !!g.clock;
    for (const m of fresh) {
      let secs: number | null = null;
      if (timed) {
        const before = this.clockAtMove[m.color];
        const after = m.color === "white" ? s.wtime : s.btime;
        const inc = m.color === "white" ? s.winc : s.binc;
        const ms = m.ply <= 2 ? now - this.lastMoveAt : before - after + inc;
        secs = Math.max(0, Math.round(ms / 100) / 10);
      }
      g.times.push(secs);
    }
    // Keep one entry per move, whatever happened above.
    while (g.times.length < g.sans.length) g.times.push(null);
    g.times.length = g.sans.length;
    if (fresh.length || !extendsKnown) {
      this.clockAtMove = { white: s.wtime, black: s.btime };
      this.lastMoveAt = now;
    }

    g.fen = this.chess.fen();
    g.turn = this.chess.turn() === "w" ? "white" : "black";
    g.inCheck = this.chess.inCheck();
    g.wtime = s.wtime;
    g.btime = s.btime;
    g.receivedAt = performance.now();

    const wasOver = isOver(g.status);
    g.status = s.status;
    g.winner = s.winner;

    const offer: Color | null = s.wdraw ? "white" : s.bdraw ? "black" : null;
    const newOffer = offer && offer !== g.drawOffer;
    g.drawOffer = offer;

    if (!silent) {
      for (const m of fresh) this.emit("move", m);
      if (newOffer && offer !== g.myColor) this.emit("drawOffer", offer);
    }
    if (!wasOver && isOver(g.status)) this.emit("end", g);
  }

  /** Replays `ucis` from the game's starting position (kept in the stream's gameFull). */
  private rebuild(ucis: string[]): void {
    const g = this.game!;
    // The start position is whatever the game began from; rewind by undoing.
    while (this.chess.history().length) this.chess.undo();
    g.sans = [];
    g.ucis = [];
    g.lastMove = null;
    for (const raw of ucis) {
      const m = applyUci(this.chess, raw);
      g.sans.push(m.san);
      g.ucis.push(raw);
      g.lastMove = [m.from, m.to];
    }
  }

  // ── Actions ───────────────────────────────────────────────────────────

  get isMyTurn(): boolean {
    const g = this.game;
    return !!g && g.status === "started" && g.turn === g.myColor;
  }

  /**
   * Plays a move given as SAN ("Nf3"), UCI ("g1f3") or anything chess.js's
   * forgiving parser accepts. Returns the SAN that was sent, or throws a
   * message to show.
   */
  async play(input: string | { from: string; to: string; promotion?: string }): Promise<string> {
    const g = this.game;
    if (!g || isOver(g.status)) throw new Error("There's no game in progress.");
    if (!this.isMyTurn) throw new Error("It's not your turn.");
    if (this.sending) throw new Error("Still sending your last move.");
    const probe = new Chess(this.chess.fen());
    let m: Move;
    try {
      if (typeof input !== "string") m = probe.move(input);
      else {
        const t = input.trim();
        m = /^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(t)
          ? probe.move({ from: t.slice(0, 2), to: t.slice(2, 4), promotion: t[4]?.toLowerCase() })
          : probe.move(t);
      }
    } catch {
      throw new Error(`"${typeof input === "string" ? input : `${input.from}${input.to}`}" isn't a legal move here.`);
    }
    this.sending = true;
    this.changed();
    try {
      await this.api.move(g.id, uciOf(m));
      return m.san;
    } catch (err) {
      throw new Error(`Lichess didn't accept ${m.san}: ${errMsg(err)}`);
    } finally {
      this.sending = false;
      this.changed();
    }
  }

  private async act(fn: (id: string) => Promise<unknown>, what: string): Promise<void> {
    const g = this.game;
    if (!g || isOver(g.status)) return;
    try {
      await fn(g.id);
    } catch (err) {
      this.emit("error", `Couldn't ${what}: ${errMsg(err)}`);
    }
  }

  resign = () => this.act((id) => this.api.resign(id), "resign");
  abort = () => this.act((id) => this.api.abort(id), "abort");
  offerDraw = () => this.act((id) => this.api.draw(id, true), "offer a draw");
  acceptDraw = () => this.act((id) => this.api.draw(id, true), "accept the draw");
  declineDraw = () => this.act((id) => this.api.draw(id, false), "decline the draw");
  claimVictory = () => this.act((id) => this.api.claimVictory(id), "claim the win");

  /** Before both sides have moved, Lichess lets a game be aborted rather than resigned. */
  get canAbort(): boolean {
    const g = this.game;
    return !!g && g.status === "started" && g.ucis.length < 2;
  }
}

function errMsg(err: unknown): string {
  if (err instanceof Error) return err.message;
  return err == null ? "the connection closed" : String(err);
}
