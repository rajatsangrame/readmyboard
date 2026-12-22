// Study collections as one PGN file: for keeping a copy, or for sharing.
//
// Each chapter is one game in the file, with its variations and comments.
// The folder layout rides along in headers, using the names Lichess uses in
// its own study exports, so a file goes both ways:
//
//   [StudyName "Openings"]           the exported folder (left out when exporting everything)
//   [StudyFolder "Sicilian / Najdorf"] sub-folders under it, when there are any
//   [ChapterName "English Attack"]
//   [Orientation "black"]
//
// Any PGN with one or more games imports; files without these headers just
// land as chapters in one folder.

import { makePgn, parsePgn } from "chessops/pgn";
import type { Folder, StudyChapter } from "./db";
import { START_FEN } from "./tree";

const H_STUDY = "StudyName";
const H_FOLDER = "StudyFolder";
const H_CHAPTER = "ChapterName";
const H_ORIENTATION = "Orientation";
const OURS = [H_STUDY, H_FOLDER, H_CHAPTER, H_ORIENTATION];
const SEP = " / ";

/** Chapters in `rootId` and every folder below it (null = the whole Study), in tree order. */
export function collectSubtree(
  folders: Folder[],
  chapters: StudyChapter[],
  rootId: string | null,
): { chapter: StudyChapter; path: string[] }[] {
  const out: { chapter: StudyChapter; path: string[] }[] = [];
  const walk = (folderId: string | null, path: string[]) => {
    for (const c of chapters) if (c.folderId === folderId) out.push({ chapter: c, path });
    for (const f of folders) if (f.parentId === folderId) walk(f.id, [...path, f.name]);
  };
  walk(rootId, []);
  return out;
}

/** One PGN file holding the chapters under `rootId`. */
export function exportCollection(
  folders: Folder[],
  chapters: StudyChapter[],
  rootId: string | null,
): { pgn: string; count: number; name: string } {
  const name = rootId ? (folders.find((f) => f.id === rootId)?.name ?? "Study") : "Study";
  const items = collectSubtree(folders, chapters, rootId);
  const games = items.map(({ chapter, path }) => {
    const game = parsePgn(chapter.pgn)[0];
    const headers = new Map(game?.headers ?? []);
    for (const h of OURS) headers.delete(h);
    // Keep the chapter readable in other apps, which show Event as its title.
    if (!headers.get("Event") || headers.get("Event") === "?") headers.set("Event", chapter.name);
    // A whole-Study export has no folder of its own to name: its top-level
    // folders come back as top-level folders.
    if (rootId) headers.set(H_STUDY, name);
    if (path.length) headers.set(H_FOLDER, path.map(clean).join(SEP));
    headers.set(H_CHAPTER, chapter.name);
    headers.set(H_ORIENTATION, chapter.orientation);
    if (chapter.startFen && chapter.startFen !== START_FEN && !headers.has("FEN")) {
      headers.set("FEN", chapter.startFen);
      headers.set("SetUp", "1");
    }
    return makePgn({ headers, moves: game?.moves ?? parsePgn("*")[0].moves });
  });
  return { pgn: games.join("\n"), count: games.length, name };
}

/** A folder name can't contain the separator, or it would split on the way back in. */
const clean = (name: string) => name.split(SEP).join(" - ").trim() || "Folder";

/**
 * A PGN reduced to what makes two chapters the same — start position, moves,
 * variations and comments — to skip re-importing one. Headers are left out:
 * export fills in Event and the like, which mustn't make a copy look new.
 */
export function pgnKey(pgn: string): string {
  const game = parsePgn(pgn)[0];
  if (!game) return "";
  const fen = game.headers.get("FEN")?.trim() || START_FEN;
  return `${fen}\n${makePgn({ headers: new Map(), moves: game.moves }).trim()}`;
}

export interface ImportedChapter {
  /** Sub-folders to create inside the import's own folder; [] = directly in it. */
  path: string[];
  name: string;
  pgn: string;
  startFen: string;
  orientation: "white" | "black";
}

export interface ImportedCollection {
  /** The exported folder's (or Lichess study's) name; null for a whole-Study export or plain games. */
  name: string | null;
  chapters: ImportedChapter[];
}

/** Reads any PGN file: ours, a Lichess study export, or a plain list of games. */
export function parseCollection(text: string): ImportedCollection {
  const games = text.trim() ? parsePgn(text) : [];
  let studyName: string | null = null;
  const chapters: ImportedChapter[] = [];
  games.forEach((game, i) => {
    const h = game.headers;
    // A file of empty games (headers only, or junk) isn't worth importing.
    if (!game.moves.children.length && !h.get("FEN")) return;
    studyName ??= h.get(H_STUDY)?.trim() || null;
    const path = (h.get(H_FOLDER) ?? "")
      .split(SEP.trim())
      .map((s) => s.trim())
      .filter(Boolean);
    const name = chapterName(h, i);
    const orientation = h.get(H_ORIENTATION) === "black" ? "black" : "white";
    const startFen = h.get("FEN")?.trim() || START_FEN;
    const headers = new Map(h);
    for (const k of OURS) headers.delete(k);
    chapters.push({ path, name, orientation, startFen, pgn: makePgn({ headers, moves: game.moves }) });
  });
  // Whole-Study exports made before 19 Dec 2026 named themselves "Study";
  // they mean the root, not a folder.
  if (studyName === LEGACY_WHOLE_STUDY) studyName = null;
  return { name: studyName, chapters };
}

const LEGACY_WHOLE_STUDY = "Study";

function chapterName(h: Map<string, string>, i: number): string {
  const explicit = h.get(H_CHAPTER)?.trim();
  if (explicit) return explicit;
  const white = h.get("White");
  const black = h.get("Black");
  if (white && black && white !== "?" && black !== "?") return `${white} – ${black}`;
  // Lichess writes "Study name: Chapter name" into Event.
  const event = h.get("Event")?.trim();
  if (event && event !== "?") return event.includes(": ") ? event.slice(event.indexOf(": ") + 2) : event;
  return `Chapter ${i + 1}`;
}

/** A file name for an export: letters, digits and dashes. */
export function exportFileName(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "study";
  const d = new Date();
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return `${slug}-${day}.pgn`;
}
