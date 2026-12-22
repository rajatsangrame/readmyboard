// Speech output for the Play area: announces moves and game events in the
// recorded voice (clips.ts, played by clipPlayer.ts).
//
// Separate from src/tts.ts (the book's commentary reader), which reads any
// text with the browser's voice. This one queues announcements (so "Game
// started…" isn't cut off by the first move), reports when it is talking,
// and resolves a promise when each phrase is done.

import { sanToSpeech } from "./sanToSpeech";
import { planClips } from "./clips";
import { clipsOnServer, playClips, stopClips, warmClips } from "./clipPlayer";

export interface TtsSettings {
  /** Speak at all. */
  enabled: boolean;
  rate: number;
  volume: number;
}

const KEY = "play.tts";
const DEFAULTS: TtsSettings = { enabled: true, rate: 1, volume: 1 };

/** Web Audio, which plays the recorded voice. */
export const speechSupported = (): boolean => typeof window !== "undefined" && "AudioContext" in window;

export function loadTtsSettings(): TtsSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<TtsSettings>;
    return { enabled: saved.enabled ?? DEFAULTS.enabled, rate: saved.rate ?? DEFAULTS.rate, volume: saved.volume ?? DEFAULTS.volume };
  } catch {
    return { ...DEFAULTS };
  }
}

/** What happened to the last phrase, for the Test button. */
export interface SpeechOutcome {
  ok: boolean;
  /** Said, or why it wasn't. */
  detail: string;
}
let lastOutcome: SpeechOutcome | null = null;
export const speechOutcome = () => lastOutcome;

// One queue for every Speaker on the page, so two never talk at once.
let tail: Promise<void> = Promise.resolve();
/** Phrases queued or playing. */
let pending = 0;
/** Bumped by cancel(): phrases queued before it are dropped. */
let generation = 0;

export class Speaker {
  settings = loadTtsSettings();
  private speaking = false;

  constructor(private onSpeaking: (speaking: boolean) => void = () => {}) {
    if (speechSupported()) warmClips();
  }

  save(patch: Partial<TtsSettings>): void {
    this.settings = { ...this.settings, ...patch };
    localStorage.setItem(KEY, JSON.stringify(this.settings));
    if (!this.settings.enabled) this.cancel();
  }

  /** Says a move in words ("Knight takes f7, check"). */
  sayMove(san: string, opts: { interrupt?: boolean; force?: boolean } = {}): Promise<void> {
    return this.say(sanToSpeech(san), opts);
  }

  /**
   * Says `text` after anything already queued — or instead of it, with
   * `interrupt`. Resolves when it has been said (or dropped). `force` speaks
   * even when speech is switched off (the settings' "Test voice" button).
   * Text with no recording (clips.ts) isn't said: lastOutcome says why.
   */
  say(text: string, opts: { interrupt?: boolean; force?: boolean } = {}): Promise<void> {
    if (!speechSupported() || !text || (!this.settings.enabled && !opts.force)) return Promise.resolve();
    if (opts.interrupt) this.cancel();
    const gen = generation;
    pending++;
    this.setSpeaking(true);
    const run = async () => {
      if (gen !== generation) return;
      const have = await clipsOnServer();
      const steps = have ? planClips(text, have) : null;
      if (!steps) {
        lastOutcome = { ok: false, detail: have ? `there's no recording for “${text}”` : "the recorded voice couldn't be loaded" };
        console.warn(`Play speech: ${lastOutcome.detail}`);
        return;
      }
      if (gen !== generation) return;
      const ok = await playClips(steps, { volume: this.settings.volume, rate: this.settings.rate });
      lastOutcome = ok ? { ok: true, detail: "the recorded voice" } : { ok: false, detail: "the browser hasn't allowed sound yet (click on the page once)" };
    };
    const p = tail.then(run).finally(() => {
      pending--;
      if (!pending) this.setSpeaking(false);
    });
    tail = p.catch(() => undefined);
    return tail;
  }

  /** Stops what's being said, and drops what's waiting. */
  cancel(): void {
    generation++;
    stopClips();
  }

  private setSpeaking(on: boolean): void {
    if (on === this.speaking) return;
    this.speaking = on;
    this.onSpeaking(on);
  }
}
