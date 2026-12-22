// The move list beside a Play board, in a game and in the camera test: one
// row per move number, like chess.com (the number, White's move, Black's),
// the last move on a highlight. At the row's end, as on chess.com, the time
// each move took: White's above Black's, each after a small bar (light for
// White, dark for Black) as wide as that time against the longest so far.

import { esc } from "../games/ui";
import { fmtMoveTime } from "../games/clock";

/**
 * The rows' HTML. `times` holds seconds per move, null (or missing) where
 * a move's time isn't known; those moves show none. `current` is the move on
 * the highlight (the last, unless you're looking back); each move carries its
 * index as data-ply, for clicking.
 */
export function moveRowsHtml(
  sans: string[],
  times: readonly (number | null | undefined)[] = [],
  current = sans.length - 1,
): string {
  const longest = Math.max(1, ...times.map((t) => t ?? 0));
  const mv = (k: number) =>
    sans[k]
      ? `<span class="pl-mv${k === current ? " pl-mv--last" : ""}" data-ply="${k}">${esc(sans[k])}</span>`
      : "<span></span>";
  const timed = (k: number) => (sans[k] ? { san: sans[k], t: times[k] } : undefined);
  let rows = "";
  for (let i = 0; i < sans.length; i += 2) {
    rows += `<div class="pl-mvrow"><span class="pl-mv-n">${i / 2 + 1}.</span>${mv(i)}${mv(i + 1)}${rowTimesHtml(timed(i), timed(i + 1), longest)}</div>`;
  }
  return rows;
}

type Timed = { san: string; t: number | null | undefined } | undefined;

/**
 * A row's end: White's time above Black's, each after its bar (`longest`
 * gives the full length). Also used by Games. Black's stays on the lower
 * line even when White's isn't known.
 */
export function rowTimesHtml(white: Timed, black: Timed, longest: number): string {
  const time = (m: Timed, side: "w" | "b") =>
    !m || m.t == null
      ? ""
      : `<span class="pl-mvt pl-mvt--${side}" title="${esc(fmtMoveTime(m.t))} on ${esc(m.san)}" style="--f:${(m.t / longest).toFixed(2)}">${fmtMoveTime(m.t)}</span>`;
  const b = time(black, "b");
  const w = time(white, "w") || (b ? `<span class="pl-mvt"></span>` : "");
  return `<span class="pl-mvts">${w}${b}</span>`;
}
