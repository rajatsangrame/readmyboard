// Watches the real board through a camera: grabs a few frames a second,
// notices when hands are moving over it, and once the picture has been still
// for a moment reports which squares differ from the last accepted position.
//
// Everything stays in the browser: frames are read from a <video> into a
// small canvas and never leave the page.

import { boardToImage, type Mat3, type Pt } from "./homography";
import { HandSpotter, handOnBoard } from "./hands";
import { findTurn } from "./turn";
import { changedSquares, changeThreshold, DEFAULT_CHANGE, findShift, sample, samplePoints, squareDiffs, type Frame } from "./squares";
import { noLean, type Lean } from "./infer";
import { leanMap } from "./lean";

export type CamState = "off" | "starting" | "on" | "error";

export interface Settled {
  /** Squares that differ from the reference, most changed first. */
  changed: string[];
  diffs: Float32Array;
  threshold: number;
  /** The still picture's samples, square by square (for the empty/occupied check). */
  samples: Float32Array;
}

export interface WatcherCallbacks {
  onState: (state: CamState, message?: string) => void;
  /** The picture has been still for a moment and differs from the reference (or no reference yet). */
  onSettled: (s: Settled) => void;
  /** Every frame, for drawing. */
  onTick?: () => void;
  /** The picture turned (an iPhone changing orientation) and the corners were turned to match. */
  onTurned?: (corners: Pt[]) => void;
  /** The camera moved a little and the grid was moved to follow it. */
  onShifted?: (corners: Pt[]) => void;
  /** The picture turned and it isn't clear how: the corners need setting again. */
  onLost?: () => void;
}

/** More squares than this changing at once isn't a move: maybe the picture turned. */
const TOO_MANY = 10;

/** Frames per second sampled. */
const TICK_MS = 150;
/** The picture counts as still after this long without movement. */
const STILL_MS = 700;
/** A square changing this much between two frames means something is moving (0–255). */
const MOTION = 16;
/** Frames are scaled to this width before sampling: plenty for 64 squares, cheap to read. */
const WORK_WIDTH = 480;

export async function listCameras(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
}

/** What went wrong opening the camera, in words that say what to do. */
async function cameraError(e: DOMException): Promise<string> {
  const code = ` (${e.name})`;
  switch (e.name) {
    case "NotAllowedError":
    case "SecurityError":
      return (
        "Camera access is blocked. Allow it in the browser's address bar — and on a Mac check System Settings → " +
        "Privacy & Security → Camera has your browser switched on — then start the camera again." + code
      );
    case "NotReadableError":
    case "AbortError":
      return "The camera is busy or couldn't start — close other apps using it (Meet, Zoom, FaceTime) and try again." + code;
    case "NotFoundError":
    case "OverconstrainedError": {
      const n = (await listCameras().catch(() => [])).length;
      return (
        (n
          ? `The browser lists ${n} camera${n > 1 ? "s" : ""} but couldn't open one.`
          : "The browser can't see any camera.") +
        " Open this page in Chrome itself (an editor's built-in browser has no camera), and on a Mac check " +
        "System Settings → Privacy & Security → Camera has Chrome switched on. For the iPhone: keep it near the Mac, locked, " +
        "with Wi-Fi and Bluetooth on." + code
      );
    }
    default:
      return `Couldn't start the camera: ${e.message || e.name}` + code;
  }
}

export const cameraSupported = () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

export class BoardWatcher {
  state: CamState = "off";
  message = "";
  /** Something is moving over the board right now. */
  moving = false;
  /** Change of each square against the reference, for drawing. */
  diffs: Float32Array | null = null;
  threshold = 0;
  /** Where tall pieces show besides their own square, from where the camera is (lean.ts). */
  lean: Lean = noLean;
  /** Hands seen in the picture (points as fractions of it), for drawing. */
  hands: Pt[][] = [];
  /** Part of a hand is inside the board's corners: nothing is read until it's gone. */
  handOver = false;
  /** Board coordinates → picture fractions, for the hand check. */
  private Hn: Mat3 | null = null;
  readonly spotter: HandSpotter;

