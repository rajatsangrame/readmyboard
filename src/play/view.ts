// The Play area: your live Lichess game, laid out to be read from across the
// room while you play on a real board.
//
// Connection, live board, clocks, moves and game actions. You move by dragging
// on the board (or typing); the opponent's moves are spoken, so your eyes can
// stay on the real board.

import { Chess } from "chess.js";
import { Chessground } from "chessground";
import type { Api as CgApi } from "chessground/api";
import type { Key } from "chessground/types";
import { icon } from "../icons";
import { repaint } from "../games/select";
import { createBoardPage } from "../ui/boardPage";
import { acceptDialog, actionMenu, confirmDialog } from "../games/dialog";
import { esc } from "../games/ui";
import { moveRowsHtml } from "./moveList";
import { tokenProvider } from "./auth";
import { finishLogin, loginReturned, logout, startLogin } from "./oauth";
import { BOARD_API_RULE, LichessApi, LICHESS, type Color, type RecentGame, type SeekColor, type Speed, type UserPerf } from "./lichessApi";
import { HttpError } from "./ndjson";
import { clockMs, gamePgn, isOver, materialOf, other, PlayController, resultOf, type LiveGame } from "./game";
import { PlayBoard } from "./board";
import { isMuted, playMoveSound } from "../sound";
import { loadPrefs, prefs } from "./prefs";
import { mountCameraTest } from "./camera/cameraTest";
import { CameraReader, loadSettings as loadCameraSettings } from "./camera/reader";
import { cameraSupported } from "./camera/watcher";
import { Speaker, speechOutcome, speechSupported } from "./speech/tts";
import { isMoveSan, sanToSpeech } from "./speech/sanToSpeech";
import { openInAnalysis } from "../analysis/view";
import { BRAND_MARK_SVG, BRAND_PARTS } from "../brand";

const BOARD_HIDDEN_KEY = "play.boardHidden";
const FOCUS_KEY = "play.focus";
const NEW_GAME_KEY = "play.newGame";
const LOBBY_TAB_KEY = "play.lobbyTab";
/** The first-visit disclaimer was accepted. */
const DISCLAIMER_KEY = "play.disclaimerAccepted";

/** Show "Hear a move": previews and local dev, not production (next.config.ts). */
const SHOW_HEAR_MOVE = process.env.NEXT_PUBLIC_HEAR_MOVE === "1";

/** The lobby's sections, one at a time. */
type LobbyTab = "new" | "camera" | "speech";
const LOBBY_TABS: { id: LobbyTab; label: string; icon: string }[] = [
  { id: "new", label: "New game", icon: "swords" },
  { id: "camera", label: "Camera test", icon: "camera" },
  { id: "speech", label: "Speech", icon: "volume-2" },
];

/** The "Start a game" choices, remembered. */
interface NewGame {
  kind: "ai" | "seek" | "friend";
  level: number;
  minutes: number;
  increment: number;
  color: SeekColor;
  rated: boolean;
  friend: string;
}

function loadNewGame(): NewGame {
  const d: NewGame = { kind: "ai", level: 2, minutes: 15, increment: 10, color: "random", rated: false, friend: "" };
  try {
    return { ...d, ...(JSON.parse(localStorage.getItem(NEW_GAME_KEY) ?? "{}") as Partial<NewGame>) };
  } catch {
    return d;
  }
}

type Starting =
  | { kind: "idle" }
  | { kind: "ai"; text: string }
  | { kind: "seek"; text: string; abort: AbortController }
  | { kind: "friend"; text: string; id?: string };

/** "table": focus mode before a game, laid out as the game will be, with quick starts. */
type Mode = "setup" | "lobby" | "table" | "game";

/**
 * Shown once, the first time "Find opponent" is clicked (not for the computer
 * or a friend): quick tips on the camera and on how moves are sent. Only
 * "Got it" closes it. Resolves true once accepted.
 */
function showDisclaimer(onDispose: (dispose: () => void) => void): Promise<boolean> {
  if (localStorage.getItem(DISCLAIMER_KEY) === "1") return Promise.resolve(true);
  const d = acceptDialog({
    title: "A few quick tips",
    points: [
      "Camera accuracy may vary depending on lighting, camera quality and board visibility.",
      "Align all four board corners and follow the camera tips.",
      "Choose between Delayed mode (with the option to cancel moves) or Instant mode.",
      "New here? Try playing against the computer first!",
    ],
    closing: "Enjoy the game!",
    accept: "Got it",
    iconName: "lightbulb",
  });
  onDispose(d.dispose);
  return d.accepted.then((ok) => {
    if (ok) localStorage.setItem(DISCLAIMER_KEY, "1");
    return ok;
  });
}

