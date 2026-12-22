// App-wide keyboard shortcuts, and the "?" sheet that lists them.
//
//   Cmd/Ctrl+K, /   command palette
//   G then L/G/S/A/P   go to Library, Games, Study, Analysis, Play
//   ?               this list
//   [               show or hide the sidebar
//
// Screens keep their own keys (the trainer's R/H/S, Analysis's F, arrows).
// The listener runs in the capture phase so a "G then S" sequence can claim
// the S before the trainer reads it as "show solution".

import { isPaletteOpen, openPalette } from "./palette";

export type GoKey = "l" | "g" | "s" | "a" | "p";

interface ShortcutOptions {
  go: (key: GoKey) => void;
  /** "[": show or hide the sidebar. */
  toggleNav: () => void;
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
/** "⌘K" on a Mac, "Ctrl K" elsewhere. */
export const MOD_K = isMac ? "⌘K" : "Ctrl K";

const GO_TIMEOUT = 1200;

function typing(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement ||
    !!el?.isContentEditable
  );
}

export function initShortcuts(opts: ShortcutOptions): void {
  let goPending = 0;

  window.addEventListener(
    "keydown",
    (e) => {
      // Cmd/Ctrl+K works everywhere, even from a text field.
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!isPaletteOpen()) openPalette();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      if (document.querySelector("dialog[open]")) return;

      const key = e.key.toLowerCase();
      if (goPending) {
        window.clearTimeout(goPending);
        goPending = 0;
        if (key === "l" || key === "g" || key === "s" || key === "a" || key === "p") {
          e.preventDefault();
          e.stopImmediatePropagation();
          opts.go(key);
          return;
        }
      }
      if (key === "g" && !e.shiftKey) {
        goPending = window.setTimeout(() => (goPending = 0), GO_TIMEOUT);
        e.stopImmediatePropagation();
        return;
      }
      if (e.key === "/") {
        e.preventDefault();
        e.stopImmediatePropagation();
        openPalette();
        return;
      }
      if (e.key === "[") {
        e.preventDefault();
        e.stopImmediatePropagation();
        opts.toggleNav();
        return;
      }
      if (e.key === "?") {
        e.preventDefault();
        e.stopImmediatePropagation();
        openShortcutsHelp();
      }
    },
    { capture: true },
  );
}

const SECTIONS: { title: string; rows: [string, string[]][] }[] = [
  {
    title: "Anywhere",
    rows: [
      ["Command palette", [MOD_K]],
      ["Search", ["/"]],
      ["Keyboard shortcuts", ["?"]],
      ["Show or hide the sidebar", ["["]],
      ["Go to Library", ["G", "L"]],
      ["Go to Games", ["G", "G"]],
      ["Go to Study", ["G", "S"]],
      ["Go to Analysis", ["G", "A"]],
      ["Go to Play", ["G", "P"]],
    ],
  },
  {
    title: "Puzzles",
    rows: [
      ["Hint", ["H"]],
      ["Show solution", ["S"]],
      ["Restart", ["R"]],
      ["Step through the solution", ["←", "→"]],
    ],
  },
  {
    title: "Analysis and Study",
    rows: [
      ["Previous / next move", ["←", "→"]],
      ["Switch variation", ["↑", "↓"]],
      ["First / last move", ["Home", "End"]],
      ["Flip board", ["F"]],
    ],
  },
];

let help: HTMLDialogElement | null = null;

export function openShortcutsHelp(): void {
  if (!help) {
    help = document.createElement("dialog");
    help.className = "keys";
    help.setAttribute("aria-labelledby", "keys-title");
    help.innerHTML = `
      <div class="keys__box">
        <header class="keys__head">
          <h2 class="keys__title" id="keys-title">Keyboard shortcuts</h2>
          <button class="ui-btn ui-btn--ghost" type="button" data-close>Close <kbd>Esc</kbd></button>
        </header>
        <div class="keys__body">
          ${SECTIONS.map(
            (s) => `<section class="keys__sec">
              <h3 class="ui-label">${s.title}</h3>
              ${s.rows
                .map(
                  ([label, keys]) => `<div class="keys__row"><span>${label}</span><span class="keys__k">${keys
                    .map((k) => `<kbd>${k}</kbd>`)
                    .join(keys.length > 1 && label.startsWith("Go") ? `<span class="keys__then">then</span>` : "")}</span></div>`,
                )
                .join("")}
            </section>`,
          ).join("")}
        </div>
      </div>`;
    document.body.append(help);
    help.querySelector("[data-close]")!.addEventListener("click", () => help!.close());
    help.addEventListener("click", (e) => {
      if (e.target === help) help!.close();
    });
  }
  if (!help.open) help.showModal();
}
