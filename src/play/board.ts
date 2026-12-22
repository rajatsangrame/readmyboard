// The on-screen board for live games: how you send your move.
//
// Unlike the study board, only your own pieces move: on your turn, or as a
// premove on your opponent's (played the moment their move arrives, as on
// Lichess). It mirrors a real game, it isn't for exploring.

import { Chessground } from "chessground";
import type { Api } from "chessground/api";
import type { Key } from "chessground/types";
import { Chess } from "chess.js";
import type { Color } from "./lichessApi";

export interface BoardPosition {
  fen: string;
  turn: Color;
  orientation: Color;
  lastMove: [Key, Key] | null;
  inCheck: boolean;
  /** Which side may move pieces now, or null to lock the board. */
  movable: Color | null;
  /** Your side while the game is on: its pieces can be premoved on the other side's turn. */
  premove: Color | null;
  /**
   * Showing an earlier position (looking back through the moves): nothing
   * moves, and a premove already set waits, untouched, for the live position.
   */
  browsing?: boolean;
}

export class PlayBoard {
  private cg: Api;
  private resize: ResizeObserver;

  constructor(
    el: HTMLElement,
    onMove: (from: Key, to: Key) => void,
  ) {
    this.cg = Chessground(el, {
      coordinates: true,
      movable: { free: false, showDests: true },
      premovable: { enabled: true, showDests: true },
      draggable: { showGhost: true },
      animation: { enabled: true, duration: 200 },
      events: { move: (from, to) => onMove(from, to) },
    });
    // The board page resizes the square with the window.
    this.resize = new ResizeObserver(() => this.cg.redrawAll());
    this.resize.observe(el);
  }

  set(p: BoardPosition): void {
    const dests = new Map<Key, Key[]>();
    if (p.movable && !p.browsing) {
      for (const m of new Chess(p.fen).moves({ verbose: true })) {
        const a = dests.get(m.from as Key) ?? [];
        a.push(m.to as Key);
        dests.set(m.from as Key, a);
      }
    }
    this.cg.set({
      fen: p.fen,
      orientation: p.orientation,
      turnColor: p.turn,
      lastMove: p.lastMove ?? undefined,
      check: p.inCheck ? p.turn : false,
      // Your colour on your opponent's turn too: chessground takes a move
      // then as a premove (shown, not played).
      movable: { color: p.browsing ? undefined : (p.movable ?? p.premove ?? undefined), dests, free: false },
    });
    if (p.browsing) return;
    // The game is over or locked: a premove waiting has nothing to wait for.
    if (!p.premove) this.cg.cancelPremove();
    // Your turn: a premove waiting is played now (dropped if it's no longer legal).
    else if (p.movable && p.turn === p.movable) this.cg.playPremove();
  }

  destroy(): void {
    this.resize.disconnect();
    this.cg.destroy();
  }
}
