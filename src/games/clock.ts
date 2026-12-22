// How long each move took, from the clocks chess.com writes into its PGNs:
// after every move, the mover's time left, as `{[%clk 0:09:58.5]}`.

/** Seconds from "H:MM:SS", "H:MM:SS.s" or "MM:SS". */
function clockSecs(s: string): number {
  return s.split(":").reduce((acc, part) => acc * 60 + Number(part), 0);
}

/**
 * Seconds each move took, one per move in `plies`, or null when the PGN has
 * no clock for every move (daily games, older games, other sites).
 *
 * A move's time is the mover's clock before it, less the clock after, plus
 * the increment the move earned. The first move of each side starts from the
 * time control's base.
 */
export function moveTimes(pgn: string, timeControl: string, plies: number): number[] | null {
  // Daily games ("1/259200") count days, not a running clock.
  const m = /^(\d+)(?:\+(\d+(?:\.\d+)?))?$/.exec(timeControl);
  if (!m) return null;
  const base = Number(m[1]);
  const inc = Number(m[2] ?? 0);

  // Only the movetext: a header never holds a clock, but skip them anyway.
  const body = pgn.replace(/^\[.*\]$/gm, "");
  const clocks = [...body.matchAll(/\[%clk\s+([\d:.]+)\]/g)].map((x) => clockSecs(x[1]));
  if (plies === 0 || clocks.length !== plies || clocks.some((c) => !Number.isFinite(c))) return null;

  return clocks.map((after, i) => {
    const before = i < 2 ? base : clocks[i - 2];
    // Rounded to tenths: the clocks are, and the sum would show float noise.
    return Math.max(0, Math.round((before - after + inc) * 10) / 10);
  });
}

/** "0.4s", "12s", "1:05": tenths only under ten seconds, where they matter. */
export function fmtMoveTime(secs: number): string {
  if (secs < 10) return `${secs.toFixed(1)}s`;
  if (secs < 60) return `${Math.floor(secs)}s`;
  const s = Math.floor(secs);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
