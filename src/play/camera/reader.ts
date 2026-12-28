// The camera reader: watches the real board and turns what it sees into moves.
// Shared by the Camera test (both sides, nothing sent) and live games (your
// moves sent to Lichess, your opponent's checked as you copy them).
//
// It owns the camera (menu, start/stop), the picture with its grid, the corner
// setup (big view, magnifier), the hand check, and every decision about a
// change on the board: a move, an adjustment, something over the board, or a
// question for the player. The host page shows the game around it.
//
// `board` is the position on the *real* board as the camera has followed it.
// In a live game it can be behind Lichess: your opponent's move arrives, and
// the camera then waits for you to copy it.

import { Chess } from "chess.js";
import { playMoveSound, playTick } from "../../sound";
import { Speaker } from "../speech/tts";
import { icon } from "../../icons";
import { repaint } from "../../games/select";
import { esc } from "../../games/ui";
import { actionMenu, promptDialog } from "../../games/dialog";
import { apply, boardToImage, type Pt } from "./homography";
import { findBoard } from "./findBoard";
import { checkMove, checkPosition, copyFits, EmptyModel, leanFit, looksSetUp, mismatchText, piecesFlipped } from "./occupancy";
import { forearm } from "./hands";
import { castlingShape, coveredSquares, diffSquares, inferAfter, inferMove, leanExplains, outOfTurn, STRONG, touched, WEAK, type Changes, type Lean } from "./infer";
import { sanToSpeech } from "../speech/sanToSpeech";
import { prefs } from "../prefs";
import { squareIndex, squareName } from "./squares";
import { BoardWatcher, cameraSupported, listCameras, type Settled } from "./watcher";

const KEY = "play.camera";
const CORNER_NAMES = ["a1", "h1", "h8", "a8"];
/** Draw the hand points on the feed: previews and local dev, not production (next.config.ts). */
const SHOW_HAND_POINTS = process.env.NEXT_PUBLIC_HAND_POINTS === "1";
const CORNER_HINTS = [
  "a1 — White's queen-side rook corner (bottom left from White's side)",
  "h1 — White's king-side rook corner",
  "h8 — Black's king-side rook corner",
  "a8 — Black's queen-side rook corner",
];
/** More clearly changed squares than this is something over the board, not a move. */
const COVERED = 8;
/** How long a move you played waits, with a Cancel button, before it's sent. */
export const SEND_DELAY_MS = 1500;

export interface CameraSettings {
  deviceId?: string;
  /** a1, h1, h8, a8 as fractions of the picture. */
  corners?: Pt[];
  /** Which side the test's preview board shows at the bottom. */
  orientation?: "white" | "black";
  /** The camera picture is tucked away (it keeps watching). */
  pictureHidden?: boolean;
  /** Test only: engine bar off. */
  engineOff?: boolean;
  /** Live: send your move as soon as it's seen, with no cancel window. */
  sendAtOnce?: boolean;
  /** Live: the camera was in use, so start it with the next game. */
  liveOn?: boolean;
}

export function loadSettings(): CameraSettings {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}
export function saveSettings(s: CameraSettings): void {
  localStorage.setItem(KEY, JSON.stringify(s));
}

/**
 * Corners saved under a name ("Setup 1", "Living room"), for a board and camera
 * you set up the same way again. Fractions of the picture, like the live set.
 */
export interface CornerSet {
  name: string;
  corners: Pt[];
}
const CORNER_SETS_KEY = "play.camera.cornerSets";

