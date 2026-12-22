/**
 * Text-to-Speech module using the free Web Speech API.
 * Auto-reads chess commentary aloud when enabled.
 */

const STORAGE_KEY = "mcs_tts";

let enabled =
  typeof localStorage !== "undefined"
    ? localStorage.getItem(STORAGE_KEY) === "1"
    : false;

/** Strip HTML tags and chess notation noise for cleaner speech. */
function cleanForSpeech(text: string): string {
  // Remove HTML tags
  let clean = text.replace(/<[^>]*>/g, " ");
  // Decode common HTML entities
  clean = clean
    .replace(/&amp;/g, "and")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&#\d+;/g, "");
  // Expand common chess abbreviations for more natural speech
  clean = clean
    .replace(/\bNf(\d)/g, "Knight f$1")
    .replace(/\bNe(\d)/g, "Knight e$1")
    .replace(/\bNd(\d)/g, "Knight d$1")
    .replace(/\bNc(\d)/g, "Knight c$1")
    .replace(/\bNb(\d)/g, "Knight b$1")
    .replace(/\bNa(\d)/g, "Knight a$1")
    .replace(/\bBx([a-h]\d)/g, "Bishop takes $1")
    .replace(/\bNx([a-h]\d)/g, "Knight takes $1")
    .replace(/\bRx([a-h]\d)/g, "Rook takes $1")
    .replace(/\bQx([a-h]\d)/g, "Queen takes $1")
    .replace(/\bKx([a-h]\d)/g, "King takes $1")
    .replace(/\bO-O-O/g, "queenside castle")
    .replace(/\bO-O/g, "kingside castle");
  // Collapse extra whitespace
  clean = clean.replace(/\s+/g, " ").trim();
  return clean;
}

export function isTtsEnabled(): boolean {
  return enabled;
}

export function setTtsEnabled(val: boolean): void {
  enabled = val;
  try {
    localStorage.setItem(STORAGE_KEY, val ? "1" : "0");
  } catch {}
  if (!val) {
    stopSpeaking();
  }
}

export function toggleTts(): boolean {
  setTtsEnabled(!enabled);
  return enabled;
}

/** Stop any currently playing speech. */
export function stopSpeaking(): void {
  if (typeof window !== "undefined" && window.speechSynthesis) {
    window.speechSynthesis.cancel();
  }
}

/**
 * Speak the given text if TTS is enabled.
 * Cancels any in-progress speech first.
 */
export function speak(text: string): void {
  if (!enabled) return;
  if (typeof window === "undefined" || !window.speechSynthesis) return;

  const clean = cleanForSpeech(text);
  if (!clean) return;

  // Cancel previous utterance
  window.speechSynthesis.cancel();

  const utterance = new SpeechSynthesisUtterance(clean);
  utterance.rate = 1.0;
  utterance.pitch = 1.0;
  utterance.volume = 0.9;

  // Try to pick a good English voice
  const voices = window.speechSynthesis.getVoices();
  const preferred = voices.find(
    (v) =>
      v.lang.startsWith("en") &&
      (v.name.includes("Samantha") ||
        v.name.includes("Google") ||
        v.name.includes("Daniel") ||
        v.name.includes("Karen")),
  );
  if (preferred) {
    utterance.voice = preferred;
  } else {
    const english = voices.find((v) => v.lang.startsWith("en"));
    if (english) utterance.voice = english;
  }

  window.speechSynthesis.speak(utterance);
}

/**
 * Speak text only if TTS is enabled. Convenience alias.
 */
export function speakIfEnabled(text: string): void {
  speak(text);
}
