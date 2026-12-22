// Stockfish, in a Web Worker, in the user's browser.
//
// This is the only thing in the app that judges a move. There is no server and
// no model involved: the numbers below are the engine's search output, which is
// also why running it costs nothing per user — it burns the user's own CPU.
//
// The worker file is the lite single-threaded build copied into public/engine
// by scripts/copy-engine.mjs; it needs no cross-origin-isolation headers.

const ENGINE_URL = "/engine/stockfish-19-lite-single.js";

export interface RawEval {
  /** Principal variation in UCI, when the engine reported one. */
  pv?: string[];
  /** Centipawns from the side-to-move's point of view; null when mate is seen. */
  cp: number | null;
  /** Mate distance from the side-to-move's point of view. */
  mate: number | null;
  /** Engine's choice, in UCI ("e2e4", "e7e8q"), or "" in a finished position. */
  best: string;
  depth: number;
}

type Pending = {
  resolve: (e: RawEval) => void;
  reject: (err: Error) => void;
  acc: { cp: number | null; mate: number | null; depth: number };
  /** Live callers want each depth as it lands, not just the final answer. */
  onInfo?: (e: RawEval) => void;
};

/**
 * One engine instance, driven strictly one command at a time.
 *
 * UCI is a line protocol with no request ids, so overlapping `go` commands are
 * impossible to tell apart. Everything is therefore queued.
 */
export class Engine {
  private worker: Worker | null = null;
  private booted: Promise<void> | null = null;
  private pending: Pending | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private dead = false;

  /** Loads the worker and waits for `uciok` / `readyok`. */
  boot(): Promise<void> {
    if (this.booted) return this.booted;
    this.booted = new Promise<void>((resolve, reject) => {
      let worker: Worker;
      try {
        worker = new Worker(ENGINE_URL);
      } catch (err) {
        reject(
          new Error(
            `Could not start the engine worker (${String(err)}). ` +
              "Run `npm install` so public/engine is populated.",
          ),
        );
        return;
      }
      this.worker = worker;

      // `includes`, not `startsWith`: some builds flush several tokens in one
      // message, so "uciok" can arrive glued to whatever followed it.
      let asked = false;
      const onBoot = (ev: MessageEvent) => {
        const chunk = String(ev.data ?? "");
        if (chunk.includes("uciok") && !asked) {
          asked = true;
          worker.postMessage("isready");
        }
        if (chunk.includes("readyok")) {
          worker.removeEventListener("message", onBoot);
          worker.addEventListener("message", this.onLine);
          resolve();
        }
      };
      worker.addEventListener("message", onBoot);
      worker.addEventListener("error", (e) => {
        this.dead = true;
        reject(new Error(`Engine failed to load: ${e.message}`));
      });

      worker.postMessage("uci");
    });
    return this.booted;
  }

  private onLine = (ev: MessageEvent) => {
    const p = this.pending;
    if (!p) return;
    // Normally one UCI line per message, but don't rely on it — a message that
    // carries several lines is parsed the same way.
    for (const line of String(ev.data ?? "").split(/\r?\n/)) {
      if (!line) continue;
      this.consume(line, p);
      if (this.pending !== p) return; // resolved on a bestmove
    }
  };

  private consume(line: string, p: Pending): void {
    if (line.includes("score ")) {
      // Bounds are provisional numbers from an aborted search window, not a
      // verdict, so they'd make a quiet move look like a swing.
      if (line.includes(" lowerbound") || line.includes(" upperbound")) return;
      const depth = /\bdepth (\d+)/.exec(line);
      const mate = /\bscore mate (-?\d+)/.exec(line);
      const cp = /\bscore cp (-?\d+)/.exec(line);
      if (depth && (mate || cp)) {
        p.acc.depth = Number(depth[1]);
        if (mate) {
          p.acc.mate = Number(mate[1]);
          p.acc.cp = null;
        } else if (cp) {
          p.acc.cp = Number(cp[1]);
          p.acc.mate = null;
        }
        const pv = /\bpv ([a-h][1-8][a-h][1-8][qrbn]?(?: \S+)*)/.exec(line);
        p.onInfo?.({
          cp: p.acc.cp,
          mate: p.acc.mate,
          best: pv ? pv[1].split(" ")[0] : "",
          depth: p.acc.depth,
          pv: pv ? pv[1].split(" ") : [],
        });
      }
    }

    const best = /\bbestmove\s+(\S+)/.exec(line);
    if (best) {
      this.pending = null;
      p.resolve({
        cp: p.acc.cp,
        mate: p.acc.mate,
        best: best[1] === "(none)" ? "" : best[1],
        depth: p.acc.depth,
      });
    }
  }

  /**
   * Evaluates one position. `movetime` is a hard budget in ms, which keeps a
   * long game's analysis predictable instead of depth-dependent.
   */
  evaluate(
    fen: string,
    movetime: number,
    onInfo?: (e: RawEval) => void,
  ): Promise<RawEval> {
    const run = async (): Promise<RawEval> => {
      if (this.dead) throw new Error("Engine stopped.");
      await this.boot();
      const worker = this.worker!;
      return new Promise<RawEval>((resolve, reject) => {
        const timer = setTimeout(
          () => {
            if (this.pending) {
              this.pending = null;
              reject(new Error("Engine timed out."));
            }
          },
          movetime + 10_000,
        );
        this.pending = {
          resolve: (e) => {
            clearTimeout(timer);
            resolve(e);
          },
          reject: (err) => {
            clearTimeout(timer);
            reject(err);
          },
          acc: { cp: null, mate: null, depth: 0 },
          onInfo,
        };
        worker.postMessage(`position fen ${fen}`);
        worker.postMessage(`go movetime ${movetime}`);
      });
    };

    // Serialize: each call waits for the previous one, however it ended.
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next;
  }

  stop(): void {
    this.worker?.postMessage("stop");
  }

  terminate(): void {
    this.dead = true;
    this.pending?.reject(new Error("Engine stopped."));
    this.pending = null;
    this.worker?.terminate();
    this.worker = null;
    this.booted = null;
  }
}

/** One engine for the whole page — booting it costs ~2MB of WASM. */
let shared: Engine | null = null;

export function sharedEngine(): Engine {
  if (!shared) shared = new Engine();
  return shared;
}
