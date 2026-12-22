// The one board-page layout (styles: .bp in src/foundations.css).
//
//   ┌──────────────────────────┐ ┌──────────────┐
//   │                          │ │ head         │  title, steps or tabs
//   │          board           │ ├──────────────┤
//   │  (square, as big as the  │ │ body         │  prompt, feedback, moves
//   │   space allows)          │ │ (scrolls)    │
//   │                          │ ├──────────────┤
//   │                          │ │ foot         │  action bar
//   └──────────────────────────┘ └──────────────┘
//
// On phones the board comes first at full width and the action bar sticks
// to the bottom of the screen. Every board screen (trainer, Analysis, Study,
// Games, Play) builds its page with this, then fills the slots.

export interface BoardPage {
  root: HTMLElement;
  /** Mount chessground (or the PGN viewer) here; it fills the square. */
  board: HTMLElement;
  panel: HTMLElement;
  head: HTMLElement;
  body: HTMLElement;
  foot: HTMLElement;
}

export interface BoardPageOptions {
  /** Accessible name for the panel, e.g. "Puzzle" or "Moves". */
  panelLabel: string;
  /** Extra class on the root, for screen-specific tweaks. */
  className?: string;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  return e;
}

export function createBoardPage(opts: BoardPageOptions): BoardPage {
  const root = el("div", "bp" + (opts.className ? ` ${opts.className}` : ""));
  const board = el("div", "bp__board");
  const panel = el("section", "bp__panel");
  panel.setAttribute("aria-label", opts.panelLabel);
  const head = el("header", "bp__head");
  const body = el("div", "bp__body");
  const foot = el("footer", "bp__foot");
  panel.append(head, body, foot);
  root.append(board, panel);
  return { root, board, panel, head, body, foot };
}
