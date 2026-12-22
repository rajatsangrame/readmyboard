// The move tree behind a study chapter.
//
// PGN is the stored form — not a flattened move list — because that is the only
// representation that survives a round trip with variations and comments
// intact. chessops' parser gives a real tree (`Node.children` is the list of
// alternatives at that point) and `makePgn` writes it back out, which is the
// same pair Lichess uses, so a chapter exported from here opens there and
// vice versa.
//
// chess.js stays responsible for legality and FENs, as it is everywhere else in
// this codebase; chessops is used only for the tree and the PGN text.

import { Chess } from "chess.js";
import {
  ChildNode,
  Node,
  type Game,
  type PgnNodeData,
  makePgn,
  parsePgn,
  defaultHeaders,
} from "chessops/pgn";

/**
 * Where you are in the tree: the child index to take at each level.
 * `[]` is the starting position, `[0]` the first mainline move, `[0, 1]` the
 * second alternative after it.
 */
export type Path = number[];

export const pathEq = (a: Path, b: Path): boolean =>
  a.length === b.length && a.every((n, i) => n === b[i]);

export const isPrefix = (prefix: Path, of: Path): boolean =>
  prefix.length <= of.length && prefix.every((n, i) => n === of[i]);

export interface Chapter {
  headers: Map<string, string>;
  root: Node<PgnNodeData>;
  /** Position the chapter starts from; the standard opening unless set. */
  startFen: string;
}

export const START_FEN =
  "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/** Reads a PGN into a chapter. Throws nothing: bad input yields an empty one. */
export function parseChapter(pgn: string): Chapter {
  const games = pgn.trim() ? parsePgn(pgn) : [];
  const game = games[0];
  if (!game) return emptyChapter();
  return {
    headers: game.headers,
    root: game.moves,
    startFen: game.headers.get("FEN")?.trim() || START_FEN,
  };
}

export function emptyChapter(startFen = START_FEN): Chapter {
  const headers = defaultHeaders();
  if (startFen !== START_FEN) {
    headers.set("FEN", startFen);
    headers.set("SetUp", "1");
  }
  return { headers, root: new Node<PgnNodeData>(), startFen };
}

/** Serializes back to PGN, comments and variations included. */
export function chapterToPgn(chapter: Chapter): string {
  const game: Game<PgnNodeData> = {
    headers: chapter.headers,
    moves: chapter.root,
  };
  return makePgn(game);
}

/** The node at `path`, or undefined if the path has gone stale. */
export function nodeAt(
  chapter: Chapter,
  path: Path,
): Node<PgnNodeData> | undefined {
  let node: Node<PgnNodeData> = chapter.root;
  for (const i of path) {
    const next = node.children[i];
    if (!next) return undefined;
    node = next;
  }
  return node;
}

/** SAN moves from the start down to `path`. */
export function sansTo(chapter: Chapter, path: Path): string[] {
  const out: string[] = [];
  let node: Node<PgnNodeData> = chapter.root;
  for (const i of path) {
    const next = node.children[i];
    if (!next) break;
    out.push(next.data.san);
    node = next;
  }
  return out;
}

/** A chess.js position wound forward to `path`. */
export function positionAt(chapter: Chapter, path: Path): Chess {
  const chess = new Chess(chapter.startFen);
  for (const san of sansTo(chapter, path)) {
    try {
      chess.move(san);
    } catch {
      break;
    }
  }
  return chess;
}

export const fenAt = (chapter: Chapter, path: Path): string =>
  positionAt(chapter, path).fen();

/** From/to squares of the move that reached `path`, if there is one. */
export function lastMoveAt(
  chapter: Chapter,
  path: Path,
): [string, string] | undefined {
  const last = positionAt(chapter, path).history({ verbose: true }).at(-1);
  return last ? [last.from, last.to] : undefined;
}

export interface AddResult {
  path: Path;
  /** False when the move was already there and we simply walked into it. */
  created: boolean;
  /** True when it joined existing alternatives rather than starting the line. */
  isVariation: boolean;
}

/**
 * Plays `san` at `path`.
 *
 * Replaying a move that is already there just moves you into it — which is what
 * makes stepping back and repeating a line feel right, instead of silently
 * piling up duplicate branches. A different move becomes a new variation.
 */
export function addMove(
  chapter: Chapter,
  path: Path,
  san: string,
): AddResult | null {
  const parent = nodeAt(chapter, path);
  if (!parent) return null;

  const existing = parent.children.findIndex((c) => c.data.san === san);
  if (existing >= 0) {
    return { path: [...path, existing], created: false, isVariation: existing > 0 };
  }

  parent.children.push(new ChildNode<PgnNodeData>({ san }));
  const i = parent.children.length - 1;
  return { path: [...path, i], created: true, isVariation: i > 0 };
}

