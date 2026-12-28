// The three phases of a game, for the engine's verdicts: which phase a move
// belongs to, and which phases the user wants checked.

import type { GameAnalysis, Mistake, Phase } from "./types";

export const PHASES: Phase[] = ["opening", "middlegame", "endgame"];

export const PHASE_LABEL: Record<Phase, string> = {
  opening: "Opening",
  middlegame: "Middlegame",
  endgame: "Endgame",
};

/** The opening is the first 18 moves a side: what the opening report covers. */
export const OPENING_PLIES = 36;

/** Lichess's rule: an endgame has this many pieces or fewer, kings and pawns aside. */
const ENDGAME_PIECES = 6;

const pieceCount = (fen: string) => fen.split(" ")[0].replace(/[^qrbn]/gi, "").length;

/**
 * The phase of each move, given the position before it (index = ply). Once the
 * endgame starts it lasts, even if a pawn promotes.
 */
export function phasesOf(fens: string[]): Phase[] {
  let ending = false;
  return fens.map((fen, ply) => {
    if (ply < OPENING_PLIES) return "opening";
    ending ||= pieceCount(fen) <= ENDGAME_PIECES;
    return ending ? "endgame" : "middlegame";
  });
}

/** The phases a verdict covers. Verdicts from before phases existed cover the opening. */
export const checkedPhases = (a: GameAnalysis | undefined): Phase[] => (a ? a.phases ?? ["opening"] : []);

export const phaseOfMistake = (m: Mistake): Phase => m.phase ?? "opening";

export const needsAnalysis = (a: GameAnalysis | undefined, want: Phase[]): boolean => {
  const have = checkedPhases(a);
  return want.some((p) => !have.includes(p));
};

/** "opening", "opening and endgame", "opening, middlegame and endgame". */
export const phaseList = (phases: Phase[]): string =>
  PHASES.filter((p) => phases.includes(p))
    .join(", ")
    .replace(/, ([^,]*)$/, " and $1");

const PHASES_KEY = "mcs.games.phases";

/** The phases to check in every game. The opening always is: the report needs it. */
export function wantedPhases(): Phase[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PHASES_KEY) ?? "[]");
    return PHASES.filter((p) => p === "opening" || (Array.isArray(saved) && saved.includes(p)));
  } catch {
    return ["opening"];
  }
}

export function setWantedPhase(phase: Phase, on: boolean): void {
  const next = wantedPhases().filter((p) => p !== phase);
  if (on) next.push(phase);
  try {
    localStorage.setItem(PHASES_KEY, JSON.stringify(next));
  } catch {
    /* private mode */
  }
}