  private stream: MediaStream | null = null;
  private canvas = document.createElement("canvas");
  private ctx = this.canvas.getContext("2d", { willReadFrequently: true })!;
  private timer: ReturnType<typeof setInterval> | undefined;
  /** Board corners a1, h1, h8, a8 as fractions of the picture (0–1). */
  private corners: Pt[] | null = null;
  private points: Int32Array | null = null;
  private prev: Float32Array | null = null;
  private current: Float32Array | null = null;
  private ref: Float32Array | null = null;
  /** The last still picture, to recognise the board after the picture turns. */
  private stillRef: Float32Array | null = null;
  /** The frame's size, to notice the picture turning. */
  private dims = "";
  /** The picture changed shape: check where the board went once it's still. */
  private pendingTurn = false;
  private stillSince = 0;
  /** Settled already reported for this still spell. */
  private reported = false;

  constructor(
    readonly video: HTMLVideoElement,
    private cb: WatcherCallbacks,
  ) {
    this.spotter = new HandSpotter(() => cb.onTick?.());
    video.muted = true;
    video.playsInline = true;
  }

  async start(deviceId?: string): Promise<void> {
    this.stop();
    this.set("starting");
    this.spotter.load();
    const open = (id?: string) =>
      navigator.mediaDevices.getUserMedia({
        video: { ...(id ? { deviceId: { exact: id } } : {}), width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
    try {
      try {
        this.stream = await open(deviceId);
      } catch (err) {
        // The remembered camera isn't there now (an iPhone out of range, a
        // webcam unplugged): fall back to whichever camera the browser has.
        const name = (err as DOMException).name;
        if (!deviceId || (name !== "NotFoundError" && name !== "OverconstrainedError")) throw err;
        this.stream = await open();
      }
    } catch (err) {
      this.set("error", await cameraError(err as DOMException));
      return;
    }
    this.video.srcObject = this.stream;
    await this.video.play().catch(() => {});
    this.rebuild();
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.set("on");
  }

  /** Stops the camera and frees the hand model (the view is going away). */
  close(): void {
    this.stop();
    this.spotter.close();
  }

  stop(): void {
    clearInterval(this.timer);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.prev = this.current = this.ref = this.stillRef = null;
    this.diffs = null;
    this.hands = [];
    this.handOver = false;
    this.dims = "";
    this.pendingTurn = false;
    if (this.state !== "off") this.set("off");
  }

  /** The device actually in use (to remember the choice). */
  get deviceId(): string | undefined {
    return this.stream?.getVideoTracks()[0]?.getSettings().deviceId;
  }

  setCorners(corners: Pt[] | null): void {
    this.corners = corners;
    this.ref = this.prev = this.stillRef = null;
    this.pendingTurn = false;
    this.reported = false;
    this.rebuild();
  }

  /** The board as it looks now is the position to compare against. */
  setReference(): void {
    this.ref = this.current;
    this.reported = true; // nothing to report until something moves again
  }

  /** Report the still picture again (after the board was fixed by hand without moving much). */
  rescan(): void {
    this.reported = false;
  }

  /** The latest picture's samples (to learn from when the player says the board is right). */
  get currentSamples(): Float32Array | null {
    return this.current;
  }

  get hasReference(): boolean {
    return !!this.ref;
  }

  private set(s: CamState, message = ""): void {
    this.state = s;
    this.message = message;
    this.cb.onState(s, message);
  }

  /** Sizes the work canvas to the video and maps the corners into it. */
  private rebuild(): void {
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    if (!vw || !vh) {
      this.points = null;
      return;
    }
    this.canvas.width = WORK_WIDTH;
    this.canvas.height = Math.round((WORK_WIDTH * vh) / vw);
    if (!this.corners) {
      this.points = null;
      this.Hn = null;
      return;
    }
    this.Hn = boardToImage(this.corners);
    const H = boardToImage(this.corners.map((c) => ({ x: c.x * this.canvas.width, y: c.y * this.canvas.height })));
    this.points = samplePoints(H, this.canvas.width, this.canvas.height);
    this.lean = leanMap(H, this.canvas.width, this.canvas.height);
  }

  private tick(): void {
    const v = this.video;
    if (v.readyState < 2 || !v.videoWidth) return;
    const dims = `${v.videoWidth}x${v.videoHeight}`;
    if (dims !== this.dims) {
      // An iPhone pointing down can flip between portrait and landscape.
      if (this.dims && this.corners) this.pendingTurn = true;
      this.dims = dims;
      this.prev = null;
      this.rebuild();
    }
    if (!this.points) this.rebuild();
    if (!this.points) return this.cb.onTick?.();
    this.ctx.drawImage(v, 0, 0, this.canvas.width, this.canvas.height);
    const img = this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height) as Frame;
    let cur = sample(img, this.points);
    this.current = cur;

    const now = performance.now();
    if (this.prev) {
      const motion = squareDiffs(this.prev, cur);
      let max = 0;
      for (const m of motion) max = Math.max(max, m);
      const moving = max > MOTION;
      if (moving) {
        this.stillSince = now;
        this.reported = false;
      }
      this.moving = moving;
    } else this.stillSince = now;
    this.prev = cur;

    // A hand over the board, even held still, means it isn't settled yet:
    // wait until it has been gone as long as the board must be still.
    this.hands = this.spotter.detect(v);
    this.handOver = !!this.Hn && handOnBoard(this.hands, this.Hn, v.videoWidth / v.videoHeight);
    if (this.handOver) {
      this.stillSince = now;
      this.reported = false;
    }

    if (this.ref) {
      this.diffs = squareDiffs(this.ref, cur);
      this.threshold = changeThreshold(this.diffs);
    }
    if (!this.moving && !this.reported && now - this.stillSince >= STILL_MS) {
      this.reported = true;
      // Did the camera shift a little (bumped while the move was made)?
      // Follow it, so the shift doesn't read as pieces changing.
      if (this.ref && this.corners && this.points) {
        const sh = findShift(img, this.points, this.ref);
        if (sh) {
          const w = this.canvas.width;
          const h = this.canvas.height;
          this.corners = this.corners.map((p) => ({ x: p.x + sh.dx / w, y: p.y + sh.dy / h }));
          this.rebuild();
          cur = this.current = this.prev = sample(img, this.points!);
          this.diffs = squareDiffs(this.ref, cur);
          this.threshold = changeThreshold(this.diffs);
          this.cb.onShifted?.(this.corners);
        }
      }
      // Did the picture turn? Its shape changed, or (upside down keeps the
      // shape) far too much changed at once to be a move.
      const base = this.ref ?? this.stillRef;
      const suspicious = this.pendingTurn || (!!this.ref && !!this.diffs && this.diffs.filter((v) => v >= DEFAULT_CHANGE.min).length > TOO_MANY);
      if (base && this.corners && suspicious) {
        const c0 = this.corners;
        const turned = findTurn(img, base, c0);
        const wasPending = this.pendingTurn;
        this.pendingTurn = false;
        if (turned) {
          this.corners = turned;
          this.rebuild();
          cur = this.current = this.prev = sample(img, this.points!);
          if (this.ref) {
            this.diffs = squareDiffs(this.ref, cur);
            this.threshold = changeThreshold(this.diffs);
          }
          const same = turned.every((p, i) => p.x === c0[i].x && p.y === c0[i].y);
          if (!same) this.cb.onTurned?.(turned);
        } else if (wasPending) {
          this.cb.onLost?.();
          return this.cb.onTick?.();
        }
      }
      this.stillRef = cur;
      const diffs = this.diffs ?? new Float32Array(64);
      this.cb.onSettled({ changed: this.ref ? changedSquares(diffs) : [], diffs, threshold: this.threshold, samples: cur });
    }
    this.cb.onTick?.();
  }
}
