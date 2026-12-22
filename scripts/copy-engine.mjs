// Copies the single-threaded Stockfish WASM build into public/ so Vite serves
// it as a plain static file (and so Vercel has it after `npm install`).
//
// We use the *lite, single-threaded* flavour deliberately: ~1.9MB instead of
// ~94MB, and it needs no COOP/COEP cross-origin-isolation headers, so the app
// stays a plain static deploy. It is still far stronger than any human.
import { copyFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const from = join(root, "node_modules", "stockfish", "bin");
const to = join(root, "public", "engine");

const FILES = ["stockfish-19-lite-single.js", "stockfish-19-lite-single.wasm"];

if (!existsSync(from)) {
  console.warn("[copy-engine] stockfish package not installed; skipping");
  process.exit(0);
}
mkdirSync(to, { recursive: true });
for (const f of FILES) copyFileSync(join(from, f), join(to, f));
console.log(`[copy-engine] copied ${FILES.length} files to public/engine`);
