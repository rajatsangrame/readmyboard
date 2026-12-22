// Your Lichess preferences that the Play area follows — one source for the
// whole page (the camera, live and test, and the on-screen board).
// https://lichess.org/api#tag/Account/operation/account  (/api/account/preferences)

import { HttpError } from "./ndjson";
import type { LichessApi } from "./lichessApi";

/**
 * Lichess's "Promote to queen automatically": 1 never, 2 when premoving,
 * 3 always. Only "always" queens a normal move; otherwise you're asked —
 * which is also Lichess's default, used until (or unless) the setting is read.
 */
let autoQueenPref: number | null = null;
/** Why the setting couldn't be read, to show where it matters. */
let problem = "";
const listeners = new Set<() => void>();

export const prefs = {
  /** Promote to a queen without asking. */
  get autoQueen(): boolean {
    return autoQueenPref === 3;
  },
  /** "Lichess: always queen" etc., for a hint. */
  get label(): string {
    if (autoQueenPref === null) return problem ? "asks (couldn't read your Lichess setting)" : "asks";
    return autoQueenPref === 3 ? "always a queen (your Lichess setting)" : "asks which piece (your Lichess setting)";
  },
  get problem(): string {
    return problem;
  },
  onChange(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

/** Reads the preferences once (on connecting; they rarely change mid-game). */
export async function loadPrefs(api: LichessApi): Promise<void> {
  try {
    const r = await api.preferences();
    autoQueenPref = r.prefs?.autoQueen ?? null;
    problem = "";
  } catch (err) {
    autoQueenPref = null;
    const status = err instanceof HttpError ? err.status : 0;
    problem =
      status === 401 || status === 403
        ? "Log in with Lichess again to let the app read your promotion setting."
        : `Couldn't read your Lichess settings: ${(err as Error).message}`;
  }
  listeners.forEach((fn) => fn());
}
