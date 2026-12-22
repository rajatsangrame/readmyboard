import { describe, expect, it } from "vitest";
import { fmtMoveTime, moveTimes } from "./clock";

const PGN = `[Event "Live Chess"]
[TimeControl "600+5"]

1. e4 {[%clk 0:10:04.2]} 1... e5 {[%clk 0:09:58]} 2. Nf3 {[%clk 0:09:50.2]} 2... Nc6 {[%clk 0:10:01]} 1-0`;

describe("moveTimes", () => {
  it("is the clock before, less the clock after, plus the increment", () => {
    // e4: 600 - 604.2 + 5 = 0.8; e5: 600 - 598 + 5 = 7
    // Nf3: 604.2 - 590.2 + 5 = 19; Nc6: 598 - 601 + 5 = 2
    expect(moveTimes(PGN, "600+5", 4)).toEqual([0.8, 7, 19, 2]);
  });
  it("works with no increment", () => {
    const pgn = "1. e4 {[%clk 0:03:00]} 1... e5 {[%clk 0:02:57.5]} 2. d4 {[%clk 0:02:41]} *";
    expect(moveTimes(pgn, "180", 3)).toEqual([0, 2.5, 19]);
  });
  it("is null when a move has no clock, or for daily games", () => {
    expect(moveTimes("1. e4 1... e5 *", "600", 2)).toBeNull();
    expect(moveTimes(PGN, "600+5", 5)).toBeNull();
    expect(moveTimes(PGN, "1/259200", 4)).toBeNull();
  });
});

describe("fmtMoveTime", () => {
  it("shows tenths under ten seconds, then seconds, then minutes", () => {
    expect(fmtMoveTime(0.4)).toBe("0.4s");
    expect(fmtMoveTime(12.7)).toBe("12s");
    expect(fmtMoveTime(65)).toBe("1:05");
  });
});
