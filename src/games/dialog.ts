// Modal dialogs for the games section.
//
// Built on the native <dialog> element, which brings focus trapping, Esc to
// close and the ::backdrop pseudo-element for free — all things a hand-rolled
// overlay gets wrong. window.prompt/confirm are avoided: they can't be styled,
// can't validate as you type, and some mobile browsers suppress them outright.

import { icon } from "../icons";
import { repaint } from "./select";
import { esc } from "./ui";

/** Opens `el`, resolves with whatever `close(value)` is called with. */
function present<T>(
  el: HTMLDialogElement,
  setup: (close: (value: T) => void) => void,
): Promise<T> {
  document.body.appendChild(el);
  repaint();

  return new Promise<T>((resolve) => {
    let settled: T | undefined;
    const close = (value: T) => {
      settled = value;
      el.close();
    };
    el.addEventListener("close", () => {
      el.remove();
      resolve(settled as T);
    });
    // Clicking the backdrop lands on the <dialog> itself, never on its contents.
    el.addEventListener("click", (e) => {
      if (e.target === el) close(settled as T);
    });
    setup(close);
    el.showModal();
  });
}

export interface ConfirmOptions {
  title: string;
  body: string;
  /** Label for the action button. */
  confirm: string;
  cancel?: string;
  /** Red action button, for anything that destroys data. */
  danger?: boolean;
  iconName?: string;
}

export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  const el = document.createElement("dialog");
  el.className = "dlg dlg--confirm";
  el.innerHTML = `
    <form method="dialog" class="dlg__form">
      <div class="dlg__head">
        <span class="dlg__icon ${opts.danger ? "dlg__icon--danger" : ""}">${icon(opts.iconName ?? (opts.danger ? "triangle-alert" : "circle-alert"))}</span>
        <div>
          <h2 class="dlg__title">${esc(opts.title)}</h2>
          <p class="dlg__body">${esc(opts.body)}</p>
        </div>
      </div>
      <div class="dlg__foot">
        <button type="button" class="btn btn--ghost" data-act="cancel">${esc(opts.cancel ?? "Cancel")}</button>
        <button type="button" class="btn ${opts.danger ? "btn--danger" : "btn--primary"}" data-act="ok">${esc(opts.confirm)}</button>
      </div>
    </form>`;

  return present<boolean>(el, (close) => {
    el.querySelector<HTMLButtonElement>('[data-act="cancel"]')!.onclick = () =>
      close(false);
    const ok = el.querySelector<HTMLButtonElement>('[data-act="ok"]')!;
    ok.onclick = () => close(true);
    setTimeout(() => ok.focus(), 30);
  }).then((v) => v === true);
}

export interface AcceptOptions {
  title: string;
  body?: string;
  points: string[];
  /** A last line, in bold, under the points. */
  closing?: string;
  accept: string;
  iconName?: string;
}

/**
 * A notice that only its one button closes: no Cancel, and Esc and the
 * backdrop do nothing. Resolves once accepted. `dispose` closes it without
 * accepting (the view it belongs to is going away).
 */
export function acceptDialog(opts: AcceptOptions): { accepted: Promise<boolean>; dispose: () => void } {
  const el = document.createElement("dialog");
  el.className = "dlg dlg--accept";
  el.innerHTML = `
    <form method="dialog" class="dlg__form">
      <div class="dlg__head">
        <span class="dlg__icon">${icon(opts.iconName ?? "circle-alert")}</span>
        <div>
          <h2 class="dlg__title">${esc(opts.title)}</h2>
          ${opts.body ? `<p class="dlg__body">${esc(opts.body)}</p>` : ""}
        </div>
      </div>
      <ul class="dlg__points">${opts.points.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>
      ${opts.closing ? `<p class="dlg__closing">${esc(opts.closing)}</p>` : ""}
      <div class="dlg__foot">
        <button type="button" class="btn btn--primary" data-act="ok">${esc(opts.accept)}</button>
      </div>
    </form>`;
  // Esc fires "cancel" on a modal dialog: keep it open.
  el.addEventListener("cancel", (e) => e.preventDefault());
  let dispose = () => {};
  const accepted = new Promise<boolean>((resolve) => {
    el.addEventListener("close", () => {
      el.remove();
      resolve(el.returnValue === "ok");
    });
    dispose = () => el.open && el.close();
  });
  document.body.appendChild(el);
  repaint();
  const ok = el.querySelector<HTMLButtonElement>('[data-act="ok"]')!;
  ok.onclick = () => el.close("ok");
  el.showModal();
  setTimeout(() => ok.focus(), 30);
  return { accepted, dispose };
}

