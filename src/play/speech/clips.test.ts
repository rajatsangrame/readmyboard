import { describe, expect, it } from "vitest";
import { CLIPS, PAUSE_COMMA, PAUSE_STOP, planClips } from "./clips";
import { sanToSpeech } from "./sanToSpeech";

const keys = (text: string) => planClips(text)?.map((s) => ("clip" in s ? s.clip : `|${s.pause}`));

describe("clip list", () => {
  it("has unique keys and phrases", () => {
    expect(new Set(CLIPS.map((c) => c.key)).size).toBe(CLIPS.length);
    expect(new Set(CLIPS.map((c) => c.phrase)).size).toBe(CLIPS.length);
  });

  it("uses file-safe keys", () => {
    for (const c of CLIPS) expect(c.key).toMatch(/^[a-z0-9-]+$/);
  });
});

describe("planClips", () => {
  it("says a move as its parts", () => {
    expect(keys("Knight takes f7, check")).toEqual(["knight", "takes", "f7", `|${PAUSE_COMMA}`, "check"]);
    expect(keys("e takes d4")).toEqual(["file-e", "takes", "d4"]);
    expect(keys("Rook 1 e2")).toEqual(["rook", "1", "e2"]);
    // The a-file letter goes with its neighbour: alone, the voice says "ah".
    expect(keys(sanToSpeech("Raxc8"))).toEqual(["rook-a-takes", "c8"]);
    expect(keys(sanToSpeech("axb5"))).toEqual(["a-takes", "b5"]);
    expect(keys(sanToSpeech("Rad1"))).toEqual(["rook-a", "d1"]);
    expect(keys(sanToSpeech("Rexc8"))).toEqual(["rook", "file-e", "takes", "c8"]);
    expect(keys("Castles kingside")).toEqual(["castles-kingside"]);
    expect(keys("e8 promotes to queen, checkmate")).toEqual(["e8", "promotes-to", "queen", `|${PAUSE_COMMA}`, "checkmate"]);
  });

  it("reads spelled files back as letters", () => {
    expect(keys("ee takes dee 4")).toEqual(["file-e", "takes", "d4"]);
    expect(keys("Bishop bee 5")).toEqual(["bishop", "b5"]);
  });

  it("prefers the longest phrase", () => {
    expect(keys("Check your board. That move is out of turn.")).toEqual([
      "check-your-board",
      `|${PAUSE_STOP}`,
      "that-move-is-out-of-turn",
    ]);
  });

  it("gives up on anything without a clip", () => {
    expect(planClips("Game started against Magnus. You are white.")).toBeNull();
    expect(planClips("")).toBeNull();
  });

  it("gives up when a clip isn't on the server", () => {
    expect(planClips("Knight f3", new Set(["knight"]))).toBeNull();
    expect(planClips("Knight f3", new Set(["knight", "f3"]))).not.toBeNull();
  });

  // Every move, as both settings say it: all of it must be recorded.
  it("covers every move", () => {
    const sans: string[] = ["O-O", "O-O-O", "O-O+", "O-O-O#"];
    for (const f of "abcdefgh")
      for (const r of "12345678") {
        const sq = f + r;
        sans.push(sq, `${f}x${sq}`, `Nx${sq}+`, `R1${sq}`, `Nb${sq}#`, `Qh4x${sq}`);
        for (const p of "NBRQK") sans.push(p + sq);
      }
    for (const f of "abcdefgh") for (const p of "QRBN") sans.push(`${f}8=${p}`, `${f}xb1=${p}+`);
    for (const san of sans)
      for (const spellFiles of [false, true]) {
        const text = sanToSpeech(san, { spellFiles });
        expect(planClips(text), `${san} → ${text}`).not.toBeNull();
      }
  });

  // What play/view.ts, camera/reader.ts and game.ts say, besides moves.
  it.each([
    "Your opponent offers a draw.",
    "Your opponent played Knight c6.",
    "Not sent.",
    "Not sent. Put Knight f3 back.",
    "You played e4",
    "Not your turn yet. Put it back.",
    "Which piece? Choose on the screen.",
    "Which move? Choose on the screen.",
    "Check your board. That move is out of turn.",
    "Check your board. The camera can't read it.",
    "Check your board. The move to copy is e takes d5.",
    "Did you play Bishop b5? Answer on the screen.",
    "One minute",
    "30 seconds",
    "10 seconds",
    "Sound check. Knight f3.",
    "Knight takes f7, check. e takes d4. Castles kingside.",
    "Game started against Stockfish level 3. You are white. Your move.",
    "Game started. You are black. Your opponent played Knight f3.",
    "Game started against Stockfish level 8. You are black. Your opponent played e4.",
    "Game over. You won, White wins by checkmate.",
    "Game over. You lost, Black resigned.",
    "Game over. You won, Black wins on time.",
    "Game over. Draw, time ran out, but no mating material.",
    "Game over. You lost, White wins — the opponent left.",
    "Game over. Draw, stalemate.",
    "Game over. Draw, agreed or by rule.",
    "Game over. Draw, insufficient material.",
    "Game over. Game aborted.",
    "Game over. Game cancelled, the first move wasn't played in time.",
    "Game over. Game over.",
  ])("says %s", (text) => {
    expect(planClips(text)).not.toBeNull();
  });
});
