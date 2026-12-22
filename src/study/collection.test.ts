import { describe, expect, it } from "vitest";
import { exportCollection, parseCollection, pgnKey } from "./collection";
import type { Folder, StudyChapter } from "./db";
import { START_FEN } from "./tree";

const folder = (id: string, name: string, parentId: string | null = null): Folder => ({
  id,
  name,
  parentId,
  createdAt: 1,
  owner: "local",
});
const chapter = (id: string, folderId: string | null, name: string, pgn: string, extra: Partial<StudyChapter> = {}): StudyChapter => ({
  id,
  folderId,
  name,
  pgn,
  startFen: START_FEN,
  orientation: "white",
  createdAt: 1,
  updatedAt: 1,
  owner: "local",
  ...extra,
});

const folders = [folder("f1", "Openings"), folder("f2", "Sicilian", "f1"), folder("f3", "Endgames")];
const chapters = [
  chapter("c1", "f1", "Main ideas", "1. e4 e5 2. Nf3 { develop } (2. f4 exf4) 2... Nc6 *"),
  chapter("c2", "f2", "Najdorf", "1. e4 c5 2. Nf3 d6 *", { orientation: "black" }),
  chapter("c3", "f3", "Lucena", '[FEN "1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1"]\n[SetUp "1"]\n\n1. Rd1+ Ke7 *', {
    startFen: "1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1",
  }),
  chapter("c4", null, "Loose chapter", "1. d4 *"),
];

describe("study collections", () => {
  it("exports a folder with its sub-folders, and nothing outside it", () => {
    const out = exportCollection(folders, chapters, "f1");
    expect(out.count).toBe(2);
    expect(out.name).toBe("Openings");
    expect(out.pgn).toContain('[StudyName "Openings"]');
    expect(out.pgn).toContain('[StudyFolder "Sicilian"]');
    expect(out.pgn).toContain('[ChapterName "Najdorf"]');
    expect(out.pgn).toContain('[Orientation "black"]');
    expect(out.pgn).toContain("{ develop }");
    expect(out.pgn).toContain("( 2. f4 exf4 )");
    expect(out.pgn).not.toContain("Lucena");
  });

  it("round-trips the whole Study: folders, names, orientation, start position, variations", () => {
    const back = parseCollection(exportCollection(folders, chapters, null).pgn);
    // No wrapper name: top-level folders come back as top-level folders.
    expect(back.name).toBe(null);
    const byName = Object.fromEntries(back.chapters.map((c) => [c.name, c]));
    expect(Object.keys(byName).sort()).toEqual(["Loose chapter", "Lucena", "Main ideas", "Najdorf"]);
    expect(byName["Loose chapter"].path).toEqual([]);
    expect(byName["Main ideas"].path).toEqual(["Openings"]);
    expect(byName["Najdorf"].path).toEqual(["Openings", "Sicilian"]);
    expect(byName["Najdorf"].orientation).toBe("black");
    expect(byName["Lucena"].startFen).toBe("1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1");
    expect(byName["Main ideas"].pgn).toContain("( 2. f4 exf4 )");
    // Our bookkeeping headers don't end up inside the stored chapters.
    expect(byName["Najdorf"].pgn).not.toContain("StudyFolder");
    expect(byName["Najdorf"].pgn).not.toContain("ChapterName");
  });

  it("reads a Lichess study export", () => {
    const lichess = `[Event "My repertoire: Caro-Kann"]
[Site "https://lichess.org/study/abc/def"]
[StudyName "My repertoire"]
[ChapterName "Caro-Kann"]
[Orientation "black"]

1. e4 c6 2. d4 d5 *

[Event "My repertoire: Advance"]
[StudyName "My repertoire"]

1. e4 c6 2. d4 d5 3. e5 *`;
    const back = parseCollection(lichess);
    expect(back.name).toBe("My repertoire");
    expect(back.chapters.map((c) => [c.name, c.orientation])).toEqual([
      ["Caro-Kann", "black"],
      ["Advance", "white"],
    ]);
  });

  it("reads a plain file of games, naming chapters after the players", () => {
    const back = parseCollection(`[White "Carlsen"]\n[Black "Nakamura"]\n\n1. e4 e5 *\n\n[Event "?"]\n\n1. d4 *`);
    expect(back.name).toBe(null);
    expect(back.chapters.map((c) => c.name)).toEqual(["Carlsen – Nakamura", "Chapter 2"]);
  });

  it("skips empty games and finds nothing in junk", () => {
    expect(parseCollection('[Event "Empty"]\n\n*').chapters).toEqual([]);
    expect(parseCollection("hello there").chapters).toEqual([]);
    expect(parseCollection("").chapters).toEqual([]);
  });

  it("keeps a folder name containing the separator from splitting into two", () => {
    const fs = [folder("a", "Black / White ideas")];
    const back = parseCollection(exportCollection(fs, [chapter("x", "a", "X", "1. e4 *")], null).pgn);
    expect(back.chapters[0].path).toEqual(["Black - White ideas"]);
  });

  it("recognises an exported chapter as the same as its original", () => {
    const back = parseCollection(exportCollection(folders, chapters, null).pgn);
    for (const c of chapters) {
      const copy = back.chapters.find((x) => x.name === c.name)!;
      expect(pgnKey(copy.pgn)).toBe(pgnKey(c.pgn));
    }
    expect(pgnKey("1. e4 e5 *")).not.toBe(pgnKey("1. e4 c5 *"));
    expect(pgnKey("1. e4 { a } *")).not.toBe(pgnKey("1. e4 { b } *"));
  });

  it("treats an older whole-Study export (StudyName \"Study\") as the root, not a folder", () => {
    const old = `[Event "Chapter 1"]
[StudyName "Study"]
[StudyFolder "Folder 1"]
[ChapterName "Chapter 1"]

1. e4 *

[Event "Chapter 12"]
[StudyName "Study"]
[StudyFolder "Folder 2"]
[ChapterName "Chapter 12"]

1. d4 *`;
    const back = parseCollection(old);
    expect(back.name).toBe(null);
    expect(back.chapters.map((c) => [c.path.join("/"), c.name])).toEqual([
      ["Folder 1", "Chapter 1"],
      ["Folder 2", "Chapter 12"],
    ]);
  });
});