export interface AccountAnswer {
  username: string;
  kind: "mine" | "scouted";
}

/**
 * Asks for a chess.com username.
 *
 * `verify` does the network lookup so the dialog can show the failure inline
 * and keep what the user typed, instead of closing and reporting it elsewhere.
 */
export function askAccount(
  verify: (a: AccountAnswer) => Promise<string | null>,
  opts: { firstAccount: boolean },
): Promise<AccountAnswer | null> {
  const el = document.createElement("dialog");
  el.className = "dlg dlg--account";
  el.innerHTML = `
    <form method="dialog" class="dlg__form" novalidate>
      <div class="dlg__head">
        <span class="dlg__icon">${icon("user-round-plus")}</span>
        <div>
          <h2 class="dlg__title">Add a chess.com account</h2>
          <p class="dlg__body">Games are read from the public chess.com API and stored on this device only.</p>
        </div>
      </div>

      <label class="dlg__label" for="dlg-user">Username</label>
      <div class="dlg__input" id="dlg-input-wrap">
        <span class="dlg__at">${icon("at-sign")}</span>
        <input id="dlg-user" name="username" type="text" inputmode="url"
               autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false"
               placeholder="magnuscarlsen" maxlength="25">
      </div>
      <p class="dlg__hint" id="dlg-hint">The name in your profile URL — chess.com/member/<b>yourname</b>.</p>

      <fieldset class="dlg__kinds">
        <legend class="dlg__label">Whose account is this?</legend>
        <label class="kind">
          <input type="radio" name="kind" value="mine" checked>
          <span class="kind__body">
            <span class="kind__t">${icon("user-round")}Mine</span>
            <span class="kind__d">Its mistakes become your drills.</span>
          </span>
        </label>
        <label class="kind">
          <input type="radio" name="kind" value="scouted">
          <span class="kind__body">
            <span class="kind__t">${icon("binoculars")}An opponent</span>
            <span class="kind__d">Scout what they play. Kept out of your drills.</span>
          </span>
        </label>
      </fieldset>

      <div class="dlg__foot">
        <button type="button" class="btn btn--ghost" data-act="cancel">Cancel</button>
        <button type="submit" class="btn btn--primary" data-act="ok">
          <span class="dlg__ok-label">Add account</span>
        </button>
      </div>
    </form>`;

  // Only one account so far means "an opponent" is unlikely to be what's meant.
  if (opts.firstAccount) {
    el.querySelector(".dlg__kinds")!.classList.add("dlg__kinds--quiet");
  }

  return present<AccountAnswer | null>(el, (close) => {
    const form = el.querySelector("form")!;
    const input = el.querySelector<HTMLInputElement>("#dlg-user")!;
    const wrap = el.querySelector<HTMLElement>("#dlg-input-wrap")!;
    const hint = el.querySelector<HTMLElement>("#dlg-hint")!;
    const submit = el.querySelector<HTMLButtonElement>('[data-act="ok"]')!;
    const label = el.querySelector<HTMLElement>(".dlg__ok-label")!;
    const defaultHint = hint.innerHTML;

    let checking = false;

    const setError = (msg: string | null) => {
      wrap.classList.toggle("dlg__input--bad", !!msg);
      hint.classList.toggle("dlg__hint--bad", !!msg);
      hint.innerHTML = msg ? esc(msg) : defaultHint;
    };

    const setChecking = (on: boolean) => {
      checking = on;
      submit.disabled = on;
      label.textContent = on ? "Checking…" : "Add account";
    };

    input.oninput = () => {
      if (hint.classList.contains("dlg__hint--bad")) setError(null);
    };

    el.querySelector<HTMLButtonElement>('[data-act="cancel"]')!.onclick = () =>
      close(null);

    form.onsubmit = async (e) => {
      e.preventDefault();
      if (checking) return;

      const username = input.value.trim().replace(/^@/, "");
      if (!username) {
        setError("Type a username first.");
        input.focus();
        return;
      }
      const kind = (
        el.querySelector<HTMLInputElement>('input[name="kind"]:checked')!
      ).value as "mine" | "scouted";

      setChecking(true);
      const problem = await verify({ username, kind });
      setChecking(false);

      if (problem) {
        setError(problem);
        input.focus();
        input.select();
        return;
      }
      close({ username, kind });
    };

    setTimeout(() => input.focus(), 30);
  });
}

