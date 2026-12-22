// The editable study board: chessground you can play moves on, plus the
// evaluation bar beside it.
//
// The read-only lichess-pgn-viewer used elsewhere can't take input, so this
// drives chessground directly — the same way guessTrainer.ts does.

import { Chessground } from "chessground";
import type { Api } from "chessground/api";
import type { Key } from "chessground/types";
import type { DrawBrushes } from "chessground/draw";
import { Chess } from "chess.js";
import { formatEval, type EvalView } from "./eval";

/**
 * Extra chessground brush for the last-move arrow — amber, so it doesn't read
 * as an arrow you drew. Chessground deep-merges brushes, so the defaults stay;
 * the cast is only because its type wants the full set.
 */
export const LAST_MOVE_BRUSHES = {
  last: { key: "lm", color: "#e69f00", opacity: 0.85, lineWidth: 10 },
} as unknown as DrawBrushes;

export interface StudyBoardOptions {
  orientation: "white" | "black";
  /** Called with the SAN of a move played on the board. */
  onMove: (san: string) => void;
  /** Show positions only: no piece can be moved. */
  readOnly?: boolean;
  /**
   * Board-page layout (src/ui/boardPage.ts): the root is the square board
   * slot, and the evaluation bar and engine line go into these hosts instead
   * of around the board.
   */
  parts?: { bar: HTMLElement; pv: HTMLElement };
}

export class StudyBoard {
  private cg: Api;
  private chess = new Chess();
  private barEl: HTMLElement;
  private fillEl: HTMLElement;
  private scoreEl: HTMLElement;
  private pvEl: HTMLElement;
  private orientation: "white" | "black";
  private resize?: ResizeObserver;

  constructor(root: HTMLElement, private opts: StudyBoardOptions) {
    this.orientation = opts.orientation;
    const bar = `<div class="sb__bar" title="Engine evaluation"><div class="sb__fill"></div></div>`;
    const pv = `<div class="sb__pv">
        <span class="sb__score">…</span>
        <span class="sb__pv-body"></span>
      </div>`;
    let boardEl: HTMLElement;
    if (opts.parts) {
      opts.parts.bar.innerHTML = bar;
      opts.parts.pv.innerHTML = pv;
      root.innerHTML = `<div class="bp__cg"></div>`;
      boardEl = root.firstElementChild as HTMLElement;
    } else {
      root.innerHTML = `
        <div class="sb">
          ${bar}
          <div class="sb__board-wrap"><div class="board"></div></div>
        </div>
        ${pv}`;
      boardEl = root.querySelector<HTMLElement>(".sb__board-wrap .board")!;
    }
    const barHost = opts.parts?.bar ?? root;
    const pvHost = opts.parts?.pv ?? root;
    this.barEl = barHost.querySelector<HTMLElement>(".sb__bar")!;
    this.fillEl = barHost.querySelector<HTMLElement>(".sb__fill")!;
    this.scoreEl = pvHost.querySelector<HTMLElement>(".sb__score")!;
    this.pvEl = pvHost.querySelector<HTMLElement>(".sb__pv-body")!;

    this.cg = Chessground(boardEl, {
      orientation: this.orientation,
      coordinates: true,
      viewOnly: opts.readOnly ?? false,
      movable: { free: false, showDests: true },
      drawable: {
        enabled: true,
        visible: true,
        defaultSnapToValidMove: true,
        brushes: LAST_MOVE_BRUSHES,
      },
      events: {
        move: (from, to) => this.onBoardMove(from, to),
      },
    });
    // The board page resizes the square with the window: keep chessground's
    // measurements in step.
    if (opts.parts) {
      this.resize = new ResizeObserver(() => this.cg.redrawAll());
      this.resize.observe(boardEl);
    }
  }

  /** Legal destinations in the current position, as chessground wants them. */
  private dests(): Map<Key, Key[]> {
    const d = new Map<Key, Key[]>();
    for (const mv of this.chess.moves({ verbose: true })) {
      const a = d.get(mv.from as Key) ?? [];
      a.push(mv.to as Key);
      d.set(mv.from as Key, a);
    }
    return d;
  }

  private onBoardMove(from: Key, to: Key): void {
    // chessground has already animated the piece; replay it on the rules board
    // to get the SAN, then let the owner decide what to do with it.
    const probe = new Chess(this.chess.fen());
    let san: string | null = null;
    try {
      // Always promote to a queen: an under-promotion picker is more UI than
      // this view needs, and the move can still be typed into the PGN.
      san = probe.move({ from, to, promotion: "q" }).san;
    } catch {
      san = null;
    }
    if (!san) {
      // Illegal (shouldn't happen — dests are set) — snap back.
      this.setPosition(this.chess.fen(), undefined);
      return;
    }
    this.opts.onMove(san);
  }

  /** Shows `fen`, highlighting `lastMove` if given. */
  setPosition(fen: string, lastMove?: [Key, Key]): void {
    this.chess = new Chess(fen);
    const turn = this.chess.turn() === "w" ? "white" : "black";
    this.cg.set({
      fen,
      turnColor: turn,
      lastMove,
      // Either side can be moved: a study is for exploring both.
      movable: this.opts.readOnly
        ? { color: undefined, dests: new Map(), free: false }
        : { color: "both", dests: this.dests(), free: false },
    });
    this.cg.setAutoShapes(
      lastMove ? [{ orig: lastMove[0], dest: lastMove[1], brush: "last" }] : [],
    );
  }

  /** Locks or unlocks the board in place: no rebuild, the position stays. */
  setReadOnly(readOnly: boolean): void {
    if (!!this.opts.readOnly === readOnly) return;
    this.opts.readOnly = readOnly;
    this.cg.set({
      viewOnly: readOnly,
      movable: readOnly ? { color: undefined, dests: new Map(), free: false } : { color: "both", dests: this.dests(), free: false },
    });
  }

  flip(): void {
    this.orientation = this.orientation === "white" ? "black" : "white";
    this.cg.set({ orientation: this.orientation });
  }

  getOrientation(): "white" | "black" {
    return this.orientation;
  }

  setOrientation(o: "white" | "black"): void {
    this.orientation = o;
    this.cg.set({ orientation: o });
  }

  /** Paints the evaluation bar and the engine's line. */
  showEval(view: EvalView | null): void {
    if (!view) {
      this.fillEl.style.height = "50%";
      this.scoreEl.textContent = "…";
      this.scoreEl.classList.remove("sb__score--black");
      this.pvEl.innerHTML = "";
      return;
    }
    this.fillEl.style.height = `${view.whitePct.toFixed(1)}%`;
    this.scoreEl.textContent = formatEval(view);
    this.scoreEl.classList.toggle("sb__score--black", view.whitePct < 50);
    this.pvEl.innerHTML = view.pvSan.length
      ? `<span class="sb__pv-d">depth ${view.depth}</span><span class="sb__pv-line">${view.pvSan.join(" ")}</span>`
      : "";
  }

  /**
   * Shows or hides the evaluation bar and the engine line. They keep their
   * space while hidden, so switching the engine doesn't move the board.
   */
  setEvalVisible(on: boolean): void {
    this.barEl.style.visibility = on ? "" : "hidden";
    const row = this.pvEl.parentElement;
    if (row) row.style.visibility = on ? "" : "hidden";
  }

  destroy(): void {
    this.resize?.disconnect();
    this.cg.destroy();
  }
}
