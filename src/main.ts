// Started in the browser by app/trainer-app.tsx; global CSS is loaded by app/layout.tsx.

import { icon, paintIcons } from "./icons";
import {
  findSection,
  chapterExercises,
  findChapterExercises,
  type ChapterExercises,
} from "./data/sections";
import {
  LIBRARY_UPDATED,
  library,
  findBook,
  hasContent,
  DEFAULT_BOOK_ID,
  type BookInfo,
} from "./data/library";
import { fmtDate } from "./games/ui";
import type { Chapter, Section } from "./types";
import { mountStudy } from "./study";
import { mountTrainer } from "./trainer";
import {
  solvedCount,
  studyCompletedCount,
  getGlobalStats,
  loadLast,
  saveLast,
} from "./progress";
import { isMuted, toggleMute } from "./sound";
import { getTheme, getThemePref, setThemePref, toggleTheme, type ThemePref } from "./theme";
import { actionMenu } from "./games/dialog";
import { openPalette, setCommandProvider, type Command } from "./ui/palette";
import { initShortcuts, openShortcutsHelp, MOD_K, type GoKey } from "./ui/shortcuts";
import { mountGames } from "./games/view";
import { chapterText } from "./reading";
import { mountStudyArea } from "./study/view";
import { mountAnalysisArea } from "./analysis/view";
import { mountPlayArea } from "./play/view";
import { captureOAuthRedirect } from "./play/oauth";
import { APP_NAME, BRAND_MARK_SVG, BRAND_PARTS } from "./brand";
// Development only: the app is plain DOM, not React, so Fast Refresh can't
// patch a code change into the running page (it swaps the code in, but
// nothing re-runs it). Declining hot updates here — every app module is
// imported through this one — makes the dev server reload the page instead.
if (process.env.NODE_ENV === "development") {
  (import.meta as ImportMeta & { turbopackHot?: { decline(): void } }).turbopackHot?.decline();
}

// Coming back from "Log in with Lichess"? Tidy the URL and route to Play before anything reads it.
captureOAuthRedirect();

const app = document.querySelector<HTMLDivElement>("#app")!;
app.innerHTML = `
  <div class="shell" id="shell">
    <header class="topbar" id="topbar"></header>
    <div class="scrim" id="scrim" hidden></div>
    <aside class="sidebar" id="sidebar" aria-label="Navigation"></aside>
    <main class="main" id="main"></main>
  </div>`;
const shellEl = document.querySelector<HTMLElement>("#shell")!;
const topbarEl = document.querySelector<HTMLElement>("#topbar")!;
const scrimEl = document.querySelector<HTMLElement>("#scrim")!;
const sidebarEl = document.querySelector<HTMLElement>("#sidebar")!;
const mainEl = document.querySelector<HTMLElement>("#main")!;

/* On phones/tablets the nav is an off-canvas drawer instead of a column.
   Keep this in sync with the 820px breakpoint in src/shell.css. */
const narrow = window.matchMedia("(max-width: 820px)");
/**
 * A phone: too small to play on, and in Play it is the camera, not the
 * screen. Play leaves its nav, search and shortcuts; opened anyway (a link
 * from the landing page), it says to use a computer or tablet. Landscape
 * phones count too: wide, but very short.
 */
const phone = window.matchMedia("(max-width: 640px), (max-height: 500px)");
/** The areas this screen can use. */
const usableAreas = () => AREAS.filter((a) => !(a.area === "play" && phone.matches));

/** The top-level areas: the library of books, your own games, revision,
 * the analysis board that searches those games, and live play on Lichess. */
type Area = "library" | "games" | "study" | "analysis" | "play";
interface Route {
  area: Area;
  /** Only ever set in the library: the open book, then its open section. */
  bookId: string | null;
  sectionId: string | null;
}

/**
 * Every area has a real URL (`/analysis`, `/library`, `/book/mcs/pawns`).
 *
 * That is what makes the nav middle-clickable into a new tab and the back
 * button work: the links are ordinary anchors with real hrefs. A plain click
 * is turned into a pushState (see `navigate`), anything else the browser does
 * as usual.
 */
function urlFor(area: Area, bookId: string | null, sectionId: string | null): string {
  if (area !== "library") return `/${area}`;
  if (!bookId) return "/library";
  return sectionId ? `/book/${bookId}/${sectionId}` : `/book/${bookId}`;
}

// Links from before plain URLs (`/#/study`) still work: move the route out of
// the hash before anything reads it.
if (location.hash.startsWith("#/")) {
  history.replaceState(null, "", location.hash.slice(1) + location.search);
}

