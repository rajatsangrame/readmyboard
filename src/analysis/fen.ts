// Checking a position typed or built by hand, before the Analysis board uses it.
//
// Errors are short plain-English reasons, shown to the user as they edit.
// Details that can't be true are fixed rather than refused: castling rights
// whose king or rook has moved are dropped, and an impossible en-passant
// square becomes "-".

import { Chess, validateFen } from "chess.js";

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
export const EMPTY_BOARD = "8/8/8/8/8/8/8/8";

/** Does this text look like a FEN (rather than a PGN)? */
export const looksLikeFen = (text: string): boolean =>
  /^\s*[pnbrqkPNBRQK1-8]+(\/[pnbrqkPNBRQK1-8]+){7}(\s|$)/.test(text);

/** The board part as an 8×8 grid, rank 8 first; null if malformed. */
function grid(board: string): (string | null)[][] | null {
  const ranks = board.split("/");
  if (ranks.length !== 8) return null;
  const out: (string | null)[][] = [];
  for (const r of ranks) {
    const row: (string | null)[] = [];
    for (const ch of r) {
      if (/[1-8]/.test(ch)) for (let i = 0; i < Number(ch); i++) row.push(null);
      else if (/[pnbrqkPNBRQK]/.test(ch)) row.push(ch);
      else return null;
    }
    if (row.length !== 8) return null;
    out.push(row);
  }
  return out;
}

const at = (g: (string | null)[][], sq: string) => g[8 - Number(sq[1])][sq.charCodeAt(0) - 97];

/** Castling rights the pieces still allow: king and rook on their home squares. */
export function possibleCastling(board: string): Set<string> {
  const g = grid(board);
  const out = new Set<string>();
  if (!g) return out;
  if (at(g, "e1") === "K") {
    if (at(g, "h1") === "R") out.add("K");
    if (at(g, "a1") === "R") out.add("Q");
  }
  if (at(g, "e8") === "k") {
    if (at(g, "h8") === "r") out.add("k");
    if (at(g, "a8") === "r") out.add("q");
  }
  return out;
}

export type PositionCheck = { ok: true; fen: string } | { ok: false; error: string };

/**
 * Validates a FEN (a bare board part is fine: White to move, no castling)
 * and returns it normalized, or the reason it can't be played.
 */
export function checkPosition(input: string): PositionCheck {
  const parts = input.trim().split(/\s+/);
  const board = parts[0] ?? "";
  const g = grid(board);
  if (!g) return { ok: false, error: "That isn't a valid FEN: the board needs 8 ranks of 8 squares." };

  const count = (p: string) => g.flat().filter((x) => x === p).length;
  if (count("K") !== 1 || count("k") !== 1) return { ok: false, error: "Each side needs exactly one king." };
  if ([...g[0], ...g[7]].some((x) => x === "P" || x === "p"))
    return { ok: false, error: "Pawns can't stand on the first or last rank." };
  if (count("P") > 8 || count("p") > 8) return { ok: false, error: "A side can't have more than 8 pawns." };
  const white = g.flat().filter((x) => x && x === x.toUpperCase()).length;
  const black = g.flat().filter((x) => x && x === x.toLowerCase()).length;
  if (white > 16 || black > 16) return { ok: false, error: "A side can't have more than 16 pieces." };

  const turn = parts[1] === "b" ? "b" : "w";
  const allowed = possibleCastling(board);
  const castling = [...(parts[2] ?? "")].filter((c) => allowed.has(c)).join("") || "-";
  // En passant only right after a double step: the pawn that made it must be there.
  let ep = parts[3] ?? "-";
  if (ep !== "-") {
    const ok = /^[a-h][36]$/.test(ep) && (turn === "w" ? ep[1] === "6" && at(g, `${ep[0]}5`) === "p" : ep[1] === "3" && at(g, `${ep[0]}4`) === "P");
    if (!ok) ep = "-";
  }
  const half = /^\d+$/.test(parts[4] ?? "") ? parts[4] : "0";
  const full = /^[1-9]\d*$/.test(parts[5] ?? "") ? parts[5] : "1";
  const fen = [board, turn, castling, ep, half, full].join(" ");

  // The side that just moved can't have left its king in check.
  const other = [board, turn === "w" ? "b" : "w", castling, "-", half, full].join(" ");
  try {
    if (new Chess(other).isCheck()) {
      return { ok: false, error: `${turn === "w" ? "Black" : "White"} is in check, but it's ${turn === "w" ? "White" : "Black"}'s move.` };
    }
  } catch {
    /* reported below */
  }
  const v = validateFen(fen);
  if (!v.ok) return { ok: false, error: v.error ?? "That isn't a valid position." };
  return { ok: true, fen };
}
