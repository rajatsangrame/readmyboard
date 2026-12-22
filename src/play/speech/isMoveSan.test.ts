import { describe, expect, it } from "vitest";
import { isMoveSan } from "./sanToSpeech";

describe("isMoveSan", () => {
  it("takes moves in SAN, with checks and castling", () => {
    for (const s of ["e4", "d5", "Nxf7+", "exd8=Q#", "O-O", "O-O-O", "Nbd2", "R1e2", "0-0"]) expect(isMoveSan(s)).toBe(true);
  });
  it("refuses anything else", () => {
    for (const s of ["hello", "z9", "Nf9", "e", ""]) expect(isMoveSan(s)).toBe(false);
  });
});