function parseRoute(): Route | null {
  const raw = location.pathname.replace(/^\/+|\/+$/g, "");
  if (!raw) return null;
  const [head, a, b] = raw.split("/");
  if (head === "games" || head === "study" || head === "analysis" || head === "play") {
    return { area: head, bookId: null, sectionId: null };
  }
  if (head === "library" || (head === "book" && !a)) {
    return { area: "library", bookId: null, sectionId: null };
  }
  if (head === "book") {
    // `/book/<section>` predates the library and always meant Hellsten.
    return findBook(a)
      ? { area: "library", bookId: a, sectionId: b || null }
      : { area: "library", bookId: DEFAULT_BOOK_ID, sectionId: a };
  }
  return null;
}

/** Whether `sectionId` is a section (or a chapter's exercise part) of that book. */
function isSection(bookId: string | null, sectionId: string): boolean {
  const b = findBook(bookId);
  return !!b && !!(findSection(sectionId, b.chapters) || findChapterExercises(sectionId, b.chapters));
}

const initialRoute = parseRoute();
const savedArea = localStorage.getItem("mcs.area");
let currentArea: Area = initialRoute
  ? initialRoute.area
  : savedArea === "games" || savedArea === "study" || savedArea === "analysis" || savedArea === "play"
    ? savedArea
    : "library";
let currentBookId: string | null = findBook(initialRoute?.bookId)
  ? initialRoute!.bookId
  : null;
let currentSection: string | null = initialRoute?.sectionId ?? null;
if (currentSection && !isSection(currentBookId, currentSection)) {
  currentSection = null;
}
const currentBook = (): BookInfo | undefined => findBook(currentBookId);
/** The open book's chapters; empty on the library page. */
const chapters = (): Chapter[] => currentBook()?.chapters ?? [];
/** Teardown for the games view, which keeps a background analysis queue. */
let disposeGames: (() => void) | null = null;
let disposeStudy: (() => void) | null = null;
let disposeAnalysis: (() => void) | null = null;
/** Teardown for the Play area: closes its Lichess streams. */
let disposePlay: (() => void) | null = null;
let currentTab: "study" | "train" = "study";
let drawerOpen = false; // mobile only: is the nav drawer showing?
let studyIndex = 0; // last-viewed game within the current section
let trainIndex = 0; // last-viewed position within the current section

/** A section's progress: its study games — or, in a practice book, its exercises. */
function progressOf(s: Section) {
  return s.practice
    ? { done: solvedCount(s.exercises.map((e) => e.id)), total: s.exercises.length, verb: "solved", unit: "" }
    : { done: studyCompletedCount(s.games.map((g) => g.id)), total: s.games.length, verb: "studied", unit: "g" };
}
/** The chapter's exercise part — the book prints these together at its end. */
const exercisesOf = (ch: Chapter) => chapterExercises(ch);

/** Remember where the user is, so a reload lands them back here. */
function persistPlace() {
  if (currentBookId && currentSection)
    saveLast({
      bookId: currentBookId,
      sectionId: currentSection,
      tab: currentTab,
      studyIndex,
      trainIndex,
    });
}

/**
 * Desktop only: the sidebar collapsed to a rail of icons (the areas, search
 * and settings; the book list and labels drop out), remembered. The board
 * gets the width, and every area stays one click away.
 */
const NAV_HIDDEN_KEY = "mcs.navHidden";
let navHidden = localStorage.getItem(NAV_HIDDEN_KEY) === "1";
function setNavHidden(hidden: boolean) {
  navHidden = hidden;
  try {
    localStorage.setItem(NAV_HIDDEN_KEY, hidden ? "1" : "0");
  } catch {
    /* private mode */
  }
  shellEl.classList.toggle("shell--navhidden", hidden);
  renderSidebar();
  // Keep focus on the toggle, which is now the control that undoes this.
  sidebarEl.querySelector<HTMLButtonElement>("#sb-collapse")?.focus({ preventScroll: true });
}

/** Slide the mobile nav drawer in/out and lock the page behind it. */
function setDrawer(open: boolean) {
  drawerOpen = open;
  shellEl.classList.toggle("shell--drawer", open);
  scrimEl.hidden = !open;
  document.body.classList.toggle("body--locked", open);
}

/**
 * A practice book's chapters are each one list of tasks: nothing to unfold.
 * A book whose chapters hold several practice topics (Fundamentals) gets the
 * usual tree instead, one row per topic.
 */
const isPracticeBook = (b: BookInfo) =>
  b.chapters.length > 0 &&
  b.chapters.every((ch) => ch.sections[0]?.practice && !ch.sections.slice(1).some((s) => s.practice));

/** The five areas, in nav order, with their "G then …" shortcut key. */
const AREAS: { area: Area; label: string; icon: string; key: GoKey }[] = [
  // Play first: playing on your own board is what the app is for.
  { area: "play", label: "Play", icon: "chess-king", key: "p" },
  { area: "library", label: "Library", icon: "library-big", key: "l" },
  { area: "games", label: "Games", icon: "swords", key: "g" },
  { area: "study", label: "Study", icon: "graduation-cap", key: "s" },
  { area: "analysis", label: "Analysis", icon: "binoculars", key: "a" },
];

