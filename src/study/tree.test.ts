import { describe, expect, it } from "vitest";
import { parseChapter, renderRows } from "./tree";

describe("renderRows", () => {
  it("puts a side line right after the move it replaces, then goes on", () => {
    const ch = parseChapter("1. d4 Nf6 2. c4 (2. Nf3 d5 (2... g6)) 2... d5 3. Nc3 *");
    const rows = renderRows(ch);
    expect(rows.map((r) => r.san)).toEqual(["d4", "Nf6", "c4", "Nf3", "d5", "g6", "d5", "Nc3"]);
    expect(rows.map((r) => r.depth)).toEqual([0, 0, 0, 1, 1, 2, 0, 0]);
    expect(rows.map((r) => r.startsVariation)).toEqual([false, false, false, true, false, true, false, false]);
    // g6 ends both its own line and 2. Nf3's.
    expect(rows.map((r) => r.closes)).toEqual([0, 0, 0, 0, 0, 2, 0, 0]);
    expect(rows[6]).toMatchObject({ moveNumber: 2, white: false });
  });
});
