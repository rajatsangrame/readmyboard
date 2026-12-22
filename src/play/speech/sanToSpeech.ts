// SAN → something a speech synthesiser says clearly.
//
//   "Nxf7+"  → "Knight takes f7, check"
//   "exd4"   → "e takes d4"
//   "O-O"    → "Castles kingside"
//   "e8=Q#"  → "e8 promotes to queen, checkmate"
//   "Nbd2"   → "Knight b d2"
//
// With `spellFiles`, file letters become words ("bee", "dee", "ee") — "b",
// "d" and "e" sound alike from a laptop speaker across the room.

const PIECES: Record<string, string> = {
  N: "Knight",
  B: "Bishop",
  R: "Rook",
  Q: "Queen",
  K: "King",
};

const FILE_WORDS: Record<string, string> = {
  a: "ay",
  b: "bee",
  c: "see",
  d: "dee",
  e: "ee",
  f: "ef",
  g: "gee",
  h: "aitch",
};

export interface SpeechOptions {
  spellFiles?: boolean;
}

const SAN = /^([NBRQK])?([a-h])?([1-8])?(x)?([a-h])([1-8])(?:=?([NBRQ]))?$/;

/** Whether `san` is a move sanToSpeech can put into words (not just echo back). */
export function isMoveSan(san: string): boolean {
  const core = san.replace(/[+#!?]/g, "").replace(/\s*e\.p\.$/, "");
  return /^(O-O(-O)?|0-0(-0)?)$/.test(core) || SAN.test(core);
}

export function sanToSpeech(san: string, opts: SpeechOptions = {}): string {
  const file = (f: string) => (opts.spellFiles ? FILE_WORDS[f] : f);
  const square = (f: string, r: string) => (opts.spellFiles ? `${FILE_WORDS[f]} ${r}` : `${f}${r}`);

  const mate = san.includes("#");
  const check = !mate && san.includes("+");
  const core = san.replace(/[+#!?]/g, "").replace(/\s*e\.p\.$/, "");
  const suffix = mate ? ", checkmate" : check ? ", check" : "";

  if (/^(O-O-O|0-0-0)$/.test(core)) return `Castles queenside${suffix}`;
  if (/^(O-O|0-0)$/.test(core)) return `Castles kingside${suffix}`;

  const m = SAN.exec(core);
  if (!m) return san; // not SAN we know: say it as written
  const [, piece, fromFile, fromRank, capture, toFile, toRank, promo] = m;

  const words: string[] = [];
  if (piece) {
    words.push(PIECES[piece]);
    // Disambiguation: "Knight b d2", "Rook 1 e2".
    if (fromFile) words.push(file(fromFile));
    if (fromRank) words.push(fromRank);
  } else if (fromFile) {
    words.push(file(fromFile)); // the pawn's file: "e takes d4"
  }
  if (capture) words.push("takes");
  words.push(square(toFile, toRank));
  let text = words.join(" ");
  if (promo) text += `${capture ? "," : ""} promotes to ${PIECES[promo].toLowerCase()}`;
  return text + suffix;
}
