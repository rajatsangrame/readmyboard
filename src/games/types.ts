// Data model for the "My Games" side of the app: chess.com accounts, their
// games, the engine's verdict on them, and positions saved for revision.
//
// Everything here lives in IndexedDB on this device (see db.ts). Records carry
// an `owner` field that is the literal "local" today; if this ever grows a
// login it becomes the user id and the rows move to a server unchanged.

export type Site = "chesscom";

/** A chess.com account we track games for — yours, or one you're scouting. */
export interface Account {
  /** `${site}:${playerId}` — stable across username changes. */
  id: string;
  site: Site;
  /** chess.com's numeric player id, from /pub/player/{username}. */
  playerId: string;
  /** Lowercased username, for display and API calls. */
  username: string;
  avatar?: string;
  /** "mine" feeds the drills; "scouted" is an opponent you're preparing for. */
  kind: "mine" | "scouted";
  /** Epoch ms of the last successful sync. */
  lastSync?: number;
  addedAt: number;
  owner: string;
}

export type GameResult = "win" | "loss" | "draw";

/** One game of this account's, normalized from the chess.com archive JSON. */
export interface GameRec {
  /** `${accountId}:${uuid}`. */
  id: string;
  accountId: string;
  uuid: string;
  url: string;
  pgn: string;
  /** Mainline moves in SAN, so we don't re-parse the PGN on every render. */
  moves: string[];
  white: string;
  black: string;
  whiteElo?: number;
  blackElo?: number;
  /** The side this account played. */
  myColor: "w" | "b";
  result: GameResult;
  /** chess.com's own result word, e.g. "checkmated", "resigned", "timeout". */
  resultRaw: string;
  timeClass: string;
  timeControl: string;
  rated: boolean;
  /** Epoch ms. */
  endTime: number;
  eco?: string;
  ecoUrl?: string;
  /** Full opening name, e.g. "Sicilian Defense Najdorf Variation". */
  openingName: string;
  /** Broad grouping used by the filters, e.g. "Sicilian Defense". */
  openingFamily: string;
  owner: string;
}

/** A cached engine evaluation of one position. Shared across all accounts. */
export interface EvalRec {
  /** `${fen4}|${movetime}` — fen4 is the FEN without move counters. */
  key: string;
  /** Centipawns from the side-to-move's point of view; null when mate is seen. */
  cp: number | null;
  /** Moves to mate from the side-to-move's point of view, else null. */
  mate: number | null;
  /** Engine's preferred move, in UCI (e.g. "g1f3"). */
  best: string;
  movetime: number;
}

export type Severity = "inaccuracy" | "mistake" | "blunder";

export type Phase = "opening" | "middlegame" | "endgame";

/** One move of yours the engine disagreed with, with the cost in win%. */
export interface Mistake {
  /** Half-move index within the game, 0-based. */
  ply: number;
  /** Move number as printed, e.g. 9. */
  moveNumber: number;
  san: string;
  bestSan: string;
  /** Position before your move. Doubles as the grouping key across games. */
  fenBefore: string;
  /** Win % for you before and after the move. */
  winBefore: number;
  winAfter: number;
  /** winBefore − winAfter, the whole point. */
  loss: number;
  severity: Severity;
  /** Still inside the bundled opening book — shown, but not counted as a leak. */
  inBook: boolean;
  /** Missing on verdicts saved before phases existed: the opening. */
  phase?: Phase;
}

/** The engine's verdict on one game. One row per analyzed game. */
export interface GameAnalysis {
  gameId: string;
  accountId: string;
  openingFamily: string;
  /** Average centipawn loss over the opening phase. */
  acpl: number;
  /** The phases checked. Missing on older verdicts: the opening only. */
  phases?: Phase[];
  /** Average centipawn loss per checked phase; a phase the game never reached is left out. */
  phaseAcpl?: Partial<Record<Phase, number>>;
  mistakes: Mistake[];
  /** How many of your moves were actually evaluated. */
  pliesAnalyzed: number;
  movetime: number;
  analyzedAt: number;
  owner: string;
}

/** A position kept for revision — the Lichess-study-ish bookmark. */
export interface SavedPosition {
  id: string;
  /** Position to show on the board. */
  fen: string;
  /** Orientation: the side you're solving for. */
  orientation: "white" | "black";
  /** The move the engine wants, in SAN — the answer when drilling. */
  bestSan?: string;
  /** The move you actually played, when this came from one of your games. */
  playedSan?: string;
  /** PGN up to this position, so the board can be reached by replaying. */
  pgn?: string;
  title: string;
  note: string;
  tags: string[];
  /** Where it came from, when it came from a game. */
  gameId?: string;
  accountId?: string;
  openingFamily?: string;
  source: "game" | "manual";
  createdAt: number;
  owner: string;
}

/** Per-archive sync bookkeeping, so past months are never refetched. */
export interface SyncRec {
  /** `${accountId}:${YYYY-MM}`. */
  key: string;
  accountId: string;
  month: string;
  fetchedAt: number;
  games: number;
  /** Past months never change; the current one is refetched every sync. */
  final: boolean;
}