export interface PromptOptions {
  title: string;
  body?: string;
  label: string;
  value?: string;
  placeholder?: string;
  confirm?: string;
  iconName?: string;
  /** Return a message to reject, or null to accept. */
  validate?: (value: string) => string | null;
  /** A large multi-line box with no length cap (pasting a PGN). */
  multiline?: boolean;
  /** When given, the dialog also asks which folder to put this in. */
  folders?: {
    label: string;
    /** Label for the "no folder" option. */
    rootLabel: string;
    choices: FolderChoice[];
    selected: string | null;
  };
}

export interface PromptResult {
  value: string;
  folderId: string | null;
}

/** A single-field modal — renaming, naming a new folder, and so on. */
export function promptDialog(opts: PromptOptions): Promise<string | null> {
  return promptWithFolder(opts).then((r) => (r ? r.value : null));
}

/** The same modal, returning the chosen folder too. */
export function promptWithFolder(
  opts: PromptOptions,
): Promise<PromptResult | null> {
  const el = document.createElement("dialog");
  el.className = `dlg dlg--prompt ${opts.multiline ? "dlg--wide" : ""}`;
  const f = opts.folders;
  el.innerHTML = `
    <form method="dialog" class="dlg__form" novalidate>
      <div class="dlg__head">
        <span class="dlg__icon">${icon(opts.iconName ?? "pencil")}</span>
        <div>
          <h2 class="dlg__title">${esc(opts.title)}</h2>
          ${opts.body ? `<p class="dlg__body">${esc(opts.body)}</p>` : ""}
        </div>
      </div>
      <label class="dlg__label" for="dlg-text">${esc(opts.label)}</label>
      <div class="dlg__input ${opts.multiline ? "dlg__input--area" : ""}" id="dlg-text-wrap">
        ${
          opts.multiline
            ? `<textarea id="dlg-text" rows="10" autocomplete="off" spellcheck="false"
                 placeholder="${esc(opts.placeholder ?? "")}"></textarea>`
            : `<input id="dlg-text" type="text" autocomplete="off" spellcheck="false"
                 placeholder="${esc(opts.placeholder ?? "")}" maxlength="120">`
        }
      </div>
      <p class="dlg__hint" id="dlg-text-hint"></p>
      ${
        f
          ? `<label class="dlg__label" for="dlg-folder">${esc(f.label)}</label>
             <div class="dlg__input dlg__input--plain">
               <select id="dlg-folder">
                 <option value="">${esc(f.rootLabel)}</option>
                 ${f.choices
                   .map(
                     (c) =>
                       `<option value="${esc(c.id)}" ${c.id === f.selected ? "selected" : ""}>${"— ".repeat(c.depth)}${esc(c.name)}</option>`,
                   )
                   .join("")}
               </select>
             </div>`
          : ""
      }
      <div class="dlg__foot">
        <button type="button" class="btn btn--ghost" data-act="cancel">Cancel</button>
        <button type="submit" class="btn btn--primary">${esc(opts.confirm ?? "Save")}</button>
      </div>
    </form>`;

  return present<PromptResult | null>(el, (close) => {
    const input = el.querySelector<HTMLInputElement | HTMLTextAreaElement>("#dlg-text")!;
    const wrap = el.querySelector<HTMLElement>("#dlg-text-wrap")!;
    // In a textarea Enter is a newline; Cmd/Ctrl+Enter submits instead.
    if (opts.multiline)
      input.addEventListener("keydown", (e) => {
        const k = e as KeyboardEvent;
        if (k.key === "Enter" && (k.metaKey || k.ctrlKey)) {
          k.preventDefault();
          el.querySelector("form")!.requestSubmit();
        }
      });
    const hint = el.querySelector<HTMLElement>("#dlg-text-hint")!;
    const folderSel = el.querySelector<HTMLSelectElement>("#dlg-folder");
    input.value = opts.value ?? "";

    el.querySelector<HTMLButtonElement>('[data-act="cancel"]')!.onclick = () =>
      close(null);

    el.querySelector("form")!.onsubmit = (e) => {
      e.preventDefault();
      const value = input.value.trim();
      const problem = opts.validate
        ? opts.validate(value)
        : value
          ? null
          : "Type a name first.";
      if (problem) {
        wrap.classList.add("dlg__input--bad");
        hint.classList.add("dlg__hint--bad");
        hint.textContent = problem;
        input.focus();
        return;
      }
      close({ value, folderId: folderSel?.value || null });
    };

    setTimeout(() => {
      input.focus();
      input.select();
    }, 30);
  });
}

