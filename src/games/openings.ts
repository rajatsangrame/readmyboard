// Turning a game into an opening label.
//
// chess.com puts [ECO "B90"] and [ECOUrl ".../openings/Sicilian-Defense-Najdorf"]
// in the PGN of nearly every rated game, so the full name is usually free. The
// work here is two things it doesn't give us:
//
//   1. a *family* ("Sicilian Defense") to group 23 different Najdorf sublines by;
//   2. a label for the games that have no ECO header at all (bullet, unrated,
//      aborted-then-resumed), which we take from the opening moves instead.

/** Where a name stops being the family and starts being the variation. */
const FAMILY_STOP = new Set([
  "defense",
  "defence",
  "opening",
  "game",
  "gambit",
  "attack",
  "system",
  "countergambit",
  "reversed",
]);

/** These still belong to the family: "Queens Gambit Declined", not "Queens Gambit". */
const FAMILY_CONTINUE = new Set(["declined", "accepted", "refused"]);

/**
 * "Sicilian-Defense-Najdorf-Variation" → "Sicilian Defense".
 * Falls back to the first two words when no stop word shows up.
 */
export function familyFromName(name: string): string {
  const words = name.replace(/[-_]+/g, " ").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "Unknown";

  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    out.push(words[i]);
    if (FAMILY_STOP.has(words[i].toLowerCase().replace(/[^a-z]/g, ""))) {
      const next = words[i + 1]?.toLowerCase().replace(/[^a-z]/g, "") ?? "";
      if (FAMILY_CONTINUE.has(next)) out.push(words[i + 1]);
      return out.join(" ");
    }
  }
  return words.slice(0, 2).join(" ");
}

/**
 * "https://www.chess.com/openings/Sicilian-Defense-Najdorf" → "Sicilian Defense Najdorf".
 *
 * chess.com tacks the moves onto deep lines ("...-Szabo-System-8.d5-Nb8"), so
 * the name is cut at the first move number.
 */
