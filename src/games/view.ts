// The "My Games" section: accounts, sync, the games list, and the background
// analysis that feeds the opening report.
//
// Everything is local — IndexedDB for the data, the user's own CPU for the
// engine — so this works offline once a sync has happened, and costs nothing
// to host.

import { endingText } from "./ending";
import { moveTimes } from "./clock";
import { rowTimesHtml } from "../play/moveList";
import { icon } from "../icons";
import { repaint } from "./select";
import {
  deleteAccount,
  getAnalysis,
  listAccounts,
  listAnalysis,
  listGames,
  listSync,
  putAccount,
  putGames,
  putSync,
} from "./db";
import { ChessComError, fetchAccount, syncGames } from "./chesscom";
import { analyzeGame, pendingGames, runQueue } from "./analysis";
import {
  checkedPhases,
  needsAnalysis,
  OPENING_PLIES,
  PHASE_LABEL,
  phaseList,
  phaseOfMistake,
  PHASES,
  setWantedPhase,
  wantedPhases,
} from "./phases";
import { sharedEngine } from "./engine";
import type { Account, GameAnalysis, GameRec, GameResult, Mistake, Phase } from "./types";
import {
  debounce,
  esc,
  fmtAgo,
  fmtDate,
  fmtTimeControl,
  moveLabel,
  SEVERITY_LABEL,
} from "./ui";
import { actionMenu, askAccount, confirmDialog } from "./dialog";
import { createBoardPage } from "../ui/boardPage";
import { StudyBoard } from "../study/board";
import { playMoveSound } from "../sound";
import type { Key } from "chessground/types";
import {
  chapterFromSans,
  chapterToPgn,
  fenAt,
  lastMoveAt,
  mainlineEnd,
  pathEq,
  renderRows,
  sansTo,
  type Chapter,
  type Path,
} from "../study/tree";
import { renderOpenings } from "./openingsView";
import { saveLineToStudy } from "../study/save";
import { indexGames } from "./positions";
import { lichessAnalysisUrl } from "../analysis/lichess";
import { chapterOfGame, handToNewTab, NEW_BOARD_URL } from "../analysis/view";

const ACTIVE_KEY = "mcs.games.active";
/** This tab's list filters and the last game opened, kept while you visit other areas. */
const FILTERS_KEY = "mcs.games.filters";
const LAST_KEY = "mcs.games.lastOpened";
const AUTO_KEY = "mcs.games.autoAnalyze";
const SYNC_KEY = "mcs.games.syncOpts";

type Tab = "games" | "openings";

interface SyncPrefs {
  timeClasses: string[];
  months: number;
}

const DEFAULT_SYNC: SyncPrefs = { timeClasses: ["rapid", "blitz"], months: 12 };

function loadSyncPrefs(): SyncPrefs {
  try {
    const raw = localStorage.getItem(SYNC_KEY);
    return raw ? { ...DEFAULT_SYNC, ...JSON.parse(raw) } : DEFAULT_SYNC;
  } catch {
    return DEFAULT_SYNC;
  }
}

function saveSyncPrefs(p: SyncPrefs): void {
  try {
    localStorage.setItem(SYNC_KEY, JSON.stringify(p));
  } catch {
    /* private mode */
  }
}

const autoAnalyze = () => localStorage.getItem(AUTO_KEY) !== "0";
const setAutoAnalyze = (on: boolean) => {
  try {
    localStorage.setItem(AUTO_KEY, on ? "1" : "0");
  } catch {
    /* private mode */
  }
};

// ── Background analysis (survives tab switches within the section) ───────

interface QueueState {
  running: boolean;
  done: number;
  total: number;
  accountId: string | null;
  phases: Phase[];
}

let queue: QueueState = { running: false, done: 0, total: 0, accountId: null, phases: [] };
let queueAbort: AbortController | null = null;
const queueListeners = new Set<() => void>();

const notifyQueue = () => queueListeners.forEach((fn) => fn());

async function startQueue(accountId: string, onDone: () => void) {
  if (queue.running) return;
  const abort = (queueAbort = new AbortController());
  const phases = wantedPhases();
  queue = { running: true, done: 0, total: 0, accountId, phases };
  const total = (await pendingGames(accountId, phases)).length;
  // Stopped, or restarted with other phases, while waiting: no longer ours.
  if (abort.signal.aborted) return;
  queue = { ...queue, total };
  notifyQueue();
  try {
    await runQueue(accountId, {
      signal: abort.signal,
      phases,
      onProgress: (p) => {
        if (abort.signal.aborted) return;
        queue = { ...queue, done: p.done, total: p.total };
        notifyQueue();
      },
    });
  } catch (err) {
    console.warn("analysis queue stopped", err);
  }
  if (abort.signal.aborted) return onDone();
  queue = { ...queue, running: false };
  notifyQueue();
  onDone();
}

function stopQueue() {
  queueAbort?.abort();
  sharedEngine().stop();
  queue = { ...queue, running: false };
  notifyQueue();
}

// ── Result badge ─────────────────────────────────────────────────────────

/**
 * Tournament-table notation: + win, = draw, − loss.
 *
 * A true minus sign (U+2212), not a hyphen — a hyphen sits higher and thinner
 * than the plus and the pair looks mismatched at this size.
 */
/** Standard annotation symbols, appended to the move in the viewer. */
const NAG: Record<string, string> = {
  inaccuracy: "?!",
  mistake: "?",
  blunder: "??",
};

const RESULT_GLYPH: Record<GameResult, string> = {
  win: "W",
  draw: "D",
  loss: "L",
};

/** The glyph alone says little out of context, so this carries the meaning. */
const RESULT_WORD: Record<GameResult, string> = {
  win: "Win",
  draw: "Draw",
  loss: "Loss",
};

// ── Filters ──────────────────────────────────────────────────────────────

interface Filters {
  timeClass: string;
  color: string;
  result: string;
  family: string;
  /** Only games with a mistake or blunder in this phase; "" for all games. */
  phase: Phase | "";
  search: string;
}

const EMPTY_FILTERS: Filters = {
  timeClass: "",
  color: "",
  result: "",
  family: "",
  phase: "",
  search: "",
};

/** The blunders and mistakes the list counts: in one phase, or all of them. */
const listed = (a: GameAnalysis | undefined, phase: Phase | ""): Mistake[] =>
  (a?.mistakes ?? []).filter((m) => m.severity !== "inaccuracy" && (!phase || phaseOfMistake(m) === phase));

