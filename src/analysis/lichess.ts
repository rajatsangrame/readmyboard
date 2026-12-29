// Links to Lichess's analysis board.

import { fenAt, nodeAt, sansTo, START_FEN, type Chapter, type Path } from "../study/tree";

/**
 * Lichess's analysis board with the line `path` is on, played out to its end,
 * opened at `path` and seen from `side`. Other variations are not sent.
 */
export function lichessAnalysisUrl(chapter: Chapter, path: Path, side: "white" | "black"): string {
  let end = path;
  while (nodeAt(chapter, end)?.children.length) end = [...end, 0];
  const base = "https://lichess.org/analysis";
  if (!end.length) return `${base}/${fenAt(chapter, []).replace(/ /g, "_")}?color=${side}`;

  // Lichess reads "_" as a space; a raw "#" would cut the address short.
  const moves = sansTo(chapter, end).map((san) => san.replace(/[+#]/g, "")).join("_");
  const custom = chapter.startFen !== START_FEN;
  const pgn = custom ? encodeURI(`[FEN "${chapter.startFen}"]\n\n`.replace(/ /g, "_")) + moves : moves;
  // Lichess counts half-moves from move 1, wherever the line starts.
  const [, turn, , , , fullmove] = chapter.startFen.split(" ");
  const startPly = custom ? (Math.max(1, Number(fullmove) || 1) - 1) * 2 + (turn === "b" ? 1 : 0) : 0;
  return `${base}/pgn/${pgn}?color=${side}#${startPly + path.length}`;
}
