// Puts the hand detector the camera test uses into public/vision, so Vite
// serves it as static files and the camera picture never leaves the computer:
//  - MediaPipe's WebAssembly runtime, copied from node_modules;
//  - the hand model (~7.5MB), downloaded once from Google's public model store.
// Both are git-ignored. Without them the camera works, just with no hand check.
import { copyFileSync, mkdirSync, existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const from = join(root, "node_modules", "@mediapipe", "tasks-vision", "wasm");
const to = join(root, "public", "vision");
const MODEL = "hand_landmarker.task";
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

if (!existsSync(from)) {
  console.warn("[copy-vision] @mediapipe/tasks-vision not installed; skipping");
  process.exit(0);
}
mkdirSync(to, { recursive: true });
for (const f of ["vision_wasm_internal.js", "vision_wasm_internal.wasm"]) copyFileSync(join(from, f), join(to, f));
console.log("[copy-vision] copied the MediaPipe runtime to public/vision");

if (!existsSync(join(to, MODEL))) {
  try {
    const res = await fetch(MODEL_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    writeFileSync(join(to, MODEL), Buffer.from(await res.arrayBuffer()));
    console.log("[copy-vision] downloaded the hand model");
  } catch (err) {
    console.warn(`[copy-vision] couldn't download the hand model (${err}); the camera test will run without the hand check`);
  }
}