export function mountPlayArea(root: HTMLElement): () => void {
  /** Closes the disclaimer, if it's open, when Play goes away. */
  let closeDisclaimer = () => {};
  const api = new LichessApi(tokenProvider);
  /** Back from "Log in with Lichess", swapping the code for a token. */
  let loggingIn = loginReturned();
  let loginError = "";
  const ctl = new PlayController(api);
  let board: PlayBoard | null = null;
  let boardHidden = localStorage.getItem(BOARD_HIDDEN_KEY) === "1";
  /**
   * Focus mode, during a game: no sidebar, header or camera settings, just the
   * board, clocks, moves and the camera. Good for playing, and a clean picture
   * to stream. Remembered, so the next game opens the same way.
   */
  let focus = localStorage.getItem(FOCUS_KEY) === "1";
  /** Focus mode opened from the lobby: the table waits for a game. Not remembered. */
  let table = false;
  let newGame = loadNewGame();
  let lobbyTab: LobbyTab = (LOBBY_TABS.find((t) => t.id === localStorage.getItem(LOBBY_TAB_KEY))?.id ?? "new");
  // "Play the computer" on the home page: open New game with the computer
  // chosen, kept (as a choice made here would be) so it survives the Lichess login.
  {
    const url = new URL(location.href);
    if (url.searchParams.get("vs") === "computer") {
      newGame = { ...newGame, kind: "ai" };
      lobbyTab = "new";
      localStorage.setItem(NEW_GAME_KEY, JSON.stringify(newGame));
      localStorage.setItem(LOBBY_TAB_KEY, lobbyTab);
      url.searchParams.delete("vs");
      history.replaceState(history.state, "", url.pathname + url.search + url.hash);
    }
  }
  /** A game being started from here (seek open, challenge waiting). */
  let starting: Starting = { kind: "idle" };
  let startError: { text: string; relogin: boolean } | null = null;
  /** The new-game board: the start position, turned to the side you chose. */
  let preview: { cg: CgApi; ro: ResizeObserver } | null = null;
  /** Your recent games and ratings, asked of Lichess once each time the lobby opens. */
  let recent: { asked: boolean; games?: RecentGame[]; perfs?: Partial<Record<Speed, UserPerf>>; error?: boolean } = { asked: false };
  /** Stops the lobby's camera test, or the game's camera (and the camera itself). */
  let disposeCam: (() => void) | null = null;
  /** The camera reading your real board during a game. */
  let camReader: CameraReader | null = null;
  /** A move dragged on the board, shown in place until Lichess confirms it. */
  let dropped: { fen: string; lastMove: [Key, Key]; inCheck: boolean; baseFen: string } | null = null;

  const speaker = new Speaker();
  const spoken = (san: string) => sanToSpeech(san);
  /** The opponent's last move, for announcements (and "repeat", later). */
  let lastOpponentSan: string | null = null;
  /** Low-time warnings already given this game, by threshold. */
  const warned = new Set<number>();
  /** Moves in the list when it was last drawn: only a new one may scroll it. */
  let movesShown = 0;
  /** The move list is scrolled to its end (following the game). */
  let movesPinned = true;
  /**
   * Looking back during (or after) a game: the move whose position the board
   * shows, -1 for the start; null when following the game. Any new move, yours
   * or theirs, and the game ending bring the board back to the latest position.
   */
  let viewPly: number | null = null;
  /** The game was still on when last drawn: its end snaps the board to the finish. */
  let wasLive = false;
  /** Positions after each move, for looking back (one game's, rebuilt as it grows). */
  let positions: { gameId: string; list: { fen: string; lastMove: [Key, Key] | null; inCheck: boolean; turn: Color }[] } | null = null;

  /** What's on screen, so updates patch it instead of rebuilding the board. */
  let shown: { mode: Mode; gameId: string | null } | null = null;

  root.innerHTML = `
    <div class="pl">
      <header class="tp-head tp-head--actions" id="pl-head"></header>
      <div id="pl-body"></div>
      <div class="toast" id="pl-toast" hidden></div>
      <div class="pl-focus-brand" aria-hidden="true">${BRAND_MARK_SVG}<span class="brand-word">${esc(BRAND_PARTS.name)}<span class="brand-tld">${esc(BRAND_PARTS.tld)}</span></span></div>
      <button class="ui-btn ui-btn--ghost pl-focus-exit" type="button" id="pl-focus-exit" title="Leave focus mode (Esc)">${icon("minimize")}<span>Exit focus</span><kbd>Esc</kbd></button>
    </div>`;
  const headEl = root.querySelector<HTMLElement>("#pl-head")!;
  const bodyEl = root.querySelector<HTMLElement>("#pl-body")!;
  const toastEl = root.querySelector<HTMLElement>("#pl-toast")!;
  const plEl = root.querySelector<HTMLElement>(".pl")!;
  root.querySelector<HTMLButtonElement>("#pl-focus-exit")!.addEventListener("click", () => setFocus(false));

  /** Focus mode shows only at the table or in a game; the page outside Play (the sidebar) follows it too. */
  function focusShown(): boolean {
    const m = mode();
    return m === "table" || (focus && m === "game");
  }

  function applyFocus() {
    const on = focusShown();
    plEl.classList.toggle("pl--focus", on);
    document.documentElement.classList.toggle("focus-mode", on);
    camReader?.setZoom(on);
  }

  function setFocus(on: boolean) {
    focus = on;
    localStorage.setItem(FOCUS_KEY, on ? "1" : "0");
    table = on && !ctl.game;
    render(); // the quick starts show only in focus mode
    applyFocus();
    if (on) toast("Focus mode: press Esc or F to leave.");
    else headEl.querySelector<HTMLButtonElement>("#pl-focus")?.focus({ preventScroll: true });
  }

  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  const toast = (msg: string, err = false) => {
    toastEl.textContent = msg;
    toastEl.classList.toggle("toast--err", err);
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toastEl.hidden = true), err ? 5000 : 3000);
  };

  const $ = <T extends HTMLElement = HTMLElement>(sel: string) =>
    bodyEl.querySelector<T>(sel);

  function mode(): Mode {
    if (ctl.conn === "signed-out") return "setup";
    if (ctl.conn === "error" && !ctl.account) return "setup";
    return ctl.game ? "game" : table ? "table" : "lobby";
  }

  // ── Head: where you are, connection, speech, menu ──────────────────

  function renderHead() {
    const m = mode();
    const g = ctl.game;
    let left = `<nav class="tp-crumb" aria-label="Breadcrumb"><span class="tp-crumb__here" aria-current="page">Play</span></nav>`;
    if (m === "lobby") {
      left = `<div class="ui-steps" role="tablist" aria-label="Lobby">
        ${LOBBY_TABS.map((t) => `<button class="ui-step" type="button" role="tab" data-tab="${t.id}">${t.label}</button>`).join("")}
      </div>`;
    } else if (m === "game" && g) {
      const opp = g.opponent.aiLevel ? `Stockfish level ${g.opponent.aiLevel}` : g.opponent.name;
      left = `<nav class="tp-crumb" aria-label="Breadcrumb">
        <span>Play</span><span aria-hidden="true">/</span>
        <span class="tp-crumb__here" aria-current="page">vs ${esc(opp)}</span>
        <span class="pl-head__meta">${esc(g.rated ? "Rated" : "Casual")} ${esc(g.speed)} · <a href="${LICHESS}/${encodeURIComponent(g.id)}" target="_blank" rel="noopener">lichess.org</a></span>
      </nav>`;
    }
    headEl.innerHTML = `
      ${left}
      <div class="tp-topics">
        ${m === "setup" ? "" : `<span class="pl-conn" id="pl-conn"></span><span id="pl-speech"></span>`}
        ${
          m === "game"
            ? `<button class="ui-btn ui-btn--ghost" type="button" id="pl-board-toggle" title="Show or hide the on-screen board">${icon(boardHidden ? "eye" : "eye-off")}<span>${boardHidden ? "Show board" : "Hide board"}</span></button>`
            : ""
        }
        ${
          m !== "setup"
            ? `<button class="ui-btn ui-btn--ghost" type="button" id="pl-focus" title="Only the board, clocks, moves and camera (F)">${icon("maximize")}<span>Focus</span></button>`
            : ""
        }
        ${m === "setup" ? "" : `<button class="ui-btn ui-btn--ghost ui-btn--icon" type="button" id="pl-more-menu" title="More" aria-label="More">${icon("ellipsis-vertical")}</button>`}
      </div>`;
    headEl.querySelector<HTMLButtonElement>("#pl-board-toggle")?.addEventListener("click", () => {
      boardHidden = !boardHidden;
      localStorage.setItem(BOARD_HIDDEN_KEY, boardHidden ? "1" : "0");
      renderHead();
      applyBoardVisibility();
    });
    headEl.querySelector<HTMLButtonElement>("#pl-focus")?.addEventListener("click", () => setFocus(true));
    headEl.querySelector<HTMLButtonElement>("#pl-more-menu")?.addEventListener("click", () => void moreMenu());
    headEl.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) =>
      b.addEventListener("click", () => goToLobbyTab(b.dataset.tab as LobbyTab)),
    );
    if (m === "lobby") showLobbyTab();
    const conn = headEl.querySelector<HTMLElement>("#pl-conn");
    if (conn) conn.innerHTML = statusLine();
    updateSpeechPill();
    repaint(headEl);
  }

  async function moreMenu() {
    const key = await actionMenu({
      title: ctl.account ? `Lichess · ${ctl.account.username}` : "Lichess",
      iconName: "ellipsis-vertical",
      actions: [
        ...(speechSupported() ? [{ key: "test", label: "Test sound and speech", iconName: "volume-2" }] : []),
        ...(tokenProvider.getToken() ? [{ key: "out", label: "Disconnect from Lichess", iconName: "log-out", danger: true }] : []),
      ],
    });
    if (key === "test") testSound();
    else if (key === "out") void disconnect();
  }

  function restart() {
    shown = null;
    renderHead();
    void ctl.start();
    if (tokenProvider.getToken()) void loadPrefs(api);
  }

  // ── Body ──────────────────────────────────────────────────────────────

  function render() {
    const m = mode();
    const id = ctl.game?.id ?? null;
    if (!shown || shown.mode !== m || shown.gameId !== id) {
      // From one game to the next (or from the waiting table to a game), the
      // table stays as it is: no flicker, and the camera keeps running.
      const keep = (m === "game" || m === "table") && (shown?.mode === "game" || shown?.mode === "table") && !!board;
      shown = { mode: m, gameId: id };
      if (m === "game") table = false;
      if (m === "game" && starting.kind !== "idle") {
        // The game we were starting (or another) has begun: stop looking.
        if (starting.kind === "seek") starting.abort.abort();
        starting = { kind: "idle" };
      }
      if (keep) resetTable();
      else {
        // The camera test lives in the lobby: let go of the camera when leaving it.
        disposeCam?.();
        disposeCam = null;
        camReader = null;
        board?.destroy();
        board = null;
        destroyPreview();
        recent = { asked: false };
        if (m === "setup") renderSetup();
        else if (m === "lobby") renderLobby();
        else renderGameShell();
      }
      renderHead();
      applyFocus();
    }
    if (m === "lobby") updateLobby();
    if (m === "table") updateTable();
    if (m === "game") updateGame();
  }

  function renderSetup() {
    const err = loginError || (ctl.conn === "error" ? ctl.connError : "");
    if (loggingIn) {
      bodyEl.innerHTML = `
        <div class="gm-page gm-welcome">
          <p>${icon("loader-circle")} Logging you in with Lichess…</p>
        </div>`;
      repaint(bodyEl);
      return;
    }
    // Not logged in: what Play does, the one button to start, and the three
    // steps with the landing page's photos (small copies in public/images).
    const steps: [string, string, string][] = [
      ["corners", "Set the corners once", "Point the camera at your board and click its four corners. Save them for your table and use them again next time."],
      ["send", "Play your move on the board", "The camera sees the move and sends it to Lichess instantly."],
      ["reply", "Hear the reply", "Your opponent's move is read out loud. Copy it onto your board, and the camera checks you got it right."],
    ];
    bodyEl.innerHTML = `
      <div class="gm-page pl-start">
        <header class="pl-start__hero">
          <p class="pl-start__k">No special board needed</p>
          <h1 class="pl-start__t">Play Lichess on your physical board</h1>
          <p class="pl-start__lead">Your phone or webcam watches the board and sends your moves to Lichess. Your opponent's replies are read out loud.</p>
          ${err ? `<p class="pl-error">${icon("circle-alert")} ${esc(err)}</p>` : ""}
          <div class="pl-setup__actions pl-start__actions">
            <button class="ui-btn ui-btn--primary pl-start__go" type="button" id="pl-login"><span>Log in with Lichess</span>${icon("chevron-right")}</button>
            ${ctl.conn === "error" && tokenProvider.getToken() ? `<button class="ui-btn ui-btn--ghost" type="button" id="pl-retry">${icon("refresh-cw")}<span>Retry</span></button>` : ""}
          </div>
          <p class="pl-start__note">No account yet? <a href="${LICHESS}/signup" target="_blank" rel="noopener">Create one on lichess.org</a>, it's free.</p>
        </header>
        <ol class="pl-start__steps">
          ${steps
            .map(
              ([img, title, text], i) => `
            <li class="pl-start__step">
              <img src="/images/play-step-${img}.jpg" width="480" height="480" loading="lazy" alt="" />
              <span class="pl-start__n">${i + 1}</span>
              <b>${esc(title)}</b>
              <p>${esc(text)}</p>
            </li>`,
            )
            .join("")}
        </ol>
        <p class="pl-start__tip">${icon("lightbulb")}<span><b>New to it? Play the computer first.</b> A casual game against Stockfish, from level 1 to 8, is an easy way to get used to the camera, with no rating at stake.</span></p>
        <details class="pl-start__perm">
          <summary>${icon("key-round")}<span>What the app can do on your Lichess account</span></summary>
          <p>You approve access on lichess.org and come straight back. The app can only <b>play your games</b>, <b>start games</b> against the computer or a friend, and read your <b>promotion setting</b> (the <code>board:play</code>, <code>challenge:write</code> and <code>preference:read</code> permissions). It never sees your password, and nothing else on your account.</p>
        </details>
      </div>`;
    $("#pl-login")!.addEventListener("click", () => void startLogin());
    $("#pl-retry")?.addEventListener("click", () => restart());
    repaint(bodyEl);
  }

  function statusLine(): string {
    const a = ctl.account;
    const dot =
      ctl.conn === "online" ? "pl-dot--on" : ctl.conn === "error" ? "pl-dot--err" : "pl-dot--wait";
    const label =
      ctl.conn === "online"
        ? "Connected"
        : ctl.conn === "connecting"
          ? "Connecting…"
          : ctl.conn === "reconnecting"
            ? "Reconnecting…"
            : "Disconnected";
    return `<span class="pl-dot ${dot}"></span><span>${label}${
      a ? ` as <a href="${LICHESS}/@/${encodeURIComponent(a.username)}" target="_blank" rel="noopener">${esc(a.username)}</a>` : ""
    }</span>`;
  }

  /**
   * Signs out of Lichess on this page and revokes the login on Lichess.
   */
  async function disconnect() {
    const g = ctl.game;
    if (g && !isOver(g.status)) {
      const ok = await confirmDialog({
        title: "Disconnect during a game?",
        body: "The game carries on at lichess.org and your clock keeps running — you'd have to finish it there.",
        confirm: "Disconnect",
        danger: true,
        iconName: "log-out",
      });
      if (!ok) return;
    }
    speaker.cancel();
    await logout(tokenProvider.getToken(), tokenProvider.source());
    api.forgetAccount();
    loginError = "";
    toast("Disconnected from Lichess.");
    restart();
  }

  function noticeHtml(): string {
    const parts: string[] = [];
    if (ctl.conn === "error" && ctl.connError)
      parts.push(`<p class="pl-error">${icon("circle-alert")} ${esc(ctl.connError)}
        <button class="ui-btn ui-btn--ghost" type="button" id="pl-retry">${icon("refresh-cw")}<span>Retry</span></button></p>`);
    if (ctl.notice) parts.push(`<p class="pl-notice">${icon("triangle-alert")} ${esc(ctl.notice)}</p>`);
    if (prefs.problem && tokenProvider.source() === "oauth")
      parts.push(`<p class="pl-notice">${icon("crown")} Promotions: the app asks which piece. ${esc(prefs.problem)}
        <button class="ui-btn ui-btn--ghost" type="button" data-relogin>Log in again</button></p>`);
    return parts.join("");
  }

  function renderLobby() {
    bodyEl.innerHTML = `
      <div class="gm-page pl-lobby-page">
        <div id="pl-notices"></div>
        <section class="pl-pane pl-ng" id="pl-new" data-pane="new" role="tabpanel" aria-label="New game">
          <div class="pl-ng__main">
            <div class="pl-ng__boardcol" aria-hidden="true">
              <div class="pl-ng__player" id="pl-ng-opp"></div>
              <div class="bp__board pl-ng__board"><div class="pl-ng__cg" id="pl-ng-cg"></div><p class="pl-ng__random" id="pl-ng-random" hidden>Colour decided when the game starts</p></div>
              <div class="pl-ng__player pl-ng__player--me" id="pl-ng-me"></div>
            </div>
            <div class="pl-ng__panel" id="pl-ng-panel"></div>
          </div>
          <section class="pl-ng__recent" id="pl-ng-recent" aria-labelledby="pl-ng-recent-h"></section>
        </section>
        <section class="pl-pane pl-cam" id="pl-cam" data-pane="camera" role="tabpanel"></section>
        <section class="pl-pane pl-more__speech" id="pl-speech-settings" data-pane="speech" role="tabpanel"></section>
      </div>`;
    mountPreview();
    renderNewGame();
    loadRecent();
    // Mounted once and kept (hidden on other tabs): the camera keeps its corners and moves.
    disposeCam = mountCameraTest($("#pl-cam")!);
    renderSpeechSettings();
    showLobbyTab();
    repaint(bodyEl);
  }

  function showLobbyTab() {
    headEl.querySelectorAll<HTMLElement>("[data-tab]").forEach((b) => {
      const on = b.dataset.tab === lobbyTab;
      b.setAttribute("aria-selected", String(on));
      b.setAttribute("tabindex", on ? "0" : "-1");
    });
    bodyEl.querySelectorAll<HTMLElement>("[data-pane]").forEach((p) => (p.hidden = p.dataset.pane !== lobbyTab));
    // Back on New game: the camera or voice may have been set up meanwhile.
    if (lobbyTab === "new") renderReady();
  }

  function goToLobbyTab(t: LobbyTab) {
    lobbyTab = t;
    localStorage.setItem(LOBBY_TAB_KEY, lobbyTab);
    showLobbyTab();
  }

  // ── Starting a game ─────────────────────────────────────────────────

  /** Rapid and slower for the lobby (the Board API's rule); Blitz is fine against the computer or a friend. */
  function timesFor(kind: NewGame["kind"]): [number, number][] {
    const slow: [number, number][] = [
      [10, 0],
      [10, 5],
      [15, 10],
      [30, 0],
      [30, 20],
    ];
    return kind === "seek" ? slow : [[5, 3], ...slow];
  }

  // ── New game: board preview, choices, readiness, recent games ───────

  /** Lichess's speed for a clock: its estimate is minutes × 60 + 40 × increment. */
  function speedOf(minutes: number, increment: number): Speed {
    const est = minutes * 60 + 40 * increment;
    return est < 180 ? "bullet" : est < 480 ? "blitz" : est < 1500 ? "rapid" : "classical";
  }
  const SPEED_LABEL: Partial<Record<Speed, string>> = { bullet: "Bullet", blitz: "Blitz", rapid: "Rapid", classical: "Classical" };

  function mountPreview() {
    destroyPreview();
    const el = $("#pl-ng-cg");
    if (!el) return;
    const cg = Chessground(el, { viewOnly: true, coordinates: true, orientation: newGame.color === "black" ? "black" : "white" });
    // Hidden behind another tab, the board has no size: draw it again when it shows.
    const ro = new ResizeObserver(() => cg.redrawAll());
    ro.observe(el);
    preview = { cg, ro };
  }

  function destroyPreview() {
    preview?.ro.disconnect();
    preview?.cg.destroy();
    preview = null;
  }

  /** The board turned to your side, and the two players' strips around it. */
  function updatePreview() {
    const ng = newGame;
    preview?.cg.set({ orientation: ng.color === "black" ? "black" : "white" });
    const random = $("#pl-ng-random");
    if (random) random.hidden = ng.color !== "random";
    const speed = speedOf(ng.minutes, ng.increment);
    const clock = `${ng.minutes}:00`;
    const opp =
      ng.kind === "ai"
        ? { ic: "cpu", name: "Lichess AI", sub: `Level ${ng.level}` }
        : ng.kind === "seek"
          ? { ic: "users", name: "An opponent", sub: `${SPEED_LABEL[speed]} · ${ng.rated ? "rated" : "casual"}` }
          : { ic: "user", name: ng.friend || "Your friend", sub: "Accepts your challenge on Lichess" };
    const perf = recent.perfs?.[speed];
    const me = {
      name: ctl.account?.username ?? "You",
      sub: perf?.games ? `${SPEED_LABEL[speed]} ${perf.rating}${perf.prov ? "?" : ""}` : ng.color === "random" ? "Random colour" : `Playing ${ng.color}`,
    };
    const strip = (ic: string, name: string, sub: string, mine: boolean) => `
      <span class="pl-ng__avatar${mine ? " pl-ng__avatar--me" : ""}">${mine ? esc(name.slice(0, 1).toUpperCase()) : icon(ic)}</span>
      <span class="pl-ng__who"><b>${esc(name)}</b><span>${esc(sub)}</span></span>
      <span class="pl-ng__clock${mine ? " pl-ng__clock--me" : ""}">${clock}</span>`;
    const oppEl = $("#pl-ng-opp");
    const meEl = $("#pl-ng-me");
    if (oppEl) oppEl.innerHTML = strip(opp.ic, opp.name, opp.sub, false);
    if (meEl) meEl.innerHTML = strip("", me.name, me.sub, true);
    if (oppEl) repaint(oppEl);
  }

  function renderNewGame() {
    const el = $("#pl-ng-panel");
    if (!el) return;
    const ng = newGame;
    const times = timesFor(ng.kind);
    if (!times.some(([m, i]) => m === ng.minutes && i === ng.increment)) [ng.minutes, ng.increment] = times[1];
    const busy = starting.kind !== "idle";
    const dis = busy ? " disabled" : "";
    const pressed = (on: boolean) => `aria-pressed="${on}"`;
    const kinds: [NewGame["kind"], string, string][] = [
      ["ai", "Computer", "cpu"],
      ["seek", "Find opponent", "users"],
      ["friend", "Friend", "user"],
    ];
    const colors: [SeekColor, string][] = [
      ["white", "White"],
      ["random", "Random"],
      ["black", "Black"],
    ];
    el.innerHTML = `
      <h2 class="pl-ng__sr">Start a game</h2>
      <div class="pl-ng__kinds" role="group" aria-label="Opponent">
        ${kinds.map(([k, label, ic]) => `<button class="pl-ng__opt" type="button" data-kind="${k}" ${pressed(ng.kind === k)}${dis}>${icon(ic)}<span>${label}</span></button>`).join("")}
      </div>
      ${
        ng.kind === "ai"
          ? `<div class="pl-ng__field">
        <div class="pl-ng__label"><span>Strength</span><span class="pl-ng__aside">Level ${ng.level} of 8</span></div>
        <div class="pl-ng__levels" role="group" aria-label="Strength">
          ${[1, 2, 3, 4, 5, 6, 7, 8].map((l) => `<button class="pl-ng__opt" type="button" data-level="${l}" aria-label="Level ${l}" ${pressed(l === ng.level)}${dis}>${l}</button>`).join("")}
        </div>
      </div>`
          : ""
      }
      ${
        ng.kind === "friend"
          ? `<label class="pl-ng__field"><span class="pl-ng__label">Friend's Lichess name</span>
        <input class="pl-input" id="pl-ng-friend" autocomplete="off" spellcheck="false" placeholder="username" value="${esc(ng.friend)}"${dis}></label>`
          : ""
      }
      <div class="pl-ng__field">
        <div class="pl-ng__label"><span>Time</span>${ng.kind === "seek" ? `<span class="pl-ng__aside" title="${esc(BOARD_API_RULE)}">Lichess allows only Rapid and slower here</span>` : ""}</div>
        <div class="pl-ng__times" role="group" aria-label="Time">
          ${times
            .map(
              ([m, i]) =>
                `<button class="pl-ng__opt pl-ng__time" type="button" data-time="${m}+${i}" ${pressed(m === ng.minutes && i === ng.increment)}${dis}><b>${m} + ${i}</b><span>${SPEED_LABEL[speedOf(m, i)]}</span></button>`,
            )
            .join("")}
        </div>
      </div>
      <div class="pl-ng__field">
        <span class="pl-ng__label">Your pieces</span>
        <div class="pl-ng__colors" role="group" aria-label="Your pieces">
          ${colors.map(([c, label]) => `<button class="pl-ng__opt" type="button" data-color="${c}" ${pressed(ng.color === c)}${dis}><span class="pl-ng__swatch pl-ng__swatch--${c}" aria-hidden="true"></span>${label}</button>`).join("")}
        </div>
        ${ng.kind !== "ai" ? `<label class="chk"><input type="checkbox" id="pl-ng-rated" ${ng.rated ? "checked" : ""}${dis}><span>Rated</span></label>` : ""}
      </div>
      <div class="pl-ng__ready" id="pl-ng-ready"></div>
      <div class="pl-ng__go-bar">
      ${
        starting.kind === "idle"
          ? `<button class="ui-btn ui-btn--primary pl-ng__go" type="button" id="pl-ng-go">${icon("play")}<span>${ng.kind === "friend" ? "Send challenge" : ng.kind === "seek" ? "Find opponent" : "Start game"}</span></button>`
          : `<button class="ui-btn pl-ng__go" type="button" id="pl-ng-stop">${icon("x")}<span>Cancel</span></button>`
      }
      ${starting.kind !== "idle" ? `<p class="pl-cam__status">${icon("loader-circle")} ${esc(starting.text)}</p>` : ""}
      ${startError ? `<p class="pl-error">${icon("circle-alert")} ${esc(startError.text)}${startError.relogin ? ` <button class="ui-btn" type="button" id="pl-ng-relogin">Log in again</button>` : ""}</p>` : ""}
      </div>
      <p class="pl-hint">Games started or accepted on <a href="${LICHESS}" target="_blank" rel="noopener">lichess.org</a> appear here too.
        You can set up the pieces after the game starts — the camera waits for the board.</p>`;

    const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s);
    /** Saves a choice and draws the panel again, keeping focus on the button pressed. */
    const choose = (b: HTMLElement, patch: Partial<NewGame>, attr: string) => {
      saveNewGame(patch);
      startError = null;
      renderNewGame();
      el.querySelector<HTMLElement>(`[${attr}="${b.getAttribute(attr)}"]`)?.focus();
    };
    el.querySelectorAll<HTMLButtonElement>("[data-kind]").forEach((b) =>
      b.addEventListener("click", () => choose(b, { kind: b.dataset.kind as NewGame["kind"] }, "data-kind")),
    );
    el.querySelectorAll<HTMLButtonElement>("[data-level]").forEach((b) =>
      b.addEventListener("click", () => choose(b, { level: Number(b.dataset.level) }, "data-level")),
    );
    el.querySelectorAll<HTMLButtonElement>("[data-time]").forEach((b) =>
      b.addEventListener("click", () => {
        const [m, i] = b.dataset.time!.split("+").map(Number);
        choose(b, { minutes: m, increment: i }, "data-time");
      }),
    );
    el.querySelectorAll<HTMLButtonElement>("[data-color]").forEach((b) =>
      b.addEventListener("click", () => choose(b, { color: b.dataset.color as SeekColor }, "data-color")),
    );
    q<HTMLInputElement>("#pl-ng-friend")?.addEventListener("input", (e) => {
      saveNewGame({ friend: (e.target as HTMLInputElement).value.trim() });
      updatePreview();
    });
    q<HTMLInputElement>("#pl-ng-rated")?.addEventListener("change", (e) => {
      saveNewGame({ rated: (e.target as HTMLInputElement).checked });
      updatePreview();
    });
    q("#pl-ng-go")?.addEventListener("click", () => void startGame());
    q("#pl-ng-stop")?.addEventListener("click", () => void stopStarting());
    q("#pl-ng-relogin")?.addEventListener("click", () => void startLogin());
    renderReady();
    updatePreview();
    repaint(el);
  }

  /** Lichess, camera and voice, each with a way to set it up: the moment you need them is just before you start. */
  function renderReady() {
    const el = $("#pl-ng-ready");
    if (!el) return;
    type Row = { state: "ok" | "warn" | "off"; title: string; text: string; action?: [LobbyTab, string] };
    const rows: Row[] = [];
    const a = ctl.account;
    rows.push(
      ctl.conn === "online"
        ? { state: "ok", title: "Lichess", text: a ? `Connected as ${a.username}` : "Connected" }
        : { state: "warn", title: "Lichess", text: ctl.conn === "error" ? "Not connected" : "Connecting…" },
    );
    const corners = loadCameraSettings().corners?.length === 4;
    rows.push(
      !cameraSupported()
        ? { state: "off", title: "Camera", text: "This browser can't use a camera" }
        : corners
          ? { state: "ok", title: "Camera", text: "Board corners set", action: ["camera", "Check camera"] }
          : { state: "off", title: "Camera", text: "Optional: reads your moves from the real board", action: ["camera", "Set up camera"] },
    );
    rows.push(
      !speechSupported()
        ? { state: "off", title: "Voice", text: "This browser can't play sound" }
        : speaker.settings.enabled
          ? { state: "ok", title: "Voice", text: "Speaks your opponent's moves", action: ["speech", "Change"] }
          : { state: "off", title: "Voice", text: "Off", action: ["speech", "Turn on"] },
    );
    const mark = { ok: "check", warn: "circle-alert", off: "circle" };
    // Redrawn on every lobby update: only when something changed, so a focused button keeps its focus.
    const key = JSON.stringify(rows);
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    el.innerHTML = `
      <span class="pl-ng__label">Ready to play</span>
      <ul class="pl-ng__checks">
        ${rows
          .map(
            (r) => `<li>
          <span class="pl-ng__mark pl-ng__mark--${r.state}" aria-hidden="true">${icon(mark[r.state])}</span>
          <span class="pl-ng__check"><b>${r.title}</b><span>${esc(r.text)}</span></span>
          ${r.action ? `<button class="ui-btn ui-btn--ghost" type="button" data-goto="${r.action[0]}">${r.action[1]}</button>` : ""}
        </li>`,
          )
          .join("")}
      </ul>`;
    el.querySelectorAll<HTMLButtonElement>("[data-goto]").forEach((b) =>
      b.addEventListener("click", () => goToLobbyTab(b.dataset.goto as LobbyTab)),
    );
    repaint(el);
  }

  /** Asks Lichess for your last games and ratings, once per visit to the lobby. */
  function loadRecent() {
    const a = ctl.account;
    if (!a || recent.asked) return;
    recent = { asked: true };
    renderRecent();
    void Promise.allSettled([api.recentGames(a.username), api.userPerfs(a.username)]).then(([g, p]) => {
      if (!recent.asked) return; // the lobby was left meanwhile
      recent = {
        asked: true,
        games: g.status === "fulfilled" ? g.value : undefined,
        perfs: p.status === "fulfilled" ? p.value : undefined,
        error: g.status === "rejected",
      };
      renderRecent();
      updatePreview();
    });
  }

  function renderRecent() {
    const el = $("#pl-ng-recent");
    if (!el) return;
    const a = ctl.account;
    if (!a) {
      el.innerHTML = "";
      return;
    }
    const chips = (["blitz", "rapid", "classical"] as const)
      .map((s) => [s, recent.perfs?.[s]] as const)
      .filter(([, p]) => p?.games)
      .map(([s, p]) => `<span class="pl-ng__chip"><span>${SPEED_LABEL[s]}</span><b>${p!.rating}${p!.prov ? "?" : ""}</b></span>`)
      .join("");
    let body: string;
    if (recent.error) {
      body = `<p class="pl-hint">Couldn't load your recent games from Lichess. <button class="ui-btn ui-btn--ghost" type="button" id="pl-ng-recent-retry">${icon("refresh-cw")}<span>Retry</span></button></p>`;
    } else if (!recent.games) {
      body = `<p class="pl-hint">${icon("loader-circle")} Loading your recent games…</p>`;
    } else if (!recent.games.length) {
      body = `<p class="pl-hint">No finished games yet. Your games will show here, ready to analyse.</p>`;
    } else {
      const ago = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
      const when = (t: number) => {
        const min = Math.round((t - Date.now()) / 60000);
        if (min > -60) return ago.format(min, "minute");
        if (min > -60 * 24) return ago.format(Math.round(min / 60), "hour");
        if (min > -60 * 24 * 30) return ago.format(Math.round(min / 1440), "day");
        return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
      };
      body = `<ul class="pl-ng__games">${recent.games
        .map((g, i) => {
          const mine: Color = g.players.white.user?.id === a.id ? "white" : "black";
          const p = g.players[other(mine)];
          const result = g.winner ? (g.winner === mine ? "won" : "lost") : "draw";
          const name = p.aiLevel ? `Lichess AI · Level ${p.aiLevel}` : (p.user?.name ?? "Anonymous");
          const moves = Math.ceil((g.moves ?? "").split(" ").filter(Boolean).length / 2);
          const clock = g.clock ? `${g.clock.initial / 60} + ${g.clock.increment}` : (SPEED_LABEL[g.speed] ?? g.speed);
          return `<li class="pl-ng__game">
            <span class="pl-ng__res pl-ng__res--${result}">${{ won: "Won", lost: "Lost", draw: "Draw" }[result]}</span>
            <a class="pl-ng__opp" href="${LICHESS}/${encodeURIComponent(g.id)}" target="_blank" rel="noopener">${esc(name)}${p.rating ? ` <span>(${p.rating})</span>` : ""}</a>
            <span>${clock}${g.rated ? " · rated" : ""}</span>
            <span>${moves} move${moves === 1 ? "" : "s"}</span>
            <span class="pl-ng__when">${when(g.lastMoveAt ?? g.createdAt)}</span>
            ${g.pgn ? `<a class="ui-btn" href="/analysis" data-analyse="${i}">${icon("search")}<span>Analyse</span></a>` : "<span></span>"}
          </li>`;
        })
        .join("")}</ul>`;
    }
    el.innerHTML = `
      <div class="pl-ng__recent-head">
        <h2 class="pl-h" id="pl-ng-recent-h">Recent games</h2>
        ${chips ? `<div class="pl-ng__chips">${chips}</div>` : ""}
      </div>
      ${body}`;
    el.querySelector("#pl-ng-recent-retry")?.addEventListener("click", () => {
      recent = { asked: false };
      loadRecent();
    });
    el.querySelectorAll<HTMLAnchorElement>("[data-analyse]").forEach((link) =>
      link.addEventListener("click", () => {
        const g = recent.games?.[Number(link.dataset.analyse)];
        if (g?.pgn) openInAnalysis(g.pgn, g.players.white.user?.id === a.id ? "white" : "black");
      }),
    );
    repaint(el);
  }

  function saveNewGame(patch: Partial<NewGame>) {
    newGame = { ...newGame, ...patch };
    localStorage.setItem(NEW_GAME_KEY, JSON.stringify(newGame));
  }

  /** Shows where starting a game has got to, in the lobby or on the table. */
  function startingChanged() {
    renderNewGame();
    if (mode() === "table") updateTable();
    else if (mode() === "game") updateGame();
  }

  async function startGame() {
    if (starting.kind !== "idle") return;
    const ng = newGame;
    if (ng.kind === "seek" && !(await showDisclaimer((d) => (closeDisclaimer = d)))) return;
    startError = null;
    const opts = { minutes: ng.minutes, increment: ng.increment, color: ng.color, rated: ng.rated };
    try {
      if (ng.kind === "ai") {
        starting = { kind: "ai", text: `Starting a game against the computer (level ${ng.level})…` };
        startingChanged();
        await api.challengeAi({ ...opts, level: ng.level });
        // The game arrives on the event stream in a moment.
      } else if (ng.kind === "friend") {
        if (!ng.friend) throw new Error("Type your friend's Lichess name.");
        starting = { kind: "friend", text: `Challenging ${ng.friend}…` };
        startingChanged();
        const r = await api.challengeUser(ng.friend, opts);
        const id = r.challenge?.id ?? r.id;
        starting = { kind: "friend", id, text: `Waiting for ${ng.friend} to accept on lichess.org…` };
        startingChanged();
        return;
      } else {
        const abort = new AbortController();
        starting = { kind: "seek", abort, text: `Looking for an opponent (${ng.minutes}+${ng.increment}, ${ng.rated ? "rated" : "casual"})…` };
        startingChanged();
        await api.seek(opts, abort.signal);
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      const status = err instanceof HttpError ? err.status : 0;
      startError = {
        text:
          status === 401 || status === 403
            ? `Lichess didn't allow it (${(err as Error).message}). Your login is from before the app could start games — log in again to allow it.`
            : `Couldn't start the game: ${(err as Error).message}`,
        relogin: status === 401 || status === 403,
      };
    }
    starting = { kind: "idle" };
    startingChanged();
  }

  async function stopStarting() {
    const s = starting;
    starting = { kind: "idle" };
    if (s.kind === "seek") s.abort.abort();
    if (s.kind === "friend" && s.id) await api.cancelChallenge(s.id).catch(() => undefined);
    startingChanged();
  }

  /**
   * Focus mode's quick starts: one click on a time starts a game, against the
   * opponent last chosen on the Play page. While one is being started, how far
   * it has got and Cancel (out of focus mode too, so a search can be stopped).
   */
  function quickHtml(): string {
    const ng = newGame;
    if (starting.kind !== "idle")
      return `<div class="pl-quick">
        <p class="pl-cam__status">${icon("loader-circle")} ${esc(starting.text)}</p>
        <button class="ui-btn" type="button" id="pl-quick-stop">${icon("x")}<span>Cancel</span></button>
      </div>`;
    if (!focusShown()) return "";
    const who =
      ng.kind === "ai"
        ? `Computer, level ${ng.level}`
        : `${ng.kind === "seek" ? "Find opponent" : `Challenge ${ng.friend || "a friend"}`}, ${ng.rated ? "rated" : "casual"}`;
    return `<div class="pl-quick">
      <span class="pl-quick__who">New game · ${esc(who)}</span>
      <div class="pl-ng__times" role="group" aria-label="Start a new game">
        ${timesFor(ng.kind)
          .map(([m, i]) => `<button class="pl-ng__opt" type="button" data-quick="${m}+${i}" aria-label="Start a ${m} + ${i} game">${m} + ${i}</button>`)
          .join("")}
      </div>
      ${startError ? `<p class="pl-error">${icon("circle-alert")} ${esc(startError.text)}${startError.relogin ? ` <button class="ui-btn" type="button" id="pl-quick-relogin">Log in again</button>` : ""}</p>` : ""}
    </div>`;
  }

  function wireQuick(el: HTMLElement) {
    el.querySelectorAll<HTMLButtonElement>("[data-quick]").forEach((b) =>
      b.addEventListener("click", () => {
        const [minutes, increment] = b.dataset.quick!.split("+").map(Number);
        saveNewGame({ minutes, increment });
        void startGame();
      }),
    );
    el.querySelector("#pl-quick-stop")?.addEventListener("click", () => void stopStarting());
    el.querySelector("#pl-quick-relogin")?.addEventListener("click", () => void startLogin());
  }

  /** To the Play page, on its New game tab. */
  function backToPlay() {
    lobbyTab = "new";
    localStorage.setItem(LOBBY_TAB_KEY, lobbyTab);
    table = false;
    if (ctl.game) ctl.dismiss();
    else render();
  }

  /** Focus mode with no game yet: the start position, both clocks and the quick starts. */
  function updateTable() {
    renderNotices();
    const ng = newGame;
    const mine: Color = ng.color === "black" ? "black" : "white";
    const opp = ng.kind === "ai" ? `Stockfish level ${ng.level}` : ng.kind === "friend" && ng.friend ? ng.friend : "Your opponent";
    for (const [sel, name, color] of [
      ["#pl-clock-opp", opp, other(mine)],
      ["#pl-clock-me", ctl.account?.username ?? "You", mine],
    ] as const) {
      // A random colour isn't known yet: no swatch.
      const swatch = ng.color === "random" ? "" : `<span class="pl-swatch pl-swatch--${color}"></span>`;
      $(sel)!.innerHTML = `<span class="pl-clock__who">${swatch}<span class="pl-clock__id"><span class="pl-clock__name">${esc(name)}</span></span></span><span class="pl-clock__time">${ng.minutes}:00</span>`;
    }
    const banner = $("#pl-banner")!;
    banner.className = "pl-banner pl-banner--over";
    banner.innerHTML = `${quickHtml()}
      <span class="pl-banner__btns"><button class="ui-btn" type="button" id="pl-new-game">${icon("chevron-left")}<span>Back to Play</span></button></span>`;
    wireQuick(banner);
    banner.querySelector("#pl-new-game")!.addEventListener("click", backToPlay);
    $("#pl-moves")!.innerHTML = `<span class="pl-mv-empty">No moves yet</span>`;
    board?.set({ fen: new Chess().fen(), turn: "white", orientation: mine, lastMove: null, inCheck: false, movable: null, premove: null });
    camReader?.sync();
    repaint(bodyEl);
  }

  /** Lichess's messages above the page, with their buttons. */
  function renderNotices() {
    const n = $("#pl-notices")!;
    n.innerHTML = noticeHtml();
    n.querySelector<HTMLButtonElement>("#pl-retry")?.addEventListener("click", () => restart());
    n.querySelector<HTMLButtonElement>("[data-relogin]")?.addEventListener("click", () => void startLogin());
  }

  function updateLobby() {
    const conn = headEl.querySelector<HTMLElement>("#pl-conn");
    if (conn) conn.innerHTML = statusLine();
    renderNotices();
    repaint($("#pl-notices")!);
    renderReady();
    loadRecent();
  }

  function renderGameShell() {
    // Board left; the panel reads top to bottom like the real table: their
    // clock, the game, your clock, your actions.
    const page = createBoardPage({ panelLabel: "Game", className: "pl-bp" });
    bodyEl.innerHTML = `<div id="pl-notices"></div>`;
    bodyEl.append(page.root);
    page.board.innerHTML = `<div class="bp__cg" id="pl-board"></div>`;
    page.head.innerHTML = `<div class="pl-clock" id="pl-clock-opp"></div>`;
    page.body.innerHTML = `
      <div class="pl-banner" id="pl-banner"></div>
      <div class="pl-moves" id="pl-moves"></div>
      <div class="pl-nav" id="pl-nav"></div>`;
    const me = document.createElement("div");
    me.className = "pl-clock pl-clock--me";
    me.id = "pl-clock-me";
    page.panel.insertBefore(me, page.foot);
    page.foot.innerHTML = `<div class="pl-actions" id="pl-actions"></div>`;
    // The camera's own column, right of the game: the feed, what it says and
    // its buttons, always in view, and never pushing the moves away. Speech
    // settings sit at its foot: the other half of playing on a real board.
    const camCol = document.createElement("section");
    camCol.className = "pl-camcol";
    camCol.setAttribute("aria-label", "Camera");
    camCol.innerHTML = `
      <div class="pl-cam pl-cam--live" id="pl-cam-live">
        <div class="pl-test__row" id="plc-controls"></div>
        <div id="plc-picture" hidden></div>
        <div class="pl-cam__panel" id="plc-panel"></div>
      </div>
      <details class="pl-more" id="pl-more">
        <summary>Speech settings</summary>
        <div class="pl-more__speech" id="pl-speech-settings"></div>
      </details>`;
    page.root.append(camCol);
    page.root.classList.add("pl-bp--cam");

    board = new PlayBoard($("#pl-board")!, (from, to) => void onBoardMove(from, to));
    applyBoardVisibility();
    mountGameCamera();
    renderSpeechSettings();
    resetMoves();
    repaint(bodyEl);
  }

  /** Nothing drawn yet of the game about to be shown. */
  function resetMoves() {
    movesShown = 0;
    movesPinned = true;
    viewPly = null;
    wasLive = false;
    positions = null;
    dropped = null;
  }

  /** Another game on the table already on screen: the camera follows it from its start. */
  function resetTable() {
    resetMoves();
    camReader?.setBoard(cameraStart());
  }

  /**
   * What the real board is taken to show: the game as it stands now — except
   * at the very start as Black, when the board is (being) set up at the
   * starting position, and White's first move is still to be copied.
   */
  function cameraStart(): string[] {
    const g = ctl.game;
    return !g || (g.sans.length === 1 && g.myColor === "black") ? [] : g.sans;
  }

  /**
   * The camera on your real board: your moves are sent from it (after a short
   * cancel window), and it checks that you copy your opponent's moves. No
   * engine here — Lichess fair play.
   */
  function mountGameCamera() {
    if (!CameraReader.supported()) {
      // No camera here: no column, and the board takes the room. Speech
      // settings go back under the moves.
      const more = $("#pl-more");
      if (more) $(".pl-bp .bp__body")?.append(more);
      $(".pl-camcol")?.remove();
      $(".pl-bp")?.classList.remove("pl-bp--cam");
      return;
    }
    const reader = new CameraReader({
      controls: $("#plc-controls")!,
      picture: $("#plc-picture")!,
      panel: $("#plc-panel")!,
      live: {
        // Asked each time: the reader stays on from one game to the next.
        myColor: () => (ctl.game?.myColor === "black" ? "b" : "w"),
        waiting: () => !ctl.game,
        moves: () => ctl.game?.sans ?? [],
        active: () => !!ctl.game && !isOver(ctl.game.status),
        send: async (san) => {
          await ctl.play(san);
        },
        // Under a minute: no cancel window, every second counts.
        hurry: () => {
          const cur = ctl.game;
          return !!cur?.clock && clockMs(cur, cur.myColor) < 60_000;
        },
      },
    });
    reader.setBoard(cameraStart());
    camReader = reader;
    disposeCam = () => reader.destroy();
  }

  /** Which piece for a promotion made on the screen: a queen, or asked — as your Lichess setting says. */
  async function promotionFor(fen: string, from: Key, to: Key): Promise<"q" | "r" | "b" | "n" | null> {
    const isPromotion = new Chess(fen).moves({ verbose: true }).some((m) => m.from === from && m.to === to && m.promotion);
    if (!isPromotion || prefs.autoQueen) return "q";
    const k = await actionMenu({
      title: "Promote to…",
      iconName: "crown",
      actions: [
        { key: "q", label: "Queen" },
        { key: "r", label: "Rook" },
        { key: "b", label: "Bishop" },
        { key: "n", label: "Knight" },
      ],
    });
    return k as "q" | "r" | "b" | "n" | null;
  }

  async function onBoardMove(from: Key, to: Key) {
    const g = ctl.game;
    const promotion = g ? await promotionFor(g.fen, from, to) : "q";
    if (!promotion) return void updateGame(); // picker dismissed: put the pawn back
    if (g) {
      try {
        const probe = new Chess(g.fen);
        probe.move({ from, to, promotion });
        // Keep the piece where it was dropped while Lichess confirms.
        dropped = { fen: probe.fen(), lastMove: [from, to], inCheck: probe.inCheck(), baseFen: g.fen };
      } catch {
        dropped = null;
      }
    }
    try {
      // Say it, so the real board can be kept in step without looking.
      void speaker.sayMove(await ctl.play({ from, to, promotion }));
    } catch (err) {
      dropped = null;
      toast((err as Error).message, true);
      updateGame(); // put the piece back
    }
  }

  function applyBoardVisibility() {
    const page = $(".pl-bp");
    if (!page) return;
    page.classList.toggle("pl-bp--noboard", boardHidden);
    page.querySelector<HTMLElement>(".bp__board")!.hidden = boardHidden;
  }

  /** Pieces as text, the opponent's colour (filled), never drawn as emoji. */
  const GLYPH: Record<string, string> = { q: "♛\uFE0E", r: "♜\uFE0E", b: "♝\uFE0E", n: "♞\uFE0E", p: "♟\uFE0E" };

  function playerHtml(g: LiveGame, color: Color): string {
    const p = color === g.myColor ? g.me : g.opponent;
    const name = p.aiLevel ? `Stockfish level ${p.aiLevel}` : p.name;
    const title = p.title ? `<span class="pl-title">${esc(p.title)}</span> ` : "";
    const rating = p.rating ? `<span class="pl-rating">${p.rating}${p.provisional ? "?" : ""}</span>` : "";
    const you = color === g.myColor ? '<span class="pl-you">you</span>' : "";
    // Material, as Lichess shows it: the pieces this side has more of, and
    // +points on the side that's ahead.
    const m = materialOf(g.fen);
    const ahead = color === "white" ? m.score : -m.score;
    const pieces = m.extra[color].map((t) => GLYPH[t]).join("");
    const mat =
      pieces || ahead > 0
        ? `<span class="pl-material" title="Material${ahead > 0 ? `: ${ahead} point${ahead === 1 ? "" : "s"} ahead` : ""}">${pieces}${ahead > 0 ? `<b>+${ahead}</b>` : ""}</span>`
        : "";
    // Name on its own line, rating and "you" under it: a long name never
    // runs into the clock.
    return `<span class="pl-clock__who"><span class="pl-swatch pl-swatch--${color}"></span><span class="pl-clock__id">
      <span class="pl-clock__name">${title}${esc(name)}</span>${rating || you || mat ? `<span class="pl-clock__meta">${rating}${you}${mat}</span>` : ""}
    </span></span>`;
  }

  function fmtClock(ms: number): string {
    if (ms < 10_000) return (Math.floor(ms / 100) / 10).toFixed(1);
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    const mm = Math.floor((s % 3600) / 60);
    const ss = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(mm).padStart(2, "0")}:${ss}` : `${mm}:${ss}`;
  }

  /** Clocks change every frame; everything else only when the game does. */
  function updateClocks() {
    const g = ctl.game;
    if (!g || mode() !== "game") return;
    for (const [sel, color] of [
      ["#pl-clock-opp", other(g.myColor)],
      ["#pl-clock-me", g.myColor],
    ] as const) {
      const el = $(sel);
      const t = el?.querySelector<HTMLElement>(".pl-clock__time");
      if (!el || !t) continue;
      if (!g.clock) {
        t.textContent = "∞";
        continue;
      }
      const ms = clockMs(g, color);
      t.textContent = fmtClock(ms);
      if (color === g.myColor) warnLowTime(g, ms);
      el.classList.toggle("pl-clock--low", ms < 30_000 && !isOver(g.status));
    }
    const claim = $("#pl-claim-in");
    if (claim && g.claimAt) {
      const s = Math.max(0, Math.ceil((g.claimAt - performance.now()) / 1000));
      if (s === 0) updateGame();
      else claim.textContent = String(s);
    }
  }

  function updateGame() {
    const g = ctl.game;
    if (!g) return;
    const conn = headEl.querySelector<HTMLElement>("#pl-conn");
    if (conn) conn.innerHTML = statusLine();
    renderNotices();

    const live = g.status === "started";
    for (const [sel, color] of [
      ["#pl-clock-opp", other(g.myColor)],
      ["#pl-clock-me", g.myColor],
    ] as const) {
      const el = $(sel)!;
      el.innerHTML = `${playerHtml(g, color)}<span class="pl-clock__time"></span>`;
      el.classList.toggle("pl-clock--active", live && g.turn === color);
    }

    // Banner: result, draw offer, or whose move it is.
    const banner = $("#pl-banner")!;
    const opp = other(g.myColor);
    if (isOver(g.status)) {
      const r = resultOf(g);
      banner.className = "pl-banner pl-banner--over";
      banner.innerHTML = `<b>${esc(r.headline)}</b>${r.detail ? ` · ${esc(r.detail)}` : ""}
        <span class="pl-banner__rating">${esc(ratingLine(g))}</span>
        ${quickHtml()}
        <span class="pl-banner__btns"><button class="ui-btn ui-btn--primary" type="button" id="pl-new-game">${icon("chevron-left")}<span>Back to Play</span></button>${
          g.sans.length > 1
            ? `<a class="ui-btn" href="/analysis" id="pl-analyse" title="Open the game on the Analysis board: accuracy and blunders">${icon("search")}<span>Analyse</span></a>`
            : ""
        }</span>`;
      wireQuick(banner);
    } else if (g.drawOffer === opp) {
      banner.className = "pl-banner pl-banner--offer";
      banner.innerHTML = `${icon("handshake")} <b>Your opponent offers a draw</b>
        <span class="pl-banner__btns">
          <button class="ui-btn ui-btn--primary" type="button" id="pl-draw-yes">Accept</button>
          <button class="ui-btn ui-btn--ghost" type="button" id="pl-draw-no">Decline</button>
        </span>`;
    } else {
      const mine = g.turn === g.myColor;
      banner.className = `pl-banner ${mine ? "pl-banner--mine" : ""}`;
      banner.innerHTML = ctl.sending
        ? "Sending your move…"
        : mine
          ? `<b>Your move</b>${g.inCheck ? " · check!" : ""}`
          : `Opponent to move${g.inCheck ? " · you gave check" : ""}`;
    }

    // A new move (yours or theirs) or the end of the game: back to the latest
    // position, whatever was being looked at.
    const grew = g.sans.length > movesShown;
    if (grew || (wasLive && !live) || (viewPly !== null && viewPly >= g.sans.length - 1)) viewPly = null;
    wasLive = live;

    // Moves, two per row, each with the time it took (moveList.ts).
    const rows = g.sans.length ? [moveRowsHtml(g.sans, g.times, viewPly ?? g.sans.length - 1)] : [];
    const movesEl = $("#pl-moves")!;
    // Follows the game unless you've scrolled up to look back (tracked as you
    // scroll: measuring here misread a list that just got shorter, like when
    // the result box appears, and hid the last move).
    if (!movesEl.dataset.wired) {
      movesEl.dataset.wired = "1";
      movesEl.addEventListener("scroll", () => {
        movesPinned = movesEl.scrollHeight - movesEl.scrollTop - movesEl.clientHeight < 8;
      });
      // A move clicked: the board shows the position after it.
      movesEl.addEventListener("click", (e) => {
        const m = (e.target as HTMLElement).closest<HTMLElement>("[data-ply]");
        if (m) goToPly(Number(m.dataset.ply));
      });
    }
    movesEl.innerHTML = rows.length ? rows.join("") : `<span class="pl-mv-empty">No moves yet</span>`;
    // The list scrolls inside itself, so this never moves the panel or the page.
    movesShown = g.sans.length;
    // Game over, or back to the latest move: show the end of the list.
    if (viewPly === null && (grew || !live)) movesPinned = true;
    if (viewPly !== null) {
      // Keep the move being looked at in view, inside the list only.
      const on = movesEl.querySelector<HTMLElement>(".pl-mv--last");
      if (on) {
        const top = on.offsetTop - movesEl.offsetTop;
        if (top < movesEl.scrollTop) movesEl.scrollTop = top;
        else if (top + on.offsetHeight > movesEl.scrollTop + movesEl.clientHeight)
          movesEl.scrollTop = top + on.offsetHeight - movesEl.clientHeight;
      }
    } else if (movesPinned) movesEl.scrollTop = movesEl.scrollHeight;
    renderNav(g);

    // Actions.
    const acts = $("#pl-actions")!;
    const btns: string[] = [];
    if (live) {
      if (ctl.canAbort) btns.push(`<button class="ui-btn ui-btn--ghost" type="button" id="pl-abort">${icon("x")}<span>Abort</span></button>`);
      else {
        btns.push(
          g.drawOffer === g.myColor
            ? `<button class="ui-btn ui-btn--ghost" type="button" disabled>${icon("handshake")}<span>Draw offered</span></button>`
            : `<button class="ui-btn ui-btn--ghost" type="button" id="pl-draw">${icon("handshake")}<span>Offer draw</span></button>`,
        );
        btns.push(`<button class="ui-btn ui-btn--ghost pl-danger" type="button" id="pl-resign">${icon("flag")}<span>Resign</span></button>`);
      }
      if (g.opponentGone && g.claimAt) {
        const s = Math.ceil((g.claimAt - performance.now()) / 1000);
        btns.push(
          s <= 0
            ? `<button class="ui-btn ui-btn--primary" type="button" id="pl-claim">Claim victory</button>`
            : `<span class="pl-gone">Opponent left · you can claim the win in <b id="pl-claim-in">${s}</b>s</span>`,
        );
      } else if (g.opponentGone) {
        btns.push(`<span class="pl-gone">Opponent left the game</span>`);
      }
    }
    // The game is over: take it with you, as a PGN.
    if (isOver(g.status) && g.sans.length) {
      btns.push(
        `<button class="ui-btn ui-btn--ghost" type="button" id="pl-pgn-copy" title="Copy the game as PGN">${icon("copy")}<span>Copy PGN</span></button>`,
        `<button class="ui-btn ui-btn--ghost" type="button" id="pl-pgn-save" title="Download the game as a .pgn file">${icon("download")}<span>Download</span></button>`,
        `<a class="ui-btn ui-btn--ghost ui-btn--icon" href="${LICHESS}/${encodeURIComponent(g.id)}" target="_blank" rel="noopener" title="Open the game on Lichess, with its analysis" aria-label="Open on Lichess">${icon("external-link")}</a>`,
      );
    }
    acts.innerHTML = btns.join("");

    const on = (sel: string, fn: () => void) =>
      bodyEl.querySelector<HTMLButtonElement>(sel)?.addEventListener("click", fn);
    on("#pl-draw-yes", () => void ctl.acceptDraw());
    on("#pl-draw-no", () => void ctl.declineDraw());
    on("#pl-draw", () => {
      void ctl.offerDraw();
      toast("Draw offered.");
    });
    on("#pl-abort", () => void ctl.abort());
    // Back to the Play page, on its New game tab: the game is over.
    on("#pl-new-game", backToPlay);
    on("#pl-claim", () => void ctl.claimVictory());
    // The link then opens /analysis: the game goes there first, seen from your side.
    on("#pl-analyse", () => openInAnalysis(gamePgn(g), g.myColor));
    on("#pl-pgn-copy", async () => {
      try {
        await navigator.clipboard.writeText(gamePgn(g));
        toast("PGN copied.");
      } catch {
        toast("Couldn't copy: the browser said no.", true);
      }
    });
    on("#pl-pgn-save", () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([gamePgn(g)], { type: "application/x-chess-pgn" }));
      a.download = `lichess-${g.id}.pgn`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    on("#pl-resign", async () => {
      const ok = await confirmDialog({
        title: "Resign this game?",
        body: `You'll lose against ${g.opponent.name}.`,
        confirm: "Resign",
        danger: true,
        iconName: "flag",
      });
      if (ok) void ctl.resign();
    });

    // Lichess has moved on from the position the piece was dropped in: its word wins.
    if (dropped && dropped.baseFen !== g.fen) dropped = null;
    const past = viewPly !== null ? positionAt(g, viewPly) : null;
    if (past) {
      board?.set({
        ...past,
        orientation: g.myColor,
        movable: null,
        premove: live ? g.myColor : null,
        browsing: true,
      });
    } else board?.set({
      fen: dropped?.fen ?? g.fen,
      turn: dropped ? other(g.myColor) : g.turn,
      orientation: g.myColor,
      lastMove: dropped?.lastMove ?? (g.lastMove as [Key, Key] | null),
      inCheck: dropped?.inCheck ?? g.inCheck,
      movable: live && g.turn === g.myColor && !ctl.sending ? g.myColor : null,
      premove: live ? g.myColor : null,
    });

    camReader?.sync();
    updateClocks();
    repaint(bodyEl);
  }

  // ── Looking back through the moves ───────────────────────────────────

  /** The position after move `ply` (-1: the start), from the game's own moves. */
  function positionAt(g: LiveGame, ply: number) {
    if (!positions || positions.gameId !== g.id) positions = { gameId: g.id, list: [] };
    const list = positions.list;
    if (!list.length) {
      const c = new Chess(g.initialFen);
      list.push({ fen: c.fen(), lastMove: null, inCheck: c.inCheck(), turn: c.turn() === "w" ? "white" : "black" });
    }
    if (list.length < g.sans.length + 1) {
      const c = new Chess(list[list.length - 1].fen);
      for (let i = list.length - 1; i < g.sans.length; i++) {
        try {
          const m = c.move(g.sans[i]);
          list.push({ fen: c.fen(), lastMove: [m.from as Key, m.to as Key], inCheck: c.inCheck(), turn: c.turn() === "w" ? "white" : "black" });
        } catch {
          break; // can't happen with Lichess's own moves; show what we have
        }
      }
    }
    return list[Math.max(0, Math.min(ply + 1, list.length - 1))];
  }

  /** Show the position after move `ply`; the last move (or past it) follows the game again. */
  function goToPly(ply: number) {
    const g = ctl.game;
    if (!g || !g.sans.length) return;
    const last = g.sans.length - 1;
    const next = Math.max(-1, Math.min(ply, last));
    const was = viewPly;
    viewPly = next >= last ? null : next;
    if (viewPly === was) return;
    if (viewPly === null) movesPinned = true;
    updateGame();
  }

  function renderNav(g: LiveGame) {
    const el = $("#pl-nav");
    if (!el) return;
    const n = g.sans.length;
    const at = viewPly ?? n - 1;
    const btn = (id: string, ic: string, label: string, keyHint: string, disabled: boolean) =>
      `<button class="ui-btn ui-btn--ghost ui-btn--icon" type="button" id="${id}" title="${label} (${keyHint})" aria-label="${label}"${disabled ? " disabled" : ""}>${icon(ic)}</button>`;
    el.innerHTML =
      btn("pl-nav-first", "chevrons-left", "First move", "Home", !n || at < 0) +
      btn("pl-nav-prev", "chevron-left", "Previous move", "←", !n || at < 0) +
      btn("pl-nav-next", "chevron-right", "Next move", "→", viewPly === null) +
      btn("pl-nav-last", "chevrons-right", "Latest move", "End", viewPly === null) +
      (viewPly !== null
        ? `<button class="ui-btn ui-btn--primary pl-nav__back" type="button" id="pl-nav-live">${
            g.status === "started" ? "Back to the game" : "Back to the end"
          }</button>`
        : "");
    const on = (sel: string, fn: () => void) => el.querySelector<HTMLButtonElement>(sel)?.addEventListener("click", fn);
    on("#pl-nav-first", () => goToPly(-1));
    on("#pl-nav-prev", () => goToPly(at - 1));
    on("#pl-nav-next", () => goToPly(at + 1));
    on("#pl-nav-last", () => goToPly(Infinity));
    on("#pl-nav-live", () => goToPly(Infinity));
  }

  /** ← → Home End, as on Lichess, when not typing somewhere. */
  const onNavKey = (e: KeyboardEvent) => {
    if (mode() === "setup") return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t?.isContentEditable) return;
    if (document.querySelector("dialog[open]")) return;
    if (e.key === "f" || e.key === "F" || (e.key === "Escape" && focusShown())) {
      e.preventDefault();
      setFocus(e.key === "Escape" ? false : !focusShown());
      return;
    }
    if (!ctl.game) return;
    const at = viewPly ?? ctl.game.sans.length - 1;
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: -1, End: Infinity }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    goToPly(to);
  };
  window.addEventListener("keydown", onNavKey);

  // ── Speech ────────────────────────────────────────────────────────────

  function speechPillHtml(): string {
    if (!speechSupported()) return "";
    const on = speaker.settings.enabled;
    // Chrome stays silent until the page has been clicked at least once.
    const act = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
    const blocked = on && act && !act.hasBeenActive;
    return `<button class="ui-btn ui-btn--ghost" type="button" id="pl-tts-toggle" aria-pressed="${on}" title="${on ? "Speaking your opponent's moves: click to mute" : "Speech is off: click to speak moves"}">${icon(on ? "volume-2" : "volume-x")}<span>${on ? "Speaking" : "Speech off"}</span></button>${
      blocked ? `<span class="pl-warn">Click the page once to allow sound</span>` : ""
    }`;
  }

  function renderSpeechSettings() {
    const el = $("#pl-speech-settings");
    if (!el) return;
    if (!speechSupported()) {
      el.innerHTML = `<p class="pl-hint">This browser can't play sound.</p>`;
      return;
    }
    const st = speaker.settings;
    // "Hear a move" only on the Speech tab before a game; not in the
    // Speech settings during one.
    const hear = SHOW_HEAR_MOVE && !!el.dataset.pane;
    el.innerHTML = `
      <h2 class="pl-h">Speech</h2>
      <label class="chk"><input type="checkbox" id="pl-tts-on" ${st.enabled ? "checked" : ""}><span>Speak opponent's moves and game events</span></label>
      <div class="pl-speech__grid">
        <label for="pl-tts-rate">Speed</label>
        <span class="pl-speech__range"><input type="range" id="pl-tts-rate" min="0.6" max="1.6" step="0.1" value="${st.rate}"><output id="pl-tts-rate-v">${st.rate.toFixed(1)}×</output></span>
        <label for="pl-tts-vol">Volume</label>
        <span class="pl-speech__range"><input type="range" id="pl-tts-vol" min="0.1" max="1" step="0.1" value="${st.volume}"><output id="pl-tts-vol-v">${Math.round(st.volume * 100)}%</output></span>
      </div>
      <div><button class="ui-btn" type="button" id="pl-tts-test">${icon("volume-2")}<span>Test voice</span></button></div>
      ${
        hear
          ? `<form class="pl-hear" id="pl-hear">
        <label for="pl-hear-san">Hear a move</label>
        <div class="pl-hear__row">
          <input class="pl-input" id="pl-hear-san" autocomplete="off" spellcheck="false" placeholder="Nxf7+, d5, O-O, e8=Q">
          <button class="ui-btn" type="submit">${icon("volume-2")}<span>Say it</span></button>
        </div>
        <p class="pl-hint" id="pl-hear-out" aria-live="polite"></p>
      </form>`
          : ""
      }`;
    const q = <T extends HTMLElement>(id: string) => el.querySelector<T>(id)!;
    q<HTMLInputElement>("#pl-tts-on").onchange = (e) => {
      speaker.save({ enabled: (e.target as HTMLInputElement).checked });
      updateSpeechPill();
    };
    // The track's filled part, up to the knob (CSS draws it from --fill).
    const fill = (el: HTMLInputElement) =>
      el.style.setProperty("--fill", `${((Number(el.value) - Number(el.min)) / (Number(el.max) - Number(el.min))) * 100}%`);
    const rate = q<HTMLInputElement>("#pl-tts-rate");
    const vol = q<HTMLInputElement>("#pl-tts-vol");
    fill(rate);
    fill(vol);
    rate.oninput = () => {
      const v = Number(rate.value);
      speaker.save({ rate: v });
      q("#pl-tts-rate-v").textContent = `${v.toFixed(1)}×`;
      fill(rate);
    };
    vol.oninput = () => {
      const v = Number(vol.value);
      speaker.save({ volume: v });
      q("#pl-tts-vol-v").textContent = `${Math.round(v * 100)}%`;
      fill(vol);
    };
    q<HTMLButtonElement>("#pl-tts-test").onclick = () =>
      void speaker.say(`${spoken("Nxf7+")}. ${spoken("exd4")}. ${spoken("O-O")}.`, { interrupt: true, force: true });
    // Type any move and hear it, as a game would say it: to check a square
    // that sounded wrong.
    const out = el.querySelector<HTMLElement>("#pl-hear-out");
    const form = el.querySelector<HTMLFormElement>("#pl-hear");
    if (form && out) form.onsubmit = async (e) => {
      e.preventDefault();
      const input = q<HTMLInputElement>("#pl-hear-san");
      // Forgiving with case: "nf3" is Nf3, "o-o" castles. A lone "b" stays a
      // pawn's file ("bxc3"); the bishop needs its capital B.
      let san = input.value.trim().replace(/\s+/g, "").replace(/^o-o(-o)?/i, (m) => m.toUpperCase());
      san = san.replace(/^[nrqk](?=[a-h1-8x])/, (m) => m.toUpperCase());
      if (!san) return;
      if (!isMoveSan(san)) {
        out.textContent = `“${san}” isn't a move in chess notation. Try e4, Nf3, exd5, O-O or e8=Q.`;
        return;
      }
      const words = spoken(san);
      out.textContent = `“${words}”`;
      await speaker.say(words, { interrupt: true, force: true });
      const r = speechOutcome();
      if (r && !r.ok) out.textContent = `“${words}”: not said, ${r.detail}.`;
    };
    repaint(el);
  }

  /** Your rating change for a finished game, once Lichess has it. */
  let ratingAfter: { id: string; rating?: number; diff?: number; failed?: boolean } | null = null;

  /** Asks Lichess for the rating change (it can take a moment after the end). */
  async function fetchRatingChange(g: LiveGame, tries = 3): Promise<void> {
    if (!g.rated) return;
    try {
      const players = await api.finishedPlayers(g.id);
      const me = players[g.myColor];
      if (me?.ratingDiff === undefined && tries > 1) {
        await new Promise((r) => setTimeout(r, 1500));
        return fetchRatingChange(g, tries - 1);
      }
      ratingAfter = { id: g.id, rating: me?.rating, diff: me?.ratingDiff };
    } catch {
      ratingAfter = { id: g.id, failed: true };
    }
    if (ctl.game?.id === g.id) render();
  }

  /** "Rating 1384 → 1392 (+8)", "Casual game: rating unchanged", or nothing yet. */
  function ratingLine(g: LiveGame): string {
    if (!g.rated) return "Casual game: your rating doesn't change.";
    if (!ratingAfter || ratingAfter.id !== g.id) return "Rating change: asking Lichess…";
    if (ratingAfter.failed || ratingAfter.diff === undefined) return "";
    const before = ratingAfter.rating ?? g.me.rating;
    const d = ratingAfter.diff;
    return before !== undefined
      ? `Rating ${before} → ${before + d} (${d >= 0 ? "+" : ""}${d})`
      : `Rating ${d >= 0 ? "+" : ""}${d}`;
  }

  /** "30 seconds" etc. on your own clock, once each — again only if increment lifts you back above it. */
  function warnLowTime(g: LiveGame, ms: number) {
    if (!g.clock || g.status !== "started") return;
    for (const [limit, text] of [
      [60_000, "One minute"],
      [30_000, "30 seconds"],
      [10_000, "10 seconds"],
    ] as const) {
      if (g.clock.initial <= limit * 2) continue; // a 1-minute game doesn't need "one minute"
      if (ms <= limit && !warned.has(limit)) {
        warned.add(limit);
        void speaker.say(text);
      } else if (ms > limit + 5_000) warned.delete(limit);
    }
  }

  function updateSpeechPill() {
    const el = headEl.querySelector<HTMLElement>("#pl-speech");
    if (!el) return;
    el.innerHTML = speechPillHtml();
    el.querySelector<HTMLButtonElement>("#pl-tts-toggle")?.addEventListener("click", () => {
      speaker.save({ enabled: !speaker.settings.enabled });
      renderSpeechSettings();
      updateSpeechPill();
    });
    repaint(el);
  }

  /** The move sound, then a spoken move — and what went wrong if it didn't. */
  function testSound() {
    playMoveSound(false);
    if (isMuted()) toast("The move sound is off. Turn on “Sound on” in the sidebar.", true);
    // Stops anything being said, then says what happened.
    void speaker.say(`Sound check. ${spoken("Nf3")}.`, { interrupt: true, force: true }).then(() => {
      const o = speechOutcome();
      if (o?.ok) toast("Speech works.");
      else toast(`Speech failed: ${o?.detail ?? "nothing was played"}.`, true);
    });
  }

  // ── Wiring ────────────────────────────────────────────────────────────

  const offs = [
    ctl.on("change", () => render()),
    prefs.onChange(() => render()),
    ctl.on("error", (msg) => toast(msg, true)),
    ctl.on("move", (m) => {
      // Click the moment a move is on the Lichess board (either side's).
      playMoveSound(m.san.includes("x"));
      if (!m.mine) {
        lastOpponentSan = m.san;
        // Queued, not interrupting: "You played …" (your own move, from the
        // camera) is still worth hearing when a quick reply comes in.
        void speaker.sayMove(m.san);
      }
    }),
    ctl.on("start", (g) => {
      warned.clear();
      // A player's name has no recording: "Game started." for them, the level for Stockfish.
      const last = g.sans.length ? g.sans[g.sans.length - 1] : null;
      lastOpponentSan = last && g.turn === g.myColor ? last : null;
      let text = `${g.opponent.aiLevel ? `Game started against Stockfish level ${g.opponent.aiLevel}` : "Game started"}. You are ${g.myColor}.`;
      if (g.turn === g.myColor) text += lastOpponentSan ? ` Your opponent played ${spoken(lastOpponentSan)}.` : " Your move.";
      void speaker.say(text, { interrupt: true });
    }),
    ctl.on("end", (g) => {
      void fetchRatingChange(g);
      const r = resultOf(g);
      void speaker.say(`Game over. ${r.headline}${r.detail ? `, ${r.detail}` : ""}.`);
    }),
    ctl.on("drawOffer", () => void speaker.say("Your opponent offers a draw.")),
  ];
  // The first click unlocks sound: drop the "click to allow sound" hint.
  const onFirstClick = () => updateSpeechPill();
  root.addEventListener("pointerdown", onFirstClick, { once: true });
  const tick = setInterval(updateClocks, 100);

  renderHead();
  render();
  if (loggingIn) {
    void finishLogin().then((r) => {
      loggingIn = false;
      if (r && !r.ok) loginError = r.error;
      if (r?.ok) toast("Logged in with Lichess.");
      restart();
    });
  } else {
    void ctl.start();
    if (tokenProvider.getToken()) void loadPrefs(api);
  }

  return () => {
    closeDisclaimer();
    if (starting.kind === "seek") starting.abort.abort();
    disposeCam?.();
    clearInterval(tick);
    window.removeEventListener("keydown", onNavKey);
    document.documentElement.classList.remove("focus-mode");
    clearTimeout(toastTimer);
    offs.forEach((off) => off());
    root.removeEventListener("pointerdown", onFirstClick);
    speaker.cancel();
    ctl.stop();
    board?.destroy();
    board = null;
    destroyPreview();
  };
}
