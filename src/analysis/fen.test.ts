import { describe, expect, it } from "vitest";
import { checkPosition, looksLikeFen, possibleCastling, START_FEN } from "./fen";

const ok = (input: string) => {
  const r = checkPosition(input);
  if (!r.ok) throw new Error(r.error);
  return r.fen;
};
const err = (input: string) => {
  const r = checkPosition(input);
  return r.ok ? null : r.error;
};

describe("checkPosition", () => {
  it("accepts the starting position unchanged", () => {
    expect(ok(START_FEN)).toBe(START_FEN);
  });

  it("fills in a bare board: White to move, no castling", () => {
    expect(ok("6k1/5ppp/8/8/8/8/5PPP/6K1")).toBe("6k1/5ppp/8/8/8/8/5PPP/6K1 w - - 0 1");
  });

  it("keeps Black to move", () => {
    expect(ok("8/4k3/8/8/4K3/4P3/8/8 b - - 0 1")).toBe("8/4k3/8/8/4K3/4P3/8/8 b - - 0 1");
  });

  it("drops castling rights the pieces no longer allow", () => {
    // White king has left e1; Black's h8 rook is gone.
    expect(ok("r3k3/8/8/8/8/8/8/R4K1R w KQkq - 0 1")).toBe("r3k3/8/8/8/8/8/8/R4K1R w q - 0 1");
  });

  it("drops an impossible en-passant square", () => {
    expect(ok("4k3/8/8/8/8/8/8/4K3 w - e6 0 1")).toBe("4k3/8/8/8/8/8/8/4K3 w - - 0 1");
    expect(ok("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1")).toBe("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1");
  });

  it("explains what is wrong", () => {
    expect(err("8/8/8/8/8/8/8/8")).toMatch(/exactly one king/);
    expect(err("4k3/8/8/8/8/8/8/3KK3")).toMatch(/exactly one king/);
    expect(err("P3k3/8/8/8/8/8/8/4K3")).toMatch(/first or last rank/);
    expect(err("4k3/8/8/8/8/8/8/4K")).toMatch(/8 ranks of 8 squares/);
    expect(err("hello")).toMatch(/8 ranks of 8 squares/);
    // White to move, but Black's king is attacked by the rook.
    expect(err("4k3/8/8/8/8/8/8/4RK2 w - - 0 1")).toMatch(/Black is in check, but it's White's move/);
    // Kings side by side.
    expect(err("8/8/8/3kK3/8/8/8/8 w - - 0 1")).toMatch(/in check/);
  });
});

describe("helpers", () => {
  it("tells a FEN from a PGN", () => {
    expect(looksLikeFen(START_FEN)).toBe(true);
    expect(looksLikeFen("  8/8/8/8/8/8/8/8")).toBe(true);
    expect(looksLikeFen('[Event "?"]\n\n1. e4 e5')).toBe(false);
    expect(looksLikeFen("1. e4 e5 2. Nf3")).toBe(false);
  });

  it("knows which castling rights the pieces allow", () => {
    expect([...possibleCastling("r3k2r/8/8/8/8/8/8/R3K2R")].sort().join("")).toBe("KQkq");
    expect([...possibleCastling("4k3/8/8/8/8/8/8/R3K3")].join("")).toBe("Q");
  });
});
