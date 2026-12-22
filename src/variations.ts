// Places every move printed in a practice book's solution text on the board.
//
// Ramesh writes analysis as prose with moves in it — "18.exd5!? … A3) 18...Qf6!
// 19.Qh7 Bd6–+." — not as PGN, so each move's starting position has to be
// worked out. A move is placed only if it is legal from the position chosen, so
// a clickable move always shows a real position; one that can't be placed stays
// plain text. The position is chosen by, in order:
//   1. continuing the line being read (the move number, if printed, must fit);
//   2. "( … )" replacing the move just played, as in PGN;
//   3. for a numbered move that starts a new line: every position seen so far in
//      the game at that move number where the move is legal, preferring the one
//      whose continuation stays legal longest, then the branch its label names
//      (A3 grows out of A, A243 out of A24), then the main line, then the most
//      recent. The main line is printed in bold on lines of its own ("17...Nh5!
//      18.Be3?!"); the bold is lost in the text, but a paragraph of nothing but
//      moves is that line — so it continues from main-line positions only.
// Analysis runs on across a game's tasks, so `context` carries positions forward.
import { Chess } from "chess.js";

export interface PlacedMove {
  /** Position before the move. */
  before: string;
  /** Position after the move. */
  fen: string;
  from: string;
  to: string;
}

interface Known {
  fen: string;
  /** Branch label being read when the position was reached ("" = main line). */
  label: string;
  /** On the game's main line: the task's own line, or a moves-only paragraph. */
  main: boolean;
}

/** Positions seen so far in one game, shared by its tasks in order. */
export type GameContext = Known[];

/** A token that reads as a move: optional number, SAN, then marks and evaluations. */
const MOVE =
  /^(\d+\.(\.\.)?)?(O-O(-O)?|0-0(-0)?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](=[QRBN])?)[+#]?[!?]*[+\-–=∞±∓µ³²#]*[.,;:]?$/;
const LABEL = /^([A-Z]\d*)\)$/;

const sanOf = (t: string) =>
  t
    .replace(/^\d+\.(\.\.)?/, "")
    .replace(/^0-0(-0)?/, (m) => m.replace(/0/g, "O"))
    .match(/^(O-O(-O)?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](=[QRBN])?)/)![0];
const numOf = (t: string) => {
  const m = t.match(/^(\d+)\.(\.\.)?/);
  return m ? `${m[1]}${m[2] ? "b" : "w"}` : null;
};
const plyKey = (fen: string) => {
  const p = fen.split(" ");
  return `${p[5]}${p[1]}`;
};
/** "A243" → "A24", "A" → "" (the main line). */
const parentLabel = (l: string) => (l.length > 1 ? l.slice(0, -1) : "");

function play(fen: string, san: string): { fen: string; from: string; to: string } | null {
  const c = new Chess(fen);
  try {
    const m = c.move(san);
    return { fen: c.fen(), from: m.from, to: m.to };
  } catch {
    return null;
  }
}

/**
 * Split text into words and brackets, keeping every separator so it can be
 * rebuilt. A branch label ("A3)") stays whole: its ")" closes nothing.
 */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const w of text.split(/(\s+)/)) {
    if (!w) continue;
    if (/^\s+$/.test(w) || LABEL.test(w)) out.push(w);
    else out.push(...w.split(/(\(|\))/).filter((t) => t !== ""));
  }
  return out;
}

/**
 * Place the moves of one task's solution. `tokens` is its text from tokenize();
 * the result is parallel to it (null = not a move, or not placeable).
 */
