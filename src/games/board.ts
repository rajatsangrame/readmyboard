// Rendering a position (or a whole game) with the same viewer the book study
// uses, so a position from one of your games looks like a position from Hellsten.

import LichessPgnViewer from "lichess-pgn-viewer";
import { pgnForPosition } from "./ui";
import { playMoveSound } from "../sound";

export interface BoardOptions {
  /** Full game PGN, or omit and pass `fen`. */
  pgn?: string;
  fen?: string;
  /** Shown as the mainline when rendering a single position. */
  san?: string;
  orientation: "white" | "black";
  /** Jump straight to this half-move index when showing a game. */
  initialPly?: number;
}

/** Replaces `el`'s contents with a board. Returns the viewer for stepping. */
export function mountBoard(el: HTMLElement, opts: BoardOptions) {
  el.innerHTML = '<div class="viewer"></div>';
  const target = el.firstElementChild as HTMLElement;

  const viewer = LichessPgnViewer(target, {
    pgn: opts.pgn ?? pgnForPosition(opts.fen!, opts.san),
    showPlayers: false,
    showClocks: false,
    showMoves: "right",
    // Despite the name this is the library's wheel binding: left on, the mouse
    // wheel steps through the game instead of scrolling the page, so pieces
    // move while you are just trying to scroll past the board. The book boards
    // have always had it off (see study.ts) — match them.
    scrollToMove: false,
    orientation: opts.orientation,
    chessground: {
      coordinates: true,
      drawable: {
        enabled: true,
        visible: true,
        defaultSnapToValidMove: true,
        eraseOnClick: false,
      },
    },
    menu: {
      getPgn: { enabled: true },
      analysisBoard: { enabled: true },
      practiceWithComputer: { enabled: true },
    },
  });
  target.addEventListener("contextmenu", (e) => e.preventDefault());

  // Same click/capture sounds the book's boards use, hooked the same way:
  // the viewer has no move callback, so we wrap its navigation method.
  const origToPath = viewer.toPath;
  let lastPath = viewer.path;
  viewer.toPath = (path, focus = true) => {
    const changed = path !== lastPath;
    origToPath(path, focus);
    if (!changed) return;
    lastPath = path;
    const data = viewer.curData();
    const san = data && "san" in data ? (data as { san?: string }).san : undefined;
    if (san) playMoveSound(san.includes("x"));
  };

  if (opts.initialPly !== undefined) goToPly(viewer, opts.initialPly);
  return viewer;
}

/**
 * Walks the mainline to a half-move index.
 *
 * The viewer addresses nodes by path, not by ply, so stepping forward is the
 * reliable way to land on a given move whatever the game's structure.
 */
export function goToPly(
  viewer: ReturnType<typeof LichessPgnViewer>,
  ply: number,
): void {
  viewer.goTo("first");
  // `ply` is a move's own index, so we step one past it: stepping `ply` times
  // lands on the position *before* that move, leaving the opponent's previous
  // move as the highlighted one.
  for (let i = 0; i <= ply; i++) viewer.goTo("next");
  viewer.redraw();
}
