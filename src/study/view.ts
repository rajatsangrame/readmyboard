// The Study section: a folder tree of chapters, each an editable move tree.
//
// Modelled on Lichess studies — play moves onto the board to extend a line,
// branch into variations, annotate any move, and keep it all as PGN so it
// moves in and out of other tools unchanged.

import { icon } from "../icons";
import { createBoardPage } from "../ui/boardPage";
import { repaint } from "../games/select";
import { actionMenu, confirmDialog, importCollectionDialog, promptDialog, promptWithFolder } from "../games/dialog";
import { folderChoices } from "./save";
import { exportCollection, exportFileName, parseCollection, pgnKey, type ImportedCollection } from "./collection";
import { esc, fmtDate } from "../games/ui";
import type { Key } from "chessground/types";
import { lichessAnalysisUrl } from "../analysis/lichess";
import { handToNewTab, NEW_BOARD_URL } from "../analysis/view";
import { StudyBoard } from "./board";
import { LiveEval } from "./eval";
import { playMoveSound } from "../sound";
import {
  addExampleOnce,
  createChapter,
  createFolder,
  deleteChapter,
  deleteFolder,
  getChapter,
  listChapters,
  listFolders,
  migrateLegacySaved,
  renameFolder,
  reorderChapters,
  reorderFolders,
  saveChapter,
  type Folder,
  type StudyChapter,
} from "./db";
import {
  addMove,
  chapterToPgn,
  deleteAt,
  emptyChapter,
  fenAt,
  lastMoveAt,
  getComment,
  mainlineEnd,
  nodeAt,
  parseChapter,
  pathEq,
  promoteAt,
  renderRows,
  setComment,
  sliceToPath,
  START_FEN,
  type Chapter,
  type Path,
  sansTo,
} from "./tree";

const OPEN_KEY = "mcs.study.openFolders";
/** Pre-tabs: the one chapter that was open. Read once to seed the tabs. */
const SEL_KEY = "mcs.study.chapter";
const TABS_KEY = "mcs.study.tabs";
const EVAL_KEY = "mcs.study.eval";
/** The panel's tab: the open chapter's moves, or the chapter tree. */
const PANEL_KEY = "mcs.study.panel";

/**
 * Tabs are a desktop affordance. On a phone there's no room for a strip of
 * them, so opening a chapter always replaces the one on screen. Keep in sync
 * with the 820px breakpoint in styles.css.
 */
const narrow = window.matchMedia("(max-width: 820px)");

/** An open chapter: its stored record, its parsed move tree, and where you are in it. */
interface Tab {
  id: string;
  record: StudyChapter;
  chapter: Chapter;
  path: Path;
}

interface SavedTabs {
  tabs: { id: string; path: Path }[];
  active: string | null;
}

function loadTabs(): SavedTabs {
  try {
    const raw = JSON.parse(localStorage.getItem(TABS_KEY) ?? "null");
    if (raw && Array.isArray(raw.tabs)) return raw as SavedTabs;
  } catch {
    /* fall through */
  }
  const legacy = localStorage.getItem(SEL_KEY);
  return { tabs: legacy ? [{ id: legacy, path: [] }] : [], active: legacy };
}

const loadSet = (key: string): Set<string> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(key) ?? "[]"));
  } catch {
    return new Set();
  }
};
const saveSet = (key: string, set: Set<string>) => {
  try {
    localStorage.setItem(key, JSON.stringify([...set]));
  } catch {
    /* private mode */
  }
};

