// The recorded voice: every word and phrase the Play area says, as short
// clips made once with ElevenLabs (scripts/generate_voice.ts) and served from
// public/voice/. A sentence is said only when every part of it has a clip:
// whatever the Play area says must be in this list (clips.test.ts checks).
//
// Self-contained (no imports): the generation script imports this file as is.

export interface Clip {
  /** File name, without ".mp3". */
  key: string;
  /** The words it stands for, as the planner matches them: lowercase, no punctuation. */
  phrase: string;
  /**
   * The words as written, for making the clip. Where the voice misread them,
   * the (local, untracked) generation script asks for a respelling instead.
   */
  text: string;
}

const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"];
const RANK_WORDS = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight"];

/** Sentences and parts of sentences, as the app builds them (play/view.ts, camera/reader.ts, game.ts). */
const PHRASES: string[] = [
  // Moves (sanToSpeech)
  "Knight",
  "Bishop",
  "Rook",
  "Queen",
  "King",
  "takes",
  "check",
  "checkmate",
  "castles kingside",
  "castles queenside",
  "promotes to",
  // The a-file letter inside a phrase: said alone, the voice reads "a" as
  // "ah" or "uh", whatever it's spelled as. The longest phrase wins, so these
  // say "Rook a takes c8", "a takes b5", "Rook a d1" in one breath.
  "a takes",
  "Knight a takes",
  "Bishop a takes",
  "Rook a takes",
  "Queen a takes",
  "Knight a",
  "Bishop a",
  "Rook a",
  "Queen a",
  // Your move and your opponent's
  "Your move",
  "You played",
  "Your opponent played",
  "Your opponent offers a draw",
  // The camera, during a game
  "Not sent",
  "Put",
  "back",
  "Put it back",
  "Not your turn yet",
  "Which piece",
  "Which move",
  "Choose on the screen",
  "Check your board",
  "That move is out of turn",
  "The camera can't read it",
  "The move to copy is",
  "Did you play",
  "Answer on the screen",
  // Clock
  "One minute",
  "30 seconds",
  "10 seconds",
  // Settings
  "Sound check",
  // Start and end of a game (resultOf)
  "Game started",
  "Game started against",
  "Stockfish level",
  "You are white",
  "You are black",
  "Game over",
  "You won",
  "You lost",
  "Draw",
  "Game aborted",
  "Game cancelled",
  "the first move wasn't played in time",
  "White wins by checkmate",
  "Black wins by checkmate",
  "White resigned",
  "Black resigned",
  "White wins on time",
  "Black wins on time",
  "White wins",
  "Black wins",
  "the opponent left",
  "time ran out",
  "but no mating material",
  "stalemate",
  "agreed or by rule",
  "insufficient material",
];

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
const keyOf = (phrase: string) => phrase.replace(/ /g, "-");

export const CLIPS: Clip[] = [
  ...FILES.flatMap((f) => RANK_WORDS.map((_, i) => ({ key: `${f}${i + 1}`, phrase: `${f}${i + 1}`, text: `${f.toUpperCase()}${i + 1}.` }))),
  // Alone: a pawn's file ("e takes d4") and disambiguation ("Knight b d2", "Rook 1 e2"), and "Stockfish level 3".
  ...FILES.map((f) => ({ key: `file-${f}`, phrase: f, text: `${f.toUpperCase()}.` })),
  ...RANK_WORDS.map((w, i) => ({ key: `${i + 1}`, phrase: `${i + 1}`, text: `${w}.` })),
  ...PHRASES.map((p) => {
    const phrase = norm(p);
    return { key: keyOf(phrase), phrase, text: `${p[0].toUpperCase()}${p.slice(1)}.` };
  }),
];

/** One step of a spoken sentence: a clip, or a pause (ms) where the text had a comma or a full stop. */
export type ClipStep = { clip: string } | { pause: number };

/** Pauses between parts, at normal speed. */
export const PAUSE_COMMA = 140;
export const PAUSE_STOP = 300;

/** The file letters as "Spell file letters" says them ("bee", "dee"). */
const SPELLED: Record<string, string> = { ay: "a", bee: "b", see: "c", dee: "d", ee: "e", ef: "f", gee: "g", aitch: "h" };

const BY_WORDS = new Map(CLIPS.map((c) => [c.phrase, c.key]));
const LONGEST = Math.max(...CLIPS.map((c) => c.phrase.split(" ").length));

/** The words of one clause, with spelled files back to letters and "e 4" joined into the square "e4". */
function clauseWords(clause: string): string[] {
  const words = norm(clause)
    .split(" ")
    .filter(Boolean)
    .map((w) => SPELLED[w] ?? w);
  const out: string[] = [];
  for (const w of words) {
    const prev = out[out.length - 1];
    if (/^[1-8]$/.test(w) && prev && /^[a-h]$/.test(prev)) out[out.length - 1] = prev + w;
    else out.push(w);
  }
  return out;
}

/**
 * The clips that say `text`, in order, with pauses; or null if any part of it
 * has no clip (a player's name, a camera message there's no clip for).
 * `have`: the clips actually on the server, when known.
 */
export function planClips(text: string, have?: Set<string>): ClipStep[] | null {
  const steps: ClipStep[] = [];
  // Clauses end at , . ? ! ; : and dashes.
  const parts = text.split(/([,.?!;:—–]|\s-\s)/);
  for (let i = 0; i < parts.length; i += 2) {
    const words = clauseWords(parts[i]);
    const mark = parts[i + 1];
    let at = 0;
    while (at < words.length) {
      let found: string | undefined;
      let len = Math.min(LONGEST, words.length - at);
      for (; len > 0; len--) {
        found = BY_WORDS.get(words.slice(at, at + len).join(" "));
        if (found) break;
      }
      if (!found || (have && !have.has(found))) return null;
      steps.push({ clip: found });
      at += len;
    }
    if (mark && words.length) steps.push({ pause: mark === "," ? PAUSE_COMMA : PAUSE_STOP });
  }
  while (steps.length && "pause" in steps[steps.length - 1]) steps.pop();
  return steps.length ? steps : null;
}
