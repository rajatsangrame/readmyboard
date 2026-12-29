// The Analysis board: a free board that searches your own games.
//
// Study is for lines you are keeping; this is for the question "have I been
// here before?". Play moves, and every game of yours that reached the same
// position is listed beside the board — clicking one loads that game onto the
// board at the move it transposed, so you can see how it actually went.
//
// Matching is by position, not by move order, so 1.e3 e5 2.e4 finds the games
// you opened 1.e4 with. That is the whole reason the position index exists
// (games/positions.ts) rather than a prefix match on the move list.

import { icon, paintIcons } from "../icons";
import { createBoardPage } from "../ui/boardPage";
import { repaint } from "../games/select";
import { actionMenu, confirmDialog, promptDialog } from "../games/dialog";
import { debounce, esc, fmtDate, fmtTimeControl } from "../games/ui";
import { listAccounts, listGames } from "../games/db";
import {
  ensureIndexed,
  gamesAtPosition,
  MAX_PLY,
  type PositionHit,
} from "../games/positions";
import type { Account, GameRec } from "../games/types";
import type { Key } from "chessground/types";
import { StudyBoard } from "../study/board";
import { LiveEval } from "../study/eval";
import { saveLineToStudy } from "../study/save";
import { lichessAnalysisUrl } from "./lichess";
import { mountEditor } from "./editor";
import { checkPosition, looksLikeFen } from "./fen";
import { playMoveSound } from "../sound";
import { checkBlunders, type Blunder, type CheckResult } from "./blunders";
import { sharedEngine } from "../games/engine";
import { moveLabel, SEVERITY_LABEL } from "../games/ui";
import {
  addMove,
  chapterFromSans,
  chapterToPgn,
  deleteAt,
  emptyChapter,
  fenAt,
  lastMoveAt,
  mainlineEnd,
  nodeAt,
  parseChapter,
  pathEq,
  promoteAt,
  renderRows,
  sansTo,
  type Chapter,
  type Path,
} from "../study/tree";

const PGN_KEY = "mcs.analysis.pgn";
const PATH_KEY = "mcs.analysis.path";
const ORI_KEY = "mcs.analysis.orientation";
const EVAL_KEY = "mcs.analysis.eval";
const ACC_KEY = "mcs.analysis.account";
const TAB_KEY = "mcs.analysis.tab";

/** Standard annotation symbols, after the move. */
const NAG: Record<string, string> = { inaccuracy: "?!", mistake: "?", blunder: "??" };

type Tab = "moves" | "games" | "review";

/** Set by Play's "Analyse": open on Review and analyse the game at once. */
const CHECK_KEY = "mcs.analysis.checkNow";

/** Set in a tab opened from Games or Study: that tab has a board of its own. */
const OWN_KEY = "mcs.analysis.ownBoard";
/** A line on its way to a new tab, which takes it as it opens. */
const HANDOFF_KEY = "mcs.analysis.handoff";
/** The address a new tab opens at to take that line. */
export const NEW_BOARD_URL = "/analysis?board=new";

/**
 * Where this tab keeps its board. Normally localStorage, the one Analysis board
 * you come back to; a tab opened from Games or Study keeps its line to itself, so the
 * line on that board is left alone.
 */
const boardStore = (): Storage => (sessionStorage.getItem(OWN_KEY) === "1" ? sessionStorage : localStorage);

/** Puts a line in `store`; with `review`, to open on Review and be analysed at once. */
function putGame(store: Storage, pgn: string, orientation: string, path: string | null, review: boolean): void {
  store.setItem(PGN_KEY, pgn);
  if (path === null) store.removeItem(PATH_KEY);
  else store.setItem(PATH_KEY, path);
  store.setItem(ORI_KEY, orientation);
  store.setItem(TAB_KEY, review ? "review" : "moves");
  if (review) store.setItem(CHECK_KEY, "1");
  else store.removeItem(CHECK_KEY);
}

/**
 * Puts a finished game on the Analysis board, seen from `orientation`, to be
 * analysed as soon as the page opens. Navigate to /analysis after.
 */
export function openInAnalysis(pgn: string, orientation: "white" | "black"): void {
  try {
    putGame(boardStore(), pgn, orientation, null, true);
  } catch {
    /* private mode */
  }
}

/**
 * Leaves a line for a new tab, opened at NEW_BOARD_URL right after: there it
 * gets a board of its own, at `path`. `review`: analyse it as a finished game.
 */
export function handToNewTab(pgn: string, orientation: "white" | "black", path: Path, review: boolean): void {
  try {
    localStorage.setItem(HANDOFF_KEY, JSON.stringify({ pgn, orientation, path, review }));
  } catch {
    /* private mode */
  }
}

/** In that new tab: take the line, and give the tab its own board. */
function takeHandoff(): void {
  if (new URLSearchParams(location.search).get("board") !== "new") return;
  try {
    const raw = localStorage.getItem(HANDOFF_KEY);
    if (raw) {
      localStorage.removeItem(HANDOFF_KEY);
      const h = JSON.parse(raw) as { pgn: string; orientation: string; path: Path; review: boolean };
      sessionStorage.setItem(OWN_KEY, "1");
      putGame(sessionStorage, h.pgn, h.orientation, JSON.stringify(h.path), h.review);
    }
  } catch {
    /* private mode */
  }
  history.replaceState(history.state, "", "/analysis");
}

/** One of your games as a chapter: its moves, and who played whom. */
export function chapterOfGame(game: GameRec): Chapter {
  return chapterFromSans(game.moves, {
    headers: {
      White: game.white,
      Black: game.black,
      Result:
        game.result === "draw"
          ? "1/2-1/2"
          : (game.result === "win") === (game.myColor === "w")
            ? "1-0"
            : "0-1",
      Date: new Date(game.endTime).toISOString().slice(0, 10).replace(/-/g, "."),
      Site: game.url,
      ECO: game.eco ?? "",
      Opening: game.openingName,
    },
  });
}

/** How many hits to draw. Beyond this the list stops being a list. */
const MAX_ROWS = 60;

