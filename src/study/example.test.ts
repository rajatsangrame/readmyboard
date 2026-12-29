import { Chess } from "chess.js";
import { expect, test } from "vitest";
import { EXAMPLE_PGN } from "./example";
import { getComment, mainlineEnd, parseChapter, sansTo } from "./tree";

test("the example chapter is a legal line with its variation and comments", () => {
  const c = parseChapter(EXAMPLE_PGN);
  const sans = sansTo(c, mainlineEnd(c));
  expect(sans).toHaveLength(17);
  const game = new Chess();
  for (const san of sans) game.move(san); // throws on an illegal move

  const castles = Array.from({ length: 11 }, () => 0);
  const queen = [...castles.slice(0, -1), 1];
  expect(getComment(c, castles)).toBe("Mistake: O-O drops 24% (85% → 62%).");
  expect(sansTo(c, queen).at(-1)).toBe("Qd5");
  expect(getComment(c, queen)).toBe("Engine's choice.");
});
