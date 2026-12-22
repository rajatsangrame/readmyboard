import { describe, expect, it } from "vitest";
import { sanToSpeech } from "./sanToSpeech";

describe("sanToSpeech", () => {
  it.each([
    ["e4", "e4"],
    ["exd4", "e takes d4"],
    ["exd5", "e takes d5"],
    ["Nf3", "Knight f3"],
    ["Nxf7+", "Knight takes f7, check"],
    ["Bxf7#", "Bishop takes f7, checkmate"],
    ["Qh5", "Queen h5"],
    ["Kxe2", "King takes e2"],
    ["Nbd2", "Knight b d2"],
    ["R1e2", "Rook 1 e2"],
    ["Qh4xe1", "Queen h 4 takes e1"],
    ["O-O", "Castles kingside"],
    ["O-O-O", "Castles queenside"],
    ["O-O+", "Castles kingside, check"],
    ["e8=Q", "e8 promotes to queen"],
    ["e8=Q#", "e8 promotes to queen, checkmate"],
    ["exd8=N+", "e takes d8, promotes to knight, check"],
    ["Nf3!?", "Knight f3"],
  ])("%s → %s", (san, want) => {
    expect(sanToSpeech(san)).toBe(want);
  });

  it("spells file letters when asked", () => {
    expect(sanToSpeech("exd4", { spellFiles: true })).toBe("ee takes dee 4");
    expect(sanToSpeech("Bb5", { spellFiles: true })).toBe("Bishop bee 5");
    expect(sanToSpeech("Nbd2", { spellFiles: true })).toBe("Knight bee dee 2");
    expect(sanToSpeech("O-O", { spellFiles: true })).toBe("Castles kingside");
  });

  it("falls back to the text for anything it can't parse", () => {
    expect(sanToSpeech("--")).toBe("--");
  });
});
