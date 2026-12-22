// A small Stockfish wrapper for Node scripts: start the engine once, then ask
// for the top moves of a position. Used to check hand-made exercises.

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ENGINE = fileURLToPath(new URL("../node_modules/stockfish/bin/stockfish-19-lite-single.js", import.meta.url));

export interface Line {
  /** First move in UCI, e.g. "e2e4". */
  move: string;
  /** Centipawns for the side to move; null when a mate is seen. */
  cp: number | null;
  /** Moves to mate for the side to move (negative: getting mated); null otherwise. */
  mate: number | null;
  pv: string[];
}

export class Engine {
  private proc = spawn(process.execPath, [ENGINE], { stdio: ["pipe", "pipe", "inherit"] });
  private buf = "";
  private waiters: { test: (l: string) => boolean; resolve: () => void }[] = [];
  private lines: string[] = [];

  constructor() {
    this.proc.stdout.setEncoding("utf8");
    this.proc.stdout.on("data", (d: string) => {
      this.buf += d;
      let i: number;
      while ((i = this.buf.indexOf("\n")) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        this.lines.push(line);
        this.waiters = this.waiters.filter((w) => (w.test(line) ? (w.resolve(), false) : true));
      }
    });
  }

  private send(cmd: string) {
    this.proc.stdin.write(cmd + "\n");
  }

  private until(test: (l: string) => boolean): Promise<void> {
    return new Promise((resolve) => this.waiters.push({ test, resolve }));
  }

  async init(): Promise<void> {
    this.send("uci");
    await this.until((l) => l === "uciok");
    this.send("setoption name Hash value 64");
    this.send("isready");
    await this.until((l) => l === "readyok");
  }

  /** The best `multipv` moves after searching to `depth`. */
  async analyse(fen: string, depth = 18, multipv = 3): Promise<Line[]> {
    this.send("ucinewgame");
    this.send(`setoption name MultiPV value ${multipv}`);
    this.send(`position fen ${fen}`);
    this.lines = [];
    this.send(`go depth ${depth}`);
    await this.until((l) => l.startsWith("bestmove"));
    const best = new Map<number, Line>();
    for (const l of this.lines) {
      if (!l.startsWith("info") || !l.includes(" pv ") || !l.includes(" multipv ")) continue;
      const k = Number(l.match(/ multipv (\d+)/)![1]);
      const cp = l.match(/ score cp (-?\d+)/);
      const mate = l.match(/ score mate (-?\d+)/);
      const pv = l.slice(l.indexOf(" pv ") + 4).split(" ");
      best.set(k, { move: pv[0], cp: cp ? Number(cp[1]) : null, mate: mate ? Number(mate[1]) : null, pv });
    }
    return [...best.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
  }

  quit(): void {
    this.send("quit");
    this.proc.stdin.end();
  }
}

/** A comparable score for the side to move: mates dominate centipawns. */
export function scoreOf(l: Line): number {
  if (l.mate !== null) return l.mate > 0 ? 100000 - l.mate : -100000 - l.mate;
  return l.cp ?? 0;
}

export function fmt(l: Line): string {
  return l.mate !== null ? `#${l.mate}` : `${(l.cp! / 100).toFixed(2)}`;
}
