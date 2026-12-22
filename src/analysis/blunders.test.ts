import { describe, expect, it } from "vitest";
import { Chess } from "chess.js";
import { findBlunders, gameAccuracy, judge, moveAccuracy, tallyMoves, winPercent, type Score } from "./blunders";

const cp = (n: number): Score => ({ cp: n, mateFor: null });

describe("blunder check (Lichess's rules)", () => {
  it("win% is 50 at level and capped at ±1000cp", () => {
    expect(winPercent(0)).toBe(50);
    expect(winPercent(5000)).toBeCloseTo(winPercent(1000));
  });

  it("labels drops of 5 / 10 / 15 win%", () => {
    expect(judge(cp(0), cp(-20), "white")).toBeNull();
    expect(judge(cp(0), cp(-60), "white")).toBe("inaccuracy");
    expect(judge(cp(0), cp(-120), "white")).toBe("mistake");
    expect(judge(cp(0), cp(-400), "white")).toBe("blunder");
    expect(judge(cp(0), cp(400), "black")).toBe("blunder");
  });

  it("walking into a mate is a blunder, unless already lost", () => {
    expect(judge(cp(0), { cp: -1000, mateFor: "black" }, "white")).toBe("blunder");
    expect(judge(cp(-1000), { cp: -1000, mateFor: "black" }, "white")).toBe("inaccuracy");
    expect(judge({ cp: 1000, mateFor: "white" }, cp(200), "white")).toBe("blunder");
  });

  it("finds the blunder and the better move", () => {
    // 1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6?? 4. Qxf7#
    const sans = ["e4", "e5", "Qh5", "Nc6", "Bc4", "Nf6", "Qxf7#"];
    const chess = new Chess();
    const fens = [chess.fen()];
    for (const s of sans) {
      chess.move(s);
      fens.push(chess.fen());
    }
    const mate: Score = { cp: 1000, mateFor: "white" };
    const scores = [cp(30), cp(30), cp(30), cp(20), cp(20), cp(40), mate, mate];
    const best = ["", "", "", "", "", "d8e7", "h5f7", ""];
    const found = findBlunders(fens, sans, scores, best);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ ply: 5, color: "black", san: "Nf6", severity: "blunder", bestSan: "Qe7" });
    expect(found[0].winAfter).toBeLessThan(found[0].winBefore);
  });

  it("accuracy: a move that keeps the win% is perfect, a collapse is near zero", () => {
    expect(moveAccuracy(60, 60)).toBe(100);
    expect(moveAccuracy(60, 70)).toBe(100);
    expect(moveAccuracy(80, 20)).toBeLessThan(10);
  });

  it("accuracy: a level game is near 100% for both; the side that blunders scores lower", () => {
    const level = gameAccuracy([50, 50, 50, 50, 50, 50]);
    expect(level.white).toBeGreaterThan(99);
    expect(level.black).toBeGreaterThan(99);
    // Black throws the game away on their second move.
    const thrown = gameAccuracy([50, 52, 50, 52, 90, 92]);
    expect(thrown.black!).toBeLessThan(thrown.white!);
  });

  it("accuracy: a line starting with Black to move gives move 1 to Black", () => {
    const acc = gameAccuracy([50, 90], "black");
    expect(acc.white).toBeNull();
    expect(acc.black!).toBeLessThan(50);
  });
});

describe("tallyMoves: every move counted once, by kind", () => {
  const line = (sans: string[]) => {
    const chess = new Chess();
    const fens = [chess.fen()];
    for (const s of sans) {
      chess.move(s);
      fens.push(chess.fen());
    }
    return fens;
  };

  it("book, then best / good, then the verdicts", () => {
    // 1. d4 d5 (book) 2. Bg5 h6 3. Bh4 g5 4. Bg3 a6
    const sans = ["d4", "d5", "Bg5", "h6", "Bh4", "g5", "Bg3", "a6"];
    const fens = line(sans);
    // White's engine picks match Bh4 and Bg3; Black's a6 was a mistake.
    const best = ["d2d4", "d7d5", "c2c4", "g8f6", "g5h4", "e7e6", "h4g3", "c7c5"];
    const found = [
      { ply: 7, color: "black" as const, san: "a6", fenBefore: fens[7], severity: "mistake" as const, winBefore: 50, winAfter: 35, bestSan: "c5" },
    ];
    const t = tallyMoves(fens, sans, best, found);
    expect(t.white).toEqual({ book: 1, best: 2, good: 1, inaccuracy: 0, mistake: 0, blunder: 0 });
    expect(t.black).toEqual({ book: 1, best: 0, good: 2, inaccuracy: 0, mistake: 1, blunder: 0 });
    const total = (x: typeof t.white) => Object.values(x).reduce((a, b) => a + b, 0);
    expect(total(t.white) + total(t.black)).toBe(sans.length);
  });

  it("no book from a set-up position", () => {
    const chess = new Chess("4k3/8/8/8/8/8/4P3/4K3 w - - 0 1");
    const fens = [chess.fen()];
    chess.move("e4");
    fens.push(chess.fen());
    expect(tallyMoves(fens, ["e4"], ["e2e4"], []).white).toMatchObject({ book: 0, best: 1 });
  });
});
