import { describe, expect, it } from "vitest";
import { isAppPath } from "./routes.ts";
import { library } from "./data/library.ts";

const seg = (p: string) => p.split("/").filter(Boolean);

describe("isAppPath", () => {
  it("accepts every area", () => {
    for (const p of ["library", "games", "study", "analysis", "play", "book"]) {
      expect(isAppPath(seg(p))).toBe(true);
    }
  });

  it("accepts every book and its first section", () => {
    for (const b of library) {
      expect(isAppPath(["book", b.id])).toBe(true);
      const first = b.chapters[0]?.sections[0];
      if (first) expect(isAppPath(["book", b.id, first.id])).toBe(true);
    }
  });

  // Only when the book these old links meant is in the build.
  it.skipIf(!library.some((b) => b.id === "mcs"))("accepts the old /book/<section> links", () => {
    const mcs = library.find((b) => b.id === "mcs")!;
    expect(isAppPath(["book", mcs.chapters[0].sections[0].id])).toBe(true);
  });

  it("rejects anything else", () => {
    for (const p of [
      "foo",
      "about",
      "play/extra",
      "library/x",
      "app",
      "book/nope",
      "book/mcs/nope",
      "book/nope/nope",
      "book/mcs/x/y",
    ]) {
      expect(isAppPath(seg(p))).toBe(false);
    }
  });
});
