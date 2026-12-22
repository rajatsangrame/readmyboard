// How a game ended, for the Games list: its last move and why it stopped,
// e.g. "41. Qxf7# · mate" or "38… Rd1 · resigned".

/** The last move in SAN with its number: "41. Qxf7#" (White) or "38… Rd1" (Black). */
export function lastMoveText(moves: string[]): string {
  if (!moves.length) return "";
  const i = moves.length - 1;
  const n = Math.floor(i / 2) + 1;
  return i % 2 === 0 ? `${n}. ${moves[i]}` : `${n}… ${moves[i]}`;
}

/**
 * Why the game stopped, in a word or two. chess.com writes it in the PGN's
 * Termination header ("beer_mug won by resignation", "Game drawn by
 * repetition"); without one, the player's own result code is the fallback
 * (it names the reason for losses and draws, but only "win" for wins).
 */
export function endReason(pgn: string, resultRaw: string): string {
  const t = /\[Termination "([^"]*)"\]/.exec(pgn)?.[1].toLowerCase() ?? "";
  if (t) {
    if (t.includes("checkmate")) return "mate";
    if (t.includes("resignation")) return "resigned";
    if (t.includes("abandon")) return "abandoned";
    if (t.includes("insufficient material") && t.includes("time")) return "time vs material";
    if (t.includes("time")) return "time";
    if (t.includes("agreement")) return "agreed";
    if (t.includes("repetition")) return "repetition";
    if (t.includes("stalemate")) return "stalemate";
    if (t.includes("insufficient")) return "no material";
    if (t.includes("50")) return "50 moves";
  }
  const byCode: Record<string, string> = {
    checkmated: "mate",
    resigned: "resigned",
    timeout: "time",
    abandoned: "abandoned",
    agreed: "agreed",
    repetition: "repetition",
    stalemate: "stalemate",
    insufficient: "no material",
    "50move": "50 moves",
    timevsinsufficient: "time vs material",
  };
  return byCode[resultRaw] ?? "";
}

/** "41. Qxf7# · mate": the last move and, if known, why the game ended there. */
export function endingText(moves: string[], pgn: string, resultRaw: string): string {
  return [lastMoveText(moves), endReason(pgn, resultRaw)].filter(Boolean).join(" · ");
}