/** Replaces the comment on the move at `path`. Empty text clears it. */
export function setComment(
  chapter: Chapter,
  path: Path,
  text: string,
): boolean {
  const node = nodeAt(chapter, path);
  if (!node || !(node instanceof ChildNode)) return false;
  const trimmed = text.trim();
  if (trimmed) node.data.comments = [trimmed];
  else delete node.data.comments;
  return true;
}

export function getComment(chapter: Chapter, path: Path): string {
  const node = nodeAt(chapter, path);
  if (!node || !(node instanceof ChildNode)) return "";
  return (node.data.comments ?? []).join(" ");
}

/** Removes the move at `path` and everything after it. */
export function deleteAt(chapter: Chapter, path: Path): boolean {
  if (path.length === 0) return false;
  const parent = nodeAt(chapter, path.slice(0, -1));
  if (!parent) return false;
  const i = path[path.length - 1];
  if (!parent.children[i]) return false;
  parent.children.splice(i, 1);
  return true;
}

/**
 * Makes the variation at `path` the main line at its branch point.
 *
 * Only the one step is reordered — promoting a deep move shouldn't rewrite the
 * lines above it.
 */
export function promoteAt(chapter: Chapter, path: Path): Path | null {
  if (path.length === 0) return null;
  const parent = nodeAt(chapter, path.slice(0, -1));
  if (!parent) return null;
  const i = path[path.length - 1];
  if (i <= 0 || !parent.children[i]) return null;
  const [child] = parent.children.splice(i, 1);
  parent.children.unshift(child);
  return [...path.slice(0, -1), 0];
}

/** A chapter containing only the line down to `path`, for branching off. */
export function sliceToPath(chapter: Chapter, path: Path): Chapter {
  const out = emptyChapter(chapter.startFen);
  for (const [key, value] of chapter.headers) out.headers.set(key, value);

  let src: Node<PgnNodeData> = chapter.root;
  let dst: Node<PgnNodeData> = out.root;
  for (const i of path) {
    const next = src.children[i];
    if (!next) break;
    const copy = new ChildNode<PgnNodeData>({ ...next.data });
    dst.children.push(copy);
    dst = copy;
    src = next;
  }
  return out;
}

/** Builds a chapter from a plain SAN list — how a saved game line arrives. */
export function chapterFromSans(
  sans: string[],
  opts: { startFen?: string; headers?: Record<string, string> } = {},
): Chapter {
  const chapter = emptyChapter(opts.startFen ?? START_FEN);
  for (const [k, v] of Object.entries(opts.headers ?? {})) {
    chapter.headers.set(k, v);
  }
  let node: Node<PgnNodeData> = chapter.root;
  for (const san of sans) {
    const child = new ChildNode<PgnNodeData>({ san });
    node.children.push(child);
    node = child;
  }
  return chapter;
}

export interface RenderRow {
  path: Path;
  san: string;
  /** Full-move number this belongs to. */
  moveNumber: number;
  white: boolean;
  comment: string;
  /** Nesting depth: 0 is the main line, 1+ are variations. */
  depth: number;
  /** First move of a variation, so the UI can open a bracket. */
  startsVariation: boolean;
  /** How many variations end with this move, so the UI can close as many brackets. */
  closes: number;
}

/**
 * Flattens the tree for display in PGN order: a move, then the variations
 * that replace it (each in full), then the line goes on.
 */
export function renderRows(chapter: Chapter): RenderRow[] {
  const rows: RenderRow[] = [];
  const startPly = plyOf(chapter.startFen);

  const row = (child: ChildNode<PgnNodeData>, path: Path, depth: number, startsVariation: boolean) => {
    const ply = startPly + path.length - 1;
    rows.push({
      path,
      san: child.data.san,
      moveNumber: Math.floor(ply / 2) + 1,
      white: ply % 2 === 0,
      comment: (child.data.comments ?? []).join(" "),
      depth,
      startsVariation,
      closes: 0,
    });
  };
  const walk = (node: Node<PgnNodeData>, path: Path, depth: number) => {
    const [main, ...others] = node.children;
    if (!main) return;
    row(main, [...path, 0], depth, false);
    others.forEach((child, j) => {
      const p = [...path, j + 1];
      row(child, p, depth + 1, true);
      walk(child, p, depth + 1);
      rows[rows.length - 1].closes++;
    });
    walk(main, [...path, 0], depth);
  };
  walk(chapter.root, [], 0);
  return rows;
}

/** Half-move index a FEN sits at, so numbering continues from a set-up position. */
function plyOf(fen: string): number {
  const parts = fen.split(" ");
  const moveNo = Number(parts[5]) || 1;
  return (moveNo - 1) * 2 + (parts[1] === "b" ? 1 : 0);
}

/** The last path on the main line — where "go to end" lands. */
export function mainlineEnd(chapter: Chapter): Path {
  const path: Path = [];
  let node: Node<PgnNodeData> = chapter.root;
  while (node.children.length) {
    path.push(0);
    node = node.children[0];
  }
  return path;
}