function applyFilters(games: GameRec[], f: Filters, analyses: GameAnalysis[]): GameRec[] {
  const byId = new Map(analyses.map((a) => [a.gameId, a]));
  const q = f.search.trim().toLowerCase();
  return games.filter((g) => {
    if (f.timeClass && g.timeClass !== f.timeClass) return false;
    if (f.color && g.myColor !== f.color) return false;
    if (f.result && g.result !== f.result) return false;
    if (f.family && g.openingFamily !== f.family) return false;
    if (f.phase && !listed(byId.get(g.id), f.phase).length) return false;
    if (q) {
      const opp = (g.myColor === "w" ? g.black : g.white).toLowerCase();
      if (!opp.includes(q) && !g.openingName.toLowerCase().includes(q))
        return false;
    }
    return true;
  });
}

// ── Mount ────────────────────────────────────────────────────────────────

export interface GamesCtx {
  account: Account | null;
  games: GameRec[];
  analyses: GameAnalysis[];
  reload: () => Promise<void>;
  toast: (msg: string, kind?: "ok" | "err") => void;
}

function loadFilters(): Filters {
  try {
    return { ...EMPTY_FILTERS, ...JSON.parse(sessionStorage.getItem(FILTERS_KEY) ?? "{}") };
  } catch {
    return { ...EMPTY_FILTERS };
  }
}

/** The game named in the address (`/games?game=<uuid>`), if any. */
const gameInUrl = () => new URLSearchParams(location.search).get("game");

