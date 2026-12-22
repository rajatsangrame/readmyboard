import { describe, expect, it } from "vitest";
import { gameAccuracy, judge, moveAccuracy, reviewFrom, winPercent, type Score } from "./review";
import { Chess } from "chess.js";

const cp = (n: number): Score => ({ cp: n, mateFor: null });

describe("Lichess's formulas", () => {
  it("win% is 50 at level and capped at ±1000cp", () => {
    expect(winPercent(0)).toBe(50);
    expect(winPercent(5000)).toBeCloseTo(winPercent(1000));
    expect(winPercent(300)).toBeGreaterThan(70);
  });

  it("a move that keeps the win% is 100% accurate", () => {
    expect(moveAccuracy(60, 60)).toBe(100);
    expect(moveAccuracy(60, 70)).toBe(100);
    expect(moveAccuracy(80, 20)).toBeLessThan(10);
  });

  it("judges by drops of 5 / 10 / 15 win%", () => {
    expect(judge(cp(0), cp(-20), "white")).toBeNull();
    expect(judge(cp(0), cp(-60), "white")).toBe("inaccuracy");
    expect(judge(cp(0), cp(-120), "white")).toBe("mistake");
    expect(judge(cp(0), cp(-400), "white")).toBe("blunder");
    // Black's view is flipped.
    expect(judge(cp(0), cp(400), "black")).toBe("blunder");
  });

  it("walking into a mate is a blunder, unless already lost", () => {
    expect(judge(cp(0), { cp: -1000, mateFor: "black" }, "white")).toBe("blunder");
    expect(judge(cp(-1000), { cp: -1000, mateFor: "black" }, "white")).toBe("inaccuracy");
    expect(judge({ cp: 1000, mateFor: "white" }, cp(200), "white")).toBe("blunder");
  });

  it("a perfect game is close to 100% for both sides", () => {
    const acc = gameAccuracy([50, 50, 50, 50, 50, 50]);
    expect(acc.white).toBeGreaterThan(99);
    expect(acc.black).toBeGreaterThan(99);
  });

  it("finds the blunder and the better move", () => {
    // 1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6?? 4. Qxf7#
    const sans = ["e4", "e5", "Qh5", "Nc6", "Bc4", "Nf6", "Qxf7#"];
    const chess = new Chess();
    const fens = [chess.fen()];
    for (const s of sans) fens.push((chess.move(s), chess.fen()));
    const scores = [cp(30), cp(30), cp(30), cp(20), cp(20), cp(40), { cp: 1000, mateFor: "white" as const }, { cp: 1000, mateFor: "white" as const }];
    const best = ["", "", "", "", "", "d8e7", "h5f7", ""];
    const r = reviewFrom(sans, scores, best, "browser", fens);
    expect(r.moves[5].severity).toBe("blunder");
    expect(r.moves[5].bestSan).toBe("Qe7");
    expect(r.black.blunder).toBe(1);
    expect(r.white.blunder).toBe(0);
    expect(r.black.accuracy!).toBeLessThan(r.white.accuracy!);
  });
});
