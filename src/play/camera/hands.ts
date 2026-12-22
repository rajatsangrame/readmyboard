// Spots hands in the camera picture, so the board isn't read while a hand is
// over it — even one held still. Uses MediaPipe's hand model, which runs in
// this browser; the files come from this site (public/vision, see
// scripts/copy-vision.mjs), so the picture never leaves the computer.
//
// Loaded only when the camera test starts: the runtime and model are ~22MB.

import type { HandLandmarker } from "@mediapipe/tasks-vision";
import { apply, type Mat3, type Pt } from "./homography";

const BASE = "/vision";

export type SpotterState = "off" | "loading" | "ready" | "failed";

export class HandSpotter {
  state: SpotterState = "off";
  private lm: HandLandmarker | null = null;
  private lastT = 0;

  constructor(private onState: (s: SpotterState) => void = () => {}) {}

  /** Starts loading the model (once). Fails quietly: the camera works without it. */
  load(): void {
    if (this.state !== "off") return;
    this.set("loading");
    void (async () => {
      try {
        const { FilesetResolver, HandLandmarker } = await import("@mediapipe/tasks-vision");
        const files = await FilesetResolver.forVisionTasks(BASE);
        const make = (delegate: "GPU" | "CPU") =>
          HandLandmarker.createFromOptions(files, {
            baseOptions: { modelAssetPath: `${BASE}/hand_landmarker.task`, delegate },
            runningMode: "VIDEO",
            numHands: 2,
            // Lower than the defaults: missing a hand costs more than a false alarm
            // (which only delays reading the board).
            minHandDetectionConfidence: 0.35,
            minHandPresenceConfidence: 0.35,
            minTrackingConfidence: 0.35,
          });
        this.lm = await make("GPU").catch(() => make("CPU"));
        this.set("ready");
      } catch (err) {
        console.warn("Hand check unavailable:", err);
        this.set("failed");
      }
    })();
  }

  /** Hands in the frame: each one's 21 points, as fractions of the picture. */
  detect(video: HTMLVideoElement): Pt[][] {
    if (!this.lm) return [];
    // The model wants strictly increasing timestamps.
    const t = Math.max(performance.now(), this.lastT + 1);
    this.lastT = t;
    try {
      return this.lm.detectForVideo(video, t).landmarks.map((h) => h.map((p) => ({ x: p.x, y: p.y })));
    } catch {
      return [];
    }
  }

  close(): void {
    this.lm?.close();
    this.lm = null;
    if (this.state !== "failed") this.state = "off";
  }

  private set(s: SpotterState): void {
    this.state = s;
    this.onState(s);
  }
}

/**
 * Is any part of a hand, or the forearm behind it, inside the board (the area
 * within the four corners)? A hand anywhere else in the picture doesn't count.
 * `H` maps board coordinates to picture fractions; `aspect` is the picture's
 * width / height (directions and lengths are measured in real proportions).
 */
export function handOnBoard(hands: Pt[][], H: Mat3, aspect = 16 / 9, margin = 0): boolean {
  const lo = -margin;
  const hi = 8 + margin;
  const quad = [
    { x: lo, y: lo },
    { x: hi, y: lo },
    { x: hi, y: hi },
    { x: lo, y: hi },
  ].map((p) => apply(H, p));
  return hands.some((h) => h.some((p) => inside(quad, p)) || forearm(h, aspect).some((p) => inside(quad, p)));
}

// Hand landmarks (MediaPipe numbering).
const WRIST = 0;
const INDEX_BASE = 5;
const MIDDLE_BASE = 9;
const MIDDLE_TIP = 12;
const PINKY_BASE = 17;

/**
 * Points over where the forearm most likely is. The model finds only the hand,
 * so the arm is estimated: it runs on from the wrist, away from the knuckles,
 * about 1.6 hand-lengths long and a hand wide.
 */
export function forearm(hand: Pt[], aspect = 16 / 9): Pt[] {
  if (hand.length < 21) return [];
  // Work in real proportions (x stretched by the aspect), convert back at the end.
  const P = (i: number) => ({ x: hand[i].x * aspect, y: hand[i].y });
  const w = P(WRIST);
  const m = P(MIDDLE_BASE);
  const dx = w.x - m.x;
  const dy = w.y - m.y;
  const palm = Math.hypot(dx, dy);
  if (palm < 1e-4) return [];
  const ux = dx / palm;
  const uy = dy / palm;
  const tip = P(MIDDLE_TIP);
  // Fingers may be curled: don't let the hand length shrink below ~2 palms.
  const handLen = Math.max(Math.hypot(tip.x - w.x, tip.y - w.y), 2 * palm);
  const len = 1.6 * handLen;
  const a = P(INDEX_BASE);
  const b = P(PINKY_BASE);
  const half = Math.max(Math.hypot(a.x - b.x, a.y - b.y), palm * 0.6) / 2;
  const out: Pt[] = [];
  for (let i = 1; i <= 12; i++) {
    const t = (i / 12) * len;
    for (const side of [-1, 0, 1]) {
      const x = w.x + ux * t - uy * half * side;
      const y = w.y + uy * t + ux * half * side;
      out.push({ x: x / aspect, y });
    }
  }
  return out;
}

/** Point in a convex (or any simple) polygon, by ray casting. */
function inside(poly: Pt[], p: Pt): boolean {
  let yes = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) yes = !yes;
  }
  return yes;
}
