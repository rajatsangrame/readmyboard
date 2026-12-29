import { expect, test } from "vitest";
import { chapterFromSans, emptyChapter, parseChapter } from "../study/tree";
import { lichessAnalysisUrl } from "./lichess";

const BASE = "https://lichess.org/analysis";

test("a game opens at the move on the board, without check signs", () => {
  const c = chapterFromSans(["e4", "e5", "Qh5", "Nc6", "Bc4", "Nf6", "Qxf7#"]);
  expect(lichessAnalysisUrl(c, [0, 0, 0], "black")).toBe(`${BASE}/pgn/e4_e5_Qh5_Nc6_Bc4_Nf6_Qxf7?color=black#3`);
});

test("in a variation, that variation is the line sent", () => {
  const c = parseChapter("1. e4 e5 (1... c5 2. Nf3) 2. Nc3 *");
  expect(lichessAnalysisUrl(c, [0, 1], "white")).toBe(`${BASE}/pgn/e4_c5_Nf3?color=white#2`);
});

test("a set-up position goes along, and its move number counts", () => {
  const fen = "4k3/8/8/8/8/8/4P3/4K3 b - - 0 10";
  const url = lichessAnalysisUrl(chapterFromSans(["Kd7", "e4"], { startFen: fen }), [0], "white");
  expect(url.endsWith("?color=white#20")).toBe(true);
  const sent = decodeURIComponent(new URL(url).pathname.split("/pgn/")[1]).replace(/_/g, " ");
  const back = parseChapter(sent);
  expect(back.startFen).toBe(fen);
  expect(back.root.children[0].data.san).toBe("Kd7");
});

test("a position without moves goes as a FEN", () => {
  const fen = "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1";
  expect(lichessAnalysisUrl(emptyChapter(fen), [], "black")).toBe(`${BASE}/4k3/8/8/8/8/8/4P3/4K3_w_-_-_0_1?color=black`);
});
