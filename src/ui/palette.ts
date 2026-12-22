// The command palette (Cmd/Ctrl+K): jump to any area, book or topic, or run
// an action, from the keyboard. main.ts supplies the commands through
// setCommandProvider(); it's asked again each time the palette opens, so the
// list always reflects where you are.

import { icon, paintIcons } from "../icons";

export interface Command {
  id: string;
  /** Section heading: "Go to", "Books", "Topics", "Actions". */
  group: string;
  label: string;
  /** Muted text on the right, e.g. the book a topic belongs to. */
  meta?: string;
  /** Keyboard shortcut shown on the right, one key per entry: ["G", "L"]. */
  keys?: string[];
  /** Extra words to match on that aren't shown. */
  keywords?: string;
  /** Only listed once something is typed (long lists such as topics). */
  searchOnly?: boolean;
  run: () => void;
}

const MAX_RESULTS = 60;

let provider: () => Command[] = () => [];
let dialog: HTMLDialogElement | null = null;
let input: HTMLInputElement;
let list: HTMLElement;
let all: Command[] = [];
let shown: Command[] = [];
let active = 0;

export function setCommandProvider(fn: () => Command[]): void {
  provider = fn;
}

export function isPaletteOpen(): boolean {
  return !!dialog?.open;
}

export function openPalette(): void {
  build();
  if (dialog!.open) return;
  all = provider();
  input.value = "";
  update();
  dialog!.showModal();
  input.focus();
}

export function closePalette(): void {
  if (dialog?.open) dialog.close();
}

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** 0 = no match. Every typed word must appear; label matches rank first. */
function score(c: Command, q: string): number {
  if (!q) return c.searchOnly ? 0 : 1;
  const words = q.split(/\s+/).filter(Boolean);
  const hay = `${c.label} ${c.meta ?? ""} ${c.group} ${c.keywords ?? ""}`.toLowerCase();
  if (!words.every((w) => hay.includes(w))) return 0;
  const label = c.label.toLowerCase();
  if (label === q) return 100;
  if (label.startsWith(q)) return 60;
  if (label.split(/[\s·/-]+/).some((w) => w.startsWith(words[0]))) return 30;
  if (label.includes(words[0])) return 15;
  return 5;
}

function update(): void {
  const q = input.value.trim().toLowerCase();
  const scored = all
    .map((c, i) => ({ c, s: score(c, q), i }))
    .filter((x) => x.s > 0);
  if (q) {
    // Groups ordered by their best match; inside a group, best first.
    const best = new Map<string, number>();
    for (const x of scored) best.set(x.c.group, Math.max(best.get(x.c.group) ?? 0, x.s));
    scored.sort((a, b) => best.get(b.c.group)! - best.get(a.c.group)! || b.s - a.s || a.i - b.i);
    // Keep each group together after the sort above.
    const order = [...new Set(scored.map((x) => x.c.group))];
    scored.sort((a, b) => order.indexOf(a.c.group) - order.indexOf(b.c.group) || b.s - a.s || a.i - b.i);
  }
  shown = scored.slice(0, MAX_RESULTS).map((x) => x.c);
  active = 0;
  render();
}

function render(): void {
  if (!shown.length) {
    list.innerHTML = `<p class="pal__empty">No matches</p>`;
    input.removeAttribute("aria-activedescendant");
    return;
  }
  let prev = "";
  list.innerHTML = shown
    .map((c, i) => {
      const head = c.group !== prev ? `<div class="pal__group" role="presentation">${esc(c.group)}</div>` : "";
      prev = c.group;
      const keys = c.keys?.length ? `<span class="pal__keys">${c.keys.map((k) => `<kbd>${esc(k)}</kbd>`).join("")}</span>` : "";
      const meta = c.meta ? `<span class="pal__meta">${esc(c.meta)}</span>` : "";
      return `${head}<div class="pal__item" role="option" id="pal-${i}" data-i="${i}" aria-selected="${i === active}">
        <span class="pal__label">${esc(c.label)}</span>${meta}${keys}
      </div>`;
    })
    .join("");
  setActive(active, false);
}

function setActive(i: number, scroll = true): void {
  if (!shown.length) return;
  active = (i + shown.length) % shown.length;
  list.querySelectorAll<HTMLElement>(".pal__item").forEach((el) => {
    el.setAttribute("aria-selected", String(Number(el.dataset.i) === active));
  });
  input.setAttribute("aria-activedescendant", `pal-${active}`);
  if (scroll) list.querySelector(`#pal-${active}`)?.scrollIntoView({ block: "nearest" });
}

function runActive(i = active): void {
  const c = shown[i];
  if (!c) return;
  closePalette();
  c.run();
}

function build(): void {
  if (dialog) return;
  dialog = document.createElement("dialog");
  dialog.className = "pal";
  dialog.setAttribute("aria-label", "Command palette");
  dialog.innerHTML = `
    <div class="pal__box">
      <div class="pal__search">
        ${icon("search")}
        <input class="pal__input" type="text" role="combobox" aria-expanded="true" aria-controls="pal-list"
          aria-autocomplete="list" aria-label="Search pages, books, topics and actions"
          placeholder="Search pages, books, topics, actions…" autocomplete="off" spellcheck="false" />
        <kbd>Esc</kbd>
      </div>
      <div class="pal__list" id="pal-list" role="listbox" aria-label="Results"></div>
      <div class="pal__foot">
        <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
        <span><kbd>↵</kbd> open</span>
        <span><kbd>?</kbd> all shortcuts</span>
      </div>
    </div>`;
  document.body.append(dialog);
  paintIcons();
  input = dialog.querySelector<HTMLInputElement>(".pal__input")!;
  list = dialog.querySelector<HTMLElement>(".pal__list")!;

  input.addEventListener("input", update);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || (e.key === "n" && e.ctrlKey)) {
      e.preventDefault();
      setActive(active + 1);
    } else if (e.key === "ArrowUp" || (e.key === "p" && e.ctrlKey)) {
      e.preventDefault();
      setActive(active - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      runActive();
    }
  });
  // Hover follows the pointer, not the scroll, so the list doesn't jump.
  list.addEventListener("pointermove", (e) => {
    const el = (e.target as Element).closest<HTMLElement>(".pal__item");
    if (el && Number(el.dataset.i) !== active) setActive(Number(el.dataset.i), false);
  });
  list.addEventListener("click", (e) => {
    const el = (e.target as Element).closest<HTMLElement>(".pal__item");
    if (el) runActive(Number(el.dataset.i));
  });
  // A click on the backdrop (outside the box) closes it.
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) closePalette();
  });
}
