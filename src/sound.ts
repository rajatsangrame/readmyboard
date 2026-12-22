/**
 * High-performance chess sound engine using official Lichess standard sound files.
 * Uses Web Audio API AudioBuffer for zero-latency, polyphonic playback.
 * Includes rate limiting and mute preference.
 */

let audioCtx: AudioContext | null = null;
let moveBuffer: AudioBuffer | null = null;
let captureBuffer: AudioBuffer | null = null;

let muted = typeof localStorage !== 'undefined' ? localStorage.getItem('mcs_muted') === '1' : false;
let lastSoundTime = 0;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
    }
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

async function loadBuffer(url: string): Promise<AudioBuffer | null> {
  const ctx = getAudioContext();
  if (!ctx) return null;
  try {
    const res = await fetch(url);
    const arrayBuffer = await res.arrayBuffer();
    return await ctx.decodeAudioData(arrayBuffer);
  } catch {
    return null;
  }
}

function initSounds() {
  if (typeof window === 'undefined') return;
  const ctx = getAudioContext();
  if (!ctx) return;

  loadBuffer('/sounds/move.mp3').then((buf) => {
    moveBuffer = buf;
  });
  loadBuffer('/sounds/capture.mp3').then((buf) => {
    captureBuffer = buf;
  });
}

// Window listeners: unlock audio context on first interaction
if (typeof window !== 'undefined') {
  initSounds();
  const unlock = () => {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    if (!moveBuffer || !captureBuffer) {
      initSounds();
    }
  };
  window.addEventListener('click', unlock, { once: true, passive: true });
  window.addEventListener('keydown', unlock, { once: true, passive: true });
  window.addEventListener('touchstart', unlock, { once: true, passive: true });
}

export function isMuted(): boolean {
  return muted;
}

export function setMuted(val: boolean): void {
  muted = val;
  try {
    localStorage.setItem('mcs_muted', val ? '1' : '0');
  } catch {}
}

export function toggleMute(): boolean {
  setMuted(!muted);
  return muted;
}

/**
 * Play official chess move or capture sound.
 */
export function playMoveSound(isCapture = false): void {
  if (muted) return;

  const now = performance.now();
  // Rate-limit consecutive sounds (at most once every 75ms)
  if (now - lastSoundTime < 75) return;
  lastSoundTime = now;

  const ctx = getAudioContext();
  if (!ctx) return;

  const buffer = isCapture ? captureBuffer : moveBuffer;

  if (buffer) {
    const source = ctx.createBufferSource();
    const gainNode = ctx.createGain();
    gainNode.gain.value = 0.85;
    source.buffer = buffer;
    source.connect(gainNode);
    gainNode.connect(ctx.destination);
    source.start(0);
  } else {
    const audio = new Audio(isCapture ? '/sounds/capture.mp3' : '/sounds/move.mp3');
    audio.volume = 0.85;
    audio.play().catch(() => {});
  }
}

/**
 * A soft, short tick: quieter than a move, for a quiet "yes, got it" (the
 * camera saw your opponent's move copied onto the real board). Made here,
 * no sound file: a brief high note that dies away at once.
 */
export function playTick(): void {
  if (muted) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(1900, t);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.12, t + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.07);
}