export function placeMoves(
  tokens: string[],
  taskFen: string,
  mainLine: string[],
  context: GameContext,
  /** Parallel to tokens: true inside a moves-only paragraph (the bold main line). */
  onMain: boolean[] = [],
): (PlacedMove | null)[] {
  context.push({ fen: taskFen, label: "", main: true });
  let p = taskFen;
  for (const san of mainLine) {
    const r = play(p, san);
    if (!r) break;
    p = r.fen;
    context.push({ fen: p, label: "", main: true });
  }

  const words = tokens.map((t, i) => [t, i] as const).filter(([t]) => !/^\s+$/.test(t));
  const out: (PlacedMove | null)[] = tokens.map(() => null);

  // How many of the moves after word k stay legal if word k is played from `fen`.
  const runFrom = (fen: string, k: number) => {
    let pos = play(fen, sanOf(words[k][0]))?.fen ?? null;
    let n = 0;
    for (let j = k + 1; pos && j < words.length && n < 12; j++) {
      const w = words[j][0];
      if (w === "(") {
        // skip a bracketed aside, e.g. "(check)" or a sub-variation
        let d = 1;
        while (d && ++j < words.length) d += words[j][0] === "(" ? 1 : words[j][0] === ")" ? -1 : 0;
        continue;
      }
      if (w === ")" || !MOVE.test(w)) break;
      const num = numOf(w);
      if (num && plyKey(pos) !== num) break;
      pos = play(pos, sanOf(w))?.fen ?? null;
      if (pos) n++;
      if (/[;:,]$/.test(w)) break;
    }
    return n;
  };

  let cur: string | null = null;
  let prev: string | null = null;
  let inLine = false;
  let label = "";
  let justLabelled = false;
  const stack: [string | null, string | null, boolean][] = [];

  for (let k = 0; k < words.length; k++) {
    const [w, ti] = words[k];
    if (w === "(") {
      stack.push([cur, prev, inLine]);
      cur = prev; // a variation replaces the move just played
      inLine = false;
      continue;
    }
    if (w === ")") {
      [cur, prev] = stack.pop() ?? [null, null, false];
      inLine = false;
      continue;
    }
    const lab = w.match(LABEL);
    if (lab) {
      label = lab[1];
      justLabelled = true;
      cur = null;
      inLine = false;
      continue;
    }
    const num = numOf(w);
    // Prose ("a nice square on c4", "the d6-pawn") is not a move.
    if (!MOVE.test(w) || (!num && !inLine)) {
      inLine = false;
      continue;
    }
    const san = sanOf(w);
    let from: string | null = null;
    let res: ReturnType<typeof play> = null;
    if (cur && (!num || plyKey(cur) === num)) {
      res = play(cur, san);
      from = cur;
    }
    if (!res && num) {
      const want = justLabelled ? parentLabel(label) : label;
      const seen = new Map<string, Known & { at: number }>();
      context.forEach((c, at) => {
        if (plyKey(c.fen) === num && play(c.fen, san)) seen.set(c.fen, { ...c, at, main: c.main || !!seen.get(c.fen)?.main });
      });
      let cands = [...seen.values()];
      // The bold main line only ever continues the main line.
      if (onMain[ti] && cands.some((c) => c.main)) cands = cands.filter((c) => c.main);
      const best = cands
        .map((c) => ({
          c,
          run: runFrom(c.fen, k),
          lab: c.label === want ? 2 : want.startsWith(c.label) ? 1 : 0,
        }))
        .sort(
          (a, b) =>
            b.run - a.run || b.lab - a.lab || Number(b.c.main) - Number(a.c.main) || b.c.at - a.c.at,
        )[0];
      if (best) {
        from = best.c.fen;
        res = play(from, san);
      }
    }
    justLabelled = false;
    if (res) {
      out[ti] = { ...res, before: from! };
      prev = from;
      cur = res.fen;
      // A move continues the main line only within a main-line paragraph, from a main-line position.
      const fromMain = !!from && context.some((c) => c.fen === from && c.main);
      context.push({ fen: res.fen, label, main: !!onMain[ti] && fromMain });
      inLine = true;
    } else {
      cur = null;
      inLine = false;
    }
    // A line ends at its punctuation ("…Bxc3;", "…Rd2–+."), but "18..." doesn't.
    if (/[;:,.]$/.test(w) && !/\.\.\.$/.test(w)) inLine = false;
  }
  return out;
}

/**
 * The solution HTML (<p>, <b> only, text already escaped) with every placed
 * move wrapped as <button class="mv" data-mv="N">, plus the placed moves by N.
 */
export function linkMoves(
  html: string,
  taskFen: string,
  mainLine: string[],
  context: GameContext,
): { html: string; moves: PlacedMove[] } {
  // Work on the text between tags; tags pass through untouched.
  const parts = html.split(/(<[^>]+>)/);
  const tokens: string[] = [];
  const owner: number[] = []; // token → index into parts
  const para: number[] = []; // token → paragraph number
  let pn = 0;
  parts.forEach((part, i) => {
    if (part === "<p>") pn++;
    if (part.startsWith("<")) return;
    for (const t of tokenize(part.replace(/&amp;/g, "&"))) {
      tokens.push(t);
      owner.push(i);
      para.push(pn);
    }
  });
  // A paragraph of nothing but moves (and their marks) is the bold main line.
  const movesOnly = new Map<number, boolean>();
  tokens.forEach((t, k) => {
    if (/^\s+$/.test(t)) return;
    const ok = MOVE.test(t) || /^[+\-–=∞±∓µ³²#!?]+$/.test(t);
    movesOnly.set(para[k], (movesOnly.get(para[k]) ?? true) && ok);
  });
  const onMain = tokens.map((_, k) => !!movesOnly.get(para[k]));
  const placed = placeMoves(tokens, taskFen, mainLine, context, onMain);
  const moves: PlacedMove[] = [];
  const rebuilt = parts.map((part) => (part.startsWith("<") ? part : ""));
  tokens.forEach((t, k) => {
    const text = t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const m = placed[k];
    rebuilt[owner[k]] += m ? `<button class="mv" data-mv="${moves.push(m) - 1}">${text}</button>` : text;
  });
  return { html: rebuilt.join(""), moves };
}
