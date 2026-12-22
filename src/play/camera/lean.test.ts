import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import { boardToImage, type Pt } from "./homography";
import { clearly, coveredSquares, inferMove } from "./infer";
import { checkMove, type EmptyModel } from "./occupancy";
import { cameraPose, leanMap, leansFrom } from "./lean";
import { squareIndex } from "./squares";

const W = 800;
const H = 600;

/**
 * A camera at `at` (board squares; z above the board) looking at `look`, with
 * a lens of `f` pixels: where the board's corners (a1, h1, h8, a8) show.
 */
function cornersSeenFrom(at: [number, number, number], look: [number, number, number], f: number): Pt[] {
  const sub = (a: number[], b: number[]) => a.map((v, i) => v - b[i]);
  const norm = (a: number[]) => a.map((v) => v / Math.hypot(...a));
  const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const z = norm(sub(look, at)); // the camera's forward
  // "Up" in the picture: away from White for a camera at White's side; for one straight down, the board's y.
  const upHint = Math.abs(z[2]) > 0.99 ? [0, 1, 0] : [0, 0, 1];
  const x = norm(cross(z, upHint));
  const y = cross(z, x);
  const project = (p: number[]) => {
    const d = sub(p, at);
    const c = [dot(d, x), dot(d, y), dot(d, z)];
    return { x: W / 2 + (f * c[0]) / c[2], y: H / 2 + (f * c[1]) / c[2] };
  };
  return [
    [0, 0, 0],
    [8, 0, 0],
    [8, 8, 0],
    [0, 8, 0],
  ].map(project);
}

describe("where the camera is, from the corners", () => {
  it("measures a tilted camera's place and lens", () => {
    const pose = cameraPose(boardToImage(cornersSeenFrom([4, -8, 10], [4, 4, 0], 700)), W, H)!;
    expect(pose.measured).toBe(true);
    expect(pose.focal).toBeCloseTo(700, -1);
    expect(pose.foot.x).toBeCloseTo(4, 0);
    expect(pose.foot.y).toBeCloseTo(-8, 0);
    expect(pose.height).toBeCloseTo(10, 0);
  });

  it("finds the point below a camera looking straight down (its height from the usual lens)", () => {
    const f = 0.8 * W; // the lens it guesses
    const pose = cameraPose(boardToImage(cornersSeenFrom([4, 4, 14], [4, 4, 0], f)), W, H)!;
    expect(pose.measured).toBe(false);
    expect(pose.foot.x).toBeCloseTo(4, 1);
    expect(pose.foot.y).toBeCloseTo(4, 1);
    expect(pose.height).toBeCloseTo(14, 0);
  });

  it("finds it off-centre too", () => {
    const pose = cameraPose(boardToImage(cornersSeenFrom([2, 5, 13], [2, 5, 0], 0.8 * W)), W, H)!;
    expect(pose.foot.x).toBeCloseTo(2, 1);
    expect(pose.foot.y).toBeCloseTo(5, 1);
  });
});

describe("which squares a tall piece shows over", () => {
  const overhead = cameraPose(boardToImage(cornersSeenFrom([4, 4, 13], [4, 4, 0], 0.8 * W)), W, H)!;
  const side = cameraPose(boardToImage(cornersSeenFrom([4, -8, 10], [4, 4, 0], 700)), W, H)!;

  it("from straight above: outward from the middle, sideways too (the queen on g5 over h5)", () => {
    expect(leansFrom(overhead, squareIndex("g5"), "q")).toContain("h5");
    expect(leansFrom(overhead, squareIndex("g5"), "q")).not.toContain("f5");
    expect(leansFrom(overhead, squareIndex("b4"), "k")).toContain("a4");
    expect(leansFrom(overhead, squareIndex("g7"), "q")).toContain("h8"); // corner-wise
  });

  it("not at all in the middle, nor for a pawn", () => {
    expect(leansFrom(overhead, squareIndex("e4"), "q")).toEqual([]);
    expect(leansFrom(overhead, squareIndex("g5"), "p")).toEqual([]);
  });

  it("from White's side: up the board, away from the camera", () => {
    const l = leansFrom(side, squareIndex("e6"), "k");
    expect(l).toContain("e7");
    expect(l).not.toContain("e5");
    expect(l).not.toContain("d6");
  });
});

describe("reading the move with the lean (your Qxg5)", () => {
  const g = new Chess();
  for (const m of "e4 d6 c4 Nf6 d3 g6 Be2 Bg7 Nf3 O-O O-O c5 h3 Nc6 Na3 a6 Bd2 Re8 Bc3 e5 Ng5 Nh5 Bxh5".split(" ")) g.move(m);
  const fen = g.fen();
  const lean = leanMap(boardToImage(cornersSeenFrom([4, 4, 13], [4, 4, 0], 0.8 * W)), W, H);

  it("takes h5 changing too as the queen's top, and reads Qxg5 for sure", () => {
    expect(inferMove(fen, clearly("d8", "g5", "h5"))).toMatchObject({ kind: "none" }); // without: the old error
    expect(inferMove(fen, clearly("d8", "g5", "h5"), lean)).toMatchObject({ kind: "move", san: "Qxg5", sure: true });
  });

  it("but not a change on the side toward the camera", () => {
    expect(inferMove(fen, clearly("d8", "g5", "f5"), lean).kind).toBe("none");
  });
});

describe("a square left empty under a tall neighbour (your Bg4, the queen on g5 over h5)", () => {
  const g = new Chess();
  for (const m of "e4 d6 c4 Nf6 d3 g6 Be2 Bg7 Nf3 O-O O-O c5 h3 Nc6 Na3 a6 Bd2 Re8 Bc3 e5 Ng5 Nh5 Bxh5 Qxg5".split(" ")) g.move(m);
  const lean = leanMap(boardToImage(cornersSeenFrom([4, 4, 13], [4, 4, 0], 0.8 * W)), W, H);
  const after = new Chess(g.fen());
  after.move("Bg4");
  // The camera's view: h5 still looks occupied (the queen's crown), everything else as it should.
  const model = {
    judge: (_: Float32Array, sq: number) => ({ state: sq === squareIndex("h5") || after.board().flat().some((p) => p && squareIndex(p.square) === sq) ? "occupied" : "empty", own: true }),
  } as unknown as EmptyModel;
  const occ = (sq: string) => !!after.get(sq as never);

  it("knows the queen on g5 shows over h5", () => {
    expect(coveredSquares(lean, after)("h5")).toBe(true);
    expect(coveredSquares(lean, after)("f5")).toBe(false);
  });

  it("doesn't take h5 looking occupied as an argument against Bg4", () => {
    const changes = clearly("h5", "g4");
    expect(inferMove(g.fen(), changes, lean)).toMatchObject({ kind: "move", san: "Bg4", sure: true });
    expect(checkMove(model, new Float32Array(0), ["h5", "g4"], occ, changes).kind).toBe("contradicts"); // before: the question
    expect(checkMove(model, new Float32Array(0), ["h5", "g4"], occ, changes, coveredSquares(lean, after)).kind).toBe("fits");
  });
});