const THEME_NAMES: Record<ThemePref, string> = { system: "System", light: "Light", dark: "Dark" };
const THEME_ICONS: Record<ThemePref, string> = { system: "monitor", light: "sun", dark: "moon" };

const esc = (t: string) =>
  t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Where you are, in a word or two: the phone top bar's title. */
function placeTitle(): string {
  const b = currentBook();
  if (currentArea === "library" && b) {
    const sec = currentSection ? findSection(currentSection, b.chapters)?.section : undefined;
    return sec?.title ?? b.title;
  }
  return AREAS.find((a) => a.area === currentArea)!.label;
}

// ── Phone top bar (hidden on desktop by CSS) ─────────────────────────────
function renderTopbar() {
  topbarEl.innerHTML = `
    <button class="sh-icon" id="tb-menu" type="button" aria-label="Menu" aria-expanded="${drawerOpen}" aria-controls="sidebar">${icon("menu")}</button>
    <span class="sh-top__title">${esc(placeTitle())}</span>
    <button class="sh-icon" id="tb-search" type="button" aria-label="Search">${icon("search")}</button>`;
  topbarEl.querySelector<HTMLButtonElement>("#tb-menu")!.onclick = () => setDrawer(!drawerOpen);
  topbarEl.querySelector<HTMLButtonElement>("#tb-search")!.onclick = () => openPalette();
}

// ── Left navigation: the same shape on every page ────────────────────────
function renderSidebar() {
  renderTopbar();
  const themePref = getThemePref();
  const here = (on: boolean) => (on ? ` aria-current="page"` : "");
  // Collapsed to a rail, the labels are hidden: a tooltip names each icon.
  const tip = (label: string) => (navHidden ? ` title="${esc(label)}"` : "");
  const toggle = navHidden ? "Expand sidebar" : "Collapse sidebar";
  sidebarEl.innerHTML = `
    <div class="sh-brand-row">
      <a class="sh-brand" href="/" data-site${tip(APP_NAME)}>${BRAND_MARK_SVG}<span class="sh-brand__t brand-word">${esc(BRAND_PARTS.name)}<span class="brand-tld">${esc(BRAND_PARTS.tld)}</span></span></a>
      <button class="sh-icon sh-close" id="sb-close" type="button" aria-label="Close menu">${icon("x")}</button>
    </div>
    <button class="sh-search" id="sb-search" type="button"${tip(`Search or jump to… (${MOD_K})`)}>
      ${icon("search")}<span>Search…</span><kbd>${MOD_K}</kbd>
    </button>
    <nav class="sh-group" aria-label="Areas">
      ${usableAreas().map(
        (a) => `<a class="sh-item" href="${urlFor(a.area, null, null)}"${tip(a.label)}${here(currentArea === a.area)}>${icon(a.icon)}<span class="sh-item__t">${a.label}</span></a>`,
      ).join("")}
    </nav>
    <div class="sh-spacer"></div>
    <div class="sh-group">
      <button class="sh-item" id="sb-theme" type="button"${tip(`Theme: ${THEME_NAMES[themePref]}`)}>${icon(THEME_ICONS[themePref])}<span class="sh-item__t">Theme: ${THEME_NAMES[themePref]}</span></button>
      <button class="sh-item" id="sb-sound" type="button" aria-pressed="${!isMuted()}"${tip(isMuted() ? "Sound off" : "Sound on")}>${icon(isMuted() ? "volume-x" : "volume-2")}<span class="sh-item__t">${isMuted() ? "Sound off" : "Sound on"}</span></button>
      <button class="sh-item" id="sb-keys" type="button"${tip("Shortcuts (?)")}>${icon("keyboard")}<span class="sh-item__t">Shortcuts</span><kbd>?</kbd></button>
      <a class="sh-item" href="/#support" data-site${tip("Support")}>${icon("heart")}<span class="sh-item__t">Support</span></a>
      <button class="sh-item sh-collapse" id="sb-collapse" type="button" title="${toggle} ([)" aria-label="${toggle}" aria-expanded="${!navHidden}">${icon(navHidden ? "chevrons-right" : "chevrons-left")}<span class="sh-item__t">Collapse</span><kbd>[</kbd></button>
    </div>`;

  sidebarEl.querySelector<HTMLButtonElement>("#sb-close")!.onclick = () => setDrawer(false);
  sidebarEl.querySelector<HTMLButtonElement>("#sb-collapse")!.onclick = () => setNavHidden(!navHidden);
  sidebarEl.querySelector<HTMLButtonElement>("#sb-search")!.onclick = () => {
    setDrawer(false);
    openPalette();
  };
  sidebarEl.querySelector<HTMLButtonElement>("#sb-theme")!.onclick = async () => {
    const pick = await actionMenu({
      title: "Theme",
      iconName: "sun-moon",
      // The current choice is ticked.
      actions: (["system", "light", "dark"] as const).map((p) => ({
        key: p,
        label: THEME_NAMES[p],
        iconName: p === themePref ? "check" : THEME_ICONS[p],
      })),
    });
    if (!pick) return;
    setThemePref(pick as ThemePref);
    renderSidebar();
  };
  sidebarEl.querySelector<HTMLButtonElement>("#sb-sound")!.onclick = () => {
    toggleMute();
    renderSidebar();
  };
  sidebarEl.querySelector<HTMLButtonElement>("#sb-keys")!.onclick = () => {
    setDrawer(false);
    openShortcutsHelp();
  };
  paintIcons();
}

