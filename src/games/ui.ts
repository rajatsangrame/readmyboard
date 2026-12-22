// Small shared bits for the games views.

import { Chess } from "chess.js";

export const esc = (s: string): string =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c]!,
  );

export function fmtDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function fmtAgo(ms: number): string {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/** "1800" / "600+5" / "180" → "30 min", "10|5", "3 min". */
export function fmtTimeControl(tc: string): string {
  const [base, inc] = tc.split("+");
  const secs = Number(base);
  if (!Number.isFinite(secs)) return tc;
  const mins = secs % 60 === 0 ? `${secs / 60}` : `${(secs / 60).toFixed(1)}`;
  return inc ? `${mins}|${inc}` : `${mins} min`;
}

/**
 * A PGN for one position plus one move, which is what the viewer wants.
 * chess.js writes the [FEN]/[SetUp] headers itself when it starts from a FEN.
 */
export function pgnForPosition(fen: string, san?: string): string {
  const chess = new Chess(fen);
  if (san) {
    try {
      chess.move(san);
    } catch {
      /* engine gave a move this position doesn't allow — show the position */
    }
  }
  return chess.pgn();
}

export const orientationOf = (fen: string): "white" | "black" =>
  fen.split(" ")[1] === "b" ? "black" : "white";

/** Which move number a FEN is at, for "9...Nbd7" style labels. */
export function moveLabel(fen: string, san: string): string {
  const parts = fen.split(" ");
  const num = Number(parts[5]) || 1;
  return parts[1] === "b" ? `${num}...${san}` : `${num}.${san}`;
}

export const SEVERITY_LABEL: Record<string, string> = {
  blunder: "Blunder",
  mistake: "Mistake",
  inaccuracy: "Inaccuracy",
};

/** Debounce for the search box. */
export function debounce<T extends unknown[]>(
  fn: (...args: T) => void,
  ms: number,
): (...args: T) => void {
  let t: number | undefined;
  return (...args: T) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms) as unknown as number;
  };
}