export interface FolderChoice {
  id: string;
  name: string;
  depth: number;
}

export interface SaveToStudyResult {
  folderId: string | null;
  /** Non-null when the user asked for a new folder; caller creates it. */
  newFolderName: string | null;
  chapterName: string;
}

/**
 * Asks where a position should be filed, with a way to make a folder on the
 * spot — being sent away to create one first is the main thing that stops
 * people filing anything at all.
 */
export function saveToStudyDialog(
  folders: FolderChoice[],
  defaults: {
    chapterName: string;
    folderId: string | null;
    /** One line saying exactly what is being copied. */
    summary?: string;
  },
): Promise<SaveToStudyResult | null> {
  const el = document.createElement("dialog");
  el.className = "dlg dlg--save";
  el.innerHTML = `
    <form method="dialog" class="dlg__form" novalidate>
      <div class="dlg__head">
        <span class="dlg__icon">${icon("bookmark")}</span>
        <div>
          <h2 class="dlg__title">Save to Study</h2>
          <p class="dlg__body">The moves up to this position are copied into a new chapter you can edit.</p>
        </div>
      </div>

      ${
        defaults.summary
          ? `<p class="dlg__summary">${icon("list")}<span>${esc(defaults.summary)}</span></p>`
          : ""
      }

      <label class="dlg__label" for="save-name">Chapter name</label>
      <div class="dlg__input" id="save-name-wrap">
        <input id="save-name" type="text" autocomplete="off" maxlength="120">
      </div>

      <label class="dlg__label" for="save-folder">Save in</label>
      <div class="dlg__input dlg__input--plain">
        <select id="save-folder">
          <option value="">Root</option>
          ${folders
            .map(
              (f) =>
                `<option value="${esc(f.id)}" ${f.id === defaults.folderId ? "selected" : ""}>${"— ".repeat(f.depth)}${esc(f.name)}</option>`,
            )
            .join("")}
          <option value="__new__">+ New folder…</option>
        </select>
      </div>

      <div class="dlg__newfolder" id="save-new" hidden>
        <label class="dlg__label" for="save-new-name">New folder name</label>
        <div class="dlg__input">
          <input id="save-new-name" type="text" autocomplete="off" maxlength="80" placeholder="Sicilian prep">
        </div>
      </div>

      <p class="dlg__hint" id="save-hint"></p>
      <div class="dlg__foot">
        <button type="button" class="btn btn--ghost" data-act="cancel">Cancel</button>
        <button type="submit" class="btn btn--primary">Save chapter</button>
      </div>
    </form>`;

  return present<SaveToStudyResult | null>(el, (close) => {
    const name = el.querySelector<HTMLInputElement>("#save-name")!;
    const folder = el.querySelector<HTMLSelectElement>("#save-folder")!;
    const newWrap = el.querySelector<HTMLElement>("#save-new")!;
    const newName = el.querySelector<HTMLInputElement>("#save-new-name")!;
    const hint = el.querySelector<HTMLElement>("#save-hint")!;
    name.value = defaults.chapterName;

    const syncNew = () => {
      const isNew = folder.value === "__new__";
      newWrap.hidden = !isNew;
      if (isNew) setTimeout(() => newName.focus(), 20);
    };
    folder.addEventListener("change", syncNew);

    el.querySelector<HTMLButtonElement>('[data-act="cancel"]')!.onclick = () =>
      close(null);

    el.querySelector("form")!.onsubmit = (e) => {
      e.preventDefault();
      const chapterName = name.value.trim() || defaults.chapterName;
      const isNew = folder.value === "__new__";
      if (isNew && !newName.value.trim()) {
        hint.classList.add("dlg__hint--bad");
        hint.textContent = "Name the new folder, or pick an existing one.";
        newName.focus();
        return;
      }
      close({
        folderId: isNew ? null : folder.value || null,
        newFolderName: isNew ? newName.value.trim() : null,
        chapterName,
      });
    };

    setTimeout(() => {
      name.focus();
      name.select();
    }, 30);
  });
}

