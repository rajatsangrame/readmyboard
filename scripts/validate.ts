// Replays every study game's mainline through chess.js to catch any
// transcription error in a FEN or move. Run: npm run validate
import { Chess } from 'chess.js';
import { library } from '../src/data/library.ts';

function mainlineMoves(pgn: string): string[] {
  let body = pgn.replace(/\[[^\]]*\]/g, ' ');       // headers
  body = body.replace(/\{[^}]*\}/g, ' ');           // comments
  let prev: string;                                  // variations (nested)
  do { prev = body; body = body.replace(/\([^()]*\)/g, ' '); } while (body !== prev);
  body = body.replace(/(1-0|0-1|1\/2-1\/2|\*)/g, ' ');
  body = body.replace(/[!?]/g, '');
  body = body.replace(/\d+\.(\.\.)?/g, ' ');         // move numbers
  return body.split(/\s+/).filter(Boolean);
}

let ok = true;

const chapters = library.flatMap((b) => b.chapters);
const allGames = chapters.flatMap((ch) => ch.sections.flatMap((s) => s.games));
const allExercises = chapters.flatMap((ch) => ch.sections.flatMap((s) => s.exercises));

console.log('=== Study games ===');
for (const g of allGames) {
  const chess = new Chess(g.fen);
  const moves = mainlineMoves(g.pgn);
  process.stdout.write(`${g.white}-${g.black} [${moves.length} plies] `);
  let bad = false;
  for (const m of moves) {
    try { chess.move(m); }
    catch {
      ok = false; bad = true;
      console.log(`\n  ✗ illegal "${m}" after ${chess.history().length} plies\n    pos: ${chess.fen()}`);
      break;
    }
  }
  if (!bad) console.log('✓');
}

console.log('\n=== Exercises ===');
for (const e of allExercises) {
  const chess = new Chess(e.fen);
  if (chess.turn() !== e.sideToMove) {
    ok = false;
    console.log(`${e.label ?? `Position ${e.number}`}: ✗ sideToMove mismatch (fen says ${chess.turn()}, data says ${e.sideToMove})`);
    continue;
  }
  const legal = e.solution.every((san) => {
    const probe = new Chess(e.fen);
    try { probe.move(san); return true; } catch { return false; }
  });
  // replay the full solution line, if present
  let lineOk = true, lineInfo = '';
  if (e.line) {
    const chess = new Chess(e.fen);
    const sans = e.line.trim().split(/\s+/).filter((t) => !/^\d+\.*$/.test(t));
    for (const san of sans) {
      try { chess.move(san); }
      catch { lineOk = false; lineInfo = `illegal "${san}" after ${chess.history().length} plies`; break; }
    }
    if (lineOk) lineInfo = `${sans.length} plies ✓`;
  }
  const status = legal && lineOk ? '✓' : '✗';
  console.log(`${e.label ?? `Position ${e.number}`}: ${status}${legal ? '' : ' solution move illegal'}${e.line ? ' · line ' + lineInfo : ''}`);
  if (!legal || !lineOk) ok = false;
}

process.exit(ok ? 0 : 1);