export function loadCornerSets(): CornerSet[] {
  try {
    const raw = JSON.parse(localStorage.getItem(CORNER_SETS_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((c) => c && typeof c.name === "string" && Array.isArray(c.corners) && c.corners.length === 4) : [];
  } catch {
    return [];
  }
}
function saveCornerSets(sets: CornerSet[]): void {
  try {
    localStorage.setItem(CORNER_SETS_KEY, JSON.stringify(sets));
  } catch {
    /* private mode */
  }
}

export interface Seen {
  san: string;
  sure: boolean;
  /** When the camera read it (performance.now()); unset for moves it was given. */
  at?: number;
}

export interface LiveLink {
  /** Your colour (it can change from one game to the next). */
  myColor: () => "w" | "b";
  /** No game yet: the table is waiting for one to start. */
  waiting?: () => boolean;
  /** The game's moves so far, as Lichess has them (SAN). */
  moves: () => string[];
  /** The game is still going (otherwise nothing is read). */
  active: () => boolean;
  /** Sends your move; rejects with a message if Lichess refuses it. */
  send: (san: string) => Promise<void>;
  /** Your clock is low: send at once, with no cancel window. */
  hurry?: () => boolean;
}

export interface ReaderOptions {
  /** Where the camera menu and Start button go. */
  controls: HTMLElement;
  /** Where the camera picture goes (it fills the screen while corners are set). */
  picture: HTMLElement;
  /** Where the status, questions and buttons go. */
  panel: HTMLElement;
  /** Live game: send your moves, check your opponent's. Without it: the test (both sides, nothing sent). */
  live?: LiveLink;
  /** The followed board changed (a move taken or taken back). */
  onBoard?: () => void;
  /** The camera picture was shown or hidden (the host may re-lay itself out). */
  onLayout?: () => void;
  /** Test only: extra buttons for the panel's button row (HTML), and their clicks. */
  extraButtons?: () => string;
  onExtra?: (id: string) => void;
}

type Phase =
  /** Camera off. */
  | "off"
  /** Clicking the four corners. */
  | "corners"
  /** Corners set: set up the pieces, then start (the test; a live game starts by itself). */
  | "ready"
  | "watching";

export class CameraReader {
  /** The real board as followed by the camera. */
  board = new Chess();
  /** The moves seen, in play order (matches board.history()). */
  log: Seen[] = [];
  /** The last move seen, to highlight. */
  lastMove: string[] = [];
  settings = loadSettings();

  private phase: Phase = "off";
  private clicks: Pt[] = [];
  private unclear = "";
  private turnNote = "";
  private lostNote = "";
  /** What Find corners found (or didn't), shown over the big view. */
  private findNote = "";
  private adjustedNote = "";
  /** Live: a calm reminder of the opponent's move to copy (not an error). */
  private copyNote = "";
  /** Live: the first look waits until the pieces are set up. */
  private setupNote = "";
  /** The last problem said out loud, so it's said once. */
  private spokenKey = "";
  private empties = new EmptyModel();
  private canConfirmBoard = false;
  /** "Did you play …?" — `first`: moves to copy before it (your opponent's, copied in the same go). */
  private ask: { san: string; why: string; first?: string[] } | null = null;
  private choose: string[] | null = null;
  /** Moves copied in the same go as the move being chosen. */
  private chooseFirst: string[] = [];
  private autoQueened: string[] | null = null;
  private covered = false;
  /** Live: your move, seen and about to be sent (the cancel window). */
  private sending: { san: string; at: number; timer: ReturnType<typeof setTimeout> } | null = null;
  private statusKey = "";
  /** Live: your move, sent, until Lichess has it. */
  private inFlight: string | null = null;
  /**
   * A move taken back here but still on the real board (cancelled, or refused
   * by Lichess): the position it was played from, and the move. When the
   * squares change back, that's the piece being put back, not the move again.
   */
  private retract: { before: string; san: string } | null = null;
  private big = false;
  /** Watching full screen: the picture fills the screen, the panel rides on top. */
  private full = false;
  /** The panel as last rendered, for the full-screen bar. */
  private panelHtml = "";
  private pointer: Pt | null = null;
  /** The big view's bar height so far: the picture under it doesn't jump. */
  private barH = 0;
  /** Dragging a corner of the grid on the big view: which (a1, h1, h8, a8), and the four as they move. */
  private drag: { i: number; corners: Pt[] } | null = null;
  private disposed = false;

  private watcher: BoardWatcher;
  private speaker = new Speaker();
  private video: HTMLVideoElement;
  private overlay: HTMLCanvasElement;
  private shell: HTMLElement;
  private stage: HTMLElement;
  /** The video and its grid, moved and scaled as one when zoomed. */
  private frame: HTMLElement;
  /**
   * Zoomed (Play's focus mode): the picture fills its box, cropped around the
   * board's corners, so the real board shows big. The grid zooms with it.
   */
  private zoomed = false;
  /** How much the zoom enlarges the picture (1: not zoomed). */
  private zoomScale = 1;
  private bighead: HTMLElement;
  private deviceWrap: HTMLElement;
  private toggle: HTMLButtonElement;
  private countdown: ReturnType<typeof setInterval> | undefined;
  /** The picture changed size (layout, window): the grid is redrawn to match it. */
  private resized = new ResizeObserver(() => this.draw());

  constructor(private o: ReaderOptions) {
    o.controls.innerHTML = `
      <span class="pl-cam__device"></span>
      <button class="ui-btn ui-btn--primary" type="button">${icon("camera")}<span>Start camera</span></button>
      ${o.live ? `<span class="pl-sendmode" role="group" aria-label="When your moves are sent"></span>` : ""}`;
    o.picture.innerHTML = `
      <div class="pl-cam__shell">
        <div class="pl-cam__bighead"></div>
        <div class="pl-cam__stage">
          <div class="pl-cam__frame">
            <video class="pl-cam__video"></video>
            <canvas class="pl-cam__overlay"></canvas>
          </div>
          <button class="pl-cam__fullbtn" title="Full screen" aria-label="Full screen">${icon("maximize")}</button>
        </div>
      </div>`;
    this.deviceWrap = o.controls.querySelector(".pl-cam__device")!;
    this.toggle = o.controls.querySelector("button")!;
    // Instant or 1.5 s: one click, in view whenever the camera is on.
    o.controls.querySelector(".pl-sendmode")?.addEventListener("click", (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-send]");
      if (b) this.setSendAtOnce(b.dataset.send === "now");
    });
    this.video = o.picture.querySelector("video")!;
    this.overlay = o.picture.querySelector("canvas")!;
    this.shell = o.picture.querySelector(".pl-cam__shell")!;
    this.stage = o.picture.querySelector(".pl-cam__stage")!;
    this.frame = o.picture.querySelector(".pl-cam__frame")!;
    this.bighead = o.picture.querySelector(".pl-cam__bighead")!;
    this.resized.observe(this.video);
    this.resized.observe(this.stage);
    // Shown on hover over the picture (see the CSS), not in the button row.
    o.picture.querySelector<HTMLButtonElement>(".pl-cam__fullbtn")!.addEventListener("click", () => this.enterFull());

    this.watcher = new BoardWatcher(this.video, {
      onState: () => this.renderAll(),
      onSettled: (s) => this.onSettled(s),
      onTick: () => this.onTick(),
      onTurned: (corners) => this.cornersMoved(corners, "The picture turned (the phone changed orientation) — the grid followed it."),
      onShifted: (corners) => this.cornersMoved(corners, "The camera moved a little — the grid followed it."),
      onLost: () => {
        // Keep the game: once the corners are set again, reading carries on from it.
        this.phase = "corners";
        this.big = true;
        this.clicks = [];
        this.unclear = "";
        this.turnNote = "";
        this.lostNote = "The picture turned and the board couldn't be found again. Hold the phone still and click the corners again.";
        this.renderPanel();
      },
    });

    this.toggle.addEventListener("click", () => {
      if (this.watcher.state === "on" || this.watcher.state === "starting") {
        this.watcher.stop();
        if (o.live) this.saveSettings({ liveOn: false });
      } else void this.startCamera();
    });
    navigator.mediaDevices?.addEventListener?.("devicechange", this.onDeviceChange);
    this.wireOverlay();
    document.addEventListener("keydown", this.onKey);
    document.addEventListener("fullscreenchange", this.onFullscreenChange);

    void this.fillDevices();
    this.renderAll();
    // A live game picks up where the camera was left on.
    if (o.live && this.settings.liveOn && this.corners) void this.startCamera();
  }

  static supported = cameraSupported;

  /** a1, h1, h8, a8 in the picture. */
  get corners(): Pt[] | null {
    return this.settings.corners ?? null;
  }

  private saveCorners(c: Pt[]): void {
    this.saveSettings({ corners: c });
  }

  /** A move in words, as the speech settings say it. */
  private words(san: string): string {
    return sanToSpeech(san);
  }

  /**
   * Live: say a problem out loud, once — your eyes are on the real board, not
   * the screen. Said again only after things were fine in between.
   */
  private alert(text: string): void {
    if (!this.o.live || this.spokenKey === text) return;
    this.spokenKey = text;
    void this.speaker.say(text);
  }



  /** Hidden by default in a game (the board is what matters there); shown in the camera test, which is for checking the feed. */
  get pictureHidden(): boolean {
    return this.settings.pictureHidden ?? !!this.o.live;
  }

  /** On while the camera is running. */
  get cameraOn(): boolean {
    return this.watcher.state === "on";
  }

  saveSettings(patch: Partial<CameraSettings>): void {
    this.settings = { ...this.settings, ...patch };
    saveSettings(this.settings);
  }

  // ── The followed game ────────────────────────────────────────────────

  /** Start following from these moves (a new game, or joining one in progress). */
  setBoard(sans: string[]): void {
    this.cancelSend();
    this.board = new Chess();
    this.log = [];
    for (const s of sans) {
      this.board.move(s);
      this.log.push({ san: s, sure: true });
    }
    const last = this.board.history({ verbose: true }).at(-1);
    this.lastMove = last ? [last.from, last.to] : [];
    this.clearQuestions();
    this.retract = null;
    this.unclear = "";
    this.adjustedNote = "";
    this.copyNote = "";
    this.spokenKey = "";
    this.empties.clear();
    // The real board should show this position: look at it afresh.
    this.watcher.setCorners(this.corners);
    this.o.onBoard?.();
    this.renderPanel();
  }

  /** Take the last move back (the test's Undo). */
  undo(): void {
    this.cancelSend();
    this.board.undo();
    this.log.pop();
    this.lastMove = [];
    this.clearQuestions();
    this.unclear = "";
    // The board should be back as it was: compare against it from the next still look.
    this.watcher.setCorners(this.corners);
    this.o.onBoard?.();
    this.renderPanel();
  }

  /** Test: start or stop reading moves. */
  setWatching(on: boolean): void {
    if (on) {
      this.phase = "watching";
      this.watcher.setCorners(this.corners); // fresh reference from the next still picture
      this.empties.clear();
      this.adjustedNote = "";
    } else this.phase = "ready";
    this.unclear = "";
    this.renderPanel();
  }

  get watching(): boolean {
    return this.phase === "watching";
  }

  /** Live: Lichess has moved on (a move arrived) — show what to copy. */
  sync(): void {
    if (this.o.live && !this.o.live.active()) this.cancelSend();
    this.renderPanel();
  }

  /** Live: moves Lichess has that the real board doesn't yet (to be copied), or null if they disagree. */
  private pending(): string[] | null {
    if (!this.o.live) return [];
    const target = this.o.live.moves();
    const mine = this.board.history();
    if (this.inFlight && target.length >= mine.length) this.inFlight = null; // Lichess has it now
    if (mine.length > target.length) {
      // Only our own move on its way to Lichess may be ahead.
      return (this.sending || this.inFlight) && mine.length === target.length + 1 && mine.slice(0, -1).every((m, i) => m === target[i]) ? [] : null;
    }
    return mine.every((m, i) => m === target[i]) ? target.slice(mine.length) : null;
  }

  destroy(): void {
    this.disposed = true;
    this.resized.disconnect();
    this.cancelSend();
    navigator.mediaDevices?.removeEventListener?.("devicechange", this.onDeviceChange);
    document.removeEventListener("keydown", this.onKey);
    document.removeEventListener("fullscreenchange", this.onFullscreenChange);
    if (this.full && document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    this.watcher.close();
    this.speaker.cancel();
  }

  // ── Decisions ────────────────────────────────────────────────────────

  private clearQuestions(): void {
    this.ask = null;
    this.choose = null;
    this.chooseFirst = [];
    this.autoQueened = null;
    this.canConfirmBoard = false;
    this.covered = false;
  }

  /** The board matches the followed game as it looks now: compare against this from now on. */
  private accept(samples: Float32Array): void {
    this.watcher.setReference();
    // A square a tall piece shows over isn't learned as empty: its look now is part piece.
    const covered = coveredSquares(this.watcher.lean, this.board);
    this.empties.learn(samples, (sq) => !!this.board.get(squareName(sq) as never), (sq) => covered(squareName(sq)));
    this.unclear = "";
    this.copyNote = "";
    this.setupNote = "";
    this.spokenKey = "";
    this.canConfirmBoard = false;
    this.ask = null;
    this.choose = null;
    this.chooseFirst = [];
  }

  /**
   * Live, first look: are the pieces set up as the game stands? Until they
   * are, nothing is taken as the position — set the board up after the game
   * has started, and reading begins once it's ready.
   */
  private setUp(samples: Float32Array): boolean {
    const r = looksSetUp(samples, (sq) => !!this.board.get(squareName(sq) as never));
    if (r.ok) return true;
    const n = this.board.history().length;
    this.setupNote =
      `Set up the pieces${n ? " as the game stands" : ""}. Reading starts when the board looks ready` +
      ` (${r.total - r.missing} of ${r.total} pieces seen). Already done? Press “Start reading”.`;
    return false;
  }

  /** A move is on the real board: follow it (and, live, send it if it's yours). */
  private take(san: string, sure: boolean, samples: Float32Array, opts: { autoQueen?: string[]; first?: string[] } = {}): void {
    const live = this.o.live;
    // Your opponent's move, copied in the same go as yours.
    for (const f of opts.first ?? []) {
      this.board.move(f);
      this.log.push({ san: f, sure: true, at: performance.now() });
    }
    const pend = this.pending() ?? [];
    const copying = !!live && pend.length > 0; // the opponent's (or a mouse) move, copied onto the board
    // A copy checked on the real board: a soft tick, so you know without looking.
    if (copying || (opts.first?.length ?? 0) > 0) playTick();
    const m = this.board.move(san);
    this.lastMove = [m.from, m.to];
    // The test clicks as the camera reads a move. In a game the page clicks
    // instead, the moment a move reaches the Lichess board — no waiting for the camera.
    if (!live) playMoveSound(m.isCapture() || m.isEnPassant());
    this.log.push({ san, sure, at: performance.now() });
    this.adjustedNote = "";
    this.autoQueened = opts.autoQueen ?? null;
    this.retract = null;
    this.accept(samples);
    if (live && !copying) this.startSend(san);
    else if (!live) void this.speaker.sayMove(san);
    this.o.onBoard?.();
  }

  private onSettled(s: Settled): void {
    if (this.phase !== "watching") return;
    if (this.o.live && !this.o.live.active()) return;
    this.covered = false;
    if (!this.watcher.hasReference) {
      // White's pieces where the game has Black's? The board is the other way
      // round from the corners (you sit on the other side, or turned it): turn
      // the corners to match, and look again.
      const colourAt = (sq: number) => this.board.get(squareName(sq) as never)?.color ?? null;
      if (piecesFlipped(s.samples, colourAt) && this.corners) {
        const c = this.corners;
        this.saveCorners([c[2], c[3], c[0], c[1]]);
        this.watcher.setCorners(this.corners);
        this.empties.clear();
        this.turnNote = "The board is the other way round from the corners — the grid was turned to match.";
        return this.renderPanel();
      }
      if (this.o.live && !this.setUp(s.samples)) return this.renderPanel();
      const wasWaiting = !!this.setupNote;
      this.accept(s.samples);
      if (wasWaiting) this.adjustedNote = "The board is set up — reading your moves.";
      return this.renderPanel();
    }
    if (!s.changed.length) {
      // Still the same position (a hand came and went, or the board was put
      // back): keep up with slow light changes, and drop any message.
      const had = this.unclear || this.ask || this.choose;
      this.accept(s.samples);
      if (had) this.renderPanel();
      return;
    }
    // Every square's change, graded against the bar: weak changes count as evidence too.
    const changes: Changes = {};
    s.diffs.forEach((d, i) => {
      const ratio = d / (s.threshold || 1);
      if (ratio >= WEAK) changes[squareName(i)] = ratio;
    });
    const lean = this.watcher.lean;
    const fen = this.board.fen();
    const r = inferMove(fen, changes, lean);
    this.ask = null;
    this.choose = null;
    this.chooseFirst = [];
    this.copyNote = "";
    if (!this.sending) this.autoQueened = null;

    if (this.retract) {
      // A move taken back here, still on the real board: is this it going back?
      const r0 = this.retract;
      if (this.matchesExpected(r0.san, changes, r0.before)) {
        this.retract = null;
        this.accept(s.samples);
        this.adjustedNote = "Piece put back — play your move.";
        return this.renderPanel();
      }
    }

    const pend = this.pending();
    if (pend === null) {
      this.unclear = "The camera's board and the game have gone different ways. Set the real board to the game's position and press “Use the game's position”.";
      return this.renderPanel();
    }
    const live = this.o.live;

    // The last move taken back on the real board (a copied move undone to
    // check it, say): the squares changed exactly as that move, in reverse,
    // and no move of the side to play explains them. Take it back here too,
    // so it's a move to copy again, not "Black's move out of turn".
    const last = this.board.history({ verbose: true }).at(-1);
    if (live && !this.sending && !this.inFlight && last && r.kind !== "move" && this.matchesExpected(last.san, changes, last.before)) {
      this.board.undo();
      this.log.pop();
      const prev = this.board.history({ verbose: true }).at(-1);
      this.lastMove = prev ? [prev.from, prev.to] : [];
      this.accept(s.samples);
      this.unclear = "";
      const lichessHasIt = live.moves().length > this.board.history().length;
      this.copyNote = lichessHasIt
        ? `${last.san} was taken back on your board, but it's in the game. Play ${last.san} again.`
        : "";
      this.o.onBoard?.();
      return this.renderPanel();
    }

    const expected = pend[0];

    if (live && this.sending) {
      // Your move is waiting to go. Put back by hand? Then don't send it.
      const before = this.board.history({ verbose: true }).at(-1)?.before;
      if (before && this.matchesExpected(this.sending.san, changes, before)) {
        this.cancelSend();
        this.accept(s.samples);
        this.adjustedNote = "You put it back — not sent. Play your move.";
        void this.speaker.say("Not sent.", { interrupt: true });
      }
      return this.renderPanel();
    }

    if (live && expected) {
      // A move Lichess already has (your opponent's, or one you made with the mouse): copy it.
      const fits =
        (r.kind === "move" && r.san === expected) ||
        (r.kind === "ambiguous" && r.options.includes(expected)) ||
        this.matchesExpected(expected, changes);
      if (fits) this.take(expected, true, s.samples);
      else if (this.copyAndMove(pend, changes, s, lean)) {
        // Copied it and played your own straight after: both read in one go.
      } else if (copyFits(this.empties, s.samples, fen, expected, changes, lean)) {
        // Copied, with a neighbour bumped or a piece leaning into view on the way.
        this.take(expected, true, s.samples);
      } else if (r.kind === "move" || r.kind === "ambiguous") {
        const seen = r.kind === "move" ? r.san : r.options[0];
        this.unclear = `Your board shows ${seen}, but the move to copy is ${expected}. Put it right.`;
        this.alert(`Check your board. The move to copy is ${this.words(expected)}.`);
      } else this.notAMove(changes, s, lean, expected);
      return this.renderPanel();
    }

    if (live && this.board.turn() !== live.myColor()) {
      // In step with Lichess and it's the opponent's turn: nothing of yours to read.
      if (r.kind === "move") {
        this.unclear = `Waiting for your opponent's move on Lichess — your board shows ${r.san}. Put it back.`;
        this.alert("Not your turn yet. Put it back.");
      }
      else this.notAMove(changes, s, lean);
      return this.renderPanel();
    }

    if (r.kind === "move") {
      // Check the result too: the squares the move empties must not still show a piece.
      const after = new Chess(fen);
      const m = after.move(r.san);
      const check = checkMove(this.empties, s.samples, touched(m), (sq) => !!after.get(sq as never), changes, coveredSquares(lean, after));
      if (r.sure && check.kind === "fits") this.take(r.san, true, s.samples);
      else {
        this.unclear = "";
        this.ask = {
          san: r.san,
          why: check.kind === "contradicts" ? `the squares changed like ${r.san}, but ${check.why}` : "part of it was hard to see",
        };
        this.alert(`Did you play ${this.words(r.san)}? Answer on the screen.`);
      }
    } else if (r.kind === "ambiguous") {
      // Queen first for a promotion: it's nearly always the one.
      const rank = (san: string) => "QRBN".indexOf(san.match(/=([QRBN])/)?.[1] ?? "Q");
      const options = [...r.options].sort((a, b) => rank(a) - rank(b));
      // Only the promotion piece is in doubt (one pawn move, four pieces): queen it, unless asked not to.
      const onePawnMove = new Set(options.map((x) => x.replace(/=[QRBN]/, ""))).size === 1;
      if (onePawnMove && options[0].includes("=Q") && prefs.autoQueen) {
        this.take(options[0], true, s.samples, { autoQueen: options.slice(1) });
      } else {
        this.choose = options;
        this.unclear = "";
        this.alert(onePawnMove ? "Which piece? Choose on the screen." : "Which move? Choose on the screen.");
      }
    } else {
      // One move explains it, once a square beside it is put down to a piece
      // knocked (and put back) or leaning: taken when nothing is in doubt —
      // a pawn knocked over is too common to ask about — else asked.
      const near = leanFit(this.empties, s.samples, fen, changes, lean);
      if (near?.sure) {
        this.take(near.san, true, s.samples);
        this.adjustedNote = `${near.leaning.join(" and ")} looked different — taken as a piece knocked or straightened.`;
      } else if (near) {
        this.unclear = "";
        this.ask = {
          san: near.san,
          why: `the squares changed like ${near.san}, and ${near.leaning.join(" and ")} too (a piece leaning into view, or bumped)`,
        };
        this.alert(`Did you play ${this.words(near.san)}? Answer on the screen.`);
      } else this.notAMove(changes, s, lean);
    }
    this.renderPanel();
  }

  /**
   * Live: the change is the move(s) to copy *and* one of yours after them —
   * you copied your opponent's move and played yours before the board was
   * still in between. Reads both; your move goes the usual way (sent, asked
   * about if unclear). False if that doesn't explain the change either.
   */
  private copyAndMove(pend: string[], changes: Changes, s: Settled, lean: Lean): boolean {
    const live = this.o.live!;
    const fen = this.board.fen();
    const mid = new Chess(fen);
    for (const m of pend) mid.move(m);
    if (mid.turn() !== live.myColor()) return false;
    const r = inferAfter(fen, pend, changes, lean);
    if (r.kind === "none") return false;
    if (r.kind === "ambiguous") {
      const rank = (san: string) => "QRBN".indexOf(san.match(/=([QRBN])/)?.[1] ?? "Q");
      const options = [...r.options].sort((a, b) => rank(a) - rank(b));
      const onePawnMove = new Set(options.map((x) => x.replace(/=[QRBN]/, ""))).size === 1;
      if (onePawnMove && options[0].includes("=Q") && prefs.autoQueen) {
        this.take(options[0], true, s.samples, { autoQueen: options.slice(1), first: pend });
      } else {
        this.choose = options;
        this.chooseFirst = pend;
        this.unclear = "";
        this.alert(onePawnMove ? "Which piece? Choose on the screen." : "Which move? Choose on the screen.");
      }
      return true;
    }
    // Check the result, as for a single move: emptied squares must look empty.
    const after = new Chess(mid.fen());
    after.move(r.san);
    const check = checkMove(this.empties, s.samples, diffSquares(new Chess(fen), after), (sq) => !!after.get(sq as never), changes, coveredSquares(lean, after));
    if (r.sure && check.kind === "fits") this.take(r.san, true, s.samples, { first: pend });
    else {
      this.ask = {
        san: r.san,
        first: pend,
        why: check.kind === "contradicts" ? `the squares changed like ${pend.join(", ")} then ${r.san}, but ${check.why}` : "part of it was hard to see",
      };
      this.unclear = "";
      this.alert(`Did you play ${this.words(r.san)}? Answer on the screen.`);
    }
    return true;
  }

  /** The expected move's squares all changed, and nothing else clearly did. */
  private matchesExpected(san: string, changes: Changes, fen = this.board.fen()): boolean {
    const before = new Chess(fen);
    const after = new Chess(fen);
    const m = after.move(san);
    const t = touched(m);
    if (!t.every((sq) => changes[sq] !== undefined) || !t.some((sq) => changes[sq] >= STRONG)) return false;
    return Object.entries(changes).every(([sq, v]) => v < STRONG || t.includes(sq) || leanExplains(this.watcher.lean, before, after, t, sq));
  }

  /** A change that isn't a move (for whoever is to move): adjustment, something over the board, or a mismatch. */
  private notAMove(changes: Changes, s: Settled, lean: Lean, expected?: string): void {
    if (Object.values(changes).filter((v) => v >= STRONG).length > COVERED) {
      // Far more changed than any move: an arm, a sleeve or a head over the
      // board that the hand check missed. Wait for it to go; it isn't an error.
      this.unclear = "";
      this.covered = true;
      this.canConfirmBoard = true; // the way out if nothing is there (a big change in the light, say)
      return;
    }
    // Pieces only straightened, or knocked over and put back? Then every
    // changed square is still occupied or empty as the game says.
    const occupied = (sq: string) => !!this.board.get(sq as never);
    const pos = checkPosition(this.empties, s.samples, Object.keys(changes), occupied, coveredSquares(lean, this.board));
    if (pos.kind === "same") {
      this.accept(s.samples);
      this.adjustedNote = `Pieces adjusted (${Object.keys(changes).slice(0, 4).join(", ")}) — no move, carrying on.`;
      return;
    }
    if (expected) {
      // Part way through copying (a piece lifted, a capture taken off first):
      // nothing wrong, just not finished. A quiet reminder, no alarm.
      this.unclear = "";
      this.copyNote = `Copy ${expected} onto your board.`;
      this.canConfirmBoard = false;
      return;
    }
    const fen = this.board.fen();
    const other = outOfTurn(fen, changes, lean);
    const mover = this.board.turn() === "w" ? "White" : "Black";
    const last = this.board.history().at(-1);
    this.unclear = other
        ? `That looks like ${mover === "White" ? "Black" : "White"}'s ${other}, but it's ${mover}'s move` +
          (last ? ` (the last move seen was ${last}).` : ".") +
          ` Play ${mover}'s move first, or if the camera missed one, undo on the board and press “Refresh”.`
        : castlingShape(changes)
          ? `That looks like ${castlingShape(changes)} castling, but castling isn't allowed here` +
            ` (the king has moved, it's in check, it would pass through or land on an attacked square, or it isn't that side's move).` +
            ` Put the king and rook back and play another move.`
          : `The board doesn't match the game: ${mismatchText(pos)} Put it right and the camera carries on by itself.`;
    this.alert(other ? "Check your board. That move is out of turn." : "Check your board. The camera can't read it.");
    // Only when no move explains it: then "the board is right" is a safe thing to say.
    this.canConfirmBoard = !other && !castlingShape(changes);
  }

  // ── Sending (live) ───────────────────────────────────────────────────

  /** Send at once: chosen, or your clock is low (no time for a cancel window). */
  private get atOnce(): boolean {
    return !!this.settings.sendAtOnce || !!this.o.live?.hurry?.();
  }

  private startSend(san: string): void {
    if (this.atOnce) return void this.send(san, true);
    this.cancelSend();
    void this.speaker.say(`You played ${this.words(san)}`, { interrupt: true });
    this.sending = { san, at: performance.now(), timer: setTimeout(() => void this.send(san), SEND_DELAY_MS) };
    this.countdown = setInterval(() => this.renderCountdown(), 100);
  }

  private async send(san: string, say = false): Promise<void> {
    const live = this.o.live!;
    this.clearSendTimers();
    this.sending = null;
    this.autoQueened = null;
    if (say) void this.speaker.say(`You played ${this.words(san)}`, { interrupt: true });
    this.inFlight = san;
    this.renderPanel();
    try {
      // Stays "in flight" until the game stream brings it back (see pending()).
      await live.send(san);
    } catch (err) {
      this.inFlight = null;
      // Lichess refused it: the real board is ahead of the game. Take it back here.
      const last = this.board.history({ verbose: true }).at(-1);
      if (last?.san === san) {
        this.retract = { before: last.before, san };
        this.board.undo();
        this.log.pop();
        this.lastMove = [];
      }
      this.unclear = `${(err as Error).message} Put the piece back and play again.`;
      void this.speaker.say(`Not sent. Put ${this.words(san)} back.`, { interrupt: true });
      this.o.onBoard?.();
      this.renderPanel();
    }
  }

  private clearSendTimers(): void {
    if (this.sending) clearTimeout(this.sending.timer);
    clearInterval(this.countdown);
    this.countdown = undefined;
  }

  /** Stops a move waiting to be sent, and takes it back off the followed board. */
  private cancelSend(): void {
    if (!this.sending) return;
    const { san } = this.sending;
    this.clearSendTimers();
    this.sending = null;
    this.autoQueened = null;
    const last = this.board.history({ verbose: true }).at(-1);
    if (last?.san === san) {
      this.retract = { before: last.before, san };
      this.board.undo();
      this.log.pop();
      this.lastMove = [];
      this.o.onBoard?.();
    }
  }

  /** Swap a waiting (or, in the test, just played) auto-queen for another piece. */
  private repromote(san: string): void {
    const cur = this.watcher.currentSamples;
    if (!cur) return;
    if (this.sending) {
      this.cancelSend();
    } else if (!this.o.live) {
      this.board.undo();
      this.log.pop();
    } else return; // already sent
    this.take(san, true, cur);
  }

  private renderCountdown(): void {
    if (!this.sending) return;
    const left = Math.max(0, SEND_DELAY_MS - (performance.now() - this.sending.at));
    for (const el of this.everywhere("[data-countdown]")) el.textContent = (left / 1000).toFixed(1);
  }

  // ── Camera ───────────────────────────────────────────────────────────

  private onDeviceChange = () => void this.fillDevices();

  /**
   * The camera menu. Built afresh each time: the styled menu copies its
   * options once, and camera names only appear after access is allowed (and
   * an iPhone can turn up later).
   */
  private async fillDevices(): Promise<void> {
    const cameras = await listCameras().catch(() => [] as MediaDeviceInfo[]);
    if (this.disposed) return;
    const current = this.watcher.deviceId ?? this.settings.deviceId;
    this.deviceWrap.innerHTML = `<select class="pl-input">
      <option value="">Default camera</option>
      ${cameras
        .filter((c) => c.deviceId)
        .map((c, i) => `<option value="${esc(c.deviceId)}" ${c.deviceId === current ? "selected" : ""}>${esc(c.label || `Camera ${i + 1}`)}</option>`)
        .join("")}
    </select>`;
    const sel = this.deviceWrap.querySelector("select")!;
    sel.addEventListener("change", () => {
      this.saveSettings({ deviceId: sel.value || undefined });
      if (this.watcher.state === "on" || this.watcher.state === "error") void this.startCamera();
    });
    repaint(this.deviceWrap);
  }

  private async startCamera(): Promise<void> {
    await this.watcher.start(this.settings.deviceId);
    void this.fillDevices(); // names only show once access is allowed
    if (this.watcher.state !== "on") return;
    this.saveSettings({ deviceId: this.watcher.deviceId, ...(this.o.live ? { liveOn: true } : {}) });
    this.watcher.setCorners(this.corners);
  }

  private cornersMoved(corners: Pt[], note: string): void {
    this.saveCorners(corners);
    this.turnNote = note;
    this.empties.clear(); // learned looks were for the old grid
    this.renderPanel();
  }

  private onTick(): void {
    this.draw();
    // Keep the status line in step with hands and movement.
    const key = `${this.watcher.moving}|${this.watcher.handOver}|${this.watcher.spotter.state}`;
    if (key !== this.statusKey) {
      this.statusKey = key;
      for (const el of this.everywhere("[data-live]")) {
        el.innerHTML = this.liveHtml();
        repaint(el);
      }
    }
  }

  // ── Picture ──────────────────────────────────────────────────────────

  private renderPicture(): void {
    // Tucked away rather than removed: the video must keep playing for the watcher.
    const isBig = this.big || this.phase === "corners" || this.full;
    const tucked = this.pictureHidden && !isBig;
    this.o.picture.hidden = this.watcher.state !== "on";
    this.shell.classList.toggle("pl-cam__shell--big", isBig);
    this.shell.classList.toggle("pl-cam__shell--tucked", tucked);
    // Back in view: make sure it's playing (a browser may pause a video it was hiding).
    if (!tucked && this.video.srcObject && this.video.paused) void this.video.play().catch(() => {});
    if (this.video.videoWidth) this.shell.style.setProperty("--cam-aspect", String(this.video.videoWidth / this.video.videoHeight));
    this.renderBighead();
    // The picture takes what the bar leaves (the full-screen bar can be tall with a question in it).
    // The picture keeps its size while the bar's text changes (clicking corners,
    // checking them, a note): the bar's space only ever grows while the big
    // view is open, and starts at a height that fits every one of them.
    if (isBig) {
      this.barH = Math.max(this.barH, this.bighead.offsetHeight);
      this.shell.style.setProperty("--bar-h", `${this.barH}px`);
    } else this.barH = 0;
    this.draw();
  }

  /** Zoom the picture onto the board (focus mode), or show it whole. */
  setZoom(on: boolean): void {
    if (this.zoomed === on) return;
    this.zoomed = on;
    this.shell.classList.toggle("pl-cam__shell--zoom", on);
    this.draw();
  }

  /**
   * Zoomed: scale and move the frame so the board (its corners, with a margin)
   * fills the stage, centred, never showing past the picture's edges when the
   * picture is big enough to fill the stage. Corners not known yet: the whole
   * picture, fitted. The big view (corners, full screen) is never zoomed.
   */
  private fitZoom(w: number, h: number): void {
    const on = this.zoomed && !this.shell.classList.contains("pl-cam__shell--big");
    const sw = this.stage.clientWidth;
    const sh = this.stage.clientHeight;
    if (!on || !sw || !sh) {
      this.frame.style.transform = "";
      this.zoomScale = 1;
      return;
    }
    let [x0, y0, x1, y1] = [0, 0, w, h];
    const c = this.drag?.corners ?? this.corners;
    if (c) {
      const xs = c.map((p) => p.x * w);
      const ys = c.map((p) => p.y * h);
      const pad = 0.08 * Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      x0 = Math.max(0, Math.min(...xs) - pad);
      x1 = Math.min(w, Math.max(...xs) + pad);
      y0 = Math.max(0, Math.min(...ys) - pad);
      y1 = Math.min(h, Math.max(...ys) + pad);
    }
    const sc = Math.min(sw / (x1 - x0), sh / (y1 - y0), 4);
    const fw = w * sc;
    const fh = h * sc;
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    const tx = fw >= sw ? clamp(sw / 2 - ((x0 + x1) / 2) * sc, sw - fw, 0) : (sw - fw) / 2;
    const ty = fh >= sh ? clamp(sh / 2 - ((y0 + y1) / 2) * sc, sh - fh, 0) : (sh - fh) / 2;
    this.frame.style.transform = `translate(${tx}px, ${ty}px) scale(${sc})`;
    this.zoomScale = sc;
  }

  private draw(): void {
    const { video, overlay } = this;
    const w = video.clientWidth;
    const h = video.clientHeight;
    if (!w || !h) return;
    this.fitZoom(w, h);
    // Zoomed, the canvas is drawn at the size it shows, so the grid stays sharp.
    const dpr = (window.devicePixelRatio || 1) * this.zoomScale;
    if (overlay.width !== Math.round(w * dpr) || overlay.height !== Math.round(h * dpr)) {
      overlay.width = Math.round(w * dpr);
      overlay.height = Math.round(h * dpr);
    }
    const g = overlay.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);

    if (this.phase === "corners") {
      g.fillStyle = "#e5484d";
      g.font = "600 13px system-ui, sans-serif";
      this.clicks.forEach((p, i) => {
        const x = p.x * w;
        const y = p.y * h;
        g.beginPath();
        g.arc(x, y, 6, 0, Math.PI * 2);
        g.fill();
        g.fillText(CORNER_NAMES[i], x + 9, y - 8);
      });
      if (this.pointer) this.drawLens(g, this.pointer.x, this.pointer.y, w);
      return;
    }
    const corners = this.drag?.corners ?? this.corners;
    if (!corners) return;
    let H;
    try {
      H = boardToImage(corners.map((p) => ({ x: p.x * w, y: p.y * h })));
    } catch {
      return;
    }
    const poly = (pts: Pt[]) => {
      g.beginPath();
      pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      g.closePath();
    };
    const sqPoly = (f: number, r: number) =>
      [
        { x: f, y: r },
        { x: f + 1, y: r },
        { x: f + 1, y: r + 1 },
        { x: f, y: r + 1 },
      ].map((p) => apply(H, p));

    // Changed squares (against the last accepted position): red, stronger the more changed.
    const d = this.watcher.diffs;
    if (d && this.phase === "watching") {
      for (let i = 0; i < 64; i++) {
        const k = d[i] / (this.watcher.threshold || 1);
        if (k < 0.5) continue;
        g.fillStyle = k >= 1 ? "rgba(229,72,77,0.45)" : `rgba(229,72,77,${(0.25 * (k - 0.5)) / 0.5})`;
        poly(sqPoly(i % 8, Math.floor(i / 8)));
        g.fill();
      }
    }
    // The last move seen: green.
    for (const s of this.lastMove) {
      const i = squareIndex(s);
      g.fillStyle = "rgba(88,166,52,0.35)";
      poly(sqPoly(i % 8, Math.floor(i / 8)));
      g.fill();
    }
    // Hands the camera spotted: blue dots; the forearm it assumes behind each:
    // faint blue. A testing aid, so not on the live site (next.config.ts).
    if (SHOW_HAND_POINTS) for (const hand of this.watcher.hands) {
      g.fillStyle = "rgba(56,132,255,0.35)";
      for (const p of forearm(hand, w / h)) {
        g.beginPath();
        g.arc(p.x * w, p.y * h, 4, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = "rgba(56,132,255,0.9)";
      for (const p of hand) {
        g.beginPath();
        g.arc(p.x * w, p.y * h, 3, 0, Math.PI * 2);
        g.fill();
      }
    }
    // Grid: blue while a hand is over the board, orange while moving, green when still.
    g.strokeStyle = this.watcher.handOver ? "rgba(56,132,255,0.9)" : this.watcher.moving ? "rgba(245,166,35,0.9)" : "rgba(88,166,52,0.9)";
    g.lineWidth = 1.5 / this.zoomScale;
    for (let k = 0; k <= 8; k++) {
      const a = apply(H, { x: k, y: 0 });
      const b = apply(H, { x: k, y: 8 });
      const p = apply(H, { x: 0, y: k });
      const q = apply(H, { x: 8, y: k });
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.moveTo(p.x, p.y);
      g.lineTo(q.x, q.y);
      g.stroke();
    }
    // Corner handles, to drag onto the board's corners (the big view only).
    if (this.canAdjust()) {
      corners.forEach((c, i) => {
        const x = c.x * w;
        const y = c.y * h;
        g.beginPath();
        g.arc(x, y, this.drag?.i === i ? 9 : 7, 0, Math.PI * 2);
        g.fillStyle = "#fff";
        g.fill();
        g.lineWidth = 2.5;
        g.strokeStyle = "rgba(88,166,52,1)";
        g.stroke();
      });
      // Dragging with a mouse: the magnifier, for the exact corner.
      if (this.drag && this.pointer) this.drawLens(g, this.pointer.x, this.pointer.y, w);
    }
    // Corner names: while checking the corners just set, and in full screen
    // (setting the board up by them); a clean picture otherwise. Sized to the
    // squares, so they read on a big screen too.
    if (!this.big && !this.full) return;
    const a1 = apply(H, { x: 0, y: 0 });
    const h8 = apply(H, { x: 8, y: 8 });
    const sq = Math.hypot(h8.x - a1.x, h8.y - a1.y) / (8 * Math.SQRT2);
    const size = Math.round(Math.min(22, Math.max(12, sq * 0.22)));
    g.font = `600 ${size}px system-ui, sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    for (const name of CORNER_NAMES) {
      const i = squareIndex(name);
      const p = apply(H, { x: (i % 8) + 0.5, y: Math.floor(i / 8) + 0.5 });
      const bw = size * 2;
      const bh = size * 1.45;
      g.fillStyle = "rgba(0,0,0,0.6)";
      g.beginPath();
      g.roundRect(p.x - bw / 2, p.y - bh / 2, bw, bh, 4);
      g.fill();
      g.fillStyle = "#fff";
      g.fillText(name, p.x, p.y + 1);
    }
    g.textAlign = "start";
    g.textBaseline = "alphabetic";
  }

  // ── Corners: clicking, with a magnifier ────────────────────────────────

  private static LENS_R = 80;
  private static LENS_ZOOM = 3;

  /** A round, zoomed-in view of the picture under the mouse, with crosshairs on the exact spot. */
  private drawLens(g: CanvasRenderingContext2D, x: number, y: number, w: number): void {
    const { video } = this;
    if (!video.videoWidth) return;
    const R = CameraReader.LENS_R;
    const Z = CameraReader.LENS_ZOOM;
    const scale = video.videoWidth / w; // video pixels per overlay pixel
    const half = R / Z; // overlay pixels shown either side of the spot
    g.save();
    g.beginPath();
    g.arc(x, y, R, 0, Math.PI * 2);
    g.clip();
    g.fillStyle = "#000";
    g.fillRect(x - R, y - R, R * 2, R * 2);
    g.imageSmoothingEnabled = true;
    g.drawImage(video, (x - half) * scale, (y - half) * scale, half * 2 * scale, half * 2 * scale, x - R, y - R, R * 2, R * 2);
    // Corners already clicked, where they fall inside the lens.
    g.fillStyle = "#e5484d";
    for (const p of this.clicks) {
      const px = x + (p.x * w - x) * Z;
      const py = y + (p.y * video.clientHeight - y) * Z;
      g.beginPath();
      g.arc(px, py, 5, 0, Math.PI * 2);
      g.fill();
    }
    // Crosshairs: a dark line under a light one, visible on any square colour.
    for (const [colour, width] of [
      ["rgba(0,0,0,0.7)", 3],
      ["rgba(255,255,255,0.95)", 1],
    ] as const) {
      g.strokeStyle = colour;
      g.lineWidth = width;
      g.beginPath();
      g.moveTo(x - R, y);
      g.lineTo(x - 6, y);
      g.moveTo(x + 6, y);
      g.lineTo(x + R, y);
      g.moveTo(x, y - R);
      g.lineTo(x, y - 6);
      g.moveTo(x, y + 6);
      g.lineTo(x, y + R);
      g.stroke();
    }
    g.restore();
    g.strokeStyle = "rgba(255,255,255,0.9)";
    g.lineWidth = 2;
    g.beginPath();
    g.arc(x, y, R, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = "#e5484d";
    g.beginPath();
    g.arc(x, y, 2, 0, Math.PI * 2);
    g.fill();
  }

  /** The big view of corners already set: their handles can be dragged (full screen too). */
  private canAdjust(): boolean {
    return this.big && this.phase !== "corners" && !!this.corners;
  }

  /** The corner handle under a point (overlay pixels), or -1. Fingers get a bigger target. */
  private handleAt(x: number, y: number, touch: boolean): number {
    const c = this.corners;
    if (!c) return -1;
    const w = this.overlay.clientWidth;
    const h = this.overlay.clientHeight;
    const reach = touch ? 32 : 20;
    let best = -1;
    let bestD = reach;
    c.forEach((p, i) => {
      const d = Math.hypot(p.x * w - x, p.y * h - y);
      if (d <= bestD) {
        best = i;
        bestD = d;
      }
    });
    return best;
  }

  private wireOverlay(): void {
    const { overlay } = this;
    const at = (e: PointerEvent) => {
      const r = overlay.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
    };
    // Dragging a corner of the grid onto the board's corner.
    overlay.addEventListener("pointerdown", (e) => {
      if (!this.canAdjust()) return;
      const p = at(e);
      const i = this.handleAt(p.x, p.y, e.pointerType === "touch");
      if (i < 0) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      overlay.setPointerCapture(e.pointerId);
      this.drag = { i, corners: this.corners!.map((c) => ({ ...c })) };
      if (e.pointerType !== "touch") {
        this.pointer = { x: p.x, y: p.y };
        overlay.classList.add("pl-cam__overlay--lens");
      }
      this.draw();
    });
    overlay.addEventListener("pointermove", (e) => {
      if (!this.canAdjust()) return;
      const p = at(e);
      if (this.drag) {
        const clamp = (v: number) => Math.min(1, Math.max(0, v));
        this.drag.corners[this.drag.i] = { x: clamp(p.x / p.w), y: clamp(p.y / p.h) };
        if (e.pointerType !== "touch") this.pointer = { x: p.x, y: p.y };
        this.draw();
      } else {
        overlay.classList.toggle("pl-cam__overlay--grab", this.handleAt(p.x, p.y, false) >= 0);
      }
    });
    const endDrag = () => {
      const d = this.drag;
      if (!d) return;
      this.drag = null;
      this.pointer = null;
      overlay.classList.remove("pl-cam__overlay--lens");
      this.saveCorners(d.corners);
      this.empties.clear();
      this.watcher.setCorners(d.corners);
      this.unclear = "";
      this.renderPanel();
    };
    overlay.addEventListener("pointerup", endDrag);
    overlay.addEventListener("pointercancel", endDrag);
    overlay.addEventListener("pointermove", (e) => {
      if (this.phase !== "corners" || e.pointerType === "touch") return;
      const r = overlay.getBoundingClientRect();
      this.pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
      overlay.classList.add("pl-cam__overlay--lens");
      this.draw();
    });
    overlay.addEventListener("pointerleave", () => {
      this.pointer = null;
      overlay.classList.remove("pl-cam__overlay--lens");
      this.draw();
    });
    overlay.addEventListener("pointerdown", (e) => {
      if (this.phase !== "corners") return;
      const r = overlay.getBoundingClientRect();
      this.clicks.push({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
      if (this.clicks.length === 4) {
        this.saveCorners(this.clicks);
        this.empties.clear();
        this.lostNote = "";
        this.watcher.setCorners(this.clicks);
        this.clicks = [];
        this.phase = this.afterCorners();
        this.big = true; // stay on the big view to check the labels
        this.pointer = null;
        overlay.classList.remove("pl-cam__overlay--lens");
      }
      this.renderPanel();
    });
  }

  /** Where to go once corners are set: a live game reads straight away. */
  private afterCorners(): Phase {
    return this.o.live ? "watching" : "ready";
  }

  /** Elements in the panel and, full screen, in the bar over the picture. */
  private everywhere(sel: string): HTMLElement[] {
    return [...this.o.panel.querySelectorAll<HTMLElement>(sel), ...this.bighead.querySelectorAll<HTMLElement>(sel)];
  }

  private onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    if (this.big || this.phase === "corners") this.closeBig();
    else if (this.full) this.exitFull();
  };

  private enterFull(): void {
    this.full = true;
    // The real full screen too, where the browser allows it (the overlay works either way).
    this.shell.requestFullscreen?.().catch(() => undefined);
    this.renderPanel();
  }

  private exitFull(): void {
    this.full = false;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    this.renderPanel();
  }

  /** The browser left full screen (Escape, or its own controls): leave ours too. */
  private onFullscreenChange = () => {
    if (!document.fullscreenElement && this.full) {
      this.full = false;
      this.renderPanel();
    }
  };

  /** Saved corner sets: use one, save the current corners, or delete one. */
  private async savedCorners(): Promise<void> {
    const sets = loadCornerSets();
    const key = await actionMenu({
      title: "Saved corners",
      body: sets.length
        ? "Pick the set for this board and camera."
        : "Save the corners of a board and camera you set up the same way again, like “Living room”.",
      iconName: "bookmark",
      actions: [
        ...sets.map((c, i) => ({ key: `use:${i}`, label: c.name, iconName: "target" })),
        ...(this.corners ? [{ key: "save", label: "Save the current corners…", iconName: "bookmark" }] : []),
        ...(sets.length ? [{ key: "delete", label: "Delete a saved set…", iconName: "trash-2", danger: true }] : []),
      ],
    });
    if (!key) return;
    if (key === "save") return this.saveCornerSetAs();
    if (key === "delete") {
      const k = await actionMenu({
        title: "Delete saved corners",
        iconName: "trash-2",
        actions: sets.map((c, i) => ({ key: String(i), label: c.name, iconName: "trash-2", danger: true })),
      });
      if (k !== null) saveCornerSets(sets.filter((_, i) => i !== Number(k)));
      return;
    }
    const set = sets[Number(key.slice(4))];
    if (!set) return;
    this.saveCorners(set.corners.map((p) => ({ ...p })));
    this.empties.clear();
    this.watcher.setCorners(this.corners);
    this.unclear = "";
    this.lostNote = "";
    this.adjustedNote = `Corners: ${set.name}.`;
    // Picked while clicking corners: that's done, carry on as after "Done".
    if (this.phase === "corners") return this.closeBig();
    this.renderPanel();
  }

  /** Save as: the corners under a new name (a set with that name is replaced). */
  private async saveCornerSetAs(): Promise<void> {
    const corners = this.corners;
    if (!corners) return;
    const sets = loadCornerSets();
    const name = await promptDialog({
      title: "Save corners as",
      body: "A name for this board and camera setup, to use again from Saved corners. An existing name is replaced.",
      label: "Name",
      value: `Setup ${sets.length + 1}`,
      placeholder: "Living room",
      confirm: "Save",
      iconName: "bookmark",
      validate: (v) => (v.trim() ? null : "Give the corners a name."),
    });
    if (!name) return;
    const n = name.trim();
    saveCornerSets([...sets.filter((c) => c.name !== n), { name: n, corners: corners.map((p) => ({ ...p })) }]);
    this.adjustedNote = `Corners saved as “${n}”.`;
    this.renderPanel();
  }

  /**
   * Finds the board in the picture as it is now and puts the grid on it,
   * then shows the big view to check it (drag a dot if it's a little off).
   */
  private findCorners(): void {
    const v = this.video;
    if (!v.videoWidth) return;
    const s = Math.min(1, 960 / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(v.videoWidth * s);
    c.height = Math.round(v.videoHeight * s);
    const g = c.getContext("2d", { willReadFrequently: true });
    if (!g) return;
    g.drawImage(v, 0, 0, c.width, c.height);
    const found = findBoard(g.getImageData(0, 0, c.width, c.height));
    this.big = true;
    if (!found) {
      this.findNote = "Couldn't find the board. Is the whole board in view, with the middle squares empty? Still no luck: take the pieces off and press “Find corners” again, or click the corners.";
      this.renderPanel();
      return;
    }
    this.saveCorners(found.corners);
    this.empties.clear();
    this.lostNote = "";
    this.unclear = "";
    this.watcher.setCorners(found.corners);
    this.clicks = [];
    if (this.phase === "corners") this.phase = this.afterCorners();
    this.findNote = found.sure
      ? ""
      : "Couldn't tell which side is White: check a1 is White's left corner.";
    this.renderPanel();
  }

  /** Camera on, no corners yet: try finding the board first, once the picture has come through. */
  private autoFind(tries = 10): void {
    setTimeout(() => {
      if (this.disposed || this.phase !== "corners" || this.clicks.length) return;
      if (!this.video.videoWidth) return tries > 0 ? this.autoFind(tries - 1) : undefined;
      this.findCorners();
    }, 400);
  }

  private closeBig(): void {
    this.findNote = "";
    if (this.phase === "corners") {
      if (!this.corners) return; // nothing to go back to
      this.phase = this.afterCorners();
      this.clicks = [];
    }
    this.big = false;
    this.renderPanel();
  }

  /** The bar above the big camera view: what to click, or check what was clicked. */
  private renderBighead(): void {
    const btn = this.btn;
    if (this.phase === "corners") {
      this.bighead.innerHTML = `
        ${this.lostNote ? `<p class="pl-cam__status pl-bad">${icon("circle-alert")} ${esc(this.lostNote)}</p>` : ""}
        ${this.findNote ? `<p class="pl-cam__status pl-bad">${icon("circle-alert")} ${esc(this.findNote)}</p>` : ""}
        <div class="pl-cam__bighead-row">
          <div>
            <p class="pl-cam__ask">Click the corner of <b>${CORNER_HINTS[this.clicks.length]}</b> <span class="pl-hint">(${this.clicks.length + 1} / 4)</span></p>
            <p class="pl-hint">The corner of the playing squares, not the outer frame.</p>
          </div>
          <div class="pl-btns">
            ${this.clicks.length ? "" : btn("find-corners", "Find corners", "scan-search", true)}
            ${this.clicks.length ? btn("undo-click", "Undo click", "undo-2") : ""}
            ${loadCornerSets().length ? btn("saved-corners", "Use saved corners", "bookmark") : ""}
            ${this.corners ? btn("corners-cancel", "Cancel", "x") : ""}
          </div>
        </div>`;
    } else if (this.big) {
      this.bighead.innerHTML = `
        <div class="pl-cam__bighead-row">
          <div>
            ${this.findNote ? `<p class="pl-cam__status">${icon("circle-alert")} ${esc(this.findNote)}</p>` : ""}
            <p class="pl-cam__ask">Is the green grid on your board's squares?</p>
            <p class="pl-hint">Not quite? <b>Drag the white dots</b> onto the board's corners. If <b>a1</b> isn't White's left corner, press “Turn 90°”. Changes are kept as you make them.</p>
          </div>
          <div class="pl-btns">
            ${btn("corners-done", "Yes, looks right", "check", true)}
            ${btn("rotate", "Turn 90°", "rotate-cw")}
            ${btn("find-corners", "Find again", "scan-search")}
            ${btn("corners-click", "Click all four", "target")}
            ${btn("save-corners-as", "Save as…", "bookmark")}
          </div>
        </div>`;
    } else if (this.full) {
      // The panel itself, so questions and Send / Cancel can be answered without leaving.
      this.bighead.innerHTML = `
        <div class="pl-cam__bighead-row pl-cam__fullbar">
          <div class="pl-cam__fullpanel">${this.panelHtml}</div>
          <div class="pl-btns">${btn("full-exit", "Exit full screen", "minimize")}</div>
        </div>`;
    } else this.bighead.innerHTML = "";
    this.wire(this.bighead);
    repaint(this.bighead);
  }

  // ── Panel ────────────────────────────────────────────────────────────

  private btn = (id: string, label: string, ic: string, primary = false) =>
    `<button class="ui-btn ${primary ? "ui-btn--primary" : ""}" type="button" data-act="${id}">${icon(ic)}<span>${esc(label)}</span></button>`;

  /**
   * Every camera setting, always in view: corners, saved corners, the camera
   * feed. (In a game, how your moves are sent sits beside the camera button.)
   */
  private toolsHtml(watching: boolean): string {
    const tool = (id: string, label: string, ic: string, title: string, pressed?: boolean) =>
      `<button class="ui-btn ui-btn--ghost pl-tool" type="button" data-act="${id}" title="${esc(title)}"${
        pressed === undefined ? "" : ` aria-pressed="${pressed}"`
      }>${icon(ic)}<span>${esc(label)}</span></button>`;
    return `<div class="pl-cam__tools" role="group" aria-label="Camera settings">
      ${tool("find-corners", "Find corners", "scan-search", "Find the board in the picture by itself, then check the grid")}
      ${tool("corners", "Mark corners", "target", "Drag the grid's corners onto the board, e.g. when the green grid is off the squares")}
      ${tool("saved-corners", "Saved corners", "bookmark", "Use, save or delete corners for a setup you use again")}
      ${tool("picture", this.pictureHidden ? "Show video" : "Hide video", this.pictureHidden ? "camera" : "camera-off", this.pictureHidden ? "Show the camera's picture" : "Hide the camera's picture (it keeps reading the board)")}
      ${watching ? tool("rescan", "Refresh", "refresh-cw", "Look at the board again now, e.g. after you fixed a piece without much movement") : ""}
    </div>`;
  }

  /** The Instant | 1.5 s switch beside the camera button (games only, camera on). */
  private renderSendMode(): void {
    const el = this.o.controls.querySelector<HTMLElement>(".pl-sendmode");
    if (!el) return;
    // Only the camera sends moves: with it off, there's nothing to choose.
    const camOn = this.watcher.state === "on" || this.watcher.state === "starting";
    el.hidden = !camOn;
    if (!camOn) return;
    const now = !!this.settings.sendAtOnce;
    const opt = (key: string, label: string, ic: string, on: boolean, title: string) =>
      `<button class="ui-step" type="button" data-send="${key}" aria-pressed="${on}" title="${esc(title)}">${icon(ic)}<span>${label}</span></button>`;
    el.innerHTML = `<span class="ui-label">Send</span>
      ${opt("now", "Instant", "zap", now, "Send instantly: your moves go to Lichess as soon as the camera sees them")}
      ${opt("delay", "1.5 s", "timer", !now, "Send after 1.5 s: your moves go 1.5 s after the camera sees them, with a Cancel button. Instant anyway when your clock is under a minute.")}`;
    repaint(el);
  }

  private setSendAtOnce(on: boolean): void {
    if (!!this.settings.sendAtOnce === on) return;
    this.saveSettings({ sendAtOnce: on });
    this.renderSendMode();
    // Switched to instant mid-countdown: the move waiting goes now.
    if (on && this.sending) return void this.send(this.sending.san);
    this.renderPanel();
  }

  private renderAll(): void {
    const on = this.watcher.state === "on" || this.watcher.state === "starting";
    this.toggle.className = `ui-btn ${on ? "" : "ui-btn--primary"}`;
    this.toggle.innerHTML = `${icon("camera")}<span>${on ? "Stop camera" : this.o.live ? "Use camera" : "Start camera"}</span>`;
    this.renderSendMode();
    if (this.watcher.state === "on" && this.phase === "off") {
      this.phase = !this.corners ? "corners" : this.o.live ? "watching" : "ready";
      if (this.phase === "corners") {
        this.big = true;
        this.autoFind();
      }
    }
    if (this.watcher.state !== "on") {
      this.phase = "off";
      this.big = false;
      this.full = false;
    }
    this.renderPanel();
    repaint(this.o.controls);
  }

  /** The status line that follows the camera from moment to moment. */
  private liveHtml(): string {
    const w = this.watcher;
    const live = this.o.live;
    const pend = this.pending();
    const turnText = () => {
      if (!live) return `Watching. ${this.board.turn() === "w" ? "White" : "Black"} to move — play it on the board.`;
      if (pend === null) return "";
      if (pend.length) return `Copy ${pend[0]} onto your board${this.board.turn() === live.myColor() ? " (the move you made on screen)" : " — your opponent's move"}.`;
      return this.board.turn() === live.myColor() ? "Your move — play it on the board." : "Waiting for your opponent…";
    };
    const status =
      live && !live.active()
        ? live.waiting?.()
          ? "Set up the pieces. The camera starts reading when the game starts."
          : "The game is over."
        : this.phase !== "watching"
        ? this.full
          ? "Set up the starting position, then exit full screen to start watching."
          : "Set up the starting position, then start watching."
        : !w.hasReference
          ? this.setupNote || "Taking the first look at the board — keep your hands away…"
          : w.handOver
            ? "Hand over the board — waiting for it to go…"
            : w.moving
              ? "Something's moving — waiting for the board to be still…"
              : this.covered
                ? "Something seems to be over the board (an arm or sleeve?) — waiting for it to move away…"
                : this.unclear || this.ask || this.choose || this.sending || this.copyNote
                  ? ""
                  : turnText();
    const hand =
      w.spotter.state === "loading"
        ? `<p class="pl-hint pl-hint--top">Loading the hand check…</p>`
        : w.spotter.state === "failed"
          ? `<p class="pl-hint pl-hint--top">${icon("circle-alert")} The hand check couldn't load, so a hand held still over the board may be read. Keep hands off the board between moves.</p>`
          : "";
    // A dot reads at a glance: green while the camera is reading the board,
    // amber while it waits (first look, a hand or an arm, pieces moving).
    const waiting = this.phase !== "watching" || !w.hasReference || w.handOver || w.moving || this.covered;
    return `${status ? `<p class="pl-cam__status pl-cam__now"><span class="pl-dot ${waiting ? "pl-dot--wait" : "pl-dot--on"}"></span><span>${esc(status)}</span></p>` : ""}${hand}`;
  }

  renderPanel(): void {
    if (this.disposed) return;
    const btn = this.btn;
    const w = this.watcher;
    let html = "";
    if (w.state === "error") html = `<p class="pl-error">${icon("circle-alert")} ${esc(w.message)}</p>`;
    else if (w.state === "starting") html = `<p class="pl-hint">Starting the camera…</p>`;
    else if (this.phase === "off")
      html = this.o.live
        ? `<p class="pl-hint">Play on your real board. The camera sends your moves to Lichess.</p>
           <p class="pl-hint">First time? Set it up in <b>Camera test</b>.</p>`
        : `<p class="pl-hint">Press <b>Start camera</b>, then mark the four corners of your board. See the tips below for the best setup.</p>`;
    else if (this.phase === "corners" || this.big) html = `<p class="pl-hint">Setting the corners on the big camera view…</p>`;
    else {
      const watching = this.phase === "watching";
      const sendBox = this.sending
        ? `<div class="pl-cam__ask-move pl-cam__sending">
            <p class="pl-cam__status"><b>Sending ${esc(this.sending.san)}</b> in <span data-countdown>${(SEND_DELAY_MS / 1000).toFixed(1)}</span> s</p>
            <div class="pl-btns">
              ${btn("send-now", "Send now", "send", true)}
              ${btn("send-cancel", "Cancel", "x")}
              ${btn("send-always", "Always instant", "zap")}
              ${(this.autoQueened ?? [])
                .map((san, i) => btn(`repromo-${i}`, `${{ R: "Rook", B: "Bishop", N: "Knight" }[san.match(/=([RBN])/)?.[1] ?? "R"]} instead`, "refresh-cw"))
                .join("")}
            </div>
          </div>`
        : "";
      html = `
        <div data-live>${this.liveHtml()}</div>
        ${sendBox}
        ${this.turnNote ? `<p class="pl-hint pl-hint--top">${icon("rotate-cw")} ${esc(this.turnNote)}</p>` : ""}
        ${this.unclear ? `<p class="pl-cam__status pl-bad">${icon("circle-alert")} ${esc(this.unclear)}</p>` : ""}
        ${!this.unclear && this.copyNote ? `<p class="pl-cam__status pl-cam__copy">${esc(this.copyNote)}</p>` : ""}
        ${
          this.covered && this.canConfirmBoard
            ? `<p class="pl-hint pl-hint--top">If nothing is over the board and the pieces are where they should be, press “Board is right”.</p>`
            : this.unclear && this.canConfirmBoard
              ? `<p class="pl-hint pl-hint--top">If the pieces are where they should be and only look different (straightened, or put back), press “Board is right”.</p>`
              : ""
        }
        ${!this.unclear && !this.ask && !this.sending && this.adjustedNote ? `<p class="pl-hint pl-hint--top">${icon("check")} ${esc(this.adjustedNote)}</p>` : ""}
        ${
          this.autoQueened && !this.sending && !this.o.live && !this.unclear && !this.ask && !this.choose
            ? `<div class="pl-cam__ask-move">
                <p class="pl-cam__status">${icon("crown")} <b>Promoted to a queen</b> <span class="pl-hint">(your Lichess setting: always a queen). Put something else on the board?</span></p>
                <div class="pl-btns">
                  ${this.autoQueened
                    .map((san, i) => btn(`repromo-${i}`, `${{ R: "Rook", B: "Bishop", N: "Knight" }[san.match(/=([RBN])/)?.[1] ?? "R"]} instead`, "refresh-cw"))
                    .join("")}
                </div>
              </div>`
            : ""
        }
        ${
          this.choose
            ? `<div class="pl-cam__ask-move">
                <p class="pl-cam__status"><b>${this.choose.some((m) => m.includes("=")) ? "Promote to which piece?" : "Which move was it?"}</b>
                  <span class="pl-hint">The camera sees the squares, not which piece is on them.</span></p>
                <div class="pl-btns">
                  ${this.choose
                    .map((san, i) => {
                      const p = san.match(/=([QRBN])/)?.[1];
                      const label = p ? `${{ Q: "Queen", R: "Rook", B: "Bishop", N: "Knight" }[p]} (${san})` : san;
                      return btn(`pick-${i}`, label, p ? "crown" : "check", i === 0);
                    })
                    .join("")}
                  ${btn("ask-no", "None — the board is right", "x")}
                </div>
              </div>`
            : ""
        }
        ${
          this.ask
            ? `<div class="pl-cam__ask-move">
                <p class="pl-cam__status"><b>Did you play ${esc(this.ask.san)}${this.ask.first?.length ? ` (after copying ${esc(this.ask.first.join(", "))})` : ""}?</b> <span class="pl-hint">Not sure — ${esc(this.ask.why)}.</span></p>
                <div class="pl-btns">
                  ${btn("ask-yes", `Yes, ${this.ask.san}`, "check", true)}
                  ${btn("ask-no", "No, the board is right", "x")}
                </div>
              </div>`
            : ""
        }
        <div class="pl-cam__bar">
          ${(this.unclear || this.covered) && this.canConfirmBoard ? btn("board-ok", "Board is right", "check", true) : ""}
          ${this.setupNote && !w.hasReference ? btn("setup-ok", "Start reading", "play", true) : ""}
          ${this.o.live && this.pending() === null ? btn("use-game", "Use the game's position", "refresh-cw", true) : ""}
          ${this.o.live && watching && w.hasReference && (this.pending()?.length ?? 0) > 0 && !this.sending ? btn("use-game", "It's already on my board", "check") : ""}
          ${this.o.extraButtons?.() ?? ""}
        </div>
        ${this.toolsHtml(watching)}`;
    }
    this.panelHtml = html;
    this.o.panel.innerHTML = html;
    this.wire(this.o.panel);
    repaint(this.o.panel);
    this.renderPicture();
  }

  /** Every button in the reader's panels, by data-act. */
  private wire(root: HTMLElement): void {
    root.querySelectorAll<HTMLButtonElement>("[data-act]").forEach((b) =>
      b.addEventListener("click", () => this.act(b.dataset.act!)),
    );
  }

  private act(id: string): void {
    const cur = this.watcher.currentSamples;
    if (id.startsWith("pick-")) {
      const san = this.choose?.[Number(id.slice(5))];
      if (san && cur) this.take(san, true, cur, { first: this.chooseFirst });
    } else if (id.startsWith("repromo-")) {
      const san = this.autoQueened?.[Number(id.slice(8))];
      if (san) this.repromote(san);
    } else
      switch (id) {
        case "undo-click":
          this.clicks.pop();
          break;
        case "corners-cancel":
        case "corners-done":
          return this.closeBig();
        case "corners":
          this.findNote = "";
          // Corners set: the big view, to drag them right. None yet: click them.
          if (this.corners) {
            this.big = true;
            break;
          }
          this.phase = "corners";
          this.big = true;
          this.clicks = [];
          this.unclear = "";
          break;
        case "find-corners":
          return this.findCorners();
        case "corners-click":
          this.phase = "corners";
          this.big = true;
          this.clicks = [];
          this.unclear = "";
          break;
        case "rotate": {
          // The same four corners, each one step round: fixes a board marked from the wrong side.
          const c = this.corners;
          if (!c) return;
          this.saveCorners([c[1], c[2], c[3], c[0]]);
          this.empties.clear();
          this.watcher.setCorners(this.corners);
          this.unclear = "";
          break;
        }
        case "ask-yes":
          if (this.ask && cur) this.take(this.ask.san, true, cur, { first: this.ask.first });
          break;
        case "ask-no":
          if (cur) this.accept(cur);
          this.adjustedNote = "No move — board taken as right, carrying on.";
          break;
        case "setup-ok":
          // The player says the pieces are set up: take the board as it looks now.
          if (cur) this.accept(cur);
          this.adjustedNote = "Board taken as set up — reading your moves.";
          break;
        case "board-ok":
          // The player vouches for the board: take it as the game's position now.
          if (cur) this.accept(cur);
          this.covered = false;
          this.adjustedNote = "Board taken as right — carrying on.";
          break;
        case "saved-corners":
          return void this.savedCorners();
        case "save-corners-as":
          return void this.saveCornerSetAs();
        case "use-game":
          // The player has set the real board to the game: follow Lichess from here.
          if (this.o.live) this.setBoard(this.o.live.moves());
          return;
        case "full":
          return this.enterFull();
        case "full-exit":
          return this.exitFull();
        case "rescan":
          this.unclear = "";
          this.watcher.rescan();
          break;
        case "picture":
          this.saveSettings({ pictureHidden: !this.pictureHidden });
          this.o.onLayout?.();
          break;
        case "send-mode":
          return this.setSendAtOnce(!this.settings.sendAtOnce);
        case "send-always":
          return this.setSendAtOnce(true);
        case "send-now":
          if (this.sending) return void this.send(this.sending.san);
          return;
        case "send-cancel":
          this.cancelSend();
          this.adjustedNote = "";
          this.unclear = "Not sent. Put the piece back where it was, then play your move.";
          break;
        default:
          this.o.onExtra?.(id);
          return;
      }
    this.renderPanel();
  }
}
