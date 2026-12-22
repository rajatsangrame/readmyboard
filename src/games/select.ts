// A custom dropdown, because a native <select> can't be styled when open.
//
// `appearance: none` only reaches the closed control; the popup list is drawn
// by the operating system, so on macOS it arrives dark and square-cornered in
// the middle of a light, rounded UI. The only fix is to draw the list.
//
// This is an *enhancer*, not a replacement: the original <select> stays in the
// DOM as the source of truth, and selecting an option writes to it and fires a
// real `change` event. Every existing `el.onchange` handler keeps working, and
// nothing above this file knows the difference.

import { paintIcons } from "../icons";

/** Closes whichever dropdown is open, if any. Only one ever is. */
let closeOpen: (() => void) | null = null;

let uid = 0;

/** Upgrades every un-enhanced <select> under `root`. Safe to call repeatedly. */
export function enhanceSelects(root: ParentNode = document): void {
  root
    .querySelectorAll<HTMLSelectElement>("select:not([data-sel])")
    .forEach(enhance);
}

/** paintIcons + enhanceSelects — what every render in this section needs. */
export function repaint(root: ParentNode = document): void {
  paintIcons();
  enhanceSelects(root);
}

function enhance(native: HTMLSelectElement): void {
  native.dataset.sel = "1";
  const id = `sel${++uid}`;

  const wrap = document.createElement("div");
  wrap.className = "sel";
  native.parentNode!.insertBefore(wrap, native);
  wrap.appendChild(native);

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "sel__btn";
  btn.setAttribute("aria-haspopup", "listbox");
  btn.setAttribute("aria-expanded", "false");
  btn.innerHTML = `<span class="sel__label"></span><span class="sel__chev" aria-hidden="true"></span>`;
  wrap.appendChild(btn);

  const pop = document.createElement("div");
  pop.className = "sel__pop";
  pop.id = `${id}-pop`;
  pop.setAttribute("role", "listbox");
  pop.hidden = true;
  wrap.appendChild(pop);

  const options = [...native.options];
  options.forEach((o, i) => {
    const row = document.createElement("div");
    row.className = "sel__opt";
    row.id = `${id}-o${i}`;
    row.setAttribute("role", "option");
    row.dataset.value = o.value;
    row.innerHTML = `<span class="sel__tick" aria-hidden="true"></span><span class="sel__txt"></span>`;
    // textContent, not innerHTML: option labels carry opening names from the
    // chess.com API and a username could contain markup.
    row.querySelector(".sel__txt")!.textContent = o.textContent ?? "";
    pop.appendChild(row);
  });

  const rows = [...pop.querySelectorAll<HTMLElement>(".sel__opt")];
  const label = btn.querySelector<HTMLElement>(".sel__label")!;
  /** Index the keyboard is on while open — not yet the chosen one. */
  let active = Math.max(native.selectedIndex, 0);

  function syncLabel(): void {
    const sel = options[native.selectedIndex];
    label.textContent = sel?.textContent ?? "";
    rows.forEach((r, i) => {
      const on = i === native.selectedIndex;
      r.classList.toggle("sel__opt--on", on);
      r.setAttribute("aria-selected", String(on));
    });
  }

  function setActive(i: number): void {
    active = Math.min(Math.max(i, 0), rows.length - 1);
    rows.forEach((r, n) =>
      r.classList.toggle("sel__opt--active", n === active),
    );
    btn.setAttribute("aria-activedescendant", rows[active].id);
    rows[active].scrollIntoView({ block: "nearest" });
  }

  /**
   * A <dialog> has `overflow: auto` from the UA stylesheet, and an absolutely
   * positioned descendant counts toward its scrollable overflow — so the popup
   * both grew a scrollbar on the dialog and got clipped at its edge. Inside a
   * dialog the popup is positioned against the viewport instead, which neither
   * inflates the scroll height nor gets cut off.
   */
  const dialogHost = () => wrap.closest("dialog");

  function placeFixed(): void {
    const r = btn.getBoundingClientRect();
    const wanted = Math.min(pop.scrollHeight + 2, 280);
    const below = window.innerHeight - r.bottom;
    const flip = below < wanted + 12 && r.top > below;

    pop.style.position = "fixed";
    pop.style.left = `${Math.round(r.left)}px`;
    pop.style.minWidth = `${Math.round(r.width)}px`;
    if (flip) {
      pop.style.top = "auto";
      pop.style.bottom = `${Math.round(window.innerHeight - r.top + 5)}px`;
    } else {
      pop.style.bottom = "auto";
      pop.style.top = `${Math.round(r.bottom + 5)}px`;
    }
  }

  function clearFixed(): void {
    pop.style.position = "";
    pop.style.left = "";
    pop.style.top = "";
    pop.style.bottom = "";
    pop.style.minWidth = "";
  }

  function open(): void {
    if (!pop.hidden) return;
    closeOpen?.();
    closeOpen = close;

    pop.hidden = false;
    wrap.classList.add("sel--open");
    btn.setAttribute("aria-expanded", "true");
    setActive(native.selectedIndex);

    const dlg = dialogHost();
    if (dlg) {
      placeFixed();
      // If the dialog itself scrolls, follow the trigger rather than closing.
      dlg.addEventListener("scroll", placeFixed, true);
    } else {
      // Flip above when there isn't room below — a filter row near the bottom
      // of a long list would otherwise open off-screen.
      const room = window.innerHeight - btn.getBoundingClientRect().bottom;
      wrap.classList.toggle(
        "sel--up",
        room < Math.min(pop.scrollHeight + 16, 280),
      );
    }

    document.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("resize", close);
    // Page scrolling deliberately does NOT close it: outside a dialog the popup
    // sits in the trigger's own wrapper, so it travels with the control.
  }

  function close(): void {
    if (pop.hidden) return;
    pop.hidden = true;
    wrap.classList.remove("sel--open", "sel--up");
    btn.setAttribute("aria-expanded", "false");
    btn.removeAttribute("aria-activedescendant");
    if (closeOpen === close) closeOpen = null;
    document.removeEventListener("pointerdown", onOutside, true);
    window.removeEventListener("resize", close);
    dialogHost()?.removeEventListener("scroll", placeFixed, true);
    clearFixed();
  }

  function onOutside(e: Event): void {
    if (!wrap.contains(e.target as Node)) close();
  }

  function choose(i: number): void {
    const changed = native.selectedIndex !== i;
    native.selectedIndex = i;
    syncLabel();
    close();
    btn.focus();
    // A real event, so callers keep using `el.onchange` as if it were native.
    if (changed) native.dispatchEvent(new Event("change", { bubbles: true }));
  }

  btn.addEventListener("click", () => (pop.hidden ? open() : close()));

  btn.addEventListener("keydown", (e) => {
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp":
        e.preventDefault();
        if (pop.hidden) open();
        else setActive(active + (e.key === "ArrowDown" ? 1 : -1));
        break;
      case "Home":
      case "End":
        if (pop.hidden) return;
        e.preventDefault();
        setActive(e.key === "Home" ? 0 : rows.length - 1);
        break;
      case "Enter":
      case " ":
        e.preventDefault();
        pop.hidden ? open() : choose(active);
        break;
      case "Escape":
        if (!pop.hidden) {
          e.preventDefault();
          close();
        }
        break;
      case "Tab":
        close();
        break;
      default:
        // Type-ahead, the one native behaviour people miss most.
        if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
          const from = pop.hidden ? native.selectedIndex : active;
          const hit = findByPrefix(options, e.key, from);
          if (hit === -1) return;
          e.preventDefault();
          pop.hidden ? choose(hit) : setActive(hit);
        }
    }
  });

  rows.forEach((row, i) => {
    // pointerdown would fight the outside-click handler; click is enough.
    row.addEventListener("click", () => choose(i));
    row.addEventListener("pointerenter", () => setActive(i));
  });

  syncLabel();
  paintIcons();
}

/** Next option starting with `ch`, wrapping around from `from`. */
function findByPrefix(
  options: HTMLOptionElement[],
  ch: string,
  from: number,
): number {
  const needle = ch.toLowerCase();
  for (let n = 1; n <= options.length; n++) {
    const i = (from + n) % options.length;
    if ((options[i].textContent ?? "").trim().toLowerCase().startsWith(needle))
      return i;
  }
  return -1;
}