export function nameFromEcoUrl(url: string): string {
  const slug = url.split("/").filter(Boolean).pop() ?? "";
  const words = decodeURIComponent(slug)
    .replace(/\.\.\..*$/, "")
    .split("-");
  const moves = words.findIndex((w) => /^\d+\.?$|^\d+\.\S/.test(w));
  return (moves === -1 ? words : words.slice(0, moves))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Last resort when there's no ECO header: match the longest opening line that
 * prefixes the game. Deliberately small — it only has to name the families a
 * club player actually meets, not reproduce a full ECO database.
 */
const BOOK: Array<[string, string]> = [
  // 1.e4
  ["e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6", "Sicilian Defense Najdorf"],
  ["e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6", "Sicilian Defense Dragon"],
  ["e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6", "Sicilian Defense Taimanov"],
  ["e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6", "Sicilian Defense Accelerated Dragon"],
  ["e4 c5 Nf3 d6 Bb5+", "Sicilian Defense Moscow Variation"],
  ["e4 c5 Nf3 Nc6 Bb5", "Sicilian Defense Rossolimo Variation"],
  ["e4 c5 Nc3", "Sicilian Defense Closed"],
  ["e4 c5 c3", "Sicilian Defense Alapin Variation"],
  ["e4 c5 d4", "Sicilian Defense Smith-Morra Gambit"],
  ["e4 c5", "Sicilian Defense"],
  ["e4 e5 Nf3 Nc6 Bb5 a6", "Ruy Lopez Morphy Defense"],
  ["e4 e5 Nf3 Nc6 Bb5", "Ruy Lopez"],
  ["e4 e5 Nf3 Nc6 Bc4 Bc5", "Italian Game Giuoco Piano"],
  ["e4 e5 Nf3 Nc6 Bc4 Nf6", "Italian Game Two Knights Defense"],
  ["e4 e5 Nf3 Nc6 Bc4", "Italian Game"],
  ["e4 e5 Nf3 Nc6 d4", "Scotch Game"],
  ["e4 e5 Nf3 Nf6", "Petrov Defense"],
  ["e4 e5 Nf3 d6", "Philidor Defense"],
  ["e4 e5 Nc3", "Vienna Game"],
  ["e4 e5 f4", "Kings Gambit"],
  ["e4 e5 Bc4", "Bishops Opening"],
  ["e4 e5", "Open Game"],
  ["e4 e6 d4 d5 Nc3 Nf6", "French Defense Classical"],
  ["e4 e6 d4 d5 Nc3 Bb4", "French Defense Winawer"],
  ["e4 e6 d4 d5 Nd2", "French Defense Tarrasch"],
  ["e4 e6 d4 d5 e5", "French Defense Advance"],
  ["e4 e6 d4 d5 exd5", "French Defense Exchange"],
  ["e4 e6", "French Defense"],
  ["e4 c6 d4 d5 Nc3", "Caro-Kann Defense Main Line"],
  ["e4 c6 d4 d5 e5", "Caro-Kann Defense Advance"],
  ["e4 c6 d4 d5 exd5", "Caro-Kann Defense Exchange"],
  ["e4 c6", "Caro-Kann Defense"],
  ["e4 d5", "Scandinavian Defense"],
  ["e4 Nf6", "Alekhine Defense"],
  ["e4 d6", "Pirc Defense"],
  ["e4 g6", "Modern Defense"],
  ["e4 b6", "Owen Defense"],
  ["e4 Nc6", "Nimzowitsch Defense"],
  // 1.d4
  ["d4 d5 c4 e6 Nc3 Nf6", "Queens Gambit Declined"],
  ["d4 d5 c4 e6", "Queens Gambit Declined"],
  ["d4 d5 c4 c6", "Slav Defense"],
  ["d4 d5 c4 dxc4", "Queens Gambit Accepted"],
  ["d4 d5 c4", "Queens Gambit"],
  ["d4 d5 Nf3", "Queens Pawn Game"],
  ["d4 Nf6 c4 e6 Nc3 Bb4", "Nimzo-Indian Defense"],
  ["d4 Nf6 c4 e6 Nf3 b6", "Queens Indian Defense"],
  ["d4 Nf6 c4 e6 g3", "Catalan Opening"],
  ["d4 Nf6 c4 g6 Nc3 Bg7 e4", "Kings Indian Defense"],
  ["d4 Nf6 c4 g6 Nc3 d5", "Grunfeld Defense"],
  ["d4 Nf6 c4 g6", "Kings Indian Defense"],
  ["d4 Nf6 c4 c5", "Benoni Defense"],
  ["d4 Nf6 c4 e6", "Indian Game"],
  ["d4 Nf6 Bg5", "Trompowsky Attack"],
  ["d4 Nf6 Nf3 g6", "Kings Indian Defense"],
  ["d4 Nf6", "Indian Game"],
  ["d4 f5", "Dutch Defense"],
  ["d4 e6", "Queens Pawn Game"],
  ["d4 d6", "Modern Defense"],
  ["d4 g6", "Modern Defense"],
  // Flank
  ["c4 e5", "English Opening Reversed Sicilian"],
  ["c4 c5", "English Opening Symmetrical"],
  ["c4 Nf6", "English Opening Anglo-Indian"],
  ["c4", "English Opening"],
  ["Nf3 d5 g3", "Kings Indian Attack"],
  ["Nf3 Nf6 c4", "English Opening"],
  ["Nf3", "Zukertort Opening"],
  ["b3", "Nimzo-Larsen Attack"],
  ["g3", "Hungarian Opening"],
  ["f4", "Birds Opening"],
  ["b4", "Polish Opening"],
  ["e4", "Kings Pawn Opening"],
  ["d4", "Queens Pawn Opening"],
];

/** Longest line first, so the most specific label wins. */
const BOOK_SORTED = [...BOOK].sort(
  (a, b) => b[0].split(" ").length - a[0].split(" ").length,
);

/** The set of positions-by-move-prefix we consider "still theory". */
const BOOK_PREFIXES = new Set(BOOK.map(([line]) => line));

export function nameFromMoves(moves: string[]): string {
  const head = moves.slice(0, 12).join(" ");
  for (const [line, name] of BOOK_SORTED) {
    if (head === line || head.startsWith(line + " ")) return name;
  }
  return "Irregular Opening";
}

/**
 * Is this move still inside the bundled book? Used to keep "you deviated from
 * theory on move 4" out of the blunder list — a shallow engine dislikes plenty
 * of perfectly sound main-line moves.
 */
export function isBookPly(moves: string[], ply: number): boolean {
  const played = moves.slice(0, ply + 1).join(" ");
  for (const line of BOOK_PREFIXES) {
    if (line === played || line.startsWith(played + " ")) return true;
  }
  return false;
}

export interface OpeningLabel {
  eco?: string;
  ecoUrl?: string;
  name: string;
  family: string;
}

/** Headers first, moves as the fallback. */
export function classifyOpening(
  headers: Record<string, string>,
  moves: string[],
): OpeningLabel {
  const eco = headers.ECO?.trim() || undefined;
  const ecoUrl = headers.ECOUrl?.trim() || undefined;
  const name = ecoUrl ? nameFromEcoUrl(ecoUrl) : nameFromMoves(moves);
  return { eco, ecoUrl, name, family: familyFromName(name) };
}