export function mountGames(root: HTMLElement): () => void {
  let accounts: Account[] = [];
  let account: Account | null = null;
  let games: GameRec[] = [];
  let analyses: GameAnalysis[] = [];
  let tab: Tab = "games";
  let filters: Filters = loadFilters();
  /** The game open on the board page; null shows the list. */
  let selected: string | null = null;
  /** The game last opened: marked in the list, so it's easy to find again. */
  let lastOpened: string | null = sessionStorage.getItem(LAST_KEY);
  /** Where the list was scrolled when a game was opened, to come back to. */
  let listScrollY = 0;
  /** Sync settings shown? null: the default — open until the first sync. */
  let showSyncOpts: boolean | null = null;
  const syncOptsOpen = () => showSyncOpts ?? !account?.lastSync;
  let busy = false;
  let error = "";
  let disposed = false;

  // The open game's board page state.
  let board: StudyBoard | null = null;
  let gameChapter: Chapter | null = null;
  let gamePath: Path = [];
  let gamePane: "moves" | "review" = "moves";
  /** The game gamePath belongs to: a different game starts at its end again. */
  let gamePathOf: string | null = null;

  root.innerHTML = `
    <div class="gm">
      <header class="tp-head tp-head--actions" id="g-head"></header>
      <div class="gm-status" id="g-status"></div>
      <div id="g-body"></div>
      <div class="toast" id="g-toast" hidden></div>
    </div>`;
  const headEl = root.querySelector<HTMLElement>("#g-head")!;
  const statusEl = root.querySelector<HTMLElement>("#g-status")!;
  const bodyEl = root.querySelector<HTMLElement>("#g-body")!;
  const toastEl = root.querySelector<HTMLElement>("#g-toast")!;

  let toastTimer: number | undefined;
  const toast = (msg: string, kind: "ok" | "err" = "ok") => {
    toastEl.textContent = msg;
    toastEl.className = `toast toast--${kind}`;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toastEl.hidden = true), 3200) as unknown as number;
  };

  function setFilters(f: Filters) {
    filters = f;
    try {
      sessionStorage.setItem(FILTERS_KEY, JSON.stringify(f));
    } catch {
      /* private mode */
    }
  }

  /**
   * Each open game has its own address, so Back returns to the list and a
   * reload reopens the game. `push` opens it from the list; `replace` steps
   * to the next or previous game without stacking history.
   */
  function writeGameUrl(id: string | null, mode: "push" | "replace") {
    const g = id ? games.find((x) => x.id === id) : undefined;
    const url = g ? `/games?game=${encodeURIComponent(g.uuid)}` : "/games";
    if (location.pathname + location.search === url) return;
    if (mode === "push") history.pushState({ gamesOpen: true }, "", url);
    else history.replaceState(g ? { gamesOpen: !!history.state?.gamesOpen } : null, "", url);
  }

  const ctx = (): GamesCtx => ({
    account,
    games,
    analyses,
    reload: loadAccountData,
    toast,
  });

  async function loadAccounts() {
    accounts = await listAccounts();
    const saved = localStorage.getItem(ACTIVE_KEY);
    account = accounts.find((a) => a.id === saved) ?? accounts[0] ?? null;
    if (account) localStorage.setItem(ACTIVE_KEY, account.id);
  }

  async function loadAccountData() {
    if (!account) {
      games = [];
      analyses = [];
      return;
    }
    [games, analyses] = await Promise.all([listGames(account.id), listAnalysis(account.id)]);
  }

  function render() {
    if (disposed) return;
    renderHead();
    renderStatus();
    renderBody();
    repaint();
  }

  /** The games the list shows, in order: prev / next game walk this. */
  const shownGames = () => applyFilters(games, filters, analyses);

  // ── Header: view tabs, account, sync — or, on a game, the way back ─────

  function renderHead() {
    if (accounts.length === 0) {
      headEl.innerHTML = `<nav class="tp-crumb" aria-label="Breadcrumb"><span class="tp-crumb__here" aria-current="page">Games</span></nav>`;
      return;
    }

    const g = selected ? games.find((x) => x.id === selected) : undefined;
    if (g) {
      const list = shownGames();
      const at = list.findIndex((x) => x.id === g.id);
      headEl.innerHTML = `
        <nav class="tp-crumb" aria-label="Breadcrumb">
          <button class="gm-back" type="button" id="g-back" title="All games (Esc)">${icon("chevron-left")}<span>All games</span></button>
          <span aria-hidden="true">/</span>
          <span class="tp-crumb__here" aria-current="page">${esc(g.white)} – ${esc(g.black)}</span>
        </nav>
        <div class="tp-topics">
          <button class="ui-btn ui-btn--ghost" type="button" id="g-copy-pgn" title="Copy PGN">${icon("copy")}<span>Copy PGN</span></button>
          <a class="ui-btn ui-btn--ghost" href="${esc(g.url)}" target="_blank" rel="noopener" title="Open on chess.com">${icon("external-link")}<span>chess.com</span></a>
          <button class="ui-btn ui-btn--ghost ui-btn--icon" type="button" id="g-prev-game" title="Newer game" aria-label="Newer game" ${at > 0 ? "" : "disabled"}>${icon("chevron-left")}</button>
          <button class="ui-btn ui-btn--ghost ui-btn--icon" type="button" id="g-next-game" title="Older game" aria-label="Older game" ${at >= 0 && at < list.length - 1 ? "" : "disabled"}>${icon("chevron-right")}</button>
        </div>`;
      headEl.querySelector<HTMLButtonElement>("#g-back")!.onclick = () => closeGame();
      headEl.querySelector<HTMLButtonElement>("#g-copy-pgn")!.onclick = async () => {
        try {
          await navigator.clipboard.writeText(g.pgn);
          toast("PGN copied.");
        } catch {
          toast("Could not reach the clipboard.", "err");
        }
      };
      headEl.querySelector<HTMLButtonElement>("#g-prev-game")!.onclick = () => openGame(list[at - 1].id, "replace");
      headEl.querySelector<HTMLButtonElement>("#g-next-game")!.onclick = () => openGame(list[at + 1].id, "replace");
      return;
    }

    headEl.innerHTML = `
      <div class="ui-steps gm-views" role="tablist" aria-label="View">
        <button class="ui-step" type="button" role="tab" data-tab="games" aria-selected="${tab === "games"}">Games${games.length ? `<span class="an-tabn">${games.length}</span>` : ""}</button>
        <button class="ui-step" type="button" role="tab" data-tab="openings" aria-selected="${tab === "openings"}">Opening report</button>
      </div>
      <button class="ui-btn ui-btn--ghost gm-acct" type="button" id="g-acct" title="Switch account">
        ${account?.avatar ? `<img class="gm-acct__pic" src="${esc(account.avatar)}" alt="">` : `<span class="gm-acct__pic gm-acct__pic--none">${esc(account?.username[0] ?? "?")}</span>`}
        <span>${esc(account?.username ?? "")}</span>${icon("chevron-down")}
      </button>
      <div class="tp-topics">
        ${account ? `<span class="gm-meta">${account.lastSync ? `Synced ${fmtAgo(account.lastSync)}` : "Never synced"}</span>` : ""}
        <button class="ui-btn ${account && !account.lastSync && !busy ? "ui-btn--primary" : "ui-btn--ghost"}" type="button" id="g-sync" ${busy ? "disabled" : ""}>
          ${icon("refresh-cw")}<span>${busy ? "Syncing…" : "Sync"}</span>
        </button>
        <button class="ui-btn ui-btn--ghost ui-btn--icon" type="button" id="g-more" title="Sync settings and accounts" aria-label="More">${icon("ellipsis-vertical")}</button>
      </div>`;

    headEl.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) => {
      b.onclick = () => {
        tab = b.dataset.tab as Tab;
        render();
      };
    });
    headEl.querySelector<HTMLButtonElement>("#g-acct")!.onclick = () => void accountMenu();
    headEl.querySelector<HTMLButtonElement>("#g-sync")!.onclick = doSync;
    headEl.querySelector<HTMLButtonElement>("#g-more")!.onclick = () => void moreMenu();
  }

  async function accountMenu() {
    const key = await actionMenu({
      title: "Accounts",
      iconName: "user-round",
      actions: [
        ...accounts.map((a) => ({
          key: `acct:${a.id}`,
          label: `${a.username}${a.kind === "scouted" ? " (scout)" : ""}${a.id === account?.id ? " ✓" : ""}`,
          iconName: "user-round",
        })),
        { key: "add", label: "Add account", iconName: "plus" },
      ],
    });
    if (!key) return;
    if (key === "add") return void addAccount();
    const id = key.slice(5);
    if (id === account?.id) return;
    account = accounts.find((a) => a.id === id) ?? null;
    if (account) localStorage.setItem(ACTIVE_KEY, account.id);
    selected = null;
    showSyncOpts = null;
    setFilters({ ...EMPTY_FILTERS });
    await loadAccountData();
    render();
    maybeAutoAnalyze();
  }

  async function moreMenu() {
    const key = await actionMenu({
      title: account?.username ?? "Games",
      iconName: "ellipsis-vertical",
      actions: [
        { key: "opts", label: syncOptsOpen() ? "Hide sync settings" : "Show sync settings", iconName: "sliders-horizontal" },
        { key: "add", label: "Add account", iconName: "plus" },
        ...(account ? [{ key: "remove", label: `Remove ${account.username}`, iconName: "trash-2", danger: true }] : []),
      ],
    });
    if (key === "opts") {
      showSyncOpts = !syncOptsOpen();
      renderStatus();
      repaint(statusEl);
    } else if (key === "add") void addAccount();
    else if (key === "remove") void removeAccount();
  }

  // ── Status: sync settings, analysis progress, errors ──────────────────

  function renderStatus() {
    if (!account || selected) {
      statusEl.innerHTML = error ? `<div class="g-error">${icon("circle-alert")}<span>${esc(error)}</span></div>` : "";
      return;
    }
    const prefs = loadSyncPrefs();
    const wanted = wantedPhases();
    // Filtering by a phase that isn't being checked offers to check it.
    const offer = tab === "games" && filters.phase && !wanted.includes(filters.phase) ? filters.phase : null;
    const pending = pendingFor(offer ? [...wanted, offer] : wanted);
    // A first sync needs its range chosen, so the settings start open until
    // then; the menu can still hide them.
    const opts = syncOptsOpen();

    statusEl.innerHTML = `
      ${
        opts
          ? `<div class="gm-opts">
          <span class="ui-label">Sync</span>
          ${["rapid", "blitz", "bullet", "daily"]
            .map(
              (t) =>
                `<label class="chk"><input type="checkbox" data-tc="${t}" ${prefs.timeClasses.includes(t) ? "checked" : ""}> ${t[0].toUpperCase() + t.slice(1)}</label>`,
            )
            .join("")}
          <label class="sel-inline">Last
            <select id="g-months">
              ${[3, 6, 12, 24, 60].map((m) => `<option value="${m}" ${m === prefs.months ? "selected" : ""}>${m} months</option>`).join("")}
            </select>
          </label>
          <label class="chk" title="Analyse new games after each sync"><input type="checkbox" id="g-auto" ${autoAnalyze() ? "checked" : ""}> Analyse automatically</label>
          <span class="ui-label">Check</span>
          <label class="chk" title="Always checked: the opening report needs it"><input type="checkbox" checked disabled> Opening</label>
          ${(["middlegame", "endgame"] as const)
            .map((p) => `<label class="chk" title="Takes the engine longer per game"><input type="checkbox" data-phase="${p}" ${wanted.includes(p) ? "checked" : ""}> ${PHASE_LABEL[p]}</label>`)
            .join("")}
        </div>`
          : ""
      }
      ${
        games.length === 0 || (!queue.running && pending === 0)
          ? ""
          : `<div class="gm-queue">
          <span class="gm-queue__t">${
            queue.running
              ? `Analysing game ${Math.min(queue.done + 1, queue.total)} of ${queue.total} · ${phaseList(queue.phases)}`
              : `${pending} game${pending === 1 ? "" : "s"} not checked yet · ${phaseList(offer ? [offer] : wanted)}`
          }</span>
          ${
            offer
              ? `<button class="ui-btn" type="button" id="g-offer">Check ${offer}s too</button>`
              : queue.running
                ? ""
                : `<button class="ui-btn" type="button" id="g-run">Analyse now</button>`
          }
          ${
            queue.running ? `<button class="ui-btn ui-btn--ghost" type="button" id="g-stop">Pause</button>` : ""
          }
          ${queue.running && queue.total ? `<div class="gm-queue__track"><div class="gm-queue__fill" style="width:${Math.round((queue.done / queue.total) * 100)}%"></div></div>` : ""}
        </div>`
      }
      ${error ? `<div class="g-error">${icon("circle-alert")}<span>${esc(error)}</span></div>` : ""}`;

    statusEl.querySelectorAll<HTMLInputElement>("[data-tc]").forEach((c) => {
      c.onchange = () => {
        const p = loadSyncPrefs();
        const tc = c.dataset.tc!;
        p.timeClasses = c.checked ? [...new Set([...p.timeClasses, tc])] : p.timeClasses.filter((x) => x !== tc);
        saveSyncPrefs(p);
      };
    });
    const months = statusEl.querySelector<HTMLSelectElement>("#g-months");
    if (months) months.onchange = () => saveSyncPrefs({ ...loadSyncPrefs(), months: Number(months.value) });
    const auto = statusEl.querySelector<HTMLInputElement>("#g-auto");
    if (auto)
      auto.onchange = () => {
        setAutoAnalyze(auto.checked);
        if (auto.checked) maybeAutoAnalyze();
      };
    statusEl.querySelectorAll<HTMLInputElement>("[data-phase]").forEach((c) => {
      c.onchange = () => {
        setWantedPhase(c.dataset.phase as Phase, c.checked);
        phasesChanged(false);
      };
    });
    const offerBtn = statusEl.querySelector<HTMLButtonElement>("#g-offer");
    if (offerBtn)
      offerBtn.onclick = () => {
        setWantedPhase(offer!, true);
        phasesChanged(true);
      };
    const run = statusEl.querySelector<HTMLButtonElement>("#g-run");
    if (run) run.onclick = () => account && startQueue(account.id, afterQueue);
    const stop = statusEl.querySelector<HTMLButtonElement>("#g-stop");
    if (stop) stop.onclick = stopQueue;
  }

  /** Games held that lack one of these phases. */
  function pendingFor(phases: Phase[]): number {
    const byId = new Map(analyses.map((a) => [a.gameId, a]));
    return games.filter((g) => needsAnalysis(byId.get(g.id), phases)).length;
  }

  /** A running queue restarts with the new phases; `start` begins one if none is running. */
  function phasesChanged(start: boolean) {
    const running = queue.running;
    if (running) stopQueue();
    if (account && (running || start)) void startQueue(account.id, afterQueue);
    else maybeAutoAnalyze();
    renderStatus();
    repaint(statusEl);
  }

  async function afterQueue() {
    await loadAccountData();
    render();
  }

  function maybeAutoAnalyze() {
    if (!account || !autoAnalyze() || queue.running) return;
    if (pendingFor(wantedPhases())) startQueue(account.id, afterQueue);
  }

  // ── Account actions ───────────────────────────────────────────────────

  async function addAccount() {
    // The lookup runs inside the dialog so a bad username is reported in place,
    // with what was typed still there to fix.
    let found: Account | null = null;
    const answer = await askAccount(
      async ({ username, kind }) => {
        try {
          const acct = await fetchAccount(username, kind);
          if (accounts.some((a) => a.id === acct.id))
            return `${acct.username} is already on your list.`;
          found = acct;
          return null;
        } catch (err) {
          return err instanceof ChessComError
            ? err.message
            : "Could not reach chess.com. Check your connection.";
        }
      },
      { firstAccount: accounts.length === 0 },
    );
    if (!answer || !found) return;

    await putAccount(found);
    await loadAccounts();
    account = accounts.find((a) => a.id === found!.id) ?? account;
    if (account) localStorage.setItem(ACTIVE_KEY, account.id);
    selected = null;
    setFilters({ ...EMPTY_FILTERS });
    await loadAccountData();
    render();
    // Deliberately no automatic sync: the time controls and how far back to go
    // are the user's call, and fetching five years of bullet unasked is rude.
    toast(`${account?.username} added — choose a range, then Sync games.`);
  }

  async function removeAccount() {
    if (!account) return;
    const ok = await confirmDialog({
      title: `Remove ${account.username}?`,
      body:
        `This deletes ${games.length} stored game${games.length === 1 ? "" : "s"}, their analysis ` +
        "and any positions saved from them. The games can be fetched again at any time.",
      confirm: "Remove account",
      danger: true,
      iconName: "trash-2",
    });
    if (!ok) return;
    // The queue holds its games in memory and would go on writing analysis
    // rows after the wipe — rows that reattach if the same username is added
    // again, since the account id is derived from the player id.
    if (queue.running && queue.accountId === account.id) {
      stopQueue();
      await new Promise((r) => setTimeout(r, 50));
    }
    await deleteAccount(account.id);
    localStorage.removeItem(ACTIVE_KEY);
    await loadAccounts();
    await loadAccountData();
    selected = null;
    render();
  }

  async function doSync() {
    if (!account || busy) return;
    const prefs = loadSyncPrefs();
    if (prefs.timeClasses.length === 0) {
      error = "Pick at least one time control to sync.";
      render();
      return;
    }
    busy = true;
    error = "";
    render();

    try {
      const done = new Set(
        (await listSync(account.id)).filter((s) => s.final).map((s) => s.month),
      );
      const res = await syncGames(account, {
        timeClasses: prefs.timeClasses,
        months: prefs.months,
        done,
        onProgress: (i, total, label) => {
          const btn = headEl.querySelector<HTMLElement>("#g-sync span");
          if (btn) btn.textContent = `${label} (${i}/${total})`;
        },
      });
      await putGames(res.games);
      await putSync(res.sync);
      // Index them for the analysis board now, while we already have them in
      // hand — otherwise the first visit there pays for the whole batch.
      await indexGames(res.games, (i, total) => {
        const btn = headEl.querySelector<HTMLElement>("#g-sync span");
        if (btn) btn.textContent = `Indexing (${i}/${total})`;
      });
      account = { ...account, lastSync: Date.now() };
      await putAccount(account);
      accounts = accounts.map((a) => (a.id === account!.id ? account! : a));
      await loadAccountData();
      busy = false;
      render();
      toast(
        res.games.length
          ? `Added ${res.games.length} games.`
          : "Already up to date.",
      );
      maybeAutoAnalyze();
    } catch (err) {
      busy = false;
      error =
        err instanceof ChessComError
          ? err.message
          : `Sync failed: ${String(err)}`;
      render();
    }
  }

  // ── Body ──────────────────────────────────────────────────────────────

  function renderBody() {
    board?.destroy();
    board = null;
    if (!account) return renderWelcome();
    if (selected && games.some((g) => g.id === selected)) return void renderGame(selected);
    selected = null;
    if (tab === "openings") {
      bodyEl.innerHTML = `<div class="gm-page" id="g-openings"></div>`;
      return renderOpenings(bodyEl.querySelector<HTMLElement>("#g-openings")!, ctx(), (fam) => {
        setFilters({ ...EMPTY_FILTERS, family: fam });
        tab = "games";
        render();
      });
    }
    renderGamesTab();
  }

  function renderWelcome() {
    bodyEl.innerHTML = `
      <div class="gm-page gm-welcome">
        <h1 class="gm-welcome__t">Your games</h1>
        <p>Bring in your chess.com games. The engine checks them on this device and shows where your openings keep going wrong. It can check your middlegames and endgames too.</p>
        <ul class="gm-welcome__list">
          <li>Choose which time controls to fetch and how far back to go.</li>
          <li>Analysis runs in your browser, about 5 seconds a game for the opening, longer for the rest.</li>
          <li>Save the positions you misplay to Study and revise them.</li>
        </ul>
        <div><button class="ui-btn ui-btn--primary" type="button" id="g-start">${icon("plus")}<span>Add chess.com account</span></button></div>
        <p class="ui-label">Everything stays on this device. Nothing is uploaded.</p>
      </div>`;
    bodyEl.querySelector<HTMLButtonElement>("#g-start")!.onclick = addAccount;
  }

  // ── The list ──────────────────────────────────────────────────────────

  function renderGamesTab() {
    const families = [...new Set(games.map((g) => g.openingFamily))].sort();
    bodyEl.innerHTML = `
      <div class="gm-page">
        <div class="filters gm-filters">
          <div class="field field--search">
            ${icon("search")}
            <input type="search" id="f-search" placeholder="Opponent or opening" value="${esc(filters.search)}" aria-label="Search opponent or opening">
          </div>
          <select id="f-family" aria-label="Opening">
            <option value="">All openings</option>
            ${families.map((f) => `<option value="${esc(f)}" ${f === filters.family ? "selected" : ""}>${esc(f)}</option>`).join("")}
          </select>
          <select id="f-color" aria-label="Colour">
            <option value="">Both colours</option>
            <option value="w" ${filters.color === "w" ? "selected" : ""}>As White</option>
            <option value="b" ${filters.color === "b" ? "selected" : ""}>As Black</option>
          </select>
          <select id="f-result" aria-label="Result">
            <option value="">Any result</option>
            <option value="win" ${filters.result === "win" ? "selected" : ""}>Wins</option>
            <option value="draw" ${filters.result === "draw" ? "selected" : ""}>Draws</option>
            <option value="loss" ${filters.result === "loss" ? "selected" : ""}>Losses</option>
          </select>
          <select id="f-tc" aria-label="Time control">
            <option value="">All time controls</option>
            ${["rapid", "blitz", "bullet", "daily"].map((t) => `<option value="${t}" ${filters.timeClass === t ? "selected" : ""}>${t[0].toUpperCase() + t.slice(1)}</option>`).join("")}
          </select>
          <select id="f-phase" aria-label="Mistakes by phase">
            <option value="">All phases</option>
            ${PHASES.map((p) => `<option value="${p}" ${filters.phase === p ? "selected" : ""}>${PHASE_LABEL[p]} mistakes</option>`).join("")}
          </select>
          <button class="ui-btn ui-btn--ghost" type="button" id="f-clear" hidden>Clear</button>
          <span class="gm-meta" id="f-count"></span>
        </div>
        <div class="gm-list" id="g-list" role="list"></div>
      </div>`;

    // Typing must not rebuild the filter bar: replacing the input mid-keystroke
    // destroys the element you're typing into. Only the list below is redrawn.
    const search = bodyEl.querySelector<HTMLInputElement>("#f-search")!;
    search.oninput = debounce(() => {
      setFilters({ ...filters, search: search.value });
      renderList();
    }, 220);
    const bind = (id: string, key: keyof Filters) => {
      const el = bodyEl.querySelector<HTMLSelectElement>(id);
      if (el)
        el.onchange = () => {
          setFilters({ ...filters, [key]: el.value });
          renderList();
          if (key !== "phase") return;
          renderStatus(); // may offer to check this phase
          repaint(statusEl);
        };
    };
    bind("#f-family", "family");
    bind("#f-color", "color");
    bind("#f-result", "result");
    bind("#f-tc", "timeClass");
    bind("#f-phase", "phase");
    bodyEl.querySelector<HTMLButtonElement>("#f-clear")!.onclick = () => {
      setFilters({ ...EMPTY_FILTERS });
      renderStatus();
      renderGamesTab();
      repaint();
    };
    renderList();
    repaint();
  }

  /** Redraws just the results: list, count and the Clear button's visibility. */
  function renderList() {
    const listEl = bodyEl.querySelector<HTMLElement>("#g-list");
    if (!listEl) return;
    const shown = shownGames();
    const byId = new Map(analyses.map((a) => [a.gameId, a]));
    listEl.innerHTML =
      shown.length === 0
        ? `<p class="gm-empty">${games.length ? "No games match these filters." : "No games yet. Choose what to fetch above, then Sync."}</p>`
        : shown
            .slice(0, 300)
            .map((g) => gameRow(g, byId.get(g.id)))
            .join("") +
          (shown.length > 300 ? `<p class="gm-empty">Showing the 300 most recent. Narrow the filters to see older games.</p>` : "");
    const count = bodyEl.querySelector<HTMLElement>("#f-count");
    if (count) count.textContent = `${shown.length} of ${games.length}`;
    const clear = bodyEl.querySelector<HTMLButtonElement>("#f-clear");
    if (clear) clear.hidden = !Object.values(filters).some(Boolean);
    listEl.querySelectorAll<HTMLButtonElement>("[data-game]").forEach((b) => {
      b.onclick = () => openGame(b.dataset.game!);
    });
    repaint(listEl);
  }

  function gameRow(g: GameRec, a: GameAnalysis | undefined): string {
    const opp = g.myColor === "w" ? g.black : g.white;
    const oppElo = g.myColor === "w" ? g.blackElo : g.whiteElo;
    const found = listed(a, filters.phase);
    const blunders = found.filter((m) => m.severity === "blunder").length;
    const mistakes = found.length - blunders;
    const count = (n: number, word: string) => (n ? `${n} ${word}${n === 1 ? "" : "s"}` : "");
    // A clean verdict names what it covers, when that isn't the whole game.
    const checked = checkedPhases(a);
    const clean = checked.length === PHASES.length ? "Game OK" : checked.length === 1 ? "Opening OK" : "OK so far";
    const text = [count(blunders, "blunder"), count(mistakes, "mistake")].filter(Boolean).join(" · ");
    return `
      <button class="gm-row${g.id === lastOpened ? " gm-row--last" : ""}" type="button" role="listitem" data-game="${esc(g.id)}"${g.id === lastOpened ? ' aria-current="true"' : ""}>
        <span class="gm-res gm-res--${g.result}" title="${esc(RESULT_WORD[g.result])} · ${esc(g.resultRaw)}" aria-label="${esc(RESULT_WORD[g.result])}">${RESULT_GLYPH[g.result]}</span>
        <span class="gm-row__opp"><span class="grow__disc grow__disc--${g.myColor}" title="You played ${g.myColor === "w" ? "White" : "Black"}"></span>${esc(opp)}${oppElo ? ` <em>${oppElo}</em>` : ""}</span>
        <span class="gm-row__op">${esc(g.openingName)}</span>
        <span class="gm-row__end" title="How the game ended">${esc(endingText(g.moves, g.pgn, g.resultRaw))}</span>
        <span class="gm-row__found${blunders ? " gm-row__found--bad" : ""}" title="${a ? `Your blunders and mistakes. Checked: ${phaseList(checked)}` : "Not checked by the engine yet"}">${a ? text || clean : "Not analysed"}</span>
        <span class="gm-row__tc">${fmtTimeControl(g.timeControl)}</span>
        <span class="gm-row__date">${fmtDate(g.endTime)}</span>
      </button>`;
  }

  // ── One game: the shared board page ───────────────────────────────────

  /** `how`: what to do with the address; "none" when the address already says it (Back, reload). */
  function openGame(id: string, how: "push" | "replace" | "none" = "push") {
    if (!selected) listScrollY = window.scrollY;
    selected = id;
    lastOpened = id;
    try {
      sessionStorage.setItem(LAST_KEY, id);
    } catch {
      /* private mode */
    }
    gamePane = "moves";
    render();
    window.scrollTo({ top: 0 });
    if (how !== "none") writeGameUrl(id, how);
  }

  /**
   * Back to the list, where you left it. Opened from the list, this is the
   * browser's Back (so the history stays tidy); the address change then
   * closes the game through syncWithUrl.
   */
  function closeGame(how: "auto" | "none" = "auto") {
    if (how === "auto") {
      if (history.state?.gamesOpen) return void history.back();
      writeGameUrl(null, "replace");
    }
    selected = null;
    render();
    showLastOpened(listScrollY);
  }

  /** Scroll back to where the list was (or to the last game opened), and focus that game. */
  function showLastOpened(scrollY: number | null) {
    const row = lastOpened ? bodyEl.querySelector<HTMLElement>(`[data-game="${CSS.escape(lastOpened)}"]`) : null;
    if (scrollY !== null) window.scrollTo({ top: scrollY });
    if (!row) return;
    row.focus({ preventScroll: true });
    const r = row.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) row.scrollIntoView({ block: "center" });
  }

  /** Back, Forward, or a link to /games: open or close the game the address names. */
  const syncWithUrl = () => {
    if (disposed || location.pathname !== "/games") return;
    const uuid = gameInUrl();
    const g = uuid ? games.find((x) => x.uuid === uuid) : undefined;
    if (g && g.id !== selected) openGame(g.id, "none");
    else if (!g && selected) closeGame("none");
  };
  window.addEventListener("popstate", syncWithUrl);
  window.addEventListener("mcs:navigate", syncWithUrl);

  async function renderGame(gameId: string) {
    const g = games.find((x) => x.id === gameId);
    if (!g) return;
    const a = await getAnalysis(gameId);
    if (disposed || selected !== gameId) return;
    const marks = new Map((a?.mistakes ?? []).map((m) => [m.ply, m]));
    const real = (a?.mistakes ?? []).filter((m) => !m.inBook);

    const page = createBoardPage({ panelLabel: "Game", className: "gm-bp" });
    bodyEl.replaceChildren(page.root);
    const white = `${esc(g.white)}${g.whiteElo ? ` <em>${g.whiteElo}</em>` : ""}`;
    const black = `${esc(g.black)}${g.blackElo ? ` <em>${g.blackElo}</em>` : ""}`;
    page.head.innerHTML = `
      <div class="gm-players">
        <div class="gm-player"><span class="grow__disc grow__disc--w"></span><span>${white}</span></div>
        <div class="gm-player"><span class="grow__disc grow__disc--b"></span><span>${black}</span></div>
        <span class="gm-res gm-res--${g.result}" title="${esc(RESULT_WORD[g.result])}">${esc(g.resultRaw || RESULT_WORD[g.result])}</span>
      </div>
      <p class="st-sub">${esc(g.openingName)}${g.eco ? ` · ${esc(g.eco)}` : ""} · ${fmtTimeControl(g.timeControl)} · ${fmtDate(g.endTime)}</p>
      <div class="ui-steps" role="tablist" aria-label="Panel">
        <button class="ui-step" type="button" role="tab" id="gm-tab-moves" aria-controls="gm-pane-moves">Moves</button>
        <button class="ui-step" type="button" role="tab" id="gm-tab-review" aria-controls="gm-pane-review">Review${a ? `<span class="an-tabn">${real.length}</span>` : ""}</button>
      </div>`;
    page.body.innerHTML = `
      <div class="an-pane" id="gm-pane-moves" role="tabpanel" aria-labelledby="gm-tab-moves">
        <div class="st-moves an-moves" id="gm-moves"></div>
      </div>
      <div class="an-pane" id="gm-pane-review" role="tabpanel" aria-labelledby="gm-tab-review"></div>`;
    page.foot.innerHTML = `
      <button class="ui-btn ui-btn--icon" type="button" data-nav="first" title="First move (Home)" aria-label="First move">${icon("chevrons-left")}</button>
      <button class="ui-btn ui-btn--icon" type="button" data-nav="prev" title="Previous move (←)" aria-label="Previous move">${icon("chevron-left")}</button>
      <button class="ui-btn ui-btn--icon" type="button" data-nav="next" title="Next move (→)" aria-label="Next move">${icon("chevron-right")}</button>
      <button class="ui-btn ui-btn--icon" type="button" data-nav="last" title="Last move (End)" aria-label="Last move">${icon("chevrons-right")}</button>
      <span class="bp__spacer"></span>
      <button class="ui-btn ui-btn--ghost" type="button" id="gm-flip" title="Flip board (F)">${icon("refresh-ccw")}<span>Flip</span><kbd>F</kbd></button>
      <button class="ui-btn ui-btn--ghost ui-btn--icon" type="button" id="gm-more" title="Analyse this game" aria-label="Analyse this game" aria-haspopup="dialog">${icon("ellipsis-vertical")}</button>`;

    // The engine bar and line have nowhere to go here: the review has the
    // engine's verdicts already.
    board = new StudyBoard(page.board, {
      orientation: g.myColor === "w" ? "white" : "black",
      onMove: () => {},
      readOnly: true,
      parts: { bar: document.createElement("div"), pv: document.createElement("div") },
    });
    board.setEvalVisible(false);
    gameChapter = chapterFromSans(g.moves);
    // A game opens on its final position, how it ended: the list shows that
    // move. Redrawing the same game (a sync, the analysis finishing) keeps
    // the move you're on.
    if (gamePathOf !== gameId) {
      gamePath = Array.from({ length: mainlineEnd(gameChapter).length }, () => 0);
      gamePathOf = gameId;
    }

    const setPane = (t: "moves" | "review") => {
      gamePane = t;
      for (const k of ["moves", "review"] as const) {
        const on = k === t;
        const tabEl = page.head.querySelector<HTMLElement>(`#gm-tab-${k}`)!;
        tabEl.setAttribute("aria-selected", String(on));
        tabEl.setAttribute("tabindex", on ? "0" : "-1");
        page.body.querySelector<HTMLElement>(`#gm-pane-${k}`)!.hidden = !on;
      }
    };
    page.head.querySelector<HTMLButtonElement>("#gm-tab-moves")!.onclick = () => setPane("moves");
    page.head.querySelector<HTMLButtonElement>("#gm-tab-review")!.onclick = () => setPane("review");
    page.foot.querySelector<HTMLButtonElement>("#gm-flip")!.onclick = () => board?.flip();
    // Either way the game opens in a new tab, at the move and side now on the board.
    page.foot.querySelector<HTMLButtonElement>("#gm-more")!.onclick = async () => {
      const key = await actionMenu({
        title: "Analyse this game",
        iconName: "ellipsis-vertical",
        actions: [
          { key: "analysis", label: "Open on the Analysis board", iconName: "binoculars" },
          { key: "lichess", label: "Analyse on Lichess", iconName: "external-link" },
        ],
      });
      if (!key) return;
      const side = board?.getOrientation() ?? "white";
      if (key === "analysis") {
        handToNewTab(chapterToPgn(chapterOfGame(g)), side, gamePath, true);
        window.open(NEW_BOARD_URL, "_blank", "noopener");
      } else if (gameChapter) window.open(lichessAnalysisUrl(gameChapter, gamePath, side), "_blank", "noopener");
    };
    page.foot.querySelectorAll<HTMLButtonElement>("[data-nav]").forEach((b) => {
      b.onclick = () => stepGame(b.dataset.nav as "first" | "prev" | "next" | "last");
    });

    const movesEl = page.body.querySelector<HTMLElement>("#gm-moves")!;
    // Seconds each move took, when the PGN has the clocks (not daily games).
    const times = moveTimes(g.pgn, g.timeControl, g.moves.length);
    const longest = times ? Math.max(1, ...times) : 1;
    movesEl.classList.toggle("gm-moves--timed", !!times);
    renderGameMoves = () => {
      if (!gameChapter) return;
      // With times: a table like chess.com's, one row per move number (the
      // number, White's move, Black's), both times at the row's end
      // (moveList.ts). White's move starts a row; Black's ends it.
      let row: { no: number; w?: string; b?: string; wt?: { san: string; t: number }; bt?: { san: string; t: number } } | null = null;
      const tableRows: string[] = [];
      const flush = () => {
        if (!row) return;
        tableRows.push(
          `<span class="gm-mvno">${row.no}.</span><span class="gm-mv">${row.w ?? ""}</span><span class="gm-mv">${row.b ?? ""}</span>${rowTimesHtml(row.wt, row.bt, longest)}`,
        );
        row = null;
      };
      // Mainline only, so a move's ply is its path length less one.
      const cells = renderRows(gameChapter).map((r) => {
        const ply = r.path.length - 1;
        const m = marks.get(ply);
        const on = pathEq(r.path, gamePath);
        const nag = m ? `<span class="gm-nag gm-nag--${m.severity}" title="${esc(SEVERITY_LABEL[m.severity])}${m.bestSan ? ` · best was ${esc(m.bestSan)}` : ""}">${NAG[m.severity]}</span>` : "";
        if (!times) {
          const num = r.white ? `<em>${r.moveNumber}.</em>` : "";
          return `<span class="st-move ${on ? "st-move--on" : ""}" data-ply="${ply}">${num}${esc(r.san)}${nag}</span>`;
        }
        const mv = `<span class="st-move ${on ? "st-move--on" : ""}" data-ply="${ply}">${esc(r.san)}${nag}</span>`;
        const timed = { san: r.san, t: times[ply] };
        if (r.white) {
          flush();
          row = { no: r.moveNumber, w: mv, wt: timed };
        } else {
          row ??= { no: r.moveNumber }; // a game that starts with Black's move
          row.b = mv;
          row.bt = timed;
          flush();
        }
        return "";
      });
      flush();
      movesEl.innerHTML = times ? tableRows.join("") : cells.join("");
      movesEl.querySelectorAll<HTMLElement>("[data-ply]").forEach((el) => {
        el.onclick = () => goToGamePly(Number(el.dataset.ply));
      });
      movesEl.querySelector(".st-move--on")?.scrollIntoView({ block: "nearest" });
    };

    // Review: what the engine found, phase by phase.
    const reviewEl = page.body.querySelector<HTMLElement>("#gm-pane-review")!;
    if (!a) {
      reviewEl.innerHTML = `
        <p class="gm-empty">${queue.running ? "Analysis is running. This game is in the queue." : "This game hasn't been analysed yet."}</p>
        <div><button class="ui-btn" type="button" id="g-one">Analyse this game</button></div>`;
    } else {
      const checked = checkedPhases(a);
      const missing = PHASES.filter((p) => !checked.includes(p));
      const section = (p: Phase) => {
        const acpl = a.phaseAcpl ? a.phaseAcpl[p] : a.acpl;
        const head = (right: string) => `
        <div class="tr-sol__head">
          <span class="ui-label">${PHASE_LABEL[p]}${p === "opening" ? `, first ${OPENING_PLIES / 2} moves` : ""}</span>
          ${right}
        </div>`;
        if (acpl === undefined) return `${head("")}<p class="gm-empty">The game ended before this phase.</p>`;
        const rows = real.map((m, i) => ({ m, i })).filter((x) => phaseOfMistake(x.m) === p);
        return `${head(`<span class="ui-label" title="Average centipawn loss across your moves in this phase">ACPL ${acpl}</span>`)}
        ${
          rows.length === 0
            ? `<p class="gm-empty">Nothing serious here.</p>`
            : `<ul class="gm-found">${rows
                .map(
                  ({ m, i }) => `
              <li class="gm-found__row">
                <button class="gm-found__go" type="button" data-goto="${m.ply}">
                  <span class="gm-found__move">${esc(moveLabel(m.fenBefore, m.san))}<span class="gm-nag gm-nag--${m.severity}">${NAG[m.severity]}</span></span>
                  <span class="gm-found__sev">${SEVERITY_LABEL[m.severity]} · ${m.winBefore.toFixed(0)}% → ${m.winAfter.toFixed(0)}%</span>
                  ${m.bestSan ? `<span class="gm-found__best">Best was ${esc(m.bestSan)}</span>` : ""}
                </button>
                <button class="ui-btn ui-btn--ghost ui-btn--icon" type="button" data-save="${i}" title="Save this position to Study" aria-label="Save to Study">${icon("bookmark")}</button>
              </li>`,
                )
                .join("")}</ul>`
        }`;
      };
      reviewEl.innerHTML =
        checked.map(section).join("") +
        (missing.length
          ? `<div class="gm-more"><button class="ui-btn" type="button" id="g-one">Check the ${phaseList(missing)} too</button></div>`
          : "");
      reviewEl.querySelectorAll<HTMLButtonElement>("[data-goto]").forEach((b) => {
        b.onclick = () => goToGamePly(Number(b.dataset.goto));
      });
      reviewEl.querySelectorAll<HTMLButtonElement>("[data-save]").forEach((b) => {
        b.onclick = async () => {
          const m = real[Number(b.dataset.save)];
          // The whole game up to and including the mistake, so the chapter shows
          // how the position arose rather than dropping you into it cold.
          const sans = g.moves.slice(0, m.ply + 1);
          const label = moveLabel(m.fenBefore, m.san);
          const saved = await saveLineToStudy({
            sans,
            defaultName: `${g.openingFamily} · ${label}`,
            orientation: g.myColor === "w" ? "white" : "black",
            comment:
              `${SEVERITY_LABEL[m.severity]}: ${m.san} drops ${m.loss.toFixed(0)}% ` +
              `(${m.winBefore.toFixed(0)}% → ${m.winAfter.toFixed(0)}%).`,
            alternativeSan: m.bestSan || undefined,
            headers: { Event: `${g.white} – ${g.black}`, White: g.white, Black: g.black, Result: "*" },
            source: { gameId: g.id, accountId: g.accountId, openingFamily: g.openingFamily, url: g.url },
          });
          if (saved) toast(`Saved "${saved}" to Study.`);
        };
      });
    }

    // One game on request: the whole of it, whatever the queue is set to check.
    const one = reviewEl.querySelector<HTMLButtonElement>("#g-one");
    if (one)
      one.onclick = async () => {
        one.disabled = true;
        try {
          await analyzeGame(g, undefined, {
            phases: PHASES,
            onPosition: (i, total) => (one.textContent = `Analysing… ${Math.round((i / total) * 100)}%`),
          });
        } catch (err) {
          console.warn("analysis failed for", g.id, err);
          one.disabled = false;
          one.textContent = "Try again";
          toast("The engine could not check this game.", "err");
          return;
        }
        await loadAccountData();
        if (!disposed && selected === gameId) void renderGame(gameId).then(() => setPaneRef?.("review"));
      };

    setPaneRef = setPane;
    setPane(gamePane);
    syncGameBoard(false);
    repaint(page.root);
  }

  let renderGameMoves: () => void = () => {};
  let setPaneRef: ((t: "moves" | "review") => void) | null = null;

  /** Lands on the position just after the move at `ply`, as the review means it. */
  function goToGamePly(ply: number) {
    gamePath = Array.from({ length: ply + 1 }, () => 0);
    syncGameBoard(true);
  }

  function stepGame(how: "first" | "prev" | "next" | "last") {
    if (!gameChapter) return;
    const end = mainlineEnd(gameChapter).length;
    const n = how === "first" ? 0 : how === "last" ? end : gamePath.length + (how === "next" ? 1 : -1);
    if (n < 0 || n > end || n === gamePath.length) return;
    gamePath = Array.from({ length: n }, () => 0);
    syncGameBoard(true);
  }

  function syncGameBoard(sound: boolean) {
    if (!board || !gameChapter) return;
    board.setPosition(fenAt(gameChapter, gamePath), lastMoveAt(gameChapter, gamePath) as [Key, Key] | undefined);
    if (sound) {
      const san = sansTo(gameChapter, gamePath).at(-1);
      if (san) playMoveSound(san.includes("x"));
    }
    renderGameMoves();
  }

  // Arrow keys walk the open game; Esc goes back to the list.
  const onKey = (e: KeyboardEvent) => {
    if (disposed || !selected || !board) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t?.isContentEditable) return;
    if (document.querySelector("dialog[open]")) return;
    const step = { ArrowLeft: "prev", ArrowRight: "next", Home: "first", End: "last" } as const;
    if (e.key in step) {
      e.preventDefault();
      stepGame(step[e.key as keyof typeof step]);
    } else if (e.key === "f" || e.key === "F") {
      board.flip();
    } else if (e.key === "Escape") {
      closeGame();
    }
  };
  window.addEventListener("keydown", onKey);

  // ── Boot ──────────────────────────────────────────────────────────────

  const onQueueChange = () => {
    if (disposed) return;
    renderStatus();
    repaint(statusEl);
  };
  queueListeners.add(onQueueChange);

  void (async () => {
    await loadAccounts();
    await loadAccountData();
    if (disposed) return;
    // A game in the address (a reload, or Back from another area) opens it.
    const uuid = gameInUrl();
    const g = uuid ? games.find((x) => x.uuid === uuid) : undefined;
    if (g) {
      selected = g.id;
      lastOpened = g.id;
    } else if (uuid) writeGameUrl(null, "replace");
    render();
    if (!selected) showLastOpened(null);
    maybeAutoAnalyze();
  })();

  return () => {
    disposed = true;
    queueListeners.delete(onQueueChange);
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("popstate", syncWithUrl);
    window.removeEventListener("mcs:navigate", syncWithUrl);
    board?.destroy();
  };
}
