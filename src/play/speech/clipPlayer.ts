// Plays the recorded voice (clips.ts): each clip trimmed of its silence and
// laid end to end with Web Audio, so a move sounds like one phrase.
//
// public/voice/manifest.json lists the clips there are (written by the local
// scripts/generate_voice.ts); without it, Play says nothing.

import { CLIPS, type ClipStep } from "./clips";

const BASE = "/voice/";
/** Between two clips of one clause (ms, at normal speed). */
const GAP = 35;
/** Quieter than this is silence, when trimming a clip's ends. */
const SILENCE = 0.012;
/** Kept either side of the sound, so a word's soft start and end survive. */
const MARGIN_S = 0.025;

let ctx: AudioContext | null = null;
const audio = () => (ctx ??= new AudioContext());

let manifest: Promise<Set<string> | null> | null = null;
/** The clips on the server, or null if there are none (no manifest yet). */
export function clipsOnServer(): Promise<Set<string> | null> {
  manifest ??= fetch(`${BASE}manifest.json`, { cache: "no-cache" })
    .then((r) => (r.ok ? r.json() : null))
    .then((m: { keys?: string[] } | null) => (m?.keys?.length ? new Set(m.keys) : null))
    .catch(() => null);
  return manifest;
}

const buffers = new Map<string, Promise<AudioBuffer | null>>();

/** A clip, decoded and trimmed; null if it can't be had. */
function load(key: string): Promise<AudioBuffer | null> {
  let b = buffers.get(key);
  if (!b) {
    b = fetch(`${BASE}${key}.mp3`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${r.status}`))))
      .then((data) => audio().decodeAudioData(data))
      .then(trim)
      .catch(() => {
        buffers.delete(key); // try again next time
        return null;
      });
    buffers.set(key, b);
  }
  return b;
}

/** The clip without the silence the voice leaves before and after the word. */
function trim(buf: AudioBuffer): AudioBuffer {
  const n = buf.length;
  let first = n;
  let last = -1;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    let i = 0;
    while (i < first && Math.abs(d[i]) < SILENCE) i++;
    first = Math.min(first, i);
    let j = n - 1;
    while (j > last && Math.abs(d[j]) < SILENCE) j--;
    last = Math.max(last, j);
  }
  if (last < first) return buf;
  const margin = Math.round(MARGIN_S * buf.sampleRate);
  const from = Math.max(0, first - margin);
  const to = Math.min(n, last + margin + 1);
  const out = audio().createBuffer(buf.numberOfChannels, to - from, buf.sampleRate);
  for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c).subarray(from, to), c);
  return out;
}

/** Loads every clip in the background, so the first move isn't late. */
export function warmClips(): void {
  void clipsOnServer().then((have) => {
    if (!have) return;
    const keys = CLIPS.map((c) => c.key).filter((k) => have.has(k));
    let i = 0;
    const next = () => {
      // A few at a time, when the page is idle.
      for (const k of keys.slice(i, i + 8)) void load(k);
      i += 8;
      if (i < keys.length) setTimeout(next, 50);
    };
    next();
  });
}

let playing: { sources: AudioBufferSourceNode[]; done: () => void } | null = null;

/** Stops what's being said; its play() resolves at once. */
export function stopClips(): void {
  const p = playing;
  playing = null;
  if (!p) return;
  for (const s of p.sources) {
    try {
      s.stop();
    } catch {
      /* not started yet */
    }
  }
  p.done();
}

/**
 * Says the steps. Resolves true once said (or stopped), false if it couldn't
 * start: a clip missing, or the browser not letting the page play sound yet.
 */
export async function playClips(steps: ClipStep[], opts: { volume: number; rate: number }): Promise<boolean> {
  const keys = steps.flatMap((s) => ("clip" in s ? [s.clip] : []));
  const bufs = await Promise.all(keys.map(load));
  if (bufs.some((b) => !b)) return false;
  const ac = audio();
  if (ac.state !== "running") {
    // Resumes only after the page has been clicked; don't wait for that.
    await Promise.race([ac.resume().catch(() => undefined), new Promise((r) => setTimeout(r, 400))]);
    if ((ac.state as AudioContextState) !== "running") return false;
  }
  stopClips();
  const rate = opts.rate || 1;
  const gain = ac.createGain();
  gain.gain.value = opts.volume;
  gain.connect(ac.destination);
  const sources: AudioBufferSourceNode[] = [];
  let t = ac.currentTime + 0.03;
  let b = 0;
  let prevClip = false;
  for (const s of steps) {
    if ("pause" in s) {
      t += s.pause / 1000 / rate;
      prevClip = false;
      continue;
    }
    if (prevClip) t += GAP / 1000 / rate;
    const buf = bufs[b++]!;
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    src.connect(gain);
    src.start(t);
    sources.push(src);
    t += buf.duration / rate;
    prevClip = true;
  }
  return new Promise<boolean>((resolve) => {
    const me = {
      sources,
      done: () => {
        clearTimeout(timer);
        gain.disconnect();
        resolve(true);
      },
    };
    playing = me;
    const timer = setTimeout(
      () => {
        if (playing === me) playing = null;
        me.done();
      },
      (t - ac.currentTime) * 1000 + 30,
    );
  });
}