export interface ImportCollectionResult {
  /** Where the file's folders and chapters go (null = top level)... */
  folderId: string | null;
  /** ...or inside a new folder of this name made there. */
  newFolderName: string | null;
}

/**
 * Where an imported collection goes. The file's own folders are recreated
 * inside the choice; by default that's the top level, so an export of the
 * whole Study comes back exactly where it was.
 */
export function importCollectionDialog(
  folders: FolderChoice[],
  opts: { count: number; summary: string; newFolderName: string },
): Promise<ImportCollectionResult | null> {
  const el = document.createElement("dialog");
  el.className = "dlg dlg--save";
  el.innerHTML = `
    <form method="dialog" class="dlg__form" novalidate>
      <div class="dlg__head">
        <span class="dlg__icon">${icon("import")}</span>
        <div>
          <h2 class="dlg__title">Import ${opts.count} chapter${opts.count === 1 ? "" : "s"}</h2>
          <p class="dlg__body">Folders from the file are recreated where you choose. A folder that already exists there is added to, and chapters already in it are skipped.</p>
        </div>
      </div>

      <p class="dlg__summary">${icon("list")}<span>${esc(opts.summary)}</span></p>

      <label class="dlg__label" for="imp-folder">Import into</label>
      <div class="dlg__input dlg__input--plain">
        <select id="imp-folder">
          <option value="">Root</option>
          ${folders
            .map((f) => `<option value="${esc(f.id)}">${"— ".repeat(f.depth)}${esc(f.name)}</option>`)
            .join("")}
          <option value="__new__">+ New folder…</option>
        </select>
      </div>

      <div class="dlg__newfolder" id="imp-new" hidden>
        <label class="dlg__label" for="imp-new-name">New folder name</label>
        <div class="dlg__input">
          <input id="imp-new-name" type="text" autocomplete="off" maxlength="80">
        </div>
        <p class="dlg__hint">Made in Root, with everything from the file inside it.</p>
      </div>

      <p class="dlg__hint" id="imp-hint"></p>
      <div class="dlg__foot">
        <button type="button" class="btn btn--ghost" data-act="cancel">Cancel</button>
        <button type="submit" class="btn btn--primary">Import</button>
      </div>
    </form>`;

  return present<ImportCollectionResult | null>(el, (close) => {
    const folder = el.querySelector<HTMLSelectElement>("#imp-folder")!;
    const newWrap = el.querySelector<HTMLElement>("#imp-new")!;
    const newName = el.querySelector<HTMLInputElement>("#imp-new-name")!;
    const hint = el.querySelector<HTMLElement>("#imp-hint")!;
    newName.value = opts.newFolderName;

    folder.addEventListener("change", () => {
      const isNew = folder.value === "__new__";
      newWrap.hidden = !isNew;
      if (isNew)
        setTimeout(() => {
          newName.focus();
          newName.select();
        }, 20);
    });

    el.querySelector<HTMLButtonElement>('[data-act="cancel"]')!.onclick = () => close(null);

    el.querySelector("form")!.onsubmit = (e) => {
      e.preventDefault();
      const isNew = folder.value === "__new__";
      if (isNew && !newName.value.trim()) {
        hint.classList.add("dlg__hint--bad");
        hint.textContent = "Name the new folder, or pick where to import.";
        newName.focus();
        return;
      }
      close({
        folderId: isNew ? null : folder.value || null,
        newFolderName: isNew ? newName.value.trim() : null,
      });
    };

    // The <select> is hidden behind the app's own dropdown; focus that.
    setTimeout(() => (el.querySelector<HTMLElement>(".sel__btn") ?? folder).focus(), 30);
  });
}