// ── Command palette: every area, book, topic and app action ──────────────
function paletteCommands(): Command[] {
  const cmds: Command[] = usableAreas().map((a) => ({
    id: `go-${a.area}`,
    group: "Go to",
    label: a.label,
    keys: ["G", a.key.toUpperCase()],
    run: () => navigate(urlFor(a.area, null, null)),
  }));
  for (const b of library) {
    cmds.push({
      id: `book-${b.id}`,
      group: "Books",
      label: b.title,
      meta: b.author ?? "",
      run: () => navigate(urlFor("library", b.id, null)),
    });
  }
  // Topics: the open book's first, so its matches rank above the others'.
  const books = [...library].sort((x, y) => Number(y.id === currentBookId) - Number(x.id === currentBookId));
  for (const b of books) {
    for (const ch of b.chapters) {
      for (const sec of ch.sections) {
        if (!progressOf(sec).total) continue;
        cmds.push({
          id: `sec-${b.id}-${sec.id}`,
          group: "Topics",
          label: sec.title,
          meta: sec.title === ch.title ? b.title : `${b.title} · ${ch.title}`,
          keywords: `chapter ${ch.number}`,
          searchOnly: true,
          run: () => navigate(urlFor("library", b.id, sec.id)),
        });
      }
      const xs = exercisesOf(ch);
      if (xs.exercises.length) {
        cmds.push({
          id: `ex-${b.id}-${xs.id}`,
          group: "Topics",
          label: `Exercises: ${ch.title}`,
          meta: b.title,
          keywords: `chapter ${ch.number}`,
          searchOnly: true,
          run: () => navigate(urlFor("library", b.id, xs.id)),
        });
      }
    }
  }
  const dark = getTheme() === "dark";
  cmds.push(
    {
      id: "theme",
      group: "Actions",
      label: dark ? "Switch to light theme" : "Switch to dark theme",
      keywords: "theme dark light appearance",
      run: () => {
        toggleTheme();
        renderSidebar();
      },
    },
    ...(getThemePref() === "system"
      ? []
      : [
          {
            id: "theme-system",
            group: "Actions",
            label: "Use the system theme",
            keywords: "theme system auto appearance",
            run: () => {
              setThemePref("system");
              renderSidebar();
            },
          },
        ]),
    {
      id: "sound",
      group: "Actions",
      label: isMuted() ? "Turn sound on" : "Turn sound off",
      keywords: "sound mute audio",
      run: () => {
        toggleMute();
        renderSidebar();
      },
    },
    {
      id: "nav",
      group: "Actions",
      label: navHidden ? "Expand sidebar" : "Collapse sidebar",
      keys: ["["],
      keywords: "sidebar navigation collapse focus",
      run: () => setNavHidden(!navHidden),
    },
    {
      id: "keys",
      group: "Actions",
      label: "Keyboard shortcuts",
      keys: ["?"],
      keywords: "help keys",
      run: openShortcutsHelp,
    },
  );
  return cmds;
}


// ── Library and book pages: dense rows, Linear-style ─────────────────────

/** A hairline progress bar; nothing when there's nothing to count. */
const bar = (done: number, total: number) =>
  total > 0
    ? `<span class="lib-bar" aria-hidden="true"><span style="width:${Math.round((done / total) * 100)}%"></span></span>`
    : "";

/** "2/3" and a bar, or a check once everything is done. */
function progressCell(done: number, total: number): string {
  if (!total) return `<span class="lib-row__m">Not yet added</span>`;
  if (done >= total)
    return `<span class="lib-row__m lib-row__m--done">${icon("check")}<span>${done}/${total}</span></span>`;
  return `<span class="lib-row__m">${done}/${total}</span>${bar(done, total)}`;
}

/** The last place you were, as a link — the first thing worth clicking. */
function continueRow(onlyBook?: string): string {
  const last = loadLast();
  const bookId = last?.bookId ?? DEFAULT_BOOK_ID;
  if (!last || (onlyBook && onlyBook !== bookId) || !isSection(bookId, last.sectionId)) return "";
  const b = findBook(bookId)!;
  const ref = findSection(last.sectionId, b.chapters);
  const xs = ref ? null : findChapterExercises(last.sectionId, b.chapters);
  const title = ref?.section.title ?? (xs ? `Exercises: ${xs.chapter.title}` : "");
  if (!title) return "";
  return `<a class="lib-continue" href="${urlFor("library", b.id, last.sectionId)}">
    <span class="lib-continue__k">Continue</span>
    <span class="lib-continue__t">${esc(title)}</span>
    <span class="lib-continue__b">${esc(b.title)}</span>
    ${icon("chevron-right")}
  </a>`;
}

