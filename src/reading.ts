// The book's own text inside the trainer: the author's prose (chapter and topic
// introductions) as lessons between the tasks, and each game's opening remarks.
import { Chessground } from "chessground";
import type { Api } from "chessground/api";
import type { Exercise, ReadingBlock, ReadingPart } from "./types";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** How a practice chapter's text sits around its tasks. */
export interface ChapterText {
  /** Prose parts printed before an exercise (by exercise id), in order. */
  before: Map<string, ReadingPart[]>;
  /** Prose after the chapter's last task. */
  after: ReadingPart[];
  /** A game's remarks before its first diagram, keyed by its first task's id. */
  intro: Map<string, string>;
}

const isIntroPara = (b: ReadingBlock) => b.t === "p" && !b.html.includes("rd-meta");

export function chapterText(parts: ReadingPart[], exercises: Exercise[]): ChapterText {
  const ids = new Set(exercises.map((e) => e.id));
  const before = new Map<string, ReadingPart[]>();
  const intro = new Map<string, string>();
  let pending: ReadingPart[] = [];
  for (const p of parts) {
    if (!p.game) {
      pending.push(p);
      continue;
    }
    const first = p.blocks.find((b) => b.t === "board" && b.task?.id && ids.has(b.task.id));
    // A game with no task here is covered elsewhere (an annotated game).
    if (!first || first.t !== "board") continue;
    const id = first.task!.id!;
    if (pending.length) before.set(id, pending);
    pending = [];
    const head = p.blocks.slice(0, p.blocks.indexOf(first)).filter(isIntroPara);
    if (head.length) intro.set(id, head.map((b) => (b as { html: string }).html).join(""));
  }
  return { before, after: pending, intro };
}

/** Render a prose part as an article; returns a cleanup for its boards. */
export function renderLesson(el: HTMLElement, part: ReadingPart): () => void {
  const block = (b: ReadingBlock, k: number): string => {
    switch (b.t) {
      case "h":
        return `<h3 class="rd-h">${esc(b.text)}</h3>`;
      case "p":
        return b.html;
      case "sol":
        return `<details class="rd-sol"><summary>Show analysis</summary><div class="rd-sol__body">${b.html}</div></details>`;
      case "board": {
        const side = b.side === "w" ? "White to move" : b.side === "b" ? "Black to move" : "";
        return `<figure class="rd-fig">
          ${b.fen ? `<div class="rd-board"><div class="rd-cg" data-k="${k}"></div></div>` : ""}
          <figcaption class="rd-cap">${side}</figcaption>
        </figure>`;
      }
    }
  };
  el.innerHTML = `
    <header class="rd-head">
      <p class="rd-head__k">${esc(part.subtitle ?? "From the book")}</p>
      <h2 class="rd-head__t">${esc(part.title)}</h2>
    </header>
    ${part.blocks.map(block).join("")}`;
  const boards: Api[] = [];
  el.querySelectorAll<HTMLElement>(".rd-cg[data-k]").forEach((cgEl) => {
    const b = part.blocks[Number(cgEl.dataset.k)] as Extract<ReadingBlock, { t: "board" }>;
    const cg = Chessground(cgEl, {
      fen: b.fen,
      orientation: b.side === "b" ? "black" : "white",
      viewOnly: true,
      drawable: { enabled: false, visible: false },
    });
    boards.push(cg);
    new ResizeObserver(() => cg.redrawAll()).observe(cgEl);
  });
  return () => boards.forEach((b) => b.destroy());
}