// ── Action menu ──────────────────────────────────────────────────────────

export interface ActionMenuItem {
  key: string;
  label: string;
  iconName?: string;
  danger?: boolean;
}

export interface ActionMenuOptions {
  title: string;
  body?: string;
  iconName?: string;
  actions: ActionMenuItem[];
  /** The button it belongs to; by default, the one just clicked. */
  anchor?: HTMLElement | null;
}

/**
 * The button last pressed, so a menu can open under the button that opened
 * it without every caller passing it in. Opened from the keyboard, or long
 * after a click, a menu has no anchor and is centred as before.
 */
let lastPress: { el: HTMLElement; at: number } | null = null;
if (typeof document !== "undefined")
  document.addEventListener(
    "pointerdown",
    (e) => {
      const b = (e.target as Element | null)?.closest?.("button, a, [role='button']");
      lastPress = b ? { el: b as HTMLElement, at: performance.now() } : null;
    },
    true,
  );

/** Wide enough for a dropdown; narrower, menus are bottom sheets. */
const ANCHOR_MIN_WIDTH = 640;

function menuAnchor(opts: ActionMenuOptions): HTMLElement | null {
  if (window.innerWidth < ANCHOR_MIN_WIDTH) return null;
  if (opts.anchor !== undefined) return opts.anchor;
  const p = lastPress;
  // Not a button inside another dialog: that one closes as this opens.
  if (!p || performance.now() - p.at > 1500 || !p.el.isConnected || p.el.closest("dialog")) return null;
  return p.el;
}

/** Puts the open menu under its button (above it, if there's no room below), lined up with its nearer edge. */
function placeUnder(el: HTMLDialogElement, anchor: HTMLElement): void {
  const r = anchor.getBoundingClientRect();
  const h = el.offsetHeight;
  const gap = 6;
  el.style.inset = "auto";
  if (r.bottom + gap + h > window.innerHeight - 8 && r.top - gap - h > 8) el.style.bottom = `${window.innerHeight - r.top + gap}px`;
  else el.style.top = `${Math.min(r.bottom + gap, Math.max(8, window.innerHeight - h - 8))}px`;
  if (r.left + r.width / 2 > window.innerWidth / 2) el.style.right = `${Math.max(8, window.innerWidth - r.right)}px`;
  else el.style.left = `${Math.max(8, r.left)}px`;
}

/**
 * A menu dialog that presents a list of action buttons and returns the key of
 * whichever the user picks, or null if they dismiss.
 */
export function actionMenu(opts: ActionMenuOptions): Promise<string | null> {
  const anchor = menuAnchor(opts);
  const el = document.createElement("dialog");
  el.className = `dlg dlg--menu${anchor ? " dlg--anchored" : ""}`;
  el.innerHTML = `
    <div class="dlg__form">
      <div class="dlg__head">
        <span class="dlg__icon">${icon(opts.iconName ?? "list")}</span>
        <div>
          <h2 class="dlg__title">${esc(opts.title)}</h2>
          ${opts.body ? `<p class="dlg__body">${esc(opts.body)}</p>` : ""}
        </div>
      </div>
      <div class="dlg__actions">
        ${opts.actions
          .map(
            (a) =>
              `<button type="button" class="dlg__action ${a.danger ? "dlg__action--danger" : ""}" data-key="${esc(a.key)}">
                ${a.iconName ? icon(a.iconName) : ""}<span>${esc(a.label)}</span>
              </button>`,
          )
          .join("")}
      </div>
    </div>`;

  return present<string | null>(el, (close) => {
    el.querySelectorAll<HTMLButtonElement>("[data-key]").forEach((btn) => {
      btn.onclick = () => close(btn.dataset.key!);
    });
    // Once open (and sized): next to its button.
    if (anchor) requestAnimationFrame(() => placeUnder(el, anchor));
  }).then((v) => v ?? null);
}