interface Filters {
  accountId: string;
  result: "" | "win" | "loss" | "draw";
  timeClass: string;
  q: string;
}

export function mountAnalysisArea(root: HTMLElement): () => void {
  takeHandoff();
  const store = boardStore();
  let accounts: Account[] = [];
  /** Every account's games, by id — the hit list needs them to render. */
  let gamesById = new Map<string, GameRec>();
  let allGames: GameRec[] = [];

  let chapter: Chapter = loadChapter();
  let path: Path = loadPath(chapter);
  let board: StudyBoard | null = null;
  let evalOn = localStorage.getItem(EVAL_KEY) !== "0";
  let orientation: "white" | "black" =
    store.getItem(ORI_KEY) === "black" ? "black" : "white";
  const live = new LiveEval();

  /** The game currently loaded onto the board, if any. */
  let loaded: GameRec | null = null;
  let hits: PositionHit[] = [];
  let indexing = "";
  let ready = false;
  let disposed = false;
  /** Set while the board editor is open; tears it down. */
  let closeEditor: (() => void) | null = null;
  /** The panel's tab: the move list, or the games that reached this position. */
  const savedTab = store.getItem(TAB_KEY);
  let tab: Tab = savedTab === "games" || savedTab === "review" ? savedTab : "moves";
  const checkNow = store.getItem(CHECK_KEY) === "1";
  store.removeItem(CHECK_KEY);
  /** The blunder check of the main line: kept in memory only, never saved. */
  let check:
    | { kind: "idle" }
    | { kind: "running"; text: string; abort: AbortController }
    | { kind: "done"; line: string; result: CheckResult }
    | { kind: "error"; text: string } = { kind: "idle" };

  const filters: Filters = {
    accountId: localStorage.getItem(ACC_KEY) ?? "",
    result: "",
    timeClass: "",
    q: "",
  };

  root.innerHTML = `
    <div class="an">
      <header class="tp-head tp-head--actions" id="an-head"></header>
      <div class="an-work" id="an-work"></div>
      <div class="toast" id="an-toast" hidden></div>
    </div>`;

  const headEl = root.querySelector<HTMLElement>("#an-head")!;
  const workEl = root.querySelector<HTMLElement>("#an-work")!;
  const toastEl = root.querySelector<HTMLElement>("#an-toast")!;

  let toastTimer: number | undefined;
  const toast = (msg: string) => {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toastEl.hidden = true), 3000) as unknown as number;
  };

  // ── Persistence ───────────────────────────────────────────────────────

  function loadChapter(): Chapter {
    const pgn = store.getItem(PGN_KEY);
    return pgn ? parseChapter(pgn) : emptyChapter();
  }

  function loadPath(c: Chapter): Path {
    try {
      const raw = JSON.parse(store.getItem(PATH_KEY) ?? "[]") as Path;
      // A stored path can outlive the line it pointed into; fall back to the end.
      return Array.isArray(raw) && nodeAt(c, raw) ? raw : mainlineEnd(c);
    } catch {
      return mainlineEnd(c);
    }
  }

  function persist() {
    try {
      store.setItem(PGN_KEY, chapterToPgn(chapter));
      store.setItem(PATH_KEY, JSON.stringify(path));
      store.setItem(ORI_KEY, orientation);
    } catch {
      /* private mode */
    }
  }

  // ── Header: the page's actions ────────────────────────────────────────

  /** Which the editor was opened for: names it in the breadcrumb. */
  let editorMode: "new" | "edit" = "edit";
  /** Whether the header shows Edit position; redrawn when that changes. */
  let headEditable = false;
  /** The board shows something other than the opening position. */
  const canEdit = () => fenAt(chapter, path) !== emptyChapter().startFen;

  function renderHead() {
    if (closeEditor) {
      headEl.innerHTML = `
        <nav class="tp-crumb" aria-label="Breadcrumb">
          <span>Analysis</span><span aria-hidden="true">/</span>
          <span class="tp-crumb__here" aria-current="page">${editorMode === "new" ? "New position" : "Edit position"}</span>
        </nav>`;
      return;
    }
    // Edit is offered once there's a position of your own to change (set up,
    // loaded, or moves played); New always starts from the opening position.
    headEditable = canEdit();
    headEl.innerHTML = `
      <nav class="tp-crumb" aria-label="Breadcrumb">
        <span class="tp-crumb__here" aria-current="page">Analysis</span>
      </nav>
      <div class="tp-topics">
        ${headEditable ? `<button class="ui-btn ui-btn--ghost" type="button" id="an-edit" title="Change the position on the board: move, add or remove pieces">${icon("square-pen")}<span>Edit position</span></button>` : ""}
        <button class="ui-btn ui-btn--ghost" type="button" id="an-new" title="Set up a new position by hand, from the opening position">${icon("plus")}<span>New position</span></button>
        <button class="ui-btn ui-btn--ghost" type="button" id="an-paste" title="Load a FEN or a PGN onto the board">${icon("import")}<span>Load</span></button>
        <button class="ui-btn ui-btn--ghost" type="button" id="an-save" title="Save this line to Study">${icon("graduation-cap")}<span>Save to Study</span></button>
      </div>`;
    headEl.querySelector<HTMLButtonElement>("#an-edit")?.addEventListener("click", () => openEditor("edit"));
    headEl.querySelector<HTMLButtonElement>("#an-new")!.onclick = () => openEditor("new");
    headEl.querySelector<HTMLButtonElement>("#an-paste")!.onclick = () => void pastePgn();
    headEl.querySelector<HTMLButtonElement>("#an-save")!.onclick = () => void saveToStudy();
    paintIcons();
  }

  async function moreMenu() {
    const key = await actionMenu({
      title: "Analysis",
      iconName: "ellipsis-vertical",
      actions: [
        { key: "fen", label: "Copy FEN", iconName: "copy" },
        { key: "pgn", label: "Copy PGN", iconName: "copy" },
        { key: "download", label: "Download PGN", iconName: "download" },
        { key: "lichess", label: "Analyse on Lichess", iconName: "external-link" },
        { key: "clear", label: "Clear all moves", iconName: "eraser", danger: true },
      ],
    });
    if (key === "fen") {
      await navigator.clipboard.writeText(fenAt(chapter, path));
      toast("FEN copied.");
    } else if (key === "pgn") {
      await navigator.clipboard.writeText(chapterToPgn(chapter));
      toast("PGN copied.");
    } else if (key === "download") {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([chapterToPgn(chapter)], { type: "application/x-chess-pgn" }));
      a.download = "analysis.pgn";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } else if (key === "lichess") {
      window.open(lichessAnalysisUrl(chapter, path, orientation), "_blank", "noopener");
    } else if (key === "clear") void reset();
  }

  // ── Layout: board page with an engine bar; panel tabs Moves / Your games

  function renderWork() {
    const page = createBoardPage({ panelLabel: "Analysis", className: "bp--eval" });
    const bar = document.createElement("div");
    bar.className = "bp__bar";
    page.root.prepend(bar);
    workEl.replaceChildren(page.root);

    page.head.innerHTML = `
      <div class="an-headrow">
        <div class="ui-steps" role="tablist" aria-label="Panel">
          <button class="ui-step" type="button" role="tab" id="an-tab-moves" aria-controls="an-pane-moves">Moves</button>
          <button class="ui-step" type="button" role="tab" id="an-tab-games" aria-controls="an-pane-games">Your games<span class="an-tabn" id="an-tabn"></span></button>
          <button class="ui-step" type="button" role="tab" id="an-tab-review" aria-controls="an-pane-review">Review<span class="an-tabn" id="an-tabn-review"></span></button>
        </div>
        <button class="ui-btn ui-btn--ghost an-engine" type="button" id="an-eval" aria-pressed="${evalOn}" title="Engine on or off">${icon("gauge")}<span>Engine</span></button>
      </div>
      <div class="an-pv" id="an-pv"></div>`;
    page.body.innerHTML = `
      <div class="an-pane" id="an-pane-moves" role="tabpanel" aria-labelledby="an-tab-moves">
        <div class="an-loaded" id="an-loaded" hidden></div>
        <div class="st-moves an-moves" id="an-moves"></div>
      </div>
      <div class="an-pane" id="an-pane-games" role="tabpanel" aria-labelledby="an-tab-games">
        <div class="an-find" id="an-find"></div>
      </div>
      <div class="an-pane an-review" id="an-pane-review" role="tabpanel" aria-labelledby="an-tab-review"></div>`;
    page.foot.innerHTML = `
      <button class="ui-btn ui-btn--icon" type="button" id="an-first" title="First move (Home)" aria-label="First move">${icon("chevrons-left")}</button>
      <button class="ui-btn ui-btn--icon" type="button" id="an-prev" title="Previous move (←)" aria-label="Previous move">${icon("chevron-left")}</button>
      <button class="ui-btn ui-btn--icon" type="button" id="an-next" title="Next move (→)" aria-label="Next move">${icon("chevron-right")}</button>
      <button class="ui-btn ui-btn--icon" type="button" id="an-last" title="Last move (End)" aria-label="Last move">${icon("chevrons-right")}</button>
      <span class="bp__spacer"></span>
      <button class="ui-btn ui-btn--ghost" type="button" id="an-flip" title="Flip board (F)">${icon("refresh-ccw")}<span>Flip</span><kbd>F</kbd></button>
      <button class="ui-btn ui-btn--ghost ui-btn--icon" type="button" id="an-more" title="Board actions" aria-label="Board actions">${icon("ellipsis-vertical")}</button>`;

    board = new StudyBoard(page.board, {
      orientation,
      onMove: (san) => playMove(san),
      parts: { bar, pv: page.head.querySelector<HTMLElement>("#an-pv")! },
    });
    board.setEvalVisible(evalOn);

    const evalBtn = page.head.querySelector<HTMLButtonElement>("#an-eval")!;
    evalBtn.onclick = () => {
      evalOn = !evalOn;
      evalBtn.setAttribute("aria-pressed", String(evalOn));
      localStorage.setItem(EVAL_KEY, evalOn ? "1" : "0");
      board?.setEvalVisible(evalOn);
      if (evalOn) runEval();
      else live.stop();
    };
    page.head.querySelector<HTMLButtonElement>("#an-tab-moves")!.onclick = () => setTab("moves");
    page.head.querySelector<HTMLButtonElement>("#an-tab-games")!.onclick = () => setTab("games");
    page.head.querySelector<HTMLButtonElement>("#an-tab-review")!.onclick = () => setTab("review");
    page.foot.querySelector<HTMLButtonElement>("#an-flip")!.onclick = () => flip();
    page.foot.querySelector<HTMLButtonElement>("#an-more")!.onclick = () => void moreMenu();

    const nav = (id: string, fn: () => void) => {
      page.foot.querySelector<HTMLButtonElement>(id)!.onclick = () => {
        fn();
        afterNav();
      };
    };
    nav("#an-first", goFirst);
    nav("#an-prev", goPrev);
    nav("#an-next", goNext);
    nav("#an-last", goLast);

    setTab(tab);
    renderMoves();
    renderLoaded();
    renderFind();
    renderReview();
    syncBoard();
    paintIcons();
  }

  function setTab(t: Tab) {
    tab = t;
    try {
      store.setItem(TAB_KEY, t);
    } catch {
      /* private mode */
    }
    for (const k of ["moves", "games", "review"] as const) {
      const on = k === t;
      const tabEl = workEl.querySelector<HTMLElement>(`#an-tab-${k}`);
      const pane = workEl.querySelector<HTMLElement>(`#an-pane-${k}`);
      tabEl?.setAttribute("aria-selected", String(on));
      tabEl?.setAttribute("tabindex", on ? "0" : "-1");
      if (pane) pane.hidden = !on;
    }
  }

  // ── Navigation ────────────────────────────────────────────────────────

  const childCount = (p: Path): number => nodeAt(chapter, p)?.children.length ?? 0;
  const goFirst = () => (path = []);
  const goPrev = () => (path = path.slice(0, -1));
  const goNext = () => {
    if (childCount(path) > 0) path = [...path, 0];
  };
  const goLast = () => (path = mainlineEnd(chapter));

  const goSibling = (delta: number) => {
    if (path.length === 0) return;
    const siblings = childCount(path.slice(0, -1));
    if (siblings < 2) return;
    const i = path[path.length - 1];
    path = [...path.slice(0, -1), (i + delta + siblings) % siblings];
  };

  function flip() {
    orientation = orientation === "white" ? "black" : "white";
    board?.setOrientation(orientation);
    persist();
  }

  /** Everything a position change touches. */
  function afterNav() {
    persist();
    if (!closeEditor && canEdit() !== headEditable) renderHead();
    syncBoard();
    renderMoves();
    renderReview();
    void refreshHits();
  }

  // Sound on every move change — dragged, arrowed or clicked — like the study
  // board. Keyed on the tree as well as the path so swapping a whole game onto
  // the board lands silently instead of firing for wherever it opens.
  let soundKey: { chapter: Chapter; path: Path } | null = null;

  function syncBoard() {
    if (!board) return;
    const prev = soundKey;
    soundKey = { chapter, path };
    if (prev && prev.chapter === chapter && !pathEq(prev.path, path)) {
      // Stepping back to the start has no move of its own, so sound the move
      // that was just taken off the board instead of going quiet.
      const san =
        sansTo(chapter, path).at(-1) ?? sansTo(chapter, prev.path).at(-1);
      if (san) playMoveSound(san.includes("x"));
    }
    const fen = fenAt(chapter, path);
    board.setPosition(fen, lastMoveAt(chapter, path) as [Key, Key] | undefined);
    if (evalOn) runEval();
  }

  function runEval() {
    const fen = fenAt(chapter, path);
    void live.analyse(fen, (view) => {
      if (!disposed && live.isCurrent(fen)) board?.showEval(view);
    });
  }

  function playMove(san: string) {
    const result = addMove(chapter, path, san);
    if (!result) return;
    path = result.path;
    afterNav();
  }

  const onKey = (e: KeyboardEvent) => {
    if (disposed || closeEditor) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target as HTMLElement | null;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      target?.isContentEditable
    )
      return;
    if (document.querySelector("dialog[open]")) return;

    switch (e.key) {
      case "ArrowLeft":
        goPrev();
        break;
      case "ArrowRight":
        goNext();
        break;
      case "ArrowUp":
        goSibling(-1);
        break;
      case "ArrowDown":
        goSibling(1);
        break;
      case "Home":
        goFirst();
        break;
      case "End":
        goLast();
        break;
      case "f":
      case "F":
        flip();
        return;
      default:
        return;
    }
    e.preventDefault();
    afterNav();
  };
  window.addEventListener("keydown", onKey);

  // ── Move list ─────────────────────────────────────────────────────────

  function renderMoves() {
    const el = workEl.querySelector<HTMLElement>("#an-moves");
    if (!el) return;
    const rows = renderRows(chapter);
    if (rows.length === 0) {
      el.innerHTML = `<p class="st-moves__empty">Play a move on the board to begin.</p>`;
      return;
    }
    const found = freshCheck();
    const bySide = new Map(found?.map((b) => [b.ply, b]) ?? []);
    /** A main-line move's mark, and the engine's choice there once you are on it. */
    const marks = (r: (typeof rows)[number], on: boolean) => {
      const b = r.depth === 0 ? bySide.get(r.path.length - 1) : undefined;
      if (!b) return { nag: "", best: "", title: "" };
      return {
        nag: `<span class="gm-nag gm-nag--${b.severity}">${NAG[b.severity]}</span>`,
        best: on && b.bestSan ? `<span class="an-best">${esc(b.bestSan)}</span>` : "",
        title: ` title="${SEVERITY_LABEL[b.severity]}${b.bestSan ? `. Best was ${esc(b.bestSan)}` : ""}"`,
      };
    };
    // A table like chess.com's (and the Games page): one row per move
    // number, the number, White's move, Black's. A side line sits on its own
    // indented line under the move it replaces, as on Lichess.
    const cell = (r: (typeof rows)[number]) => {
      const on = pathEq(r.path, path);
      const m = marks(r, on);
      return `<span class="gm-mv"><span class="st-move ${on ? "st-move--on" : ""}" data-path="${r.path.join(",")}"${m.title}>${esc(r.san)}${m.nag}</span>${m.best}</span>`;
    };
    const varMove = (r: (typeof rows)[number], first: boolean) => {
      const on = pathEq(r.path, path);
      const num = r.white ? `<em>${r.moveNumber}.</em>` : first ? `<em>${r.moveNumber}…</em>` : "";
      return `${r.startsVariation ? '<i class="st-move__br">(</i>' : ""}<span class="st-move st-move--var ${on ? "st-move--on" : ""}" data-path="${r.path.join(",")}">${num}${esc(r.san)}</span>${'<i class="st-move__br">)</i>'.repeat(r.closes)}`;
    };
    const out: string[] = [];
    /** White's move waiting for Black's to finish its row. */
    let open: string | null = null;
    const endRow = (black: string) => {
      out.push(open ?? "");
      out.push(black);
      open = null;
    };
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r.depth > 0) {
        // The whole side line (and any inside it), on one full-width line.
        const line: string[] = [];
        let first = true;
        while (i < rows.length && rows[i].depth > 0) {
          if (rows[i].startsVariation) first = true;
          line.push(varMove(rows[i], first));
          first = false;
          i++;
        }
        i--;
        if (open) endRow(`<span class="gm-mv"></span>`);
        out.push(`<div class="an-var">${line.join(" ")}</div>`);
        continue;
      }
      if (r.white) {
        if (open) endRow(`<span class="gm-mv"></span>`);
        open = `<span class="gm-mvno">${r.moveNumber}.</span>${cell(r)}`;
      } else {
        if (!open) open = `<span class="gm-mvno">${r.moveNumber}.</span><span class="gm-mv">…</span>`;
        endRow(cell(r));
      }
    }
    if (open) endRow(`<span class="gm-mv"></span>`);
    el.classList.add("an-moves--table");
    el.innerHTML = out.join("");

    el.querySelectorAll<HTMLElement>("[data-path]").forEach((m) => {
      m.onclick = () => {
        path = m.dataset.path ? m.dataset.path.split(",").map(Number) : [];
        afterNav();
      };
      m.oncontextmenu = (e) => {
        e.preventDefault();
        void moveMenu(m.dataset.path!.split(",").map(Number));
      };
    });
    el.querySelector(".st-move--on")?.scrollIntoView({ block: "nearest" });
  }

  async function moveMenu(target: Path) {
    const row = renderRows(chapter).find((r) => pathEq(r.path, target));
    if (!row) return;
    const ok = await confirmDialog({
      title: `${row.moveNumber}${row.white ? "." : "..."}${row.san}`,
      body: row.depth
        ? "Promote this variation to the main line, or delete it and everything after it."
        : "Delete this move and everything after it?",
      confirm: row.depth ? "Promote to main line" : "Delete from here",
      cancel: row.depth ? "Delete instead" : "Cancel",
      danger: !row.depth,
      iconName: row.depth ? "git-branch" : "trash-2",
    });
    if (ok && row.depth) {
      const moved = promoteAt(chapter, target);
      if (moved) path = moved;
    } else if (row.depth || ok) {
      deleteAt(chapter, target);
      path = target.slice(0, -1);
    } else {
      return;
    }
    afterNav();
    repaint(workEl);
  }

  // ── Review: a blunder check of the main line ──────────────────────────

  /** The main line, as a key: a check is only good for the moves it saw. */
  const mainLine = () => `${chapter.startFen}|${sansTo(chapter, mainlineEnd(chapter)).join(" ")}`;

  /** The check's result, if it was run on the main line as it is now. */
  function freshResult(): CheckResult | null {
    return check.kind === "done" && check.line === mainLine() ? check.result : null;
  }
  const freshCheck = (): Blunder[] | null => freshResult()?.found ?? null;

  function stopCheck() {
    if (check.kind !== "running") return;
    check.abort.abort();
    sharedEngine().stop();
  }

  async function runCheck() {
    if (check.kind === "running") return;
    const sans = sansTo(chapter, mainlineEnd(chapter));
    if (!sans.length) return;
    const line = mainLine();
    const abort = new AbortController();
    check = { kind: "running", text: "Starting the engine…", abort };
    renderReview();
    try {
      const result = await checkBlunders(chapter.startFen, sans, {
        signal: abort.signal,
        onProgress: (done, total) => {
          if (check.kind !== "running" || check.abort !== abort) return;
          check.text = `Checking the game… ${Math.round((100 * done) / total)}%`;
          const el = workEl.querySelector<HTMLElement>("#an-check-text");
          if (el) el.textContent = check.text;
        },
      });
      if (abort.signal.aborted || disposed) return;
      check = { kind: "done", line, result };
    } catch (err) {
      if (abort.signal.aborted || disposed) return;
      check = { kind: "error", text: `The check failed: ${(err as Error).message}` };
    }
    renderReview();
    renderMoves();
  }

  /** Who played a side, from the PGN's headers. */
  const playerOf = (side: "white" | "black") => {
    const name = chapter.headers.get(side === "white" ? "White" : "Black");
    return name && name !== "?" ? name : side === "white" ? "White" : "Black";
  };

  function renderReview() {
    const el = workEl.querySelector<HTMLElement>("#an-pane-review");
    if (!el) return;
    const count = workEl.querySelector<HTMLElement>("#an-tabn-review");
    const found = freshCheck();
    const serious = found?.filter((b) => b.severity !== "inaccuracy").length;
    if (count) count.textContent = serious ? String(serious) : "";
    const moves = mainlineEnd(chapter).length;

    if (!moves) {
      el.innerHTML = `<p class="gm-empty">Play or load a game, then check it for blunders.</p>`;
      return;
    }
    if (check.kind === "running") {
      el.innerHTML = `
        <p class="an-review__status">${icon("loader-circle")}<span id="an-check-text">${esc(check.text)}</span></p>
        <div><button class="ui-btn ui-btn--ghost" type="button" id="an-check-stop">Stop</button></div>`;
      el.querySelector<HTMLButtonElement>("#an-check-stop")!.onclick = () => {
        stopCheck();
        check = { kind: "idle" };
        renderReview();
      };
      repaint(el);
      return;
    }
    if (!found) {
      const stale = check.kind === "done";
      el.innerHTML = `
        ${check.kind === "error" ? `<p class="pl-error">${icon("circle-alert")} ${esc(check.text)}</p>` : ""}
        <p class="gm-empty">${
          stale
            ? "The moves have changed since the last check."
            : "Stockfish goes through the main line in this browser and marks inaccuracies, mistakes and blunders and works out each side's accuracy, as Lichess does. Nothing is saved."
        }</p>
        <div><button class="ui-btn ui-btn--primary" type="button" id="an-check">${icon("search")}<span>${stale ? "Check again" : "Check for blunders"}</span></button></div>`;
      el.querySelector<HTMLButtonElement>("#an-check")!.onclick = () => void runCheck();
      repaint(el);
      return;
    }

    const { accuracy, tally } = freshResult()!;
    const here = path.every((i) => i === 0) ? path.length - 1 : -2;
    const side = (s: "white" | "black") => {
      const mine = found.filter((b) => b.color === s);
      const rows = mine.length
        ? `<ul class="gm-found">${mine
            .map(
              (b) => `
          <li class="gm-found__row${b.ply === here ? " is-on" : ""}">
            <button class="gm-found__go" type="button" data-goto="${b.ply}">
              <span class="gm-found__move">${esc(moveLabel(b.fenBefore, b.san))}<span class="gm-nag gm-nag--${b.severity}">${NAG[b.severity]}</span></span>
              <span class="gm-found__sev">${SEVERITY_LABEL[b.severity]} · ${b.winBefore.toFixed(0)}% → ${b.winAfter.toFixed(0)}%</span>
              ${b.bestSan ? `<span class="gm-found__best">Best was ${esc(b.bestSan)}</span>` : ""}
            </button>
            <button class="ui-btn ui-btn--ghost ui-btn--icon" type="button" data-save="${b.ply}" title="Save this position to Study" aria-label="Save to Study">${icon("bookmark")}</button>
          </li>`,
            )
            .join("")}</ul>`
        : `<p class="gm-empty">Nothing to flag.</p>`;
      return `<section class="an-review__side">
        <h3 class="ui-label"><span class="pl-swatch pl-swatch--${s}"></span>${esc(playerOf(s))}</h3>${rows}</section>`;
    };
    // The side the board is turned to (yours, after a Play game) comes first.
    const order = orientation === "white" ? (["white", "black"] as const) : (["black", "white"] as const);
    // Both players side by side: accuracy, then every move by kind.
    const acc = (c: "white" | "black") => (accuracy[c] === null ? "–" : `${Math.round(accuracy[c]!)}%`);
    const better = (a: number | null, b: number | null) => a !== null && b !== null && Math.round(a) > Math.round(b);
    const kinds: [keyof typeof tally.white, string, string][] = [
      ["book", "Book", ""],
      ["best", "Best", ""],
      ["good", "Good", ""],
      ["inaccuracy", "Inaccuracies", "?!"],
      ["mistake", "Mistakes", "?"],
      ["blunder", "Blunders", "??"],
    ];
    const card = `
      <table class="an-vs">
        <thead><tr><th></th>${order.map((c) => `<th><span class="pl-swatch pl-swatch--${c}"></span>${esc(playerOf(c))}</th>`).join("")}</tr></thead>
        <tbody>
          <tr class="an-vs__acc"><th title="Worked out as Lichess does">Accuracy</th>${order
            .map((c, i) => `<td${better(accuracy[c], accuracy[order[1 - i]]) ? ' class="is-better"' : ""}>${acc(c)}</td>`)
            .join("")}</tr>
          ${kinds
            .map(
              ([k, label, nag]) =>
                `<tr><th>${label}${nag ? ` <span class="gm-nag gm-nag--${k}">${nag}</span>` : ""}</th>${order
                  .map((c) => `<td>${tally[c][k]}</td>`)
                  .join("")}</tr>`,
            )
            .join("")}
        </tbody>
      </table>`;
    el.innerHTML = `
      <div class="tr-sol__head">
        <span class="ui-label">Whole game, ${Math.ceil(moves / 2)} moves</span>
        <button class="ui-btn ui-btn--ghost" type="button" id="an-check" title="Run the check again">${icon("refresh-cw")}<span>Again</span></button>
      </div>
      ${card}
      ${side(order[0])}${side(order[1])}`;
    el.querySelector<HTMLButtonElement>("#an-check")!.onclick = () => void runCheck();
    el.querySelectorAll<HTMLButtonElement>("[data-goto]").forEach((b) => {
      // The position after the move, as in Games: the engine shows what it allows.
      b.onclick = () => {
        path = Array.from({ length: Number(b.dataset.goto) + 1 }, () => 0);
        afterNav();
      };
    });
    el.querySelectorAll<HTMLButtonElement>("[data-save]").forEach((btn) => {
      btn.onclick = async () => {
        const b = found.find((x) => x.ply === Number(btn.dataset.save));
        if (!b) return;
        const label = moveLabel(b.fenBefore, b.san);
        const saved = await saveLineToStudy({
          sans: sansTo(chapter, mainlineEnd(chapter)).slice(0, b.ply + 1),
          startFen: chapter.startFen,
          defaultName: `${playerOf("white")} – ${playerOf("black")} · ${label}`,
          orientation: b.color,
          comment:
            `${SEVERITY_LABEL[b.severity]}: ${b.san} drops ${(b.winBefore - b.winAfter).toFixed(0)}% ` +
            `(${b.winBefore.toFixed(0)}% → ${b.winAfter.toFixed(0)}%).`,
          alternativeSan: b.bestSan || undefined,
          headers: { White: playerOf("white"), Black: playerOf("black"), Result: "*" },
        });
        if (saved) toast(`Saved "${saved}" to Study.`);
      };
    });
    repaint(el);
  }

  // ── The loaded game ───────────────────────────────────────────────────

  function renderLoaded() {
    const el = workEl.querySelector<HTMLElement>("#an-loaded");
    if (!el) return;
    if (!loaded) {
      el.hidden = true;
      el.innerHTML = "";
      return;
    }
    el.hidden = false;
    const r = loaded.result;
    el.innerHTML = `
      <div class="an-loaded__top">
        <span class="an-loaded__lbl">${icon("swords")}<span>Loaded game</span></span>
        <button class="btn btn--ghost btn--sm" id="an-unload" title="Keep the moves, forget the game">${icon("x")}</button>
      </div>
      <p class="an-loaded__players">${esc(loaded.white)} — ${esc(loaded.black)}</p>
      <p class="an-loaded__meta">
        <span class="an-res an-res--${r}">${r === "win" ? "Win" : r === "loss" ? "Loss" : "Draw"}</span>
        · ${esc(loaded.openingName || loaded.openingFamily)}
        · ${fmtDate(loaded.endTime)}
      </p>
      <a class="btn btn--ghost btn--sm" href="${esc(loaded.url)}" target="_blank" rel="noopener">
        ${icon("external-link")}<span>Open on chess.com</span>
      </a>`;
    el.querySelector<HTMLButtonElement>("#an-unload")!.onclick = () => {
      loaded = null;
      renderLoaded();
      repaint(el);
    };
    repaint(el);
  }

  /**
   * Puts a game on the board, stopped at the move it reached this position.
   *
   * The whole game goes in — not just the line up to here — so stepping
   * forward plays out what actually happened, which is the point of clicking.
   */
  function loadGame(game: GameRec, ply: number) {
    chapter = chapterOfGame(game);
    // Only the main line exists in a game, so the path to ply N is N zeroes.
    path = Array.from({ length: Math.min(ply, game.moves.length) }, () => 0);
    loaded = game;
    setTab("moves");
    orientation = game.myColor === "b" ? "black" : "white";
    board?.setOrientation(orientation);
    persist();
    syncBoard();
    renderMoves();
    renderLoaded();
    renderFind();
  }

  /** Replaces the board with a pasted FEN (a position) or PGN (a line). */
  async function pastePgn() {
    const text = await promptDialog({
      title: "Load a position or a game",
      body: "Paste a FEN to start from a position, or a PGN to load a line with its variations and comments. What's on the board now is replaced.",
      label: "FEN or PGN",
      placeholder: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1\n\nor\n\n[Event "…"]\n1. e4 e5 2. Nf3 Nc6 …',
      confirm: "Load",
      multiline: true,
      iconName: "import",
      validate: (v) => {
        if (!v.trim()) return "Paste a FEN or a PGN first.";
        if (looksLikeFen(v)) {
          const check = checkPosition(v);
          return check.ok ? null : check.error;
        }
        return renderRows(parseChapter(v)).length
          ? null
          : "No moves found in that PGN.";
      },
    });
    if (!text) return;
    if (looksLikeFen(text)) {
      const check = checkPosition(text);
      if (check.ok) loadPosition(check.fen, check.fen.split(" ")[1] === "b" ? "black" : "white");
      toast("Position loaded.");
      return;
    }
    const pgn = text;
    chapter = parseChapter(pgn);
    path = mainlineEnd(chapter);
    loaded = null;
    afterNav();
    renderLoaded();
    // A game pasted in: analyse it whole, straight away.
    stopCheck();
    check = { kind: "idle" };
    setTab("review");
    void runCheck();
  }

  /** Starts a fresh analysis from `fen`, seen from `ori`'s side. */
  function loadPosition(fen: string, ori: "white" | "black") {
    chapter = emptyChapter(fen);
    path = [];
    loaded = null;
    orientation = ori;
    board?.setOrientation(orientation);
    afterNav();
    renderLoaded();
  }

  // ── Board editor ──────────────────────────────────────────────────────

  /**
   * Swaps the analysis layout for the editor: "edit" starts from the position
   * on the board, "new" from the opening position.
   */
  function openEditor(mode: "new" | "edit") {
    editorMode = mode;
    live.stop();
    board?.destroy();
    board = null;
    const host = document.createElement("div");
    host.className = "an-editor";
    workEl.innerHTML = "";
    workEl.classList.add("an-work--editing");
    workEl.appendChild(host);
    const close = () => {
      closeEditor?.();
      closeEditor = null;
      workEl.classList.remove("an-work--editing");
      renderHead();
      renderWork();
      repaint(root);
    };
    closeEditor = mountEditor(host, {
      fen: mode === "new" ? emptyChapter().startFen : fenAt(chapter, path),
      orientation,
      onCancel: close,
      onDone: (fen, ori) => {
        close();
        loadPosition(fen, ori);
        toast("Position set up. Play moves from here.");
      },
    });
    renderHead();
    repaint(root);
  }

  async function reset() {
    if (renderRows(chapter).length > 0) {
      const ok = await confirmDialog({
        title: "Clear all moves?",
        body: "The line on the board is removed. Anything you saved to Study is untouched.",
        confirm: "Clear moves",
        danger: true,
        iconName: "eraser",
      });
      if (!ok) return;
    }
    chapter = emptyChapter();
    path = [];
    loaded = null;
    afterNav();
    renderLoaded();
  }

  async function saveToStudy() {
    const sans = sansTo(chapter, path);
    const custom = chapter.startFen !== emptyChapter().startFen;
    // A set-up position is worth saving even before any move is played.
    if (sans.length === 0 && !custom) {
      toast("Play a move first.");
      return;
    }
    const name = loaded
      ? `${loaded.white} — ${loaded.black}`
      : sans.length
        ? `Analysis — ${sans.slice(0, 4).join(" ")}`
        : "Analysis — position";
    const saved = await saveLineToStudy({
      sans,
      defaultName: name,
      orientation,
      startFen: chapter.startFen,
      source: loaded
        ? {
            gameId: loaded.id,
            accountId: loaded.accountId,
            openingFamily: loaded.openingFamily,
            url: loaded.url,
          }
        : undefined,
    });
    if (saved) toast(`Saved to Study as “${saved}”.`);
  }

  // ── Finding games ─────────────────────────────────────────────────────

  async function refreshHits() {
    if (!ready) return;
    const fen = fenAt(chapter, path);
    hits = path.length === 0 ? [] : await gamesAtPosition(fen);
    if (!disposed) renderFind();
  }

  /** The hits that survive the filter boxes, newest first. */
  function visibleHits(): { game: GameRec; ply: number }[] {
    const q = filters.q.trim().toLowerCase();
    const out: { game: GameRec; ply: number }[] = [];
    for (const h of hits) {
      const game = gamesById.get(h.gameId);
      if (!game) continue;
      if (filters.accountId && game.accountId !== filters.accountId) continue;
      if (filters.result && game.result !== filters.result) continue;
      if (filters.timeClass && game.timeClass !== filters.timeClass) continue;
      if (q) {
        const opp = game.myColor === "w" ? game.black : game.white;
        if (
          !opp.toLowerCase().includes(q) &&
          !game.openingName.toLowerCase().includes(q)
        )
          continue;
      }
      out.push({ game, ply: h.ply });
    }
    return out.sort((a, b) => b.game.endTime - a.game.endTime);
  }

  function renderFind() {
    const el = workEl.querySelector<HTMLElement>("#an-find");
    if (!el) return;
    const tabN = workEl.querySelector<HTMLElement>("#an-tabn");

    const timeClasses = [...new Set(allGames.map((g) => g.timeClass))].sort();
    const rows = visibleHits();
    const wins = rows.filter((r) => r.game.result === "win").length;
    const draws = rows.filter((r) => r.game.result === "draw").length;
    const losses = rows.length - wins - draws;
    const score = rows.length
      ? Math.round(((wins + draws / 2) / rows.length) * 100)
      : 0;
    if (tabN) tabN.textContent = ready && path.length && rows.length ? String(rows.length) : "";

    el.innerHTML = `
      ${indexing ? `<p class="an-find__note">${esc(indexing)}</p>` : ""}
      <div class="an-filters">
        <select id="an-acc" aria-label="Account">
          <option value="">All accounts</option>
          ${accounts
            .map(
              (a) =>
                `<option value="${esc(a.id)}" ${a.id === filters.accountId ? "selected" : ""}>${esc(a.username)}</option>`,
            )
            .join("")}
        </select>
        <select id="an-res" aria-label="Result">
          <option value="">Any result</option>
          <option value="win" ${filters.result === "win" ? "selected" : ""}>Wins</option>
          <option value="draw" ${filters.result === "draw" ? "selected" : ""}>Draws</option>
          <option value="loss" ${filters.result === "loss" ? "selected" : ""}>Losses</option>
        </select>
        <select id="an-tc" aria-label="Time control">
          <option value="">Any speed</option>
          ${timeClasses
            .map(
              (t) =>
                `<option value="${esc(t)}" ${t === filters.timeClass ? "selected" : ""}>${esc(t)}</option>`,
            )
            .join("")}
        </select>
        <div class="field field--search">
          <input id="an-q" type="search" placeholder="Opponent or opening" value="${esc(filters.q)}">
        </div>
      </div>
      ${
        rows.length
          ? `<p class="an-score">
               <b>${rows.length}</b> game${rows.length === 1 ? "" : "s"}
               · ${wins}W ${draws}D ${losses}L
               <span class="an-score__pct">${score}%</span>
             </p>`
          : ""
      }
      <div class="an-list" id="an-list">${renderRowsHtml(rows)}</div>`;

    el.querySelector<HTMLSelectElement>("#an-acc")!.onchange = (e) => {
      filters.accountId = (e.target as HTMLSelectElement).value;
      try {
        localStorage.setItem(ACC_KEY, filters.accountId);
      } catch {
        /* private mode */
      }
      renderFind();
    };
    el.querySelector<HTMLSelectElement>("#an-res")!.onchange = (e) => {
      filters.result = (e.target as HTMLSelectElement).value as Filters["result"];
      renderFind();
    };
    el.querySelector<HTMLSelectElement>("#an-tc")!.onchange = (e) => {
      filters.timeClass = (e.target as HTMLSelectElement).value;
      renderFind();
    };
    const search = el.querySelector<HTMLInputElement>("#an-q")!;
    search.oninput = debounce(() => {
      filters.q = search.value;
      const keep = document.activeElement === search;
      renderFind();
      if (keep) {
        const next = el.querySelector<HTMLInputElement>("#an-q");
        next?.focus();
        next?.setSelectionRange(next.value.length, next.value.length);
      }
    }, 200);

    el.querySelectorAll<HTMLElement>("[data-game]").forEach((r) => {
      r.onclick = () => {
        const game = gamesById.get(r.dataset.game!);
        if (game) loadGame(game, Number(r.dataset.ply));
      };
    });
    repaint(el);
  }

  function renderRowsHtml(rows: { game: GameRec; ply: number }[]): string {
    if (!ready) return `<p class="an-empty">Loading your games…</p>`;
    if (allGames.length === 0) {
      return `<p class="an-empty">No games yet — add a chess.com account under <b>Games</b> and sync.</p>`;
    }
    if (path.length === 0) {
      return `<p class="an-empty">Play a move to search. The opening position matches everything.</p>`;
    }
    if (hits.length === 0) {
      return `<p class="an-empty">No game of yours reached this position${
        path.length > MAX_PLY
          ? ` — only the first ${MAX_PLY} half-moves of each game are indexed.`
          : "."
      }</p>`;
    }
    if (rows.length === 0) {
      return `<p class="an-empty">${hits.length} game${hits.length === 1 ? "" : "s"} reached this position, but none match the filters.</p>`;
    }

    const shown = rows.slice(0, MAX_ROWS);
    const more =
      rows.length > MAX_ROWS
        ? `<p class="an-empty">…and ${rows.length - MAX_ROWS} more.</p>`
        : "";

    return (
      shown
        .map(({ game, ply }) => {
          const opp = game.myColor === "w" ? game.black : game.white;
          const oppElo = game.myColor === "w" ? game.blackElo : game.whiteElo;
          const moveNo = Math.ceil(ply / 2);
          const loadedNow = loaded?.id === game.id;
          return `<button class="an-row ${loadedNow ? "an-row--on" : ""}" data-game="${esc(game.id)}" data-ply="${ply}">
            <span class="an-row__dot an-row__dot--${game.result}" title="${game.result}"></span>
            <span class="an-row__body">
              <span class="an-row__top">
                <b>${esc(opp)}</b>${oppElo ? `<span class="an-row__elo">${oppElo}</span>` : ""}
                <span class="an-row__as">as ${game.myColor === "w" ? "White" : "Black"}</span>
              </span>
              <span class="an-row__sub">
                move ${moveNo} · ${esc(fmtTimeControl(game.timeControl))} · ${fmtDate(game.endTime)}
              </span>
            </span>
          </button>`;
        })
        .join("") + more
    );
  }

  // ── Boot ──────────────────────────────────────────────────────────────

  renderHead();
  renderWork();
  repaint(root);

  void (async () => {
    accounts = await listAccounts();
    const lists = await Promise.all(accounts.map((a) => listGames(a.id)));
    allGames = lists.flat();
    gamesById = new Map(allGames.map((g) => [g.id, g]));
    if (filters.accountId && !accounts.some((a) => a.id === filters.accountId)) {
      filters.accountId = "";
    }

    // First visit after a sync pays for the index once; after that this is a
    // single cursor walk and the list is instant.
    const n = await ensureIndexed(allGames, (done, total) => {
      indexing = `Indexing games… ${done}/${total}`;
      if (!disposed) renderFind();
    });
    indexing = "";
    ready = true;
    if (disposed) return;
    if (n) toast(`Indexed ${n} game${n === 1 ? "" : "s"} for search.`);
    await refreshHits();
  })();

  if (checkNow) void runCheck();

  return () => {
    disposed = true;
    stopCheck();
    window.removeEventListener("keydown", onKey);
    clearTimeout(toastTimer);
    persist();
    live.terminate();
    closeEditor?.();
    board?.destroy();
  };
}
