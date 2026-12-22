import { describe, expect, it } from "vitest";
import { endReason, endingText, lastMoveText } from "./ending";

describe("lastMoveText", () => {
  it("numbers White's and Black's last moves", () => {
    expect(lastMoveText(["e4"])).toBe("1. e4");
    expect(lastMoveText(["e4", "e5"])).toBe("1… e5");
    expect(lastMoveText(["e4", "e5", "Bc4", "Nc6", "Qh5", "Nf6", "Qxf7#"])).toBe("4. Qxf7#");
  });
  it("is empty for a game with no moves", () => {
    expect(lastMoveText([])).toBe("");
  });
});

describe("endReason", () => {
  const pgn = (t: string) => `[Event "Live Chess"]\n[Termination "${t}"]\n\n1. e4 1-0`;
  it("reads chess.com's Termination header", () => {
    expect(endReason(pgn("beer_mug won by checkmate"), "win")).toBe("mate");
    expect(endReason(pgn("beer_mug won by resignation"), "win")).toBe("resigned");
    expect(endReason(pgn("someone won on time"), "timeout")).toBe("time");
    expect(endReason(pgn("someone won - game abandoned"), "abandoned")).toBe("abandoned");
    expect(endReason(pgn("Game drawn by repetition"), "repetition")).toBe("repetition");
    expect(endReason(pgn("Game drawn by agreement"), "agreed")).toBe("agreed");
    expect(endReason(pgn("Game drawn by stalemate"), "stalemate")).toBe("stalemate");
    expect(endReason(pgn("Game drawn by insufficient material"), "insufficient")).toBe("no material");
    expect(endReason(pgn("Game drawn by timeout vs insufficient material"), "timevsinsufficient")).toBe(
      "time vs material",
    );
    expect(endReason(pgn("Game drawn by 50-move rule"), "50move")).toBe("50 moves");
  });
  it("falls back to the result code without a header", () => {
    expect(endReason("1. e4 0-1", "resigned")).toBe("resigned");
    expect(endReason("1. e4 1-0", "win")).toBe("");
  });
});

describe("endingText", () => {
  it("joins the move and the reason", () => {
    expect(endingText(["e4", "e5"], '[Termination "x won by resignation"]', "win")).toBe("1… e5 · resigned");
    expect(endingText(["e4"], "", "win")).toBe("1. e4");
  });
});