export function mountStudyArea(root: HTMLElement): () => void {
  let folders: Folder[] = [];
  let chapters: StudyChapter[] = [];
  let openFolders = loadSet(OPEN_KEY);
  /** The folder new items default into — whatever was last clicked or opened. */
  let activeFolderId: string | null = null;

  /** Every open chapter, in tab order. */
  let tabs: Tab[] = [];
  let activeId: string | null = null;

  // The active tab's state, unpacked for the editor. `record` and `chapter`
  // are the tab's own objects; `path` is copied back by stash().
  let record: StudyChapter | null = null;
  let chapter: Chapter | null = null;
  let path: Path = [];
  let board: StudyBoard | null = null;
  let evalOn = localStorage.getItem(EVAL_KEY) !== "0";
  const live = new LiveEval();
  let disposed = false;
  let saveTimer: number | undefined;
  /** The record waiting on the debounced save, if any. */
  let pending: StudyChapter | null = null;

  let panelTab: "moves" | "chapters" = localStorage.getItem(PANEL_KEY) === "moves" ? "moves" : "chapters";

  // One board page: open-chapter tabs and actions in the header; the panel
  // holds the chapter, its moves and comment, or the chapter tree.
  root.innerHTML = `
    <div class="st">
      <header class="tp-head tp-head--actions st-top">
        <nav class="tp-crumb" id="st-crumb" aria-label="Breadcrumb"><span class="tp-crumb__here" aria-current="page">Study</span></nav>
        <div class="st-tabs" id="st-tabs" role="tablist" aria-label="Open chapters"></div>
        <div class="tp-topics" id="st-head"></div>
      </header>
      <div id="st-page"></div>
      <div class="toast" id="st-toast" hidden></div>
    </div>`;

  const page = createBoardPage({ panelLabel: "Study", className: "bp--eval st-bp" });
  const barEl = document.createElement("div");
  barEl.className = "bp__bar";
  page.root.prepend(barEl);
  root.querySelector<HTMLElement>("#st-page")!.append(page.root);
  page.head.innerHTML = `
    <div class="st-title" id="st-title"></div>
    <div class="an-headrow">
      <div class="ui-steps" role="tablist" aria-label="Panel">
        <button class="ui-step" type="button" role="tab" id="st-tab-chapters" aria-controls="st-pane-chapters">Chapters<span class="an-tabn" id="st-chapn"></span></button>
        <button class="ui-step" type="button" role="tab" id="st-tab-moves" aria-controls="st-pane-moves">Moves</button>
      </div>
      <button class="ui-btn ui-btn--ghost an-engine" type="button" id="st-eval" aria-pressed="${evalOn}" title="Engine on or off">${icon("gauge")}<span>Engine</span></button>
    </div>
    <div class="an-pv" id="st-pv"></div>`;
  page.body.innerHTML = `
    <div class="an-pane" id="st-pane-moves" role="tabpanel" aria-labelledby="st-tab-moves">
      <div class="st-moves an-moves" id="st-moves"></div>
      <div class="st-comment" id="st-comment" hidden>
        <label class="ui-label" for="st-comment-box">Comment on this move</label>
        <textarea id="st-comment-box" rows="3"></textarea>
      </div>
    </div>
    <div class="an-pane" id="st-pane-chapters" role="tabpanel" aria-labelledby="st-tab-chapters">
      <aside class="study-tree st-tree" id="st-tree"></aside>
    </div>`;
  page.foot.innerHTML = `
    <button class="ui-btn ui-btn--icon" type="button" id="st-first" title="First move (Home)" aria-label="First move">${icon("chevrons-left")}</button>
    <button class="ui-btn ui-btn--icon" type="button" id="st-prev" title="Previous move (←)" aria-label="Previous move">${icon("chevron-left")}</button>
    <button class="ui-btn ui-btn--icon" type="button" id="st-next" title="Next move (→)" aria-label="Next move">${icon("chevron-right")}</button>
    <button class="ui-btn ui-btn--icon" type="button" id="st-last" title="Last move (End)" aria-label="Last move">${icon("chevrons-right")}</button>
    <span class="bp__spacer"></span>
    <button class="ui-btn ui-btn--ghost st-lockbtn" type="button" id="st-lockbtn" aria-pressed="false"></button>
    <button class="ui-btn ui-btn--ghost ui-btn--icon" type="button" id="st-flip" title="Flip board (F)" aria-label="Flip board">${icon("refresh-ccw")}</button>
    <button class="ui-btn ui-btn--ghost ui-btn--icon" type="button" id="st-more" title="Chapter actions" aria-label="Chapter actions">${icon("ellipsis-vertical")}</button>`;

  const headEl = root.querySelector<HTMLElement>("#st-head")!;
  const crumbEl = root.querySelector<HTMLElement>("#st-crumb")!;
  const treeEl = page.panel.querySelector<HTMLElement>("#st-tree")!;
  const tabsEl = root.querySelector<HTMLElement>("#st-tabs")!;
  /** The panel: the moves list and comment box are looked up inside it. */
  const mainEl = page.panel;
  const titleEl = page.head.querySelector<HTMLElement>("#st-title")!;
  const pvEl = page.head.querySelector<HTMLElement>("#st-pv")!;
  const toastEl = root.querySelector<HTMLElement>("#st-toast")!;

  function setPanel(t: "moves" | "chapters") {
    panelTab = t;
    try {
      localStorage.setItem(PANEL_KEY, t);
    } catch {
      /* private mode */
    }
    for (const k of ["moves", "chapters"] as const) {
      const on = k === t;
      const tabEl = page.head.querySelector<HTMLElement>(`#st-tab-${k}`)!;
      tabEl.setAttribute("aria-selected", String(on));
      tabEl.setAttribute("tabindex", on ? "0" : "-1");
      page.body.querySelector<HTMLElement>(`#st-pane-${k}`)!.hidden = !on;
    }
  }
  page.head.querySelector<HTMLButtonElement>("#st-tab-moves")!.onclick = () => setPanel("moves");
  page.head.querySelector<HTMLButtonElement>("#st-tab-chapters")!.onclick = () => setPanel("chapters");

  let toastTimer: number | undefined;
  const toast = (msg: string) => {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(
      () => (toastEl.hidden = true),
      3000,
    ) as unknown as number;
  };

  // ── Loading ───────────────────────────────────────────────────────────

  async function loadAll() {
    [folders, chapters] = await Promise.all([listFolders(), listChapters()]);
  }

  // ── Tabs ──────────────────────────────────────────────────────────────

  const activeTab = (): Tab | null => tabs.find((t) => t.id === activeId) ?? null;

  function saveTabs() {
    const state: SavedTabs = {
      tabs: tabs.map((t) => ({ id: t.id, path: t.path })),
      active: activeId,
    };
    try {
      localStorage.setItem(TABS_KEY, JSON.stringify(state));
    } catch {
      /* private mode */
    }
  }

  /** Copies the editor's position back into the active tab. */
  function stash() {
    const t = activeTab();
    if (t) t.path = path;
  }

  /** Reads a chapter from storage into a tab, landing on `at` if it still exists. */
  async function loadTab(id: string, at?: Path): Promise<Tab | null> {
    const rec = await getChapter(id);
    if (!rec) return null;
    const ch = parseChapter(rec.pgn);
    const valid = at && at.length > 0 && nodeAt(ch, at) ? at : null;
    return { id, record: rec, chapter: ch, path: valid ?? mainlineEnd(ch) };
  }

  /** Makes `tab` the one on screen. Doesn't render. */
  function activate(tab: Tab | null) {
    stash();
    flushSave();
    activeId = tab?.id ?? null;
    record = tab?.record ?? null;
    chapter = tab?.chapter ?? null;
    path = tab?.path ?? [];
    if (record) {
      activeFolderId = record.folderId;
      revealFolder(record.folderId);
    } else {
      live.stop();
    }
    saveTabs();
  }

  /**
   * Opens a chapter. Already open → just switch to it. Otherwise it takes
   * the place of the active tab, unless `newTab` asks for a tab of its own.
   * On a phone there are no tabs, so it always replaces.
   */
  async function openChapter(id: string, newTab = false) {
    panelTab = "moves";
    const existing = tabs.find((t) => t.id === id);
    if (existing) {
      activate(existing);
      return;
    }
    const tab = await loadTab(id);
    if (!tab) return;
    stash();
    const at = tabs.findIndex((t) => t.id === activeId);
    if (at < 0) tabs.push(tab);
    else if (newTab && !narrow.matches) tabs.splice(at + 1, 0, tab);
    else tabs[at] = tab;
    activate(tab);
  }

  /** Closes a tab; if it was on screen, its neighbour takes over. */
  function closeTab(id: string) {
    const at = tabs.findIndex((t) => t.id === id);
    if (at < 0) return;
    if (id === activeId) {
      stash();
      flushSave();
      tabs.splice(at, 1);
      activeId = null;
      activate(tabs[at] ?? tabs[at - 1] ?? null);
    } else {
      tabs.splice(at, 1);
      saveTabs();
    }
  }

  /** Drops tabs whose chapters no longer exist, e.g. after a folder delete. */
  function pruneTabs() {
    const alive = new Set(chapters.map((c) => c.id));
    if (pending && !alive.has(pending.id)) discardSave();
    for (const t of [...tabs]) if (!alive.has(t.id)) closeTab(t.id);
  }

  /**
   * Keeps open tabs' records in step with the list after anything that
   * changed them elsewhere (moves, renames), or the next save would undo it.
   */
  function syncTabRecords() {
    for (const t of tabs) {
      const fresh = chapters.find((c) => c.id === t.id);
      if (!fresh) continue;
      t.record.folderId = fresh.folderId;
      t.record.order = fresh.order;
      t.record.name = fresh.name;
    }
  }

  function renderTabs() {
    // Two open chapters can share a name; say which folder each is from.
    const counts = new Map<string, number>();
    for (const t of tabs) counts.set(t.record.name, (counts.get(t.record.name) ?? 0) + 1);

    tabsEl.hidden = tabs.length === 0;
    crumbEl.hidden = tabs.length > 0;
    tabsEl.innerHTML = tabs
      .map((t) => {
        const on = t.id === activeId;
        const where = folderPath(t.record.folderId);
        const hint = (counts.get(t.record.name) ?? 0) > 1 ? where.at(-1) ?? "Study" : "";
        const title = [...where, t.record.name].join(" / ");
        return `
          <div class="st-tab ${on ? "st-tab--on" : ""}" role="tab" aria-selected="${on}"
               tabindex="${on ? 0 : -1}" data-tab="${esc(t.id)}" title="${esc(title)}" draggable="true">
            <span class="st-tab__icon">${icon("file")}</span>
            <span class="st-tab__name">${esc(t.record.name)}</span>
            ${hint ? `<span class="st-tab__hint">${esc(hint)}</span>` : ""}
            <button class="st-tab__x" data-close="${esc(t.id)}" type="button" title="Close" aria-label="Close ${esc(t.record.name)}">${icon("x")}</button>
          </div>`;
      })
      .join("");

    tabsEl.querySelectorAll<HTMLElement>("[data-tab]").forEach((el) => {
      const id = el.dataset.tab!;
      el.onclick = (e) => {
        if ((e.target as HTMLElement).closest("[data-close]")) return;
        if (id === activeId) return;
        activate(tabs.find((t) => t.id === id) ?? null);
        render();
      };
      // Middle-click closes, as in a browser.
      el.onauxclick = (e) => {
        if (e.button !== 1) return;
        e.preventDefault();
        closeTab(id);
        render();
      };
      el.onmousedown = (e) => {
        if (e.button === 1) e.preventDefault(); // no autoscroll cursor
      };
      el.oncontextmenu = (e) => {
        e.preventDefault();
        void tabMenu(id);
      };
      el.onkeydown = (e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        e.stopPropagation(); // not a move step
        const at = tabs.findIndex((t) => t.id === id);
        const next = tabs[(at + (e.key === "ArrowLeft" ? -1 : 1) + tabs.length) % tabs.length];
        activate(next);
        render();
        tabsEl.querySelector<HTMLElement>(".st-tab--on")?.focus();
      };
    });
    tabsEl.querySelectorAll<HTMLElement>("[data-close]").forEach((el) => {
      el.onclick = (e) => {
        e.stopPropagation();
        closeTab(el.dataset.close!);
        render();
      };
    });
    bindTabDrag();
    tabsEl.querySelector(".st-tab--on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  /** Drag a tab sideways to reorder the strip. */
  function bindTabDrag() {
    let dragging: string | null = null;
    const clear = () =>
      tabsEl
        .querySelectorAll(".st-tab--before, .st-tab--after")
        .forEach((x) => x.classList.remove("st-tab--before", "st-tab--after"));
    const target = (e: DragEvent) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>("[data-tab]");
      if (!el || !dragging || el.dataset.tab === dragging) return null;
      const r = el.getBoundingClientRect();
      return { el, after: e.clientX > r.left + r.width / 2 };
    };
    tabsEl.querySelectorAll<HTMLElement>("[data-tab]").forEach((el) => {
      el.ondragstart = (e) => {
        dragging = el.dataset.tab!;
        e.dataTransfer!.effectAllowed = "move";
        e.dataTransfer!.setData("text/plain", dragging);
        el.classList.add("st-tab--dragging");
      };
      el.ondragend = () => {
        dragging = null;
        el.classList.remove("st-tab--dragging");
        clear();
      };
    });
    tabsEl.ondragover = (e) => {
      const t = target(e);
      clear();
      if (!t) return;
      e.preventDefault();
      t.el.classList.add(t.after ? "st-tab--after" : "st-tab--before");
    };
    tabsEl.ondrop = (e) => {
      const t = target(e);
      clear();
      if (!t || !dragging) return;
      e.preventDefault();
      const moving = tabs.find((x) => x.id === dragging)!;
      tabs = tabs.filter((x) => x !== moving);
      const at = tabs.findIndex((x) => x.id === t.el.dataset.tab) + (t.after ? 1 : 0);
      tabs.splice(at, 0, moving);
      saveTabs();
      renderTabs();
      repaint(tabsEl);
    };
  }

  async function tabMenu(id: string) {
    const tab = tabs.find((t) => t.id === id);
    if (!tab) return;
    const at = tabs.indexOf(tab);
    const action = await actionMenu({
      title: tab.record.name,
      iconName: "file",
      actions: [
        { key: "close", label: "Close", iconName: "x" },
        ...(tabs.length > 1
          ? [{ key: "others", label: "Close other tabs", iconName: "x" }]
          : []),
        ...(at < tabs.length - 1
          ? [{ key: "right", label: "Close tabs to the right", iconName: "chevrons-right" }]
          : []),
        { key: "all", label: "Close all tabs", iconName: "x" },
      ],
    });
    if (!action) return;
    const doomed =
      action === "close"
        ? [id]
        : action === "others"
          ? tabs.filter((t) => t.id !== id).map((t) => t.id)
          : action === "right"
            ? tabs.slice(at + 1).map((t) => t.id)
            : tabs.map((t) => t.id);
    if (action === "others" || action === "right") {
      activate(tab);
    }
    for (const d of doomed) closeTab(d);
    render();
  }

  /** The names of the folders a chapter sits in, outermost first. */
  function folderPath(folderId: string | null): string[] {
    const names: string[] = [];
    for (let f = folderId; f; f = folders.find((x) => x.id === f)?.parentId ?? null) {
      const folder = folders.find((x) => x.id === f);
      if (!folder) break;
      names.unshift(folder.name);
    }
    return names;
  }

  // ── Saving ────────────────────────────────────────────────────────────

  /** Writes the tree back to storage. Debounced: moves arrive in bursts. */
  function persist() {
    // Locked: nothing reaches storage, whatever asked (flip, a stray key).
    if (!record || !chapter || record.locked) return;
    record.pgn = chapterToPgn(chapter);
    record.startFen = chapter.startFen;
    if (board) record.orientation = board.getOrientation();
    // A different chapter's save still waiting goes out now, not never.
    if (pending && pending !== record) flushSave();
    pending = record;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 350) as unknown as number;
  }

  /** Writes any waiting save immediately. */
  function flushSave() {
    clearTimeout(saveTimer);
    if (pending) void saveChapter(pending);
    pending = null;
  }

  /** Forgets a waiting save — for a chapter being deleted, so it isn't written back. */
  function discardSave() {
    clearTimeout(saveTimer);
    pending = null;
  }

  // ── Header ────────────────────────────────────────────────────────────

  function renderHead() {
    headEl.innerHTML = `
        <button class="ui-btn ui-btn--ghost" type="button" id="st-new-chapter" title="New chapter">${icon("file-plus")}<span>New chapter</span></button>
        <button class="ui-btn ui-btn--ghost" type="button" id="st-new-folder" title="New folder">${icon("folder-plus")}<span>New folder</span></button>
        <button class="ui-btn ui-btn--ghost" type="button" id="st-import" title="Import chapters from PGN" aria-label="Import">${icon("import")}<span>Import</span></button>
        <button class="ui-btn ui-btn--ghost" type="button" id="st-export" title="Download every chapter as one PGN file">${icon("download")}<span>Export</span></button>`;

    headEl.querySelector<HTMLButtonElement>("#st-new-folder")!.onclick =
      async () => {
        const answer = await promptWithFolder({
          title: "New folder",
          label: "Folder name",
          value: "New folder",
          confirm: "Create",
          iconName: "folder-plus",
          folders: {
            label: "Create inside",
            rootLabel: "Root",
            choices: folderChoices(folders),
            selected: activeFolderId,
          },
        });
        if (!answer) return;
        const f = await createFolder(answer.value, answer.folderId);
        // Open the parent so the new folder is visible where it was made.
        if (answer.folderId) openFolders.add(answer.folderId);
        openFolders.add(f.id);
        saveSet(OPEN_KEY, openFolders);
        activeFolderId = f.id;
        await loadAll();
        render();
        toast(`Folder "${f.name}" created.`);
      };

    headEl.querySelector<HTMLButtonElement>("#st-new-chapter")!.onclick = () =>
      void newChapter();

    headEl.querySelector<HTMLButtonElement>("#st-import")!.onclick = async () => {
      const how = await actionMenu({
        title: "Import",
        iconName: "import",
        actions: [
          { key: "file", label: "Open a .pgn file", iconName: "file" },
          { key: "paste", label: "Paste PGN", iconName: "import" },
        ],
      });
      if (how === "file") void importFile();
      else if (how === "paste") void importPgn();
    };

    headEl.querySelector<HTMLButtonElement>("#st-export")!.onclick = () =>
      void exportTree(null);
  }

  async function newChapter(pgn?: string, name?: string) {
    const parsed = pgn ? parseChapter(pgn) : emptyChapter();
    const answer = await promptWithFolder({
      title: name ? "Import PGN" : "New chapter",
      label: "Chapter name",
      value: name ?? `Chapter ${chapters.length + 1}`,
      confirm: "Create",
      iconName: name ? "import" : "file-plus",
      folders: {
        label: "Folder",
        rootLabel: "Root",
        choices: folderChoices(folders),
        selected: activeFolderId,
      },
    });
    if (!answer) return;

    if (answer.folderId) openFolders.add(answer.folderId);
    saveSet(OPEN_KEY, openFolders);
    activeFolderId = answer.folderId;

    const created = await createChapter({
      folderId: answer.folderId,
      name: answer.value,
      pgn: pgn ?? chapterToPgn(parsed),
      startFen: parsed.startFen,
      orientation: "white",
      // A blank chapter is for writing in: nothing to protect yet.
      locked: parsed.root.children.length > 0,
    });
    await loadAll();
    await openChapter(created.id, true);
    render();
  }

  async function importPgn() {
    const pgn = await promptDialog({
      title: "Import PGN",
      body: "Paste a PGN. Variations and comments are kept.",
      label: "PGN",
      placeholder: '[Event "…"]\n\n1. e4 e5 2. Nf3 { a comment } (2. Nc3) 2... Nc6 …',
      confirm: "Import",
      multiline: true,
      iconName: "import",
      validate: (v) => (v.trim() ? null : "Paste a PGN first."),
    });
    if (!pgn) return;
    await importText(pgn, null);
  }

  /** Imports a .pgn file chosen from disk. */
  function importFile() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".pgn,application/x-chess-pgn,application/vnd.chess-pgn,text/plain";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      await importText(await file.text(), file.name.replace(/\.[^.]+$/, ""));
    };
    input.click();
  }

  /**
   * One game becomes one chapter, as before. Several (or a file exported from
   * here or from a Lichess study) go into a new folder, sub-folders and all.
   */
  async function importText(text: string, fileName: string | null) {
    const col = parseCollection(text);
    if (col.chapters.length === 0) {
      toast("No games found in that PGN.");
      return;
    }
    const only = col.chapters[0];
    if (col.chapters.length === 1 && only.path.length === 0 && !col.name) {
      const parsed = parseChapter(only.pgn);
      if (renderRows(parsed).length === 0 && only.startFen === START_FEN) {
        toast("No moves found in that PGN.");
        return;
      }
      await newChapter(only.pgn, only.name.startsWith("Chapter ") ? "Imported PGN" : only.name);
      return;
    }
    await importCollection(col, fileName);
  }

  /**
   * Imports a collection where the user picks: the file's folders are
   * recreated there, merging into same-named folders, and chapters that are
   * already there unchanged are skipped (so re-importing an earlier export is safe).
   */
  async function importCollection(col: ImportedCollection, fileName: string | null) {
    const items = col.chapters;
    const tops = [...new Set(items.map((c) => (col.name ? col.name : c.path[0])).filter(Boolean))] as string[];
    const loose = col.name ? 0 : items.filter((c) => c.path.length === 0).length;
    const parts: string[] = [];
    if (tops.length) parts.push(`${tops.length === 1 ? "Folder" : "Folders"}: ${tops.join(", ")}`);
    if (loose) parts.push(`${loose} chapter${loose === 1 ? "" : "s"} outside any folder`);

    const answer = await importCollectionDialog(folderChoices(folders), {
      count: items.length,
      summary: parts.join(" · ") || `${items.length} chapters`,
      newFolderName: col.name ?? fileName ?? "Imported",
    });
    if (!answer) return;

    // Fresh copy of the tree, so merging sees what is really stored.
    const fresh = await freshTree();
    const allFolders = [...fresh.folders];
    const touched = new Set<string>();

    let base = answer.folderId;
    // A new folder stands in for the exported folder's own name.
    let prefix: string[] = col.name ? [col.name] : [];
    if (answer.newFolderName) {
      const f = await createFolder(answer.newFolderName, answer.folderId);
      allFolders.push(f);
      base = f.id;
      prefix = [];
    }
    if (base) touched.add(base);

    const folderFor = async (path: string[]): Promise<string | null> => {
      let at = base;
      for (const name of path) {
        let f = allFolders.find((x) => x.parentId === at && x.name === name);
        if (!f) {
          f = await createFolder(name, at);
          allFolders.push(f);
        }
        at = f.id;
        touched.add(at);
      }
      return at;
    };

    const existing = new Set(fresh.chapters.map((c) => `${c.folderId}\u0000${c.name}\u0000${pgnKey(c.pgn)}`));
    const orderIn = new Map<string | null, number>();
    let added = 0;
    let skipped = 0;
    for (const c of items) {
      const folderId = await folderFor([...prefix, ...c.path]);
      const id = `${folderId}\u0000${c.name}\u0000${pgnKey(c.pgn)}`;
      if (existing.has(id)) {
        skipped++;
        continue;
      }
      existing.add(id);
      const start = orderIn.get(folderId) ?? fresh.chapters.filter((x) => x.folderId === folderId).length;
      orderIn.set(folderId, start + 1);
      await createChapter({
        folderId,
        name: c.name,
        pgn: c.pgn,
        startFen: c.startFen,
        orientation: c.orientation,
        order: start,
      });
      added++;
    }

    for (const id of touched) openFolders.add(id);
    saveSet(OPEN_KEY, openFolders);
    if (base) activeFolderId = base;
    await loadAll();
    render();
    toast(
      added === 0
        ? `Nothing new: all ${skipped} chapters are already there.`
        : `Imported ${added} chapter${added === 1 ? "" : "s"}` +
            (skipped ? `, skipped ${skipped} already there.` : "."),
    );
  }

  // ── Export ────────────────────────────────────────────────────────────

  function download(text: string, fileName: string) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/x-chess-pgn" }));
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /**
   * Folders and chapters as stored, after writing any edit still waiting.
   * Open tabs hold their own copies, so the `chapters` list can be behind.
   */
  async function freshTree(): Promise<{ folders: Folder[]; chapters: StudyChapter[] }> {
    clearTimeout(saveTimer);
    if (pending) {
      const p = pending;
      pending = null;
      await saveChapter(p);
    }
    return { folders: await listFolders(), chapters: await listChapters() };
  }

  /** Downloads a folder and everything below it (null = the whole Study). */
  async function exportTree(folderId: string | null) {
    const fresh = await freshTree();
    const out = exportCollection(fresh.folders, fresh.chapters, folderId);
    if (out.count === 0) {
      toast(folderId ? "This folder has no chapters to export." : "There are no chapters to export yet.");
      return;
    }
    download(out.pgn, exportFileName(out.name));
    toast(`Exported ${out.count} chapter${out.count === 1 ? "" : "s"}.`);
  }

  async function exportChapter(id: string) {
    const fresh = await freshTree();
    const c = fresh.chapters.find((x) => x.id === id);
    if (!c) return;
    const out = exportCollection(fresh.folders, [c], c.folderId);
    download(out.pgn, exportFileName(c.name));
  }

  // ── Folder tree ───────────────────────────────────────────────────────

  /** Opens a folder and every folder above it, so what's inside is visible. */
  function revealFolder(folderId: string | null) {
    let changed = false;
    for (let f = folderId; f; f = folders.find((x) => x.id === f)?.parentId ?? null) {
      if (!openFolders.has(f)) {
        openFolders.add(f);
        changed = true;
      }
    }
    if (changed) saveSet(OPEN_KEY, openFolders);
  }

  /** Folds every folder except the ones holding the chapter that's open. */
  function collapseAll() {
    openFolders.clear();
    saveSet(OPEN_KEY, openFolders);
    revealFolder(record?.folderId ?? null);
    renderTree();
    repaint(treeEl);
  }

  /** Whether `folderId` is `ancestorId` or sits somewhere inside it. */
  function isWithin(folderId: string | null, ancestorId: string): boolean {
    for (let f = folderId; f; f = folders.find((x) => x.id === f)?.parentId ?? null) {
      if (f === ancestorId) return true;
    }
    return false;
  }

  /**
   * Drag a row to reorder it: the top or bottom half of a row drops it above
   * or below that row. The middle of a folder row drops a chapter or folder
   * into it, and the empty part of the tree moves it to the top level.
   */
  function bindDragAndDrop() {
    let dragging: { kind: "chapter" | "folder"; id: string } | null = null;
    const body = treeEl.querySelector<HTMLElement>(".st-tree__body")!;
    const MARKS = ["st-row--drop", "st-row--before", "st-row--after", "st-tree__body--drop"];
    const clearMarks = () =>
      treeEl.querySelectorAll(MARKS.map((c) => `.${c}`).join(",")).forEach((x) =>
        x.classList.remove(...MARKS),
      );

    treeEl.querySelectorAll<HTMLElement>("[data-chapter], [data-folder]").forEach((el) => {
      el.draggable = true;
      el.addEventListener("dragstart", (e) => {
        dragging = el.dataset.chapter
          ? { kind: "chapter", id: el.dataset.chapter }
          : { kind: "folder", id: el.dataset.folder! };
        e.dataTransfer!.effectAllowed = "move";
        e.dataTransfer!.setData("text/plain", dragging.id);
        el.classList.add("st-row--dragging");
        body.classList.add("st-tree__body--dragging");
      });
      el.addEventListener("dragend", () => {
        dragging = null;
        el.classList.remove("st-row--dragging");
        body.classList.remove("st-tree__body--dragging");
        clearMarks();
      });
    });

    interface Plan {
      /** The container it lands in (null = top level). */
      dest: string | null;
      /** That container's rows of the dragged kind, in their new order. */
      ids: string[];
      /** What to highlight, and how. */
      mark: { el: HTMLElement; cls: string };
    }

    /**
     * Where a drop would put the dragged row, or undefined if it can't go
     * there or would land exactly where it already is.
     */
    const plan = (e: DragEvent): Plan | undefined => {
      const what = dragging;
      if (!what) return undefined;
      const el = e.target as HTMLElement;
      const chapRow = el.closest<HTMLElement>("[data-chapter]");
      const folderRow = el.closest<HTMLElement>("[data-folder]");
      const row = chapRow ?? folderRow;
      let frac = 0.5;
      if (row) {
        const r = row.getBoundingClientRect();
        frac = (e.clientY - r.top) / r.height;
      }

      // Inserts the dragged id into `dest`'s current rows, before or after `ref` (null = at the end).
      const place = (
        dest: string | null,
        ref: string | null,
        after: boolean,
        mark: Plan["mark"],
      ): Plan | undefined => {
        const current =
          what.kind === "chapter"
            ? chapters.filter((c) => c.folderId === dest).map((c) => c.id)
            : folders.filter((f) => f.parentId === dest).map((f) => f.id);
        const ids = current.filter((x) => x !== what.id);
        const at = ref === null ? ids.length : ids.indexOf(ref) + (after ? 1 : 0);
        ids.splice(at, 0, what.id);
        const same = ids.length === current.length && ids.every((x, i) => x === current[i]);
        return same ? undefined : { dest, ids, mark };
      };
      const line = (r: HTMLElement, after: boolean) => ({
        el: r,
        cls: after ? "st-row--after" : "st-row--before",
      });
      const top = { el: body, cls: "st-tree__body--drop" };

      if (what.kind === "chapter") {
        if (chapRow) {
          const target = chapters.find((c) => c.id === chapRow.dataset.chapter);
          if (!target || target.id === what.id) return undefined;
          const after = frac >= 0.5;
          return place(target.folderId, target.id, after, line(chapRow, after));
        }
        if (folderRow) {
          return place(folderRow.dataset.folder!, null, true, { el: folderRow, cls: "st-row--drop" });
        }
        return place(null, null, true, top);
      }

      // Dragging a folder. Never into itself or anything inside it.
      if (folderRow) {
        const target = folders.find((f) => f.id === folderRow.dataset.folder);
        if (!target || target.id === what.id) return undefined;
        if (frac < 0.25 || frac > 0.75) {
          if (target.parentId && isWithin(target.parentId, what.id)) return undefined;
          const after = frac > 0.75;
          return place(target.parentId, target.id, after, line(folderRow, after));
        }
        if (isWithin(target.id, what.id)) return undefined;
        return place(target.id, null, true, { el: folderRow, cls: "st-row--drop" });
      }
      if (chapRow) {
        const dest = chapters.find((c) => c.id === chapRow.dataset.chapter)?.folderId ?? null;
        if (dest && isWithin(dest, what.id)) return undefined;
        const box = dest ? treeEl.querySelector<HTMLElement>(`[data-folder="${CSS.escape(dest)}"]`) : null;
        return place(dest, null, true, box ? { el: box, cls: "st-row--drop" } : top);
      }
      return place(null, null, true, top);
    };

    body.addEventListener("dragover", (e) => {
      const p = plan(e);
      clearMarks();
      if (!p) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = "move";
      p.mark.el.classList.add(p.mark.cls);
    });
    body.addEventListener("dragleave", (e) => {
      if (!body.contains(e.relatedTarget as Node)) clearMarks();
    });
    body.addEventListener("drop", async (e) => {
      e.preventDefault();
      const p = plan(e);
      const what = dragging;
      clearMarks();
      if (!p || !what) return;
      const from =
        what.kind === "chapter"
          ? chapters.find((c) => c.id === what.id)?.folderId ?? null
          : folders.find((f) => f.id === what.id)?.parentId ?? null;
      if (what.kind === "chapter") await reorderChapters(p.ids, p.dest);
      else await reorderFolders(p.ids, p.dest);
      await loadAll();
      revealFolder(p.dest);
      // Open chapters are written back whole on every edit, so keep their
      // copies in step or the next save would undo the move.
      syncTabRecords();
      if (p.dest !== from) {
        const name = p.dest ? folders.find((f) => f.id === p.dest)?.name : "Root";
        toast(`Moved to ${name}.`);
      }
      render();
    });
  }

  function renderTree() {
    const roots = folders.filter((f) => !f.parentId);
    const loose = chapters.filter((c) => !c.folderId);

    treeEl.innerHTML = `
      <div class="st-tree__head">
        <span>${chapters.length} chapter${chapters.length === 1 ? "" : "s"}</span>
        ${
          [...openFolders].some((f) => !isWithin(record?.folderId ?? null, f))
            ? `<button class="st-tree__collapse" id="st-collapse" type="button" title="Collapse all folders, keeping the open chapter's" aria-label="Collapse all">${icon("chevrons-down-up")}<span>Collapse all</span></button>`
            : ""
        }
      </div>
      <div class="st-tree__body">
        ${roots.map((f) => folderHtml(f, 0)).join("")}
        ${loose.map((c) => chapterHtml(c, 0)).join("")}
        ${
          chapters.length === 0 && folders.length === 0
            ? `<p class="st-tree__empty">Nothing here yet. Save a position from a game, import a PGN, or start a chapter from scratch.</p>`
            : ""
        }
      </div>`;

    treeEl.querySelectorAll<HTMLElement>("[data-folder]").forEach((el) => {
      el.onclick = (e) => {
        if ((e.target as HTMLElement).closest("[data-fmenu]")) return;
        const id = el.dataset.folder!;
        activeFolderId = id;
        openFolders.has(id) ? openFolders.delete(id) : openFolders.add(id);
        saveSet(OPEN_KEY, openFolders);
        renderTree();
        repaint(treeEl);
      };
    });
    treeEl.querySelectorAll<HTMLElement>("[data-fmenu]").forEach((el) => {
      el.onclick = (e) => {
        e.stopPropagation();
        void folderMenu(el.dataset.fmenu!);
      };
    });
    treeEl.querySelectorAll<HTMLElement>("[data-chapter]").forEach((el) => {
      const id = el.dataset.chapter!;
      // Plain click opens in place; ⌘/Ctrl-click or middle-click opens a new tab.
      el.onclick = async (e) => {
        if ((e.target as HTMLElement).closest("[data-cmenu], [data-newtab]")) return;
        await openChapter(id, e.metaKey || e.ctrlKey);
        render();
      };
      el.onauxclick = async (e) => {
        if (e.button !== 1) return;
        e.preventDefault();
        await openChapter(id, true);
        render();
      };
      el.onmousedown = (e) => {
        if (e.button === 1) e.preventDefault();
      };
      el.oncontextmenu = (e) => {
        e.preventDefault();
        void chapterMenu(id);
      };
    });
    treeEl.querySelectorAll<HTMLElement>("[data-newtab]").forEach((el) => {
      el.onclick = async (e) => {
        e.stopPropagation();
        await openChapter(el.dataset.newtab!, true);
        render();
      };
    });
    treeEl.querySelectorAll<HTMLElement>("[data-cmenu]").forEach((el) => {
      el.onclick = (e) => {
        e.stopPropagation();
        void chapterMenu(el.dataset.cmenu!);
      };
    });
    treeEl.querySelector<HTMLButtonElement>("#st-collapse")?.addEventListener("click", collapseAll);
    bindDragAndDrop();
    treeEl.querySelector(".st-row--on")?.scrollIntoView({ block: "nearest" });
  }

  function folderHtml(folder: Folder, depth: number): string {
    const open = openFolders.has(folder.id);
    const kids = folders.filter((f) => f.parentId === folder.id);
    const own = chapters.filter((c) => c.folderId === folder.id);
    return `
      <div class="st-folder">
        <div class="st-row st-row--folder" data-folder="${esc(folder.id)}" style="--d:${depth}">
          <span class="st-row__chev">${icon(open ? "chevron-down" : "chevron-right")}</span>
          <span class="st-row__icon">${icon(open ? "folder-open" : "folder")}</span>
          <span class="st-row__name">${esc(folder.name)}</span>
          <span class="st-row__n">${own.length + kids.length || ""}</span>
          <button class="st-row__menu" data-fmenu="${esc(folder.id)}" title="Folder options" aria-label="Folder options">${icon("ellipsis-vertical")}</button>
        </div>
        ${
          open && (kids.length || own.length)
            ? `<div class="st-folder__kids" style="--d:${depth}">` +
              kids.map((f) => folderHtml(f, depth + 1)).join("") +
              own.map((c) => chapterHtml(c, depth + 1)).join("") +
              `</div>`
            : ""
        }
      </div>`;
  }

  function chapterHtml(c: StudyChapter, depth: number): string {
    const on = c.id === activeId;
    const inTab = !on && tabs.some((t) => t.id === c.id);
    return `
      <div class="st-row st-row--chapter ${on ? "st-row--on" : ""} ${inTab ? "st-row--open" : ""}"
           data-chapter="${esc(c.id)}" style="--d:${depth}" title="${esc(c.name)}${c.locked ? " (locked)" : ""}">
        <span class="st-row__icon">${icon(c.locked ? "lock" : "file")}</span>
        <span class="st-row__name">${esc(c.name)}</span>
        ${on ? "" : `<button class="st-row__menu st-row__newtab" data-newtab="${esc(c.id)}" type="button" title="Open in new tab" aria-label="Open ${esc(c.name)} in new tab">${icon("square-plus")}</button>`}
        <button class="st-row__menu" data-cmenu="${esc(c.id)}" type="button" title="Chapter options" aria-label="Chapter options">${icon("ellipsis-vertical")}</button>
      </div>`;
  }

  async function chapterMenu(id: string) {
    const c = chapters.find((x) => x.id === id);
    if (!c) return;
    const isOpen = tabs.some((t) => t.id === id);
    const action = await actionMenu({
      title: c.name,
      iconName: "file",
      actions: [
        ...(isOpen ? [] : [{ key: "open", label: "Open", iconName: "file" }]),
        ...(isOpen || narrow.matches
          ? []
          : [{ key: "newtab", label: "Open in new tab", iconName: "square-plus" }]),
        ...(isOpen ? [{ key: "close", label: "Close tab", iconName: "x" }] : []),
        { key: "export", label: "Download PGN", iconName: "download" },
        c.locked
          ? { key: "unlock", label: "Unlock chapter", iconName: "lock-open" }
          : { key: "lock", label: "Lock chapter", iconName: "lock" },
        ...(c.locked
          ? []
          : [
              { key: "rename", label: "Rename chapter", iconName: "pencil" },
              { key: "delete", label: "Delete chapter", iconName: "trash-2", danger: true },
            ]),
      ],
    });
    if (action === "lock" || action === "unlock") {
      await setLocked(id, action === "lock");
    } else if (action === "open" || action === "newtab") {
      await openChapter(id, action === "newtab");
      render();
    } else if (action === "close") {
      closeTab(id);
      render();
    } else if (action === "rename") {
      await renameChapter(id);
    } else if (action === "export") {
      await exportChapter(id);
    } else if (action === "delete") {
      await removeChapter(id);
    }
  }

  /**
   * Locks or unlocks a chapter. Written straight to storage: persist()
   * refuses locked chapters, and this must get through either way.
   */
  async function setLocked(id: string, locked: boolean) {
    const tab = tabs.find((t) => t.id === id);
    const rec = tab?.record ?? (await getChapter(id));
    if (!rec) return;
    // An edit still waiting goes out first, then the lock.
    if (pending === rec) flushSave();
    rec.locked = locked || undefined;
    await saveChapter(rec);
    await loadAll();
    if (record && record.id === id) {
      // The open chapter: change what the lock touches, and keep the board
      // (rebuilding it flashed the board and restarted the engine).
      renderTree();
      renderTabs();
      renderTitle();
      renderCommentLock();
      renderLockButton();
      board?.setReadOnly(locked);
      repaint(root);
    } else render();
    toast(locked ? "Chapter locked. Unlock it to change it." : "Chapter unlocked.");
  }

  /** Says a locked chapter can't be changed; true if it is locked. */
  function refuseLocked(rec: { locked?: boolean } | null | undefined): boolean {
    if (!rec?.locked) return false;
    toast("This chapter is locked. Unlock it first (chapter menu ⋮).");
    return true;
  }

  /** Renames a chapter, whether or not it's open. */
  async function renameChapter(id: string) {
    const tab = tabs.find((t) => t.id === id);
    const rec = tab?.record ?? (await getChapter(id));
    if (!rec || refuseLocked(rec)) return;
    const name = await promptDialog({
      title: "Rename chapter",
      label: "Chapter name",
      value: rec.name,
      confirm: "Rename",
      iconName: "pencil",
    });
    if (!name) return;
    rec.name = name;
    if (pending === rec) discardSave();
    await saveChapter(rec);
    await loadAll();
    render();
  }

  /** Deletes a chapter after asking, closing its tab if it has one. */
  async function removeChapter(id: string) {
    const c = chapters.find((x) => x.id === id);
    if (!c || refuseLocked(c)) return;
    const ok = await confirmDialog({
      title: `Delete "${c.name}"?`,
      body: "The chapter and its moves are removed. This can't be undone.",
      confirm: "Delete chapter",
      danger: true,
      iconName: "trash-2",
    });
    if (!ok) return;
    // A waiting save would write it straight back.
    if (pending?.id === id) discardSave();
    closeTab(id);
    await deleteChapter(id);
    await loadAll();
    render();
    toast("Chapter deleted.");
  }

  async function folderMenu(folderId: string) {
    const folder = folders.find((f) => f.id === folderId);
    if (!folder) return;

    const action = await actionMenu({
      title: folder.name,
      iconName: "folder",
      actions: [
        { key: "rename", label: "Rename folder", iconName: "pencil" },
        { key: "export", label: "Export folder (PGN)", iconName: "download" },
        { key: "delete", label: "Delete folder", iconName: "trash-2", danger: true },
      ],
    });

    if (action === "export") {
      await exportTree(folderId);
      return;
    }

    if (action === "rename") {
      const name = await promptDialog({
        title: "Rename folder",
        label: "Folder name",
        value: folder.name,
        confirm: "Rename",
        iconName: "pencil",
      });
      if (!name) return;
      await renameFolder(folderId, name);
      await loadAll();
      render();
      return;
    }

    if (action === "delete") {
      // Count all descendants so the warning is concrete.
      const descFolders = new Set<string>([folderId]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const f of folders) {
          if (f.parentId && descFolders.has(f.parentId) && !descFolders.has(f.id)) {
            descFolders.add(f.id);
            grew = true;
          }
        }
      }
      const subFolderCount = descFolders.size - 1; // exclude this folder itself
      const chapterCount = chapters.filter((c) => c.folderId && descFolders.has(c.folderId)).length;
      const lockedCount = chapters.filter((c) => c.locked && c.folderId && descFolders.has(c.folderId)).length;
      if (lockedCount) {
        toast(`This folder has ${lockedCount} locked chapter${lockedCount === 1 ? "" : "s"}. Unlock ${lockedCount === 1 ? "it" : "them"} to delete the folder.`);
        return;
      }

      const parts: string[] = [];
      if (chapterCount > 0)
        parts.push(`${chapterCount} chapter${chapterCount === 1 ? "" : "s"}`);
      if (subFolderCount > 0)
        parts.push(`${subFolderCount} sub-folder${subFolderCount === 1 ? "" : "s"}`);

      const body = parts.length
        ? `All data inside this folder will be lost — ${parts.join(" and ")} will be permanently deleted. This can't be undone.`
        : "This empty folder will be permanently deleted.";

      const ok = await confirmDialog({
        title: `Delete "${folder.name}"?`,
        body,
        confirm: "Delete folder",
        danger: true,
        iconName: "trash-2",
      });
      if (!ok) return;
      // Write any waiting save first, so the delete that follows wins.
      flushSave();
      await deleteFolder(folderId);
      await loadAll();
      pruneTabs();
      render();
      toast("Folder deleted.");
    }
  }

  // ── Chapter editor ────────────────────────────────────────────────────

  /** The open chapter's parts of the page: title, board, moves, comment. */
  function renderMain() {
    board?.destroy();
    board = null;
    const commentEl = page.body.querySelector<HTMLElement>("#st-comment")!;
    const movesEl = page.body.querySelector<HTMLElement>("#st-moves")!;
    const chapterButtons = ["#st-first", "#st-prev", "#st-next", "#st-last", "#st-lockbtn", "#st-flip", "#st-more"].map(
      (id) => page.foot.querySelector<HTMLButtonElement>(id)!,
    );
    const chapN = page.head.querySelector<HTMLElement>("#st-chapn")!;
    chapN.textContent = chapters.length ? String(chapters.length) : "";

    if (!record || !chapter) {
      titleEl.innerHTML = `
        <h1 class="bp__title">No chapter open</h1>
        <p class="st-sub">Pick one under Chapters, or start a new chapter. ⌘/Ctrl-click a chapter to open it in a new tab.</p>`;
      board = new StudyBoard(page.board, { orientation: "white", onMove: () => {}, readOnly: true, parts: { bar: barEl, pv: pvEl } });
      board.setPosition(START_FEN);
      board.setEvalVisible(false);
      movesEl.innerHTML = `<p class="st-moves__empty">No chapter open.</p>`;
      commentEl.hidden = true;
      chapterButtons.forEach((b) => (b.disabled = true));
      renderLockButton();
      setPanel(chapters.length || folders.length ? "chapters" : panelTab);
      return;
    }

    chapterButtons.forEach((b) => (b.disabled = false));
    renderTitle();
    renderLockButton();

    board = new StudyBoard(page.board, {
      orientation: record.orientation,
      onMove: (san) => void playMove(san),
      // Locked: walk through it, but no new moves.
      readOnly: !!record.locked,
      parts: { bar: barEl, pv: pvEl },
    });
    board.setEvalVisible(evalOn);

    commentEl.hidden = false;
    const commentBox = commentEl.querySelector<HTMLTextAreaElement>("#st-comment-box")!;
    commentBox.value = path.length ? getComment(chapter, path) : "";
    renderCommentLock();

    setPanel(panelTab);
    renderMoves();
    syncBoard();
  }

  // Controls that stay put across chapters: bound once.
  page.head.querySelector<HTMLButtonElement>("#st-eval")!.onclick = (e) => {
    evalOn = !evalOn;
    (e.currentTarget as HTMLElement).setAttribute("aria-pressed", String(evalOn));
    localStorage.setItem(EVAL_KEY, evalOn ? "1" : "0");
    board?.setEvalVisible(evalOn && !!record);
    if (evalOn) runEval();
    else live.stop();
  };
  page.body.querySelector<HTMLTextAreaElement>("#st-comment-box")!.oninput = (e) => {
    if (!chapter || !path.length || record?.locked) return;
    setComment(chapter, path, (e.target as HTMLTextAreaElement).value);
    persist();
    renderMoves();
  };
  const footNav = (id: string, fn: () => void) => {
    page.foot.querySelector<HTMLButtonElement>(id)!.onclick = () => {
      if (!chapter) return;
      fn();
      afterNav();
    };
  };
  footNav("#st-first", () => goFirst());
  footNav("#st-prev", () => goPrev());
  footNav("#st-next", () => goNext());
  footNav("#st-last", () => goLast());
  page.foot.querySelector<HTMLButtonElement>("#st-flip")!.onclick = () => {
    if (!board || !record) return;
    board.flip();
    record.orientation = board.getOrientation();
    persist();
  };
  page.foot.querySelector<HTMLButtonElement>("#st-more")!.onclick = () => void chapterActions();
  page.foot.querySelector<HTMLButtonElement>("#st-lockbtn")!.onclick = () => {
    if (record) void setLocked(record.id, !record.locked);
  };

  /** The open chapter's name (a rename button unless locked) and where it lives. */
  function renderTitle() {
    if (!record) return;
    const crumbs = folderPath(record.folderId);
    titleEl.innerHTML = record.locked
      ? `
      <div class="st-name st-name--locked" title="Locked: unlock it (under the board) to change it">
        <span class="bp__title">${esc(record.name)}</span>${icon("lock")}
      </div>
      <p class="st-sub">${crumbs.length ? `${esc(crumbs.join(" / "))} · ` : ""}updated ${fmtDate(record.updatedAt)}</p>`
      : `
      <button class="st-name" id="st-rename" type="button" title="Rename chapter">
        <span class="bp__title">${esc(record.name)}</span>${icon("pencil")}
      </button>
      <p class="st-sub">${crumbs.length ? `${esc(crumbs.join(" / "))} · ` : ""}updated ${fmtDate(record.updatedAt)}</p>`;
    titleEl.querySelector<HTMLButtonElement>("#st-rename")?.addEventListener("click", () => void renameChapter(record!.id));
  }

  /** The comment box: closed while locked, or before the first move. */
  function renderCommentLock() {
    const commentBox = page.body.querySelector<HTMLTextAreaElement>("#st-comment-box");
    if (!commentBox) return;
    commentBox.disabled = path.length === 0 || !!record?.locked;
    commentBox.placeholder = record?.locked
      ? "Locked. Unlock the chapter to add comments."
      : path.length
        ? "What's the idea here?"
        : "Play a move first, then annotate it.";
  }

  /** The lock toggle under the board: what state the open chapter is in. */
  function renderLockButton() {
    const b = page.foot.querySelector<HTMLButtonElement>("#st-lockbtn")!;
    const locked = !!record?.locked;
    b.setAttribute("aria-pressed", String(locked));
    b.title = locked ? "Locked: moves, comments and name can't be changed. Click to unlock." : "Unlocked: click to lock against changes.";
    b.innerHTML = `${icon(locked ? "lock" : "lock-open")}<span>${locked ? "Locked" : "Unlocked"}</span>`;
    repaint(b);
  }

  /** The open chapter's less frequent actions. */
  async function chapterActions() {
    if (!record || !chapter) return;
    const key = await actionMenu({
      title: record.name,
      iconName: "file",
      // The same first three, in the same order, as Analysis's board menu.
      actions: [
        { key: "fen", label: "Copy FEN", iconName: "copy" },
        { key: "copy", label: "Copy PGN", iconName: "copy" },
        { key: "export", label: "Download PGN", iconName: "download" },
        { key: "analysis", label: "Open on the Analysis board", iconName: "binoculars" },
        { key: "lichess", label: "Analyse on Lichess", iconName: "external-link" },
        { key: "branch", label: "Branch this line into a new chapter", iconName: "git-branch" },
        // Locked: nothing that changes or removes it. (The lock itself is under the board.)
        ...(record.locked
          ? []
          : [
              { key: "rename", label: "Rename chapter", iconName: "pencil" },
              { key: "clear", label: "Clear all moves", iconName: "eraser", danger: true },
              { key: "delete", label: "Delete chapter", iconName: "trash-2", danger: true },
            ]),
      ],
    });
    if (key === "branch") void branchHere();
    else if (key === "fen") {
      try {
        await navigator.clipboard.writeText(fenAt(chapter, path));
        toast("FEN copied.");
      } catch {
        toast("Could not reach the clipboard.");
      }
    } else if (key === "copy") {
      try {
        await navigator.clipboard.writeText(chapterToPgn(chapter));
        toast("PGN copied.");
      } catch {
        toast("Could not reach the clipboard.");
      }
    } else if (key === "analysis") {
      // A copy, in a new tab: what's tried there leaves the chapter as it is.
      handToNewTab(chapterToPgn(chapter), board?.getOrientation() ?? "white", path, false);
      window.open(NEW_BOARD_URL, "_blank", "noopener");
    } else if (key === "lichess") {
      window.open(lichessAnalysisUrl(chapter, path, board?.getOrientation() ?? "white"), "_blank", "noopener");
    } else if (key === "export") void exportChapter(record.id);
    else if (key === "rename") void renameChapter(record.id);
    else if (key === "clear") void clearMoves();
    else if (key === "delete") void removeChapter(record.id);
  }

  async function clearMoves() {
        if (refuseLocked(record)) return;
        const count = renderRows(chapter!).length;
        if (count === 0) {
          toast("There are no moves to clear.");
          return;
        }
        const ok = await confirmDialog({
          title: "Clear all moves?",
          body:
            `All ${count} move${count === 1 ? "" : "s"} in "${record!.name}", including ` +
            "every variation and comment, are removed. The chapter and its starting " +
            "position stay. This can't be undone.",
          confirm: "Clear moves",
          cancel: "Keep them",
          danger: true,
          iconName: "eraser",
        });
        if (!ok) return;
        // The chapter itself survives — only the tree under the start is cut.
        chapter!.root.children = [];
        path = [];
        persist();
        afterNav();
        toast("Moves cleared.");
  }

  // ── Navigation ────────────────────────────────────────────────────────

  /** How many continuations exist at `p` — 0 means the line ends there. */
  const childCount = (p: Path): number => {
    const node = chapter ? nodeAt(chapter, p) : undefined;
    return node ? node.children.length : 0;
  };

  const goFirst = () => (path = []);
  const goPrev = () => (path = path.slice(0, -1));
  const goNext = () => {
    if (childCount(path) > 0) path = [...path, 0];
  };
  const goLast = () => {
    if (chapter) path = mainlineEnd(chapter);
  };

  /** Steps between the alternatives at this branch point. */
  const goSibling = (delta: number) => {
    if (!chapter || path.length === 0) return;
    const siblings = childCount(path.slice(0, -1));
    if (siblings < 2) return;
    const i = path[path.length - 1];
    const next = (i + delta + siblings) % siblings;
    path = [...path.slice(0, -1), next];
  };

  /** Redraws everything a move change touches. */
  function afterNav() {
    syncBoard();
    renderMoves();
    const box = mainEl.querySelector<HTMLTextAreaElement>("#st-comment-box");
    if (box && chapter) {
      box.value = path.length ? getComment(chapter, path) : "";
      box.disabled = path.length === 0 || !!record?.locked;
    }
  }

  /**
   * Arrow keys walk the line, up/down switch between variations.
   *
   * Bound to the window rather than the board so it works wherever you are on
   * the page — but it must keep its hands off anything you're typing into, and
   * off a dialog that has its own keys.
   */
  const onKey = (e: KeyboardEvent) => {
    if (disposed || !chapter) return;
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
        board?.flip();
        if (record && board) {
          record.orientation = board.getOrientation();
          persist();
        }
        return;
      default:
        return;
    }
    e.preventDefault();
    afterNav();
  };
  window.addEventListener("keydown", onKey);

  function renderMoves() {
    const el = mainEl.querySelector<HTMLElement>("#st-moves");
    if (!el || !chapter) return;
    const rows = renderRows(chapter);

    if (rows.length === 0) {
      el.innerHTML = `<p class="st-moves__empty">Play a move on the board to start the line.</p>`;
      return;
    }

    el.innerHTML = rows
      .map((r) => {
        const on = pathEq(r.path, path);
        const num = r.white ? `<em>${r.moveNumber}.</em>` : "";
        return `<span class="st-move ${on ? "st-move--on" : ""} ${r.depth ? "st-move--var" : ""}"
          data-path="${r.path.join(",")}" style="--vd:${Math.min(r.depth, 4)}">
          ${r.startsVariation ? '<i class="st-move__br">(</i>' : ""}${num}${esc(r.san)}
          ${r.comment ? `<i class="st-move__c" title="${esc(r.comment)}">${icon("message-square")}</i>` : ""}${'<i class="st-move__br">)</i>'.repeat(r.closes)}
        </span>`;
      })
      .join("");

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
    repaint(el);
    el.querySelector(".st-move--on")?.scrollIntoView({ block: "nearest" });
  }

  async function moveMenu(target: Path) {
    if (refuseLocked(record)) return;
    const rows = renderRows(chapter!);
    const row = rows.find((r) => pathEq(r.path, target));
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
      const moved = promoteAt(chapter!, target);
      if (moved) path = moved;
    } else if (!ok && row.depth) {
      deleteAt(chapter!, target);
      path = target.slice(0, -1);
    } else if (ok) {
      deleteAt(chapter!, target);
      path = target.slice(0, -1);
    } else {
      return;
    }
    persist();
    syncBoard();
    renderMoves();
  }

  async function playMove(san: string) {
    if (!chapter || refuseLocked(record)) return;
    const result = addMove(chapter, path, san);
    if (!result) return;
    path = result.path;
    persist();
    syncBoard();
    renderMoves();
    const box = mainEl.querySelector<HTMLTextAreaElement>("#st-comment-box");
    if (box) {
      box.value = getComment(chapter, path);
      box.disabled = false;
    }
    if (result.isVariation && result.created) toast("Variation started.");
  }

  async function branchHere() {
    if (!chapter || !record) return;
    const name = await promptDialog({
      title: "Branch into a new chapter",
      body: "Copies the moves up to this point into a chapter of its own, so you can explore without touching this one.",
      label: "New chapter name",
      value: `${record.name} — variation`,
      confirm: "Create branch",
      iconName: "git-branch",
    });
    if (!name) return;
    const slice = sliceToPath(chapter, path);
    const created = await createChapter({
      folderId: record.folderId,
      name,
      pgn: chapterToPgn(slice),
      startFen: slice.startFen,
      orientation: record.orientation,
      source: record.source,
    });
    await loadAll();
    await openChapter(created.id, true);
    render();
    toast("Branch created.");
  }

  // Sound on every move change (drag, arrows, clicks) like the games board,
  // but not when a chapter is first opened.
  let soundKey: { chapter: unknown; path: Path } | null = null;

  function syncBoard() {
    if (!board || !chapter) return;
    const prev = soundKey;
    soundKey = { chapter, path };
    if (prev && prev.chapter === chapter && !pathEq(prev.path, path)) {
      // Stepping back to the start has no move of its own, so sound the move
      // that was just taken off the board instead of going quiet.
      const san =
        sansTo(chapter, path).at(-1) ?? sansTo(chapter, prev.path).at(-1);
      if (san) playMoveSound(san.includes("x"));
    }
    board.setPosition(
      fenAt(chapter, path),
      lastMoveAt(chapter, path) as [Key, Key] | undefined,
    );
    // Remember where each tab was, across tab switches and reloads.
    stash();
    saveTabs();
    if (evalOn) runEval();
  }

  function runEval() {
    if (!chapter || !board) return;
    const fen = fenAt(chapter, path);
    board.showEval(null);
    void live.analyse(fen, (view) => {
      if (disposed || !live.isCurrent(fen)) return;
      board?.showEval(view);
    });
  }

  // ── Boot ──────────────────────────────────────────────────────────────

  function render() {
    if (disposed) return;
    renderHead();
    renderTree();
    renderTabs();
    renderMain();
    repaint(root);
  }

  void (async () => {
    const moved = await migrateLegacySaved();
    await addExampleOnce();
    await loadAll();
    // Reopen last session's tabs, skipping any chapter deleted since.
    const saved = loadTabs();
    const known = new Set(chapters.map((c) => c.id));
    const loaded = await Promise.all(
      saved.tabs.filter((t) => known.has(t.id)).map((t) => loadTab(t.id, t.path)),
    );
    tabs = loaded.filter((t): t is Tab => !!t);
    const first = tabs.find((t) => t.id === saved.active) ?? tabs[0] ?? null;
    if (first) activate(first);
    else if (chapters[0]) {
      // Opened for you, not picked: stay on the panel's tab (Chapters, at first).
      const panel = panelTab;
      await openChapter(chapters[0].id);
      panelTab = panel;
    }
    render();
    if (moved) toast(`${moved} saved position${moved === 1 ? "" : "s"} moved into Study.`);
  })();

  return () => {
    disposed = true;
    window.removeEventListener("keydown", onKey);
    clearTimeout(toastTimer);
    stash();
    saveTabs();
    flushSave();
    live.terminate();
    board?.destroy();
  };
}

export { START_FEN };
