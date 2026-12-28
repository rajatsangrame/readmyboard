import { describe, expect, it } from "vitest";
import { buildOpeningRows, finishedScore } from "./analysis";
import { checkedPhases, needsAnalysis, phaseList, phasesOf } from "./phases";
import type { GameAnalysis, GameRec, Mistake } from "./types";

const FULL = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const SEVEN = "r2qk2r/pppppppp/8/8/8/8/PPPPPPPP/RN1QK2R w - - 0 1";
const SIX = "r2qk2r/pppppppp/8/8/8/8/PPPPPPPP/R2QK2R w - - 0 1";

describe("phasesOf", () => {
  it("keeps the first 18 moves as the opening, however few pieces are left", () => {
    const p = phasesOf([...Array(36).fill(SIX), SIX]);
    expect(p[35]).toBe("opening");
    expect(p[36]).toBe("endgame");
  });
  it("starts the endgame at six pieces and never goes back", () => {
    const p = phasesOf([...Array(36).fill(FULL), SEVEN, SIX, SEVEN]);
    expect(p.slice(36)).toEqual(["middlegame", "endgame", "endgame"]);
  });
});

const mistake = (over: Partial<Mistake>): Mistake => ({
  ply: 10, moveNumber: 6, san: "Nf3", bestSan: "d4", fenBefore: FULL,
  winBefore: 60, winAfter: 20, loss: 40, severity: "blunder", inBook: false, ...over,
});
const analysis = (over: Partial<GameAnalysis>): GameAnalysis => ({
  gameId: "g", accountId: "a", openingFamily: "Pirc Defense", acpl: 30, mistakes: [],
  pliesAnalyzed: 18, movetime: 250, analyzedAt: 0, owner: "local", ...over,
});

describe("which phases are checked", () => {
  it("treats verdicts saved before phases as opening only", () => {
    expect(checkedPhases(analysis({}))).toEqual(["opening"]);
    expect(needsAnalysis(analysis({}), ["opening"])).toBe(false);
    expect(needsAnalysis(analysis({}), ["opening", "endgame"])).toBe(true);
    expect(needsAnalysis(undefined, ["opening"])).toBe(true);
  });
  it("lists phases in game order", () => {
    expect(phaseList(["endgame", "opening"])).toBe("opening and endgame");
    expect(phaseList(["opening", "middlegame", "endgame"])).toBe("opening, middlegame and endgame");
  });
});

describe("finishedScore", () => {
  it("scores mate and stalemate without the engine", () => {
    expect(finishedScore("R5k1/5ppp/8/8/8/8/8/6K1 b - - 0 1")).toEqual({ cp: null, mate: 0, best: "" });
    expect(finishedScore("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1")).toEqual({ cp: 0, mate: null, best: "" });
    expect(finishedScore(FULL)).toBeNull();
  });
});

describe("opening report", () => {
  it("leaves middlegame and endgame mistakes out", () => {
    const g = { id: "g", openingFamily: "Pirc Defense", result: "loss" } as GameRec;
    const [row] = buildOpeningRows([g], [
      analysis({ mistakes: [mistake({}), mistake({ ply: 50, san: "Qd2", phase: "middlegame" }), mistake({ ply: 90, san: "Kf1", phase: "endgame" })] }),
    ]);
    expect(row.blunders).toBe(1);
    expect(row.leaks.map((l) => l.san)).toEqual(["Nf3"]);
  });
});
