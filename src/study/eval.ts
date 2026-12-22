// Live engine evaluation for the study board.
//
// Deliberately its own Engine instance rather than the shared one: the games
// section's background queue holds that one for seconds at a time, and an eval
// bar that lags the board by a whole game's analysis is worse than none. The
// lite build is ~1.9MB and single-threaded, so a second worker costs one core
// while you're looking at a position.

import { Engine, type RawEval } from "../games/engine";
import { winPct } from "../games/analysis";
import { Chess } from "chess.js";

export interface EvalView {
  /** Centipawns from White's point of view. */
  cp: number | null;
  mate: number | null;
  depth: number;
  /** White's winning chances, 0–100, for the bar. */
  whitePct: number;
  /** Engine's line from this position, in SAN. */
  pvSan: string[];
  /** Still thinking. */
  running: boolean;
}

const MATE_CP = 10_000;

/** UCI moves → SAN, stopping at the first one the position won't allow. */
function pvToSan(fen: string, pv: string[], max = 6): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const uci of pv.slice(0, max)) {
    try {
      const move = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? uci[4] : undefined,
      });
      out.push(move.san);
    } catch {
      break;
    }
  }
  return out;
}

export class LiveEval {
  private engine = new Engine();
  /** Bumped on every request so stale results from the last one are dropped. */
  private token = 0;
  private current: string | null = null;

  /**
   * Evaluates `fen`, calling `onUpdate` at each depth the engine reports.
   * Calling again supersedes the previous position.
   */
  async analyse(
    fen: string,
    onUpdate: (view: EvalView) => void,
    movetime = 2500,
  ): Promise<void> {
    const mine = ++this.token;
    this.current = fen;
    // Cut the previous search short; it resolves and frees the queue.
    this.engine.stop();

    const blackToMove = fen.split(" ")[1] === "b";
    const toView = (e: RawEval, running: boolean): EvalView => {
      // The engine scores from the side to move; the bar is always White's.
      const sign = blackToMove ? -1 : 1;
      const cp = e.mate !== null ? null : (e.cp ?? 0) * sign;
      const mate = e.mate !== null ? e.mate * sign : null;
      const forPct = mate !== null ? (mate > 0 ? MATE_CP : -MATE_CP) : (cp ?? 0);
      return {
        cp,
        mate,
        depth: e.depth,
        whitePct: winPct(forPct),
        pvSan: pvToSan(fen, e.pv ?? []),
        running,
      };
    };

    // The final result (from `bestmove`) carries no line, so keep the deepest
    // one seen; otherwise the line vanishes when the search ends.
    let lastPv: string[] = [];
    try {
      const final = await this.engine.evaluate(fen, movetime, (info) => {
        if (mine !== this.token) return;
        if (info.pv?.length) lastPv = info.pv;
        onUpdate(toView(info, true));
      });
      if (mine !== this.token) return;
      onUpdate(toView({ ...final, pv: final.pv?.length ? final.pv : lastPv }, false));
    } catch {
      // Stopped, superseded, or the worker failed — leave the last view up.
    }
  }

  /** True when `fen` is the position currently being evaluated. */
  isCurrent(fen: string): boolean {
    return this.current === fen;
  }

  stop(): void {
    this.token++;
    this.engine.stop();
  }

  terminate(): void {
    this.token++;
    this.engine.terminate();
  }
}

/** "+1.24", "−0.30", "M4" — the label on the bar. */
export function formatEval(view: EvalView | null): string {
  if (!view) return "…";
  if (view.mate !== null) {
    return `${view.mate > 0 ? "" : "-"}M${Math.abs(view.mate)}`;
  }
  const pawns = (view.cp ?? 0) / 100;
  const abs = Math.abs(pawns);
  // One decimal once the lead is big: "+12.34" overruns the bar, and at that
  // point the second decimal is noise anyway.
  const digits = abs >= 10 ? 1 : 2;
  return `${pawns >= 0 ? "+" : "−"}${abs.toFixed(digits)}`;
}
