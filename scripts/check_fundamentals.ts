// Checks the Chess Fundamentals book (src/data/fundamentals.ts) with Stockfish.
//
// For every exercise:
//   - the position and its whole line are legal;
//   - every move the student must find is the engine's choice, clearly better
//     than any other (so the trainer, which accepts only the line's move, never
//     rejects an equally good one); extra accepted first moves in `solution`
//     must be just as good;
//   - every opponent reply is close to the engine's best;
//   - every numbered move in the explanation lands on the board (so a wrong
//     move the explanation analyses replays its refutation).
//
//   node --experimental-strip-types scripts/check_fundamentals.ts
//   node --experimental-strip-types scripts/check_fundamentals.ts drafts.json
//     (checks a JSON array of exercises instead, e.g. new positions)

import { readFileSync } from "node:fs";
import { Chess } from "chess.js";
import type { Exercise } from "../src/types.ts";
import { fundamentalsChapters } from "../src/data/fundamentals.ts";
import { linkMoves } from "../src/variations.ts";
import { Engine, fmt, scoreOf, type Line } from "./engine.ts";

const DEPTH = 20;
/** The move to find must beat every other move by this much (centipawns). */
const MARGIN = 150;
/** An opponent reply may be this much worse than the engine's best. */
const SLACK = 100;

const uci = (c: Chess, san: string) => {
  const m = new Chess(c.fen()).move(san);
  return m.from + m.to + (m.promotion ?? "");
};

const e = new Engine();
await e.init();
let problems = 0;
const fail = (id: string, msg: string) => {
  problems++;
  console.log(`  ✗ ${id}: ${msg}`);
};

const groups: { title: string; exercises: Exercise[] }[] = process.argv[2]
  ? [{ title: process.argv[2], exercises: JSON.parse(readFileSync(process.argv[2], "utf8")) }]
  : fundamentalsChapters.flatMap((ch) => ch.sections.map((s) => ({ title: `${ch.title} · ${s.title}`, exercises: s.exercises })));

{
  for (const s of groups) {
    console.log(`${s.title}`);
    for (const ex of s.exercises) {
      const line = (ex.line ?? ex.solution[0]).split(/\s+/).filter(Boolean);
      if (line[0] !== ex.solution[0]) fail(ex.id, `line starts ${line[0]}, solution ${ex.solution[0]}`);
      let c: Chess;
      try {
        c = new Chess(ex.fen);
      } catch (err) {
        fail(ex.id, `illegal FEN: ${(err as Error).message}`);
        continue;
      }
      if (c.turn() !== ex.sideToMove) fail(ex.id, `sideToMove ${ex.sideToMove} but FEN has ${c.turn()}`);

      const notes: string[] = [];
      for (let i = 0; i < line.length; i++) {
        const san = line[i];
        let move: string;
        try {
          move = uci(c, san);
        } catch {
          fail(ex.id, `move ${i + 1} (${san}) is illegal`);
          break;
        }
        const mine = i % 2 === 0;
        // Enough lines to see every accepted first move and the best rival.
        const lines: Line[] = await e.analyse(c.fen(), DEPTH, i === 0 ? Math.max(4, ex.solution.length + 2) : 4);
        const best = lines[0];
        const played = lines.find((l) => l.move === move);
        if (mine) {
          const ok = new Set([move, ...(i === 0 ? ex.solution.slice(1).map((s) => uci(c, s)) : [])]);
          const forced = c.moves().length === 1;
          const mates = new Chess(c.fen()).move(san).san.endsWith("#");
          if (!ok.has(best.move) && !mates) fail(ex.id, `${san}: engine prefers ${best.move} (${fmt(best)})`);
          const rival = lines.find((l) => !ok.has(l.move));
          const top = Math.min(...lines.filter((l) => ok.has(l.move)).map(scoreOf));
          if (rival && !forced && !mates && top - scoreOf(rival) < MARGIN)
            fail(ex.id, `${san} isn't clearly best: ${rival.move} scores ${fmt(rival)} vs ${fmt(best)}`);
          if (i === 0) for (const alt of ex.solution.slice(1)) {
            const l = lines.find((x) => x.move === uci(c, alt));
            if (!l || scoreOf(best) - scoreOf(l) > SLACK) fail(ex.id, `alternative ${alt} isn't as good as ${san}`);
          }
          notes.push(`${san} ${fmt(best)}${rival ? ` (next ${fmt(rival)})` : ""}`);
        } else {
          if (!played || scoreOf(best) - scoreOf(played) > SLACK)
            fail(ex.id, `reply ${san} is weak: best is ${best.move} (${fmt(best)})${played ? `, ${san} ${fmt(played)}` : ""}`);
          notes.push(`…${san}`);
        }
        c.move(san);
      }

      // Explanation moves must all land on the board.
      const { html, moves } = linkMoves(ex.explanation, ex.fen, line, []);
      const text = ex.explanation.replace(/<[^>]+>/g, " ");
      const numbered = (text.match(/(^|[\s(])\d+\.(\.\.)?(O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8])/g) ?? []).length;
      const placed = (html.match(/data-mv="\d+">\d+\./g) ?? []).length;
      for (const m of moves) {
        try {
          new Chess(m.fen);
        } catch {
          fail(ex.id, `explanation move leads to an invalid position`);
        }
      }
      if (placed < numbered) fail(ex.id, `explanation: only ${placed} of ${numbered} numbered moves land on the board`);
      console.log(`  ${ex.id.padEnd(22)} ${notes.join("  ")}   [${placed}/${numbered} linked]`);
    }
  }
}
e.quit();
if (problems) {
  console.log(`\n✗ ${problems} problem(s)`);
  process.exit(1);
}
console.log("\n✓ every exercise checks out");
