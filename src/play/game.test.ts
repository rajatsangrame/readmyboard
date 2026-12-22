import { describe, expect, it } from "vitest";
import { gamePgn, materialOf, pgnResult, PlayController, type LiveGame } from "./game";
import type { LichessApi } from "./lichessApi";

const game = (over: Partial<LiveGame> = {}): LiveGame =>
  ({
    id: "abcd1234",
    myColor: "white",
    me: { id: "me", name: "pawn_pusher", rating: 1392 },
    opponent: { id: "kr", name: "knight_rider", rating: 1418 },
    speed: "rapid",
    rated: true,
    clock: { initial: 600_000, increment: 5_000 },
    sans: ["e4", "Nc6", "Nf3"],
    status: "resign",
    winner: "white",
    ...over,
  }) as LiveGame;

describe("pgnResult", () => {
  it("scores wins, draws, and unfinished games", () => {
    expect(pgnResult({ status: "mate", winner: "black" })).toBe("0-1");
    expect(pgnResult({ status: "stalemate" })).toBe("1/2-1/2");
    expect(pgnResult({ status: "aborted" })).toBe("*");
    expect(pgnResult({ status: "started" })).toBe("*");
  });
});

describe("gamePgn", () => {
  it("writes headers from the game and the moves with the result", () => {
    expect(gamePgn(game(), new Date(2026, 11, 19))).toBe(
      [
        '[Event "Rated rapid game"]',
        '[Site "https://lichess.org/abcd1234"]',
        '[Date "2026.12.19"]',
        '[White "pawn_pusher"]',
        '[Black "knight_rider"]',
        '[Result "1-0"]',
        '[WhiteElo "1392"]',
        '[BlackElo "1418"]',
        '[TimeControl "600+5"]',
        "",
        "1. e4 Nc6 2. Nf3 1-0",
        "",
      ].join("\n"),
    );
  });
  it("puts me on Black's side when I played Black, and names Stockfish", () => {
    const pgn = gamePgn(game({ myColor: "black", opponent: { id: "", name: "", aiLevel: 3 }, winner: undefined, status: "draw" }));
    expect(pgn).toContain('[White "Stockfish level 3"]');
    expect(pgn).toContain('[Black "pawn_pusher"]');
    expect(pgn).toContain("1/2-1/2\n");
  });
});

describe("materialOf", () => {
  it("is level at the start", () => {
    const m = materialOf("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
    expect(m.score).toBe(0);
    expect(m.extra).toEqual({ white: [], black: [] });
  });
  it("sets pieces against each other: a pawn up but a bishop down is -2", () => {
    // White: both bishops gone, all 8 pawns; Black: one bishop gone, 7 pawns.
    const m = materialOf("rn1qkbnr/ppp1pppp/8/8/8/8/PPPPPPPP/RN1QK1NR w KQkq - 0 1");
    expect(m.score).toBe(-2);
    expect(m.extra).toEqual({ white: ["p"], black: ["b"] });
  });
  it("counts a promoted queen as a queen", () => {
    const m = materialOf("4k3/8/8/8/8/8/8/QQ2K3 w - - 0 1");
    expect(m.score).toBe(18);
    expect(m.extra.white).toEqual(["q", "q"]);
  });
});

describe("move times", () => {
  // Drives the controller's game stream directly, as Lichess would.
  const start = () => {
    const ctl = new PlayController({} as LichessApi);
    const feed = (e: object) => (ctl as unknown as { onGameEvent(id: string, e: object): void }).onGameEvent("g1", e);
    (ctl as unknown as { gameStreamId: string }).gameStreamId = "g1";
    const state = (moves: string, wtime: number, btime: number) =>
      ({ type: "gameState", moves, wtime, btime, winc: 2_000, binc: 2_000, status: "started" }) as const;
    feed({
      type: "gameFull",
      id: "g1",
      white: { id: "me", name: "me" },
      black: { id: "kr", name: "kr" },
      speed: "blitz",
      rated: false,
      variant: { key: "standard" },
      clock: { initial: 180_000, increment: 2_000 },
      initialFen: "startpos",
      state: state("", 180_000, 180_000),
    });
    return { ctl, feed, state };
  };

  it("times a move from the mover's clock, with the increment", () => {
    const { ctl, feed, state } = start();
    feed(state("e2e4", 180_000, 180_000));
    feed(state("e2e4 e7e5", 180_000, 180_000));
    // White thinks 5.3s, earns 2s: 180 - 5.3 + 2.
    feed(state("e2e4 e7e5 g1f3", 176_700, 180_000));
    expect(ctl.game!.times[2]).toBe(5.3);
    // A draw offer in between reports a lower clock but isn't a move.
    feed({ ...state("e2e4 e7e5 g1f3", 176_700, 175_000), bdraw: true });
    feed(state("e2e4 e7e5 g1f3 b8c6", 176_700, 170_000));
    expect(ctl.game!.times[3]).toBe(12);
  });

  it("keeps the shared moves' times after a takeback, and leaves a reconnect's batch unknown", () => {
    const { ctl, feed, state } = start();
    feed(state("e2e4", 180_000, 180_000));
    feed(state("e2e4 e7e5", 180_000, 180_000));
    feed(state("e2e4 e7e5 g1f3", 176_700, 180_000));
    feed(state("e2e4 e7e5", 176_700, 180_000));
    expect(ctl.game!.times).toHaveLength(2);
    feed(state("e2e4 e7e5 d2d4 e5d4 d1d4", 170_000, 175_000));
    expect(ctl.game!.times.slice(2)).toEqual([null, null, null]);
  });
});
