// The puzzle / book trainer: one board page (src/ui/boardPage.ts) with the
// board on the left and one panel on the right. The panel's head steps
// through the topic (Lesson · 1 · 2 · 3, or a picker for long chapters), its
// body holds the lesson or the task (prompt, feedback, moves, solution), and
// its foot is the action bar.

import { Chessground } from "chessground";
import type { Api } from "chessground/api";
import type { Key, Color } from "chessground/types";
import { Chess, type Square } from "chess.js";
import type { Exercise, ReadingPart } from "./types";
import { loadSolved, saveSolved, loadLevelFilter, saveLevelFilter } from "./progress";
import { playMoveSound } from "./sound";
import { linkMoves, type GameContext, type PlacedMove } from "./variations";
import { renderLesson, type ChapterText } from "./reading";
import { icon, paintIcons } from "./icons";
import { createBoardPage } from "./ui/boardPage";

/** Board position without the move clocks, for comparing positions. */
const posKey = (fen: string) => fen.split(" ").slice(0, 4).join(" ");

const norm = (san: string) => san.replace(/[+#!?]/g, "");

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Solution mainline as SAN tokens (falls back to the single first move). */
function lineOf(ex: Exercise): string[] {
  if (ex.line)
    return ex.line
      .trim()
      .split(/\s+/)
      .filter((t) => !/^\d+\.*$/.test(t));
  return ex.solution.slice(0, 1);
}

function legalDests(chess: Chess): Map<Key, Key[]> {
  const dests = new Map<Key, Key[]>();
  for (const m of chess.moves({ verbose: true })) {
    const arr = dests.get(m.from as Key) ?? [];
    arr.push(m.to as Key);
    dests.set(m.from as Key, arr);
  }
  return dests;
}

interface SolutionStep {
  fen: string;
  san?: string;
  from?: Key;
  to?: Key;
  isCapture?: boolean;
}

function buildSolutionSteps(ex: Exercise): SolutionStep[] {
  const steps: SolutionStep[] = [{ fen: ex.fen }];
  const probe = new Chess(ex.fen);
  for (const san of lineOf(ex)) {
    try {
      const mv = probe.move(san);
      if (!mv) break;
      steps.push({
        fen: probe.fen(),
        san: mv.san,
        from: mv.from as Key,
        to: mv.to as Key,
        isCapture: mv.captured !== undefined || mv.san.includes("x"),
      });
    } catch {
      break;
    }
  }
  return steps;
}

/**
 * Moves as a two-column list (number · White · Black), like chess.com.
 * `cell` renders one move; a line starting with Black gets "…" first.
 */
function moveGrid(startFen: string, sans: string[], cell: (san: string, i: number) => string, cls = ""): string {
  if (!sans.length) return "";
  const parts = startFen.split(" ");
  let n = Number(parts[5]) || 1;
  let white = parts[1] !== "b";
  let html = "";
  sans.forEach((san, i) => {
    if (white) html += `<span class="ui-moves__n">${n}.</span>${cell(san, i)}`;
    else {
      if (i === 0) html += `<span class="ui-moves__n">${n}.</span><span class="ui-moves__m tr-dim">…</span>`;
      html += cell(san, i);
      n++;
    }
    white = !white;
  });
  if (!white) html += `<span></span>`;
  return `<div class="ui-moves ${cls}">${html}</div>`;
}

const plainMove = (san: string) => `<span class="ui-moves__m">${esc(san)}</span>`;

/** A feedback card in the panel. */
function note(kind: "ok" | "bad" | "info", title: string, body = "", actions = ""): string {
  const ic = kind === "ok" ? "check" : kind === "bad" ? "x" : "lightbulb";
  return `<div class="ui-note ui-note--${kind}">
    <div class="ui-note__title">${icon(ic)}<span>${title}</span></div>
    ${body ? `<div class="ui-note__body">${body}</div>` : ""}
    ${actions ? `<div class="ui-note__actions">${actions}</div>` : ""}
  </div>`;
}

export interface TrainerOptions {
  /** The topic or chapter: the panel's title. */
  title: string;
  exercises: Exercise[];
  startIndex?: number;
  onSelect?: (i: number) => void;
  onStatusChange?: () => void;
  /** Print a theme heading before each group (the chapter's exercise part). */
  grouped?: boolean;
  /** The book's own text around the tasks (a practice book's chapter). */
  text?: ChapterText;
}

/** Steps (Lesson · 1 · 2 · 3) fit in the panel head up to this many items. */
const MAX_STEPS = 12;

/** Builds the trainer into `host`; returns its teardown. */
export function mountTrainer(host: HTMLElement, o: TrainerOptions): () => void {
  const { exercises, grouped = false, text, onSelect, onStatusChange } = o;
  if (exercises.length === 0) {
    host.innerHTML = `<div class="empty">No exercises digitized for this section yet.</div>`;
    return () => {};
  }

  let solved = loadSolved();
  let idx = Math.min(Math.max(o.startIndex ?? 0, 0), exercises.length - 1);

  const page = createBoardPage({ panelLabel: "Puzzle", className: "tr" });
  host.replaceChildren(page.root);
  const boardEl = document.createElement("div");
  boardEl.className = "tr-cg";
  page.board.append(boardEl);

  page.head.innerHTML = `
    <div class="tr-titlerow">
      <h1 class="bp__title">${esc(o.title)}</h1>
      <span class="tr-count" id="tr-count"></span>
    </div>
    <div id="tr-nav"></div>`;
  page.body.innerHTML = `
    <div class="tr-list" id="tr-list" hidden></div>
    <article class="tr-lesson rd" id="lesson" hidden></article>
    <div class="tr-task" id="tr-task">
      <div class="tr-task__name" id="ex-title"></div>
      <div class="tr-prompt">
        <span class="tr-side" id="tr-side" aria-hidden="true"></span>
        <div>
          <div class="tr-prompt__t" id="ex-turn"></div>
          <div class="tr-prompt__s" id="trainer-hint"></div>
        </div>
      </div>
      <div class="tr-meta" id="ex-meta"></div>
      <div class="tr-fb" id="feedback" aria-live="polite"></div>
    </div>`;
  page.foot.innerHTML = `
    <button class="ui-btn ui-btn--ghost ui-btn--icon" id="reset" type="button" title="Restart (R)" aria-label="Restart">${icon("rotate-ccw")}</button>
    <button class="ui-btn ui-btn--ghost" id="hint-btn" type="button" title="Hint (H)">${icon("lightbulb")}<span>Hint</span><kbd>H</kbd></button>
    <button class="ui-btn ui-btn--ghost" id="solve" type="button" title="Show the solution (S)">${icon("eye")}<span>Solution</span><kbd>S</kbd></button>
    <span class="bp__spacer"></span>
    <button class="ui-btn ui-btn--icon" id="prev" type="button" title="Previous" aria-label="Previous">${icon("chevron-left")}</button>
    <button class="ui-btn ui-btn--icon" id="next" type="button" title="Next" aria-label="Next">${icon("chevron-right")}</button>`;

  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => page.panel.querySelector<T>(sel)!;
  const countEl = $("#tr-count");
  const navEl = $("#tr-nav");
  const listEl = $("#tr-list");
  const lessonEl = $("#lesson");
  const taskEl = $("#tr-task");
  const titleEl = $("#ex-title");
  const sideEl = $("#tr-side");
  const turnEl = $("#ex-turn");
  const hintEl = $("#trainer-hint");
  const metaEl = $("#ex-meta");
  const fbEl = $("#feedback");
  const taskButtons = ["#reset", "#hint-btn", "#solve"].map((s) => $<HTMLButtonElement>(s));

  let cg: Api;
  let resize: ResizeObserver | undefined;
  let chess: Chess;
  let line: string[] = [];
  let ply = 0; // index of next expected move in `line`
  let guess: Color = "white";
  let playedSans: string[] = [];
  let listOpen = false;

  // ── The book's prose between tasks: lessons, shown in the panel.
  const lessons: { part: ReadingPart; next: number | null }[] = [];
  const lessonsBefore = new Map<number, number[]>();
  if (text) {
    exercises.forEach((e, i) => {
      const parts = text.before.get(e.id) ?? [];
      lessonsBefore.set(i, parts.map((part) => lessons.push({ part, next: i }) - 1));
    });
    lessonsBefore.set(exercises.length, text.after.map((part) => lessons.push({ part, next: null }) - 1));
  }
  let lessonOn: number | null = null;
  let disposeLesson: (() => void) | null = null;

  // ── Level filter (practice books): hides tasks, and their games' text, at
  // levels the student isn't working on. Indexes and ids never change — the
  // filter only decides what the list shows and where Prev/Next go.
  const levelsHere = [...new Set(exercises.map((e) => e.level ?? 0))].filter(Boolean).sort();
  // A filter only helps when the tasks here span more than one level. With a
  // single level it is hidden, and a filter saved elsewhere must not hide them.
  const filterable = levelsHere.length > 1;
  let levels = loadLevelFilter();
  const shownLevel = (l?: number) => !filterable || !l || !levels || levels.has(l);
  const exShown = (i: number) => shownLevel(exercises[i].level);
  const lessonShown = (k: number) => !lessons[k].part.game || shownLevel(lessons[k].part.level);

  /** Lessons and tasks in book order. */
  type Item = { k: number; i?: undefined } | { i: number; k?: undefined };
  const order: Item[] = [];
  for (let i = 0; i <= exercises.length; i++) {
    for (const k of lessonsBefore.get(i) ?? []) order.push({ k });
    if (i < exercises.length) order.push({ i });
  }
  const visible = (it: Item) => (it.k !== undefined ? lessonShown(it.k) : exShown(it.i));
  const same = (a: Item, b: Item) => a.k === b.k && a.i === b.i;
  const current = (): Item => (lessonOn !== null ? { k: lessonOn } : { i: idx });
  const nextOf = (it: Item) => order.slice(order.findIndex((x) => same(x, it)) + 1).find(visible);
  const prevOf = (it: Item) => order.slice(0, order.findIndex((x) => same(x, it))).reverse().find(visible);
  const firstShownEx = () => exercises.findIndex((_, i) => exShown(i));
  const open = (it: Item) => (it.k !== undefined ? showLesson(it.k) : load(it.i));
  const useSteps = !filterable && !grouped && order.length <= MAX_STEPS;

  const exLabel = (e: Exercise) => e.label ?? `Position ${e.number}`;
  const itemLabel = (it: Item) => (it.k !== undefined ? lessons[it.k].part.title : exLabel(exercises[it.i]));

  // ── Panel head: the count, and the steps or the picker ──────────────────
  function renderHead() {
    solved = loadSolved();
    const done = exercises.filter((e) => solved.has(e.id)).length;
    countEl.textContent = `${done} of ${exercises.length} solved`;
    const cur = current();

    if (useSteps) {
      let n = 0;
      navEl.innerHTML = `<div class="ui-steps" role="group" aria-label="Lesson and puzzles">${order
        .map((it, j) => {
          const on = same(it, cur) ? ` aria-current="step"` : "";
          if (it.k !== undefined)
            return `<button class="ui-step" type="button" data-j="${j}"${on} title="${esc(lessons[it.k].part.title)}">Lesson</button>`;
          n++;
          const ok = solved.has(exercises[it.i].id);
          return `<button class="ui-step" type="button" data-j="${j}"${on} title="${esc(exLabel(exercises[it.i]))}" aria-label="${esc(
            exLabel(exercises[it.i]),
          )}${ok ? ", solved" : ""}">${ok ? `<span class="ui-step__done">${icon("check")}</span>` : ""}${n}</button>`;
        })
        .join("")}</div>`;
      navEl.querySelectorAll<HTMLButtonElement>("[data-j]").forEach((b) => {
        b.onclick = () => open(order[Number(b.dataset.j)]);
      });
    } else {
      const shown = order.filter(visible);
      const pos = shown.findIndex((x) => same(x, cur)) + 1;
      navEl.innerHTML = `<button class="tr-picker" type="button" aria-expanded="${listOpen}" aria-controls="tr-list">
          <span class="tr-picker__t">${esc(listOpen ? "All lessons and tasks" : itemLabel(cur))}</span>
          <span class="tr-picker__n">${pos} of ${shown.length}</span>${icon("chevron-down")}
        </button>`;
      navEl.querySelector<HTMLButtonElement>(".tr-picker")!.onclick = () => setListOpen(!listOpen);
    }
    paintIcons();
  }

  function setListOpen(on: boolean) {
    listOpen = on;
    listEl.hidden = !on;
    lessonEl.hidden = on || lessonOn === null;
    taskEl.hidden = on || lessonOn !== null;
    if (on) {
      renderList();
      page.body.scrollTop = 0;
      listEl.querySelector<HTMLElement>("[aria-current]")?.scrollIntoView({ block: "center" });
    }
    renderHead();
  }

  // ── The full list (long chapters): level filter, lessons and tasks ──────
  function levelBar() {
    if (!filterable) return "";
    const n = (l: number) => exercises.filter((e) => e.level === l).length;
    const shown = exercises.filter((_, i) => exShown(i)).length;
    const seg = [1, 2, 3, 4, 5]
      .map((l) => {
        const c = n(l);
        const on = levels?.has(l) ?? false;
        const tip = c ? `Level ${l} · ${c} ${c === 1 ? "task" : "tasks"}` : `No Level ${l} tasks in this chapter`;
        return `<button class="ui-step" type="button" data-lvl="${l}" title="${tip}" aria-pressed="${on}"${on ? ` aria-selected="true"` : ""}>${l}</button>`;
      })
      .join("");
    return `<div class="tr-levels">
      <span class="ui-label">Level</span>
      <div class="ui-steps" role="group" aria-label="Show levels">
        <button class="ui-step" type="button" data-lvl="0" aria-pressed="${!levels}"${!levels ? ` aria-selected="true"` : ""}>All</button>${seg}
      </div>
      ${levels ? `<span class="ui-label">Showing ${shown} of ${exercises.length}</span>` : ""}
    </div>`;
  }

  /** "All" clears the filter; from All a level picks just it, then levels toggle. */
  function setLevel(l: number) {
    if (!l) levels = null;
    else if (!levels) levels = new Set([l]);
    else {
      levels = new Set(levels);
      if (levels.has(l)) levels.delete(l);
      else levels.add(l);
      if (!levels.size) levels = null;
    }
    saveLevelFilter(levels);
    const hidden = lessonOn !== null ? !lessonShown(lessonOn) : !exShown(idx);
    if (hidden && firstShownEx() >= 0) {
      load(firstShownEx());
      setListOpen(true);
    } else {
      renderList();
      renderHead();
    }
  }

  function renderList() {
    if (useSteps) return;
    solved = loadSolved();
    const cur = current();
    const groupDone = new Map<string, number>();
    const groupSize = new Map<string, number>();
    for (const e of exercises) {
      groupSize.set(e.theme, (groupSize.get(e.theme) ?? 0) + 1);
      if (solved.has(e.id)) groupDone.set(e.theme, (groupDone.get(e.theme) ?? 0) + 1);
    }
    let lastTheme: string | undefined;
    const rows = order
      .filter(visible)
      .map((it) => {
        const on = same(it, cur) ? ` aria-current="true"` : "";
        if (it.k !== undefined) {
          const p = lessons[it.k].part;
          return `<button class="tr-item tr-item--lesson" type="button" data-k="${it.k}"${on}>
            <span class="tr-item__ic">${icon("book-open")}</span>
            <span class="tr-item__t">${esc(p.title)}</span>
            <span class="tr-item__m">${esc(p.subtitle ?? "Lesson")}</span>
          </button>`;
        }
        const e = exercises[it.i];
        const head =
          grouped && e.theme !== lastTheme
            ? `<div class="tr-group"><span>${esc(e.theme)}</span><span>${groupDone.get(e.theme) ?? 0}/${groupSize.get(e.theme)}</span></div>`
            : "";
        lastTheme = e.theme;
        const ok = solved.has(e.id);
        const meta = [e.level ? `L${e.level}` : "", e.minutes ? `${e.minutes} min` : ""].filter(Boolean).join(" · ");
        return `${head}<button class="tr-item" type="button" data-i="${it.i}"${on}>
          <span class="tr-item__ic">${ok ? `<span class="tr-ok">${icon("check")}</span>` : `<span class="tr-todo"></span>`}</span>
          <span class="tr-item__t">${esc(exLabel(e))}</span>
          <span class="tr-item__m">${meta}</span>
        </button>`;
      })
      .join("");
    listEl.innerHTML =
      levelBar() +
      (rows || `<p class="ui-label tr-empty">No tasks at the chosen levels in this chapter.</p>`);
    paintIcons();
    listEl.querySelectorAll<HTMLButtonElement>("[data-lvl]").forEach((b) => (b.onclick = () => setLevel(Number(b.dataset.lvl))));
    listEl.querySelectorAll<HTMLButtonElement>(".tr-item").forEach((b) => {
      b.onclick = () => (b.dataset.k !== undefined ? showLesson(Number(b.dataset.k)) : load(Number(b.dataset.i)));
    });
  }

  // ── Lessons: the text in the panel, the next task's position on the board ─
  function showLesson(k: number) {
    stopReplay();
    stopTimer();
    lessonOn = k;
    disposeLesson?.();
    disposeLesson = renderLesson(lessonEl, lessons[k].part);
    const n = nextOf({ k });
    if (n) {
      const label = n.k !== undefined ? `Next: ${lessons[n.k].part.title}` : `Start ${exLabel(exercises[n.i])}`;
      lessonEl.insertAdjacentHTML(
        "beforeend",
        `<footer class="tr-lesson__foot"><button class="ui-btn ui-btn--primary" type="button" id="lesson-next"><span>${esc(label)}</span>${icon("chevron-right")}</button></footer>`,
      );
      lessonEl.querySelector<HTMLButtonElement>("#lesson-next")!.onclick = () => open(n);
    }
    // The board shows where the lesson leads: the next task's start, untouched.
    const ex = exercises[lessons[k].next ?? idx];
    const side: Color = ex.sideToMove === "w" ? "white" : "black";
    cg.set({ fen: ex.fen, orientation: side, turnColor: side, lastMove: undefined, movable: { color: undefined, dests: new Map() } });
    clearMarks();
    taskButtons.forEach((b) => (b.disabled = true));
    listOpen = false;
    listEl.hidden = true;
    taskEl.hidden = true;
    lessonEl.hidden = false;
    page.body.scrollTop = 0;
    renderHead();
    paintIcons();
    // Remembers the task the text leads into, so a reload lands there.
    onSelect?.(lessons[k].next ?? idx);
  }

  function hideLesson() {
    if (lessonOn === null) return;
    lessonOn = null;
    disposeLesson?.();
    disposeLesson = null;
    lessonEl.hidden = true;
    lessonEl.innerHTML = "";
    taskEl.hidden = false;
    taskButtons.forEach((b) => (b.disabled = false));
  }

  let solSteps: SolutionStep[] = [];
  let solIndex = 0;
  let inSolutionMode = false;

  // ── Clickable analysis (practice books): every placed move in the author's
  // text shows its position. A game's analysis runs on across its tasks, so
  // each task is linked after the ones before it in the same game.
  const linked = new Map<number, { html: string; moves: PlacedMove[] }>();
  function linkedSolution(i: number) {
    if (!linked.has(i)) {
      let s = i;
      while (s > 0 && exercises[s - 1].theme === exercises[i].theme) s--;
      const ctx: GameContext = [];
      for (let j = s; j <= i; j++) {
        const e = exercises[j];
        linked.set(j, linkMoves(e.explanation, e.fen, lineOf(e), ctx));
      }
    }
    return linked.get(i)!;
  }

  function showPlaced(btn: HTMLElement, m: PlacedMove) {
    fbEl.querySelectorAll(".mv--on").forEach((b) => b.classList.remove("mv--on"));
    btn.classList.add("mv--on");
    btn.scrollIntoView({ block: "nearest" });
    cg.set({
      fen: m.fen,
      lastMove: [m.from as Key, m.to as Key],
      turnColor: m.fen.split(" ")[1] === "w" ? "white" : "black",
      movable: { color: undefined, dests: new Map() },
    });
    clearMarks();
    playMoveSound(btn.textContent!.includes("x"));
  }

  /** Drawn arrows/circles and hint marks belong to one position: drop them on any change. */
  function clearMarks() {
    cg.setShapes([]);
    cg.setAutoShapes([]);
  }

  // ── Meta row: level, "time to think" countdown, mark as solved ──────────
  let timer: number | undefined;
  function stopTimer() {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  }
  const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  function renderMeta(ex: Exercise) {
    stopTimer();
    const isDone = solved.has(ex.id);
    metaEl.innerHTML =
      (ex.level ? `<span class="tr-chip">Level ${ex.level}</span>` : "") +
      (ex.minutes
        ? `<button class="tr-chip tr-chip--btn" id="ex-timer" type="button" title="Start the countdown">${icon("timer")}<span>${clock(ex.minutes * 60)}</span></button>`
        : "") +
      `<span class="bp__spacer"></span>
       <button class="tr-mark" id="tr-mark" type="button" aria-pressed="${isDone}">${icon(isDone ? "circle-check" : "circle")}<span>${isDone ? "Solved" : "Mark as solved"}</span></button>`;
    paintIcons();
    metaEl.querySelector<HTMLButtonElement>("#tr-mark")!.onclick = () => {
      if (solved.has(ex.id)) solved.delete(ex.id);
      else solved.add(ex.id);
      saveSolved(solved);
      renderMeta(ex);
      renderHead();
      onStatusChange?.();
    };
    const btn = metaEl.querySelector<HTMLButtonElement>("#ex-timer");
    if (!btn || !ex.minutes) return;
    btn.onclick = () => {
      if (timer !== undefined) return;
      let left = ex.minutes! * 60;
      btn.classList.add("tr-chip--on");
      timer = window.setInterval(() => {
        if (!btn.isConnected) return stopTimer();
        left--;
        btn.querySelector("span")!.textContent = left > 0 ? clock(left) : "Time's up";
        if (left <= 0) {
          stopTimer();
          btn.classList.replace("tr-chip--on", "tr-chip--up");
        }
      }, 1000);
    };
  }

  function setFeedback(html: string) {
    fbEl.innerHTML = html;
    paintIcons();
  }

  const isGuessTurn = () => !inSolutionMode && ply < line.length && (chess.turn() === "w") === (guess === "white");

  /** The moves played in this attempt, as a move list. */
  const movesHtml = () => moveGrid(exercises[idx].fen, playedSans, plainMove);

  const sideName = () => (guess === "white" ? "White" : "Black");
  function setPrompt() {
    if (completed || (line.length && ply >= line.length)) turnEl.textContent = "Solved";
    else if (inSolutionMode) turnEl.textContent = "Solution";
    else turnEl.textContent = `${sideName()} to play`;
  }

  function syncBoard(last?: [Key, Key]) {
    cg.set({
      fen: chess.fen(),
      turnColor: chess.turn() === "w" ? "white" : "black",
      lastMove: last,
      movable: {
        color: isGuessTurn() ? guess : undefined,
        dests: isGuessTurn() ? legalDests(chess) : new Map(),
      },
    });
    clearMarks();
  }

  // ── Solution: the author's analysis, the line as a move list, step controls
  function renderSolutionUI(ex: Exercise) {
    const last = solSteps.length - 1;
    const lichessUrl = `https://lichess.org/analysis/${solSteps[solIndex].fen.replace(/ /g, "_")}`;
    const banner = completed
      ? note(
          "ok",
          "Solved",
          "You played the whole line. The author's analysis is below.",
          `<button class="ui-btn ui-btn--primary" type="button" id="done-next"><span>${esc(nextLabel())}</span>${icon("chevron-right")}</button>`,
        )
      : "";
    const moves = moveGrid(
      ex.fen,
      solSteps.slice(1).map((s) => s.san!),
      (san, i) =>
        `<button class="ui-moves__m tr-mv" type="button" data-step="${i + 1}"${solIndex === i + 1 ? ` aria-current="true"` : ""}>${esc(san)}</button>`,
      "tr-sol__moves",
    );
    setFeedback(`${banner}
      <section class="tr-sol" aria-label="Solution">
        <div class="tr-sol__head">
          <span class="ui-label">Solution</span>
          <span class="ui-label">${solIndex ? `Move ${solIndex} of ${last}` : "Start position"}</span>
        </div>
        ${moves}
        <div class="tr-sol__nav">
          <button class="ui-btn ui-btn--icon" type="button" id="sol-first" title="Start position (Home)" aria-label="Start position" ${solIndex === 0 ? "disabled" : ""}>${icon("chevrons-left")}</button>
          <button class="ui-btn ui-btn--icon" type="button" id="sol-prev" title="Previous move (←)" aria-label="Previous move" ${solIndex === 0 ? "disabled" : ""}>${icon("chevron-left")}</button>
          <button class="ui-btn ui-btn--icon" type="button" id="sol-next" title="Next move (→)" aria-label="Next move" ${solIndex === last ? "disabled" : ""}>${icon("chevron-right")}</button>
          <button class="ui-btn ui-btn--icon" type="button" id="sol-last" title="Final position (End)" aria-label="Final position" ${solIndex === last ? "disabled" : ""}>${icon("chevrons-right")}</button>
          <span class="bp__spacer"></span>
          <a class="ui-btn ui-btn--ghost" href="${lichessUrl}" target="_blank" rel="noopener noreferrer" title="Analyse this position on Lichess">${icon("external-link")}<span>Lichess</span></a>
        </div>
        <div class="tr-sol__text">${ex.label ? linkedSolution(idx).html : ex.explanation}</div>
      </section>`);

    if (ex.label) {
      const { moves: placed } = linkedSolution(idx);
      fbEl.querySelectorAll<HTMLElement>(".tr-sol__text .mv").forEach((b) => {
        b.addEventListener("click", () => showPlaced(b, placed[Number(b.dataset.mv)]));
      });
    }
    fbEl.querySelector<HTMLButtonElement>("#done-next")?.addEventListener("click", goNext);
    fbEl.querySelectorAll<HTMLButtonElement>(".tr-mv").forEach((b) => (b.onclick = () => goToSolStep(Number(b.dataset.step))));
    fbEl.querySelector<HTMLButtonElement>("#sol-first")!.onclick = () => goToSolStep(0);
    fbEl.querySelector<HTMLButtonElement>("#sol-prev")!.onclick = () => goToSolStep(solIndex - 1);
    fbEl.querySelector<HTMLButtonElement>("#sol-next")!.onclick = () => goToSolStep(solIndex + 1);
    fbEl.querySelector<HTMLButtonElement>("#sol-last")!.onclick = () => goToSolStep(last);
  }

  function goToSolStep(targetIdx: number) {
    if (targetIdx < 0 || targetIdx >= solSteps.length) return;
    solIndex = targetIdx;
    const s = solSteps[solIndex];
    cg.set({
      fen: s.fen,
      lastMove: s.from && s.to ? [s.from, s.to] : undefined,
      turnColor: new Chess(s.fen).turn() === "w" ? "white" : "black",
      movable: { color: undefined, dests: new Map() },
    });
    clearMarks();
    if (s.san) playMoveSound(s.isCapture ?? false);
    renderSolutionUI(exercises[idx]);
  }

  // auto-play the opponent's reply after a correct guess
  function autoReply() {
    if (ply < line.length && (chess.turn() === "w") !== (guess === "white")) {
      const mv = chess.move(line[ply]);
      if (mv) {
        playMoveSound(mv.captured !== undefined || mv.san.includes("x"));
        playedSans.push(mv.san);
        ply++;
        syncBoard([mv.from as Key, mv.to as Key]);
      }
    }
  }

  /** Credit the exercise — only once the whole solution line has been played. */
  function markSolved(ex: Exercise) {
    if (!solved.has(ex.id)) {
      solved.add(ex.id);
      saveSolved(solved);
      renderMeta(ex);
      renderHead();
      onStatusChange?.();
    }
  }

  function onUserMove(ex: Exercise, orig: Key, dest: Key) {
    const expected = line[ply];
    const probe = new Chess(chess.fen());
    let san: string | null = null;
    try {
      san = probe.move({ from: orig as Square, to: dest as Square, promotion: "q" })?.san ?? null;
    } catch {
      san = null;
    }
    if (!san) return syncBoard();

    // Checkmate ends the task whatever the line says: mating puzzles often have
    // a second mate (or a quicker one), and it must not be marked wrong.
    const mates = norm(san) !== norm(expected) && probe.isCheckmate();
    // A one-move task may have several right answers: any move in
    // `ex.solution` completes it (e.g. two different stalemate sacrifices).
    const alternative =
      line.length === 1 && norm(san) !== norm(expected) && ex.solution.some((s) => norm(s) === norm(san));
    if (mates || alternative) {
      const mv = chess.move(san)!;
      playMoveSound(mv.captured !== undefined);
      playedSans.push(mv.san);
      ply = line.length;
      return finishLine(ex);
    }

    if (norm(san) === norm(expected)) {
      const mv = chess.move(expected)!;
      playMoveSound(mv.captured !== undefined || mv.san.includes("x"));
      playedSans.push(mv.san);
      const first = ply === 0;
      ply++;
      if (ply >= line.length) return finishLine(ex);
      syncBoard([mv.from as Key, mv.to as Key]);
      autoReply();
      // The line can end on the opponent's reply: then the task is done too.
      if (ply >= line.length) return finishLine(ex);
      // A short plan helps after the first move; a full analysis (labelled
      // practice tasks) would give the rest of the line away, so it waits.
      setFeedback(
        note("ok", first ? `Correct: ${esc(mv.san)}` : esc(mv.san), first && !ex.label ? ex.explanation : "", "") +
          `<p class="ui-label">Keep going: find the next move.</p>` +
          movesHtml(),
      );
      setPrompt();
    } else {
      wrongMove(ex, san, probe.fen());
    }
  }

  /** Whole line played: credit it, then show the analysis and the way on. */
  let completed = false;
  function finishLine(ex: Exercise) {
    markSolved(ex);
    completed = true;
    solSteps = buildSolutionSteps(ex);
    solIndex = solSteps.length - 1;
    inSolutionMode = true;
    const s = solSteps[solIndex];
    cg.set({ fen: s.fen, lastMove: s.from && s.to ? [s.from, s.to] : undefined, movable: { color: undefined, dests: new Map() } });
    clearMarks();
    renderSolutionUI(ex);
    page.body.scrollTop = 0;
    setPrompt();
  }

  /** The next task — via any of the book's text printed before it. */
  function goNext() {
    const n = nextOf(current());
    if (n) open(n);
    else load(Math.max(firstShownEx(), 0));
  }
  function goPrev() {
    const p = prevOf(current());
    if (p) open(p);
  }

  function nextLabel(): string {
    const n = nextOf({ i: idx });
    if (!n) return "Back to the first task";
    if (n.k !== undefined) return `Next: ${lessons[n.k].part.title}`;
    const e = exercises[n.i];
    // Same theme and named players: the next task is from the same game.
    return e.theme === exercises[idx].theme && e.white ? `The game continues: ${exLabel(e)}` : `Next: ${exLabel(e)}`;
  }

  // ── A move that isn't the solution: if the author analyses it, show his
  // verdict and play his refutation on the board, then let the student retry.
  let replayTimer: number | undefined;
  function stopReplay() {
    if (replayTimer !== undefined) clearTimeout(replayTimer);
    replayTimer = undefined;
  }

  function bookAnswer(ex: Exercise, before: string, after: string) {
    if (!ex.label) return null;
    const { html, moves } = linkedSolution(idx);
    const k = moves.findIndex((m) => posKey(m.before) === posKey(before) && posKey(m.fen) === posKey(after));
    if (k < 0) return null;
    const bookLine = [k];
    // Follow the line past its bracketed sidelines: the next move printed from
    // the position the line has reached continues it.
    for (let j = k + 1; j < moves.length && bookLine.length < 16; j++) {
      if (posKey(moves[j].before) === posKey(moves[bookLine[bookLine.length - 1]].fen)) bookLine.push(j);
    }
    const doc = document.createElement("div");
    doc.innerHTML = html;
    const btn = doc.querySelector<HTMLElement>(`[data-mv="${k}"]`)!;
    const word = btn.textContent ?? "";
    const para = btn.closest("p")?.outerHTML ?? "";
    const mark = word.replace(/[.,;:]$/, "").match(/(\?\?|\?!|!\?|!!|\?|!)$/)?.[1] ?? "";
    return { line: bookLine, para, mark, moves };
  }

  /** Back to the position before the wrong move, ready for another try. */
  function retry() {
    stopReplay();
    setFeedback(movesHtml());
    syncBoard(lastPlayed());
  }

  function wrongMove(ex: Exercise, san: string, after: string) {
    const before = chess.fen();
    const book = bookAnswer(ex, before, after);
    if (!book) {
      // Show the move for a moment, then take it back.
      const mv = new Chess(before).move(san);
      cg.set({ fen: after, lastMove: [mv.from as Key, mv.to as Key], movable: { color: undefined, dests: new Map() } });
      setFeedback(
        note("bad", `${esc(san)} isn't the solution`, "The author doesn't analyse this move. Look again, or take a hint.") +
          movesHtml(),
      );
      replayTimer = window.setTimeout(() => {
        replayTimer = undefined;
        syncBoard(lastPlayed());
      }, 700);
      return;
    }
    const bad = book.mark.includes("?");
    const title = bad
      ? `${esc(san + book.mark)} doesn't work`
      : book.mark.includes("!")
        ? `${esc(san + book.mark)} is good too, but not the main line`
        : `The author analyses ${esc(san + book.mark)}`;
    setFeedback(
      note(
        bad ? "bad" : "info",
        title,
        `<div class="book-note">${book.para}</div>`,
        `<button class="ui-btn ui-btn--primary" type="button" id="bk-retry">${icon("rotate-ccw")}<span>Try again</span></button>
         <button class="ui-btn" type="button" id="bk-replay">${icon("play")}<span>Replay</span></button>`,
      ) + movesHtml(),
    );
    fbEl.querySelectorAll<HTMLElement>(".book-note .mv").forEach((b) => {
      // Ids in the note are the solution's move indexes.
      b.addEventListener("click", () => {
        stopReplay();
        showPlaced(b, book.moves[Number(b.dataset.mv)]);
      });
    });
    const play = () => {
      stopReplay();
      let n = 0;
      const step = () => {
        const m = book.moves[book.line[n]];
        const b = fbEl.querySelector<HTMLElement>(`.book-note [data-mv="${book.line[n]}"]`);
        if (b) showPlaced(b, m);
        else {
          cg.set({ fen: m.fen, lastMove: [m.from as Key, m.to as Key], movable: { color: undefined, dests: new Map() } });
          clearMarks();
          playMoveSound(false);
        }
        if (++n < book.line.length) replayTimer = window.setTimeout(step, 900);
        else replayTimer = undefined;
      };
      step();
    };
    fbEl.querySelector<HTMLButtonElement>("#bk-replay")!.onclick = play;
    fbEl.querySelector<HTMLButtonElement>("#bk-retry")!.onclick = retry;
    play();
  }

  /** The last move played on the board in the current attempt, for highlighting. */
  function lastPlayed(): [Key, Key] | undefined {
    const h = chess.history({ verbose: true });
    const m = h[h.length - 1];
    return m ? [m.from as Key, m.to as Key] : undefined;
  }

  function load(i: number) {
    stopReplay();
    completed = false;
    hideLesson();
    idx = i;
    const ex = exercises[i];
    chess = new Chess(ex.fen);
    line = lineOf(ex);
    ply = 0;
    playedSans = [];
    solSteps = [];
    solIndex = 0;
    inSolutionMode = false;
    guess = ex.sideToMove === "w" ? "white" : "black";

    const who = ex.white ? `${ex.white} – ${ex.black}` : useSteps ? "" : ex.theme.split(" · ").pop();
    titleEl.textContent = [exLabel(ex), who].filter(Boolean).join(" · ");
    sideEl.className = `tr-side tr-side--${guess}`;
    setPrompt();
    const how = !line.length
      ? "Calculate it in your head, then show the solution."
      : ex.line
        ? "Find the moves. The opponent replies automatically."
        : "Find the best move.";
    hintEl.textContent = ex.prompt ? `${ex.prompt} ${how}` : how;
    const intro = text?.intro.get(ex.id);
    setFeedback(
      intro
        ? `<details class="tr-intro" open><summary>From the book, before this game</summary><div class="tr-intro__body">${intro}</div></details>`
        : "",
    );
    solved = loadSolved();
    renderMeta(ex);

    const cfg = {
      fen: ex.fen,
      // Play from the solver's side of the board, so "forward" is up the screen.
      orientation: guess,
      turnColor: guess,
      lastMove: undefined,
      highlight: { lastMove: true, check: true },
      movable: {
        free: false,
        // Nothing to check a move against: the board just shows the position.
        color: line.length ? guess : undefined,
        dests: legalDests(chess),
        showDests: true,
        events: { after: (from: Key, to: Key) => onUserMove(ex, from, to) },
      },
      drawable: { enabled: true, visible: true, defaultSnapToValidMove: true, eraseOnClick: false },
    };
    if (cg) {
      cg.set(cfg);
      clearMarks();
    } else {
      cg = Chessground(boardEl, cfg);
      boardEl.addEventListener("contextmenu", (e) => e.preventDefault());
      // chessground sizes itself from the wrap's rect at init; re-measure
      // whenever the board square changes size.
      resize = new ResizeObserver(() => cg.redrawAll());
      resize.observe(boardEl);
    }
    listOpen = false;
    listEl.hidden = true;
    page.body.scrollTop = 0;
    renderHead();
    onSelect?.(i);
  }

  function showHint() {
    if (lessonOn !== null) return;
    if (inSolutionMode) return;
    if (!isGuessTurn() || ply >= line.length) return;
    const probe = new Chess(chess.fen());
    const mv = probe.move(norm(line[ply]));
    if (mv) {
      cg.setShapes([{ orig: mv.from as Key, brush: "green" }]);
      setFeedback(note("info", "Hint", `Look at your piece on <b>${mv.from}</b>.`) + movesHtml());
    }
  }

  function showSolution() {
    if (lessonOn !== null) return;
    stopReplay();
    solSteps = buildSolutionSteps(exercises[idx]);
    inSolutionMode = true;
    setPrompt();
    // Jump to the first move if there is one, else the start.
    goToSolStep(solSteps.length > 1 ? 1 : 0);
  }

  $<HTMLButtonElement>("#reset").onclick = () => load(idx);
  $<HTMLButtonElement>("#prev").onclick = goPrev;
  $<HTMLButtonElement>("#next").onclick = goNext;
  $<HTMLButtonElement>("#hint-btn").onclick = showHint;
  $<HTMLButtonElement>("#solve").onclick = showSolution;

  const onKey = (e: KeyboardEvent) => {
    // Leave browser and app shortcuts (Cmd+R, Cmd/Ctrl+K) and open dialogs alone.
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.querySelector("dialog[open]")) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (lessonOn !== null) return;
    // Arrow keys step through moves only; they never switch to another task.
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      if (inSolutionMode) goToSolStep(solIndex + (e.key === "ArrowLeft" ? -1 : 1));
    } else if (e.key === "Home" && inSolutionMode) {
      e.preventDefault();
      goToSolStep(0);
    } else if (e.key === "End" && inSolutionMode) {
      e.preventDefault();
      goToSolStep(solSteps.length - 1);
    } else if (e.key === "r" || e.key === "R") {
      e.preventDefault();
      load(idx);
    } else if (e.key === "h" || e.key === "H") {
      e.preventDefault();
      showHint();
    } else if (e.key === "s" || e.key === "S") {
      e.preventDefault();
      showSolution();
    }
  };
  window.addEventListener("keydown", onKey);

  boardEl.tabIndex = 0;
  if (!exShown(idx) && firstShownEx() >= 0) idx = firstShownEx();
  load(idx);
  // A chapter opens with the author's introduction, like the book.
  const first = order.find(visible);
  if (idx === firstShownEx() && first?.k !== undefined) showLesson(first.k);
  paintIcons();

  return () => {
    window.removeEventListener("keydown", onKey);
    stopReplay();
    stopTimer();
    disposeLesson?.();
    resize?.disconnect();
    cg?.destroy();
  };
}