/** "GM Johan Hellsten · Everyman Chess 2010", or nothing for the app's own material. */
const byline = (b: BookInfo) =>
  [b.author, [b.publisher, b.year].filter(Boolean).join(" ")].filter(Boolean).join(" · ");

/** Page header shared by the Library and a book's page; `right` goes in its right corner. */
function pageHead(crumbs: { label: string; href?: string }[], right = ""): string {
  return `<header class="tp-head">
    <nav class="tp-crumb" aria-label="Breadcrumb">
      ${crumbs
        .map((c, k) =>
          k === crumbs.length - 1
            ? `<span class="tp-crumb__here" aria-current="page">${esc(c.label)}</span>`
            : `<a href="${c.href}">${esc(c.label)}</a><span aria-hidden="true">/</span>`,
        )
        .join("")}
    </nav>
    ${right}
  </header>`;
}

// ── Library (the shelf of books) ─────────────────────────────────────────
function renderLibrary() {
  mainEl.classList.add("main--board");
  mainEl.innerHTML = `
    ${pageHead([{ label: "Library" }], updatedLabel())}
    <div class="lib-page">
      ${continueRow()}
      <div class="lib-titlerow"><h1 class="lib-title">Library</h1>${updatedLabel()}</div>
      <p class="lib-sub">Pick a book to train its positions and study its games. Progress is saved on this device.</p>
      <div class="lib-list" role="list">
        ${library
          .map((b) => {
            const ready = hasContent(b);
            const st = getGlobalStats(b.chapters);
            const done = st.studiedGames + st.solvedEx;
            const total = st.totalGames + st.totalEx;
            const inner = `
              <span class="lib-row__main">
                <span class="lib-row__t">${esc(b.title)}</span>
                ${byline(b) ? `<span class="lib-row__s">${esc(byline(b))}</span>` : ""}
                <span class="lib-row__d">${esc(b.blurb)}</span>
              </span>
              <span class="lib-row__p">${ready ? `${progressCell(done, total)}${total && done < total ? `<span class="lib-row__pct">${st.percent}%</span>` : ""}` : `<span class="lib-row__m">Coming soon</span>`}</span>`;
            // A book with nothing digitized yet isn't a link: there is nowhere to go.
            return ready
              ? `<a class="lib-row lib-row--book" role="listitem" href="${urlFor("library", b.id, null)}">${inner}</a>`
              : `<div class="lib-row lib-row--book lib-row--off" role="listitem" aria-disabled="true">${inner}</div>`;
          })
          .join("")}
      </div>
    </div>`;
  paintIcons();
}

/** "Updated 28 Dec 2026": the day the books last changed (LIBRARY_UPDATED).
 * In the header's right corner; phones have no header, so there it sits beside the title. */
function updatedLabel(): string {
  // Midday local time: the same date in every time zone.
  return `<span class="lib-updated">Updated ${esc(fmtDate(Date.parse(`${LIBRARY_UPDATED}T12:00`)))}</span>`;
}

// ── A book's page ────────────────────────────────────────────────────────
function renderHome() {
  const b = currentBook();
  if (!b) return renderLibrary();
  mainEl.classList.add("main--board");
  const st = getGlobalStats(b.chapters);
  const head = `
    ${pageHead([{ label: "Library", href: "/library" }, { label: b.title }])}
    <div class="lib-page">
      ${hasContent(b) ? continueRow(b.id) : ""}
      ${byline(b) ? `<p class="lib-kick">${esc(byline(b))}</p>` : ""}
      <h1 class="lib-title">${esc(b.title)}</h1>`;
  if (!hasContent(b)) {
    mainEl.innerHTML = `${head}
      <p class="lib-sub">${esc(b.blurb)} This book is still being digitized. Its chapters appear here as they are added.</p>
    </div>`;
    return;
  }
  const done = st.studiedGames + st.solvedEx;
  const total = st.totalGames + st.totalEx;
  const parts = [
    st.totalEx ? `${st.solvedEx} of ${st.totalEx} ${isPracticeBook(b) ? "tasks" : "exercises"} solved` : "",
    st.totalGames ? `${st.studiedGames} of ${st.totalGames} games studied` : "",
  ].filter(Boolean);
  mainEl.innerHTML = `${head}
      <p class="lib-sub">${b.intro}</p>
      <div class="lib-summary">
        <span>${parts.join(" · ")}</span>
        <span class="lib-summary__pct">${st.percent}%</span>
        ${bar(done, total)}
      </div>
      ${isPracticeBook(b) ? practiceChapters(b) : bookChapters(b)}
    </div>`;
  paintIcons();
}

/** One topic or section as a row: title, then its progress. */
function topicRow(b: BookInfo, id: string, title: string, meta: string, done: number, total: number): string {
  return `<a class="lib-row" role="listitem" href="${urlFor("library", b.id, id)}">
    <span class="lib-row__main"><span class="lib-row__t">${esc(title)}</span>${meta ? `<span class="lib-row__s">${esc(meta)}</span>` : ""}</span>
    <span class="lib-row__p">${progressCell(done, total)}</span>
  </a>`;
}

/** A book of chapters and themes: a heading per chapter, a row per theme. */
function bookChapters(b: BookInfo): string {
  return b.chapters
    .map((ch) => {
      const xs = exercisesOf(ch);
      const xsDone = solvedCount(xs.exercises.map((e) => e.id));
      return `<section class="lib-ch">
        <h2 class="lib-ch__t"><span class="lib-ch__n">${ch.number}</span>${esc(ch.title)}</h2>
        <div class="lib-list" role="list">
          ${ch.sections
            .map((sec) => {
              const p = progressOf(sec);
              return topicRow(b, sec.id, sec.title, "", p.done, p.total);
            })
            .join("")}
          ${
            xs.groups.length
              ? topicRow(
                  b,
                  xs.id,
                  "Exercises",
                  xs.exercises.length ? "" : xs.range ? `Positions ${xs.range[0]}–${xs.range[1]}` : "",
                  xsDone,
                  xs.exercises.length,
                )
              : ""
          }
        </div>
      </section>`;
    })
    .join("");
}

/** A practice book: one row per chapter (and any annotated game with it). */
function practiceChapters(b: BookInfo): string {
  return `<div class="lib-list lib-list--top" role="list">
    ${b.chapters
      .map((ch) => {
        const [main, ...extra] = ch.sections;
        const games = new Set(main.exercises.map((e) => e.theme)).size;
        const p = progressOf(main);
        return (
          topicRow(b, main.id, `${ch.number}. ${ch.title}`, `${games} ${games === 1 ? "game" : "games"}`, p.done, p.total) +
          extra
            .map((sec) => {
              const q = progressOf(sec);
              return topicRow(b, sec.id, sec.games[0]?.label ?? sec.title, `Chapter ${ch.number} · ${sec.title}`, q.done, q.total);
            })
            .join("")
        );
      })
      .join("")}
  </div>`;
}

// ── Section view (the theme's annotated games) ───────────────────────────
function renderSection() {
  const ref = findSection(currentSection!, chapters());
  if (!ref) return renderHome();
  const { chapter, section } = ref;
  if (section.practice) return renderPractice(chapter, section);
  currentTab = "study";
  renderTrainerPage(chapter.title, section.title, (host) => {
    host.classList.add("sg");
    return mountStudy(host, {
      games: section.games,
      startIndex: studyIndex,
      onSelect: (i) => {
        studyIndex = i;
        persistPlace();
      },
      onStatusChange: () => renderSidebar(),
    });
  });
}

// ── Trainer page (a practice topic, or a chapter's exercise part) ───────

/** Teardown for the trainer: its board, timers and key handler. */
let disposeTrainer: (() => void) | null = null;

/** Every stop in the open book, in order: sections and exercise parts. */
function bookStops(b: BookInfo): { id: string; title: string }[] {
  const out: { id: string; title: string }[] = [];
  for (const ch of b.chapters) {
    for (const s of ch.sections) if (progressOf(s).total) out.push({ id: s.id, title: s.title });
    const xs = exercisesOf(ch);
    if (xs.exercises.length) out.push({ id: xs.id, title: `Exercises: ${ch.title}` });
  }
  return out;
}

/**
 * The trainer's page: a slim header (breadcrumb, previous and next topic)
 * over the board page. The header is hidden on phones, where the top bar
 * already names the topic and the palette jumps between topics.
 */
function renderTrainerPage(chapterTitle: string, title: string, mount: (host: HTMLElement) => () => void) {
  const b = currentBook()!;
  const stops = bookStops(b);
  const at = stops.findIndex((x) => x.id === currentSection);
  const prev = at > 0 ? stops[at - 1] : null;
  const next = at >= 0 && at < stops.length - 1 ? stops[at + 1] : null;
  mainEl.classList.add("main--board");
  mainEl.innerHTML = `
    <header class="tp-head">
      <nav class="tp-crumb" aria-label="Breadcrumb">
        <a href="${urlFor("library", b.id, null)}">${esc(b.title)}</a>
        ${chapterTitle && chapterTitle !== title ? `<span aria-hidden="true">/</span><span>${esc(chapterTitle)}</span>` : ""}
        <span aria-hidden="true">/</span><span class="tp-crumb__here" aria-current="page">${esc(title)}</span>
      </nav>
      <div class="tp-topics">
        ${
          prev
            ? `<a class="ui-btn ui-btn--ghost ui-btn--icon" href="${urlFor("library", b.id, prev.id)}" title="Previous: ${esc(prev.title)}" aria-label="Previous topic: ${esc(prev.title)}">${icon("chevron-left")}</a>`
            : ""
        }
        ${
          next
            ? `<a class="ui-btn ui-btn--ghost" href="${urlFor("library", b.id, next.id)}" title="Next topic" aria-label="Next topic: ${esc(next.title)}"><span class="tp-next">${esc(next.title)}</span>${icon("chevron-right")}</a>`
            : ""
        }
      </div>
    </header>
    <div class="tp-host"></div>`;
  paintIcons();
  disposeTrainer = mount(mainEl.querySelector<HTMLElement>(".tp-host")!);
  persistPlace();
}

function trainerOptions(title: string): { title: string; startIndex: number; onSelect: (i: number) => void; onStatusChange: () => void } {
  return {
    title,
    startIndex: trainIndex,
    onSelect: (i) => {
      trainIndex = i;
      persistPlace();
    },
    onStatusChange: () => renderSidebar(),
  };
}

// ── Practice section (a practice book's chapter, or a Fundamentals topic) ─
function renderPractice(chapter: Chapter, section: Section) {
  currentTab = "train";
  renderTrainerPage(chapter.title, section.title, (host) =>
    mountTrainer(host, {
      ...trainerOptions(section.title),
      exercises: section.exercises,
      text: section.reading ? chapterText(section.reading, section.exercises) : undefined,
    }),
  );
}

// ── Exercises view (the chapter's exercise part, grouped by theme) ───────
function renderExercises(xs: ChapterExercises) {
  currentTab = "train";
  renderTrainerPage(xs.chapter.title, "Exercises", (host) =>
    mountTrainer(host, { ...trainerOptions(`Exercises: ${xs.chapter.title}`), exercises: xs.exercises, grouped: true }),
  );
}

function openSection(bookId: string, id: string) {
  setDrawer(false);
  currentArea = "library";
  currentBookId = bookId;
  try {
    localStorage.setItem("mcs.area", "library");
  } catch {
    /* private mode: ignore */
  }
  if (disposeGames) {
    disposeGames();
    disposeGames = null;
  }
  if (disposeStudy) {
    disposeStudy();
    disposeStudy = null;
  }
  if (disposeAnalysis) {
    disposeAnalysis();
    disposeAnalysis = null;
  }
  if (disposePlay) {
    disposePlay();
    disposePlay = null;
  }
  currentSection = id;
  currentTab = findChapterExercises(id, chapters()) ? "train" : "study";
  studyIndex = 0;
  trainIndex = 0;
  persistPlace();
  writeUrl();
  render();
}

/** Puts the URL in step with where we actually are, without navigating. */
function writeUrl() {
  const want = urlFor(currentArea, currentBookId, currentSection);
  if (location.pathname !== want) {
    history.replaceState(null, "", want);
  }
}

/**
 * Switches area — and, in the library, which book is open (null: the shelf).
 * The nav links do this through the URL; this is for code.
 */
function setArea(area: Area, bookId: string | null = null) {
  if (area !== "library") bookId = null;
  if (currentArea === area && currentBookId === bookId && !currentSection) return;
  currentArea = area;
  currentBookId = bookId;
  currentSection = null;
  try {
    localStorage.setItem("mcs.area", area);
  } catch {
    /* private mode: ignore */
  }
  setDrawer(false);
  writeUrl();
  render();
}

/** Goes to `url` inside the app: a new history entry, no page load. */
function navigate(url: string) {
  if (url !== location.pathname + location.search) history.pushState(null, "", url);
  onRouteChange();
  // An area can have its own places within one URL path (an open game under
  // /games?game=…): tell it the address changed, as popstate does for Back.
  window.dispatchEvent(new Event("mcs:navigate"));
}

/**
 * Plain left-clicks on the app's own links navigate in place. Middle-click,
 * Cmd/Ctrl/Shift-click and target="_blank" are left to the browser, so links
 * still open in new tabs.
 */
document.addEventListener("click", (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = (e.target as Element | null)?.closest?.("a");
  if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
  // Site pages (the landing page, /terms) are separate pages, not app routes: load them.
  if (a.hasAttribute("data-site")) return;
  const href = a.getAttribute("href");
  if (!href || !href.startsWith("/") || href.startsWith("//")) return;
  e.preventDefault();
  navigate(href);
});

// Back and forward.
window.addEventListener("popstate", onRouteChange);

/** The one place navigation happens: the URL changed, this reacts. */
function onRouteChange() {
  const r = parseRoute();
  if (!r) return;
  const bookId = findBook(r.bookId) ? r.bookId : null;
  const section =
    r.sectionId && isSection(bookId, r.sectionId) ? r.sectionId : null;
  if (
    r.area === currentArea &&
    bookId === currentBookId &&
    section === currentSection
  )
    return;
  setDrawer(false);
  if (bookId && section) openSection(bookId, section);
  else setArea(r.area, bookId);
}

/** Play opened on a phone: where to play instead. */
function renderPlayOnPhone() {
  mainEl.innerHTML = `
    <div class="pl-phone">
      <span class="pl-phone__icon" aria-hidden="true">${icon("chess-king")}</span>
      <h1 class="pl-phone__t">Play on a computer or tablet</h1>
      <p>Playing on your real board needs a bigger screen next to it. Open ${esc(APP_NAME)} on a computer or tablet and point its camera at your board.</p>
      <p>On a Mac, an iPhone nearby can be the camera.</p>
      <a class="ui-btn" href="/library">Go to the Library</a>
    </div>`;
  paintIcons();
}

function render() {
  renderSidebar();
  if (disposeTrainer) {
    disposeTrainer();
    disposeTrainer = null;
  }
  mainEl.classList.remove("main--board");
  // The games view owns its own DOM and a running engine queue; tear it down
  // whenever we leave it so the worker isn't left analysing in the background.
  if (currentArea !== "games" && disposeGames) {
    disposeGames();
    disposeGames = null;
  }
  if (currentArea !== "study" && disposeStudy) {
    disposeStudy();
    disposeStudy = null;
  }
  // Same for the analysis board: it holds an engine worker of its own.
  if (currentArea !== "analysis" && disposeAnalysis) {
    disposeAnalysis();
    disposeAnalysis = null;
  }
  // And the Play area: leaving it must close its live Lichess connections.
  if (currentArea !== "play" && disposePlay) {
    disposePlay();
    disposePlay = null;
  }
  if (currentArea === "games") {
    mainEl.classList.add("main--board");
    if (!disposeGames) {
      mainEl.innerHTML = "";
      disposeGames = mountGames(mainEl);
    }
    return;
  }
  if (currentArea === "study") {
    mainEl.classList.add("main--board");
    if (!disposeStudy) {
      mainEl.innerHTML = "";
      disposeStudy = mountStudyArea(mainEl);
    }
    return;
  }
  if (currentArea === "analysis") {
    mainEl.classList.add("main--board");
    if (!disposeAnalysis) {
      mainEl.innerHTML = "";
      disposeAnalysis = mountAnalysisArea(mainEl);
    }
    return;
  }
  if (currentArea === "play" && phone.matches) {
    disposePlay?.();
    disposePlay = null;
    return renderPlayOnPhone();
  }
  if (currentArea === "play") {
    mainEl.classList.add("main--board");
    if (!disposePlay) {
      mainEl.innerHTML = "";
      disposePlay = mountPlayArea(mainEl);
    }
    return;
  }
  if (!currentBookId) return renderLibrary();
  if (!currentSection) return renderHome();
  const xs = findChapterExercises(currentSection, chapters());
  if (xs) return renderExercises(xs);
  renderSection();
}

// Opening the section the user was last in (its URL) picks up its tab and
// position too. The app never jumps there by itself: the user picks the page.
const last = loadLast();
const lastBookId = last?.bookId ?? DEFAULT_BOOK_ID;
if (currentArea === "library" && last && isSection(lastBookId, last.sectionId)) {
  if (currentBookId === lastBookId && currentSection === last.sectionId) {
    currentTab = last.tab;
    studyIndex = last.studyIndex ?? 0;
    trainIndex = last.trainIndex ?? 0;
  }
}

scrimEl.onclick = () => setDrawer(false);
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && drawerOpen) setDrawer(false);
});
// Turning a phone to landscape (or a window narrowed to phone size) changes
// whether Play can show: redraw.
phone.addEventListener("change", () => render());

// Crossing the breakpoint swaps column ⇄ drawer, so drop any open drawer.
// Suppress the slide while it happens — a rotating phone shouldn't see the nav
// animate itself shut.
narrow.addEventListener("change", () => {
  shellEl.classList.add("shell--noanim");
  setDrawer(false);
  renderSidebar();
  requestAnimationFrame(() =>
    requestAnimationFrame(() => shellEl.classList.remove("shell--noanim")),
  );
});

shellEl.classList.toggle("shell--navhidden", navHidden);

// Cmd/Ctrl+K, "/", "?", "[" and "G then …" (see src/ui/shortcuts.ts).
setCommandProvider(paletteCommands);
initShortcuts({
  toggleNav: () => {
    if (!narrow.matches) setNavHidden(!navHidden);
  },
  go: (key) => {
    const a = usableAreas().find((x) => x.key === key);
    if (a) navigate(urlFor(a.area, null, null));
  },
});

writeUrl();
render();
