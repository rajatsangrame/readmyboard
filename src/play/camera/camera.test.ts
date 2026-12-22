import { describe, expect, it } from "vitest";
import { Chess } from "chess.js";
import { apply, boardToImage, homography, type Pt } from "./homography";
import { leanMap } from "./lean";
import { castlingShape, clearly, inferAfter, inferMove, leanFromFront, outOfTurn, touched, WEAK } from "./infer";
import { forearm, handOnBoard } from "./hands";
import { checkMove, checkPosition, copyFits, EmptyModel, leanFit, looksSetUp, mismatchText, piecesFlipped } from "./occupancy";
import { findTurn, TURNS } from "./turn";
import { changedSquares, changeThreshold, findShift, squareName, sample, samplePoints, squareDiffs, squareIndex, type Frame } from "./squares";

const START = new Chess().fen();

describe("homography", () => {
  it("maps the four corners exactly, and the middle in perspective", () => {
    const img: Pt[] = [
      { x: 100, y: 400 },
      { x: 500, y: 420 },
      { x: 430, y: 120 },
      { x: 160, y: 110 },
    ];
    const H = boardToImage(img);
    const back = [
      { x: 0, y: 0 },
      { x: 8, y: 0 },
      { x: 8, y: 8 },
      { x: 0, y: 8 },
    ].map((p) => apply(H, p));
    back.forEach((p, i) => {
      expect(p.x).toBeCloseTo(img[i].x, 6);
      expect(p.y).toBeCloseTo(img[i].y, 6);
    });
    // The centre isn't the average of the corners when the far side is smaller.
    const c = apply(H, { x: 4, y: 4 });
    expect(c.y).toBeGreaterThan(200);
  });

  it("refuses three corners in a line", () => {
    expect(() =>
      homography(
        [
          { x: 0, y: 0 },
          { x: 8, y: 0 },
          { x: 8, y: 8 },
          { x: 0, y: 8 },
        ],
        [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
          { x: 2, y: 2 },
          { x: 3, y: 3 },
        ],
      ),
    ).toThrow();
  });
});

describe("inferMove", () => {
  it("finds a quiet move from its two squares", () => {
    expect(inferMove(START, clearly("e2", "e4"))).toMatchObject({ kind: "move", san: "e4", uci: "e2e4" });
    expect(inferMove(START, clearly("f3", "g1"))).toMatchObject({ kind: "move", san: "Nf3" });
  });

  it("finds castling from four squares, not a king step", () => {
    const fen = "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1";
    expect(inferMove(fen, clearly("e1", "f1", "g1", "h1"))).toMatchObject({ kind: "move", san: "O-O" });
    expect(inferMove(fen, clearly("e1", "d1", "c1", "a1"))).toMatchObject({ kind: "move", san: "O-O-O" });
    expect(inferMove(fen, clearly("e1", "f1"))).toMatchObject({ kind: "move", san: "Kf1" });
  });

  it("finds en passant from three squares", () => {
    const fen = "4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1";
    expect(inferMove(fen, clearly("e5", "d6", "d5"))).toMatchObject({ kind: "move", san: "exd6" });
  });

  it("asks which piece for a promotion", () => {
    const r = inferMove("8/4P3/8/8/8/8/k7/4K3 w - - 0 1", clearly("e7", "e8"));
    expect(r.kind).toBe("ambiguous");
    expect(r.kind === "ambiguous" && r.options.sort()).toEqual(["e8=B", "e8=N", "e8=Q", "e8=R"]);
  });

  it("never guesses: an illegal or partial change is unclear", () => {
    expect(inferMove(START, clearly("e2")).kind).toBe("none"); // a piece lifted, not yet put down
    expect(inferMove(START, clearly("e2", "e5")).kind).toBe("none"); // not legal
    expect(inferMove(START, clearly("e2", "e4", "d2")).kind).toBe("none"); // something else moved too
    expect(inferMove(START, clearly()).kind).toBe("none");
  });

  it("accepts a weakly changed starting square when no other move fits", () => {
    // Your case: the pawn left e2, but the king on e1 still covers part of e2 in the picture.
    expect(inferMove(START, { e4: 3, e2: 0.6 })).toMatchObject({ kind: "move", san: "e4", sure: false });
    expect(inferMove(START, clearly("e2", "e4"))).toMatchObject({ kind: "move", san: "e4", sure: true });
  });

  it("but not when the weak evidence fits two moves", () => {
    // Knights on b1 and f3 can both reach d2; both starting squares changed only a little.
    const fen = "4k3/8/8/8/8/5N2/8/1N2K3 w - - 0 1";
    expect(inferMove(fen, { d2: 3, b1: 0.6, f3: 0.6 })).toMatchObject({ kind: "ambiguous" });
    // One of them clearly: that's the one.
    expect(inferMove(fen, { d2: 3, b1: 2, f3: 0.6 })).toMatchObject({ kind: "move", san: "Nbd2" });
  });

  it("accepts a starting square hidden behind a taller piece, when nothing else fits", () => {
    // Your case: camera at the side, the bishop on c8 in front of b8. The knight
    // left b8 for c6, but b8 looked the same.
    const fen = "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2";
    const front = (sq: string) => (sq[1] === "8" || sq[1] === "7" ? String.fromCharCode(sq.charCodeAt(0) + 1) + sq[1] : null);
    expect(inferMove(fen, { c6: 3 }, leanFromFront(front))).toMatchObject({ kind: "move", san: "Nc6", sure: false });
  });

  it("doesn't treat a square as hidden behind a piece no taller", () => {
    // c7's pawn has a pawn in front: if it had left, the camera would have seen it.
    const fen = "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2";
    const front = (sq: string) => String.fromCharCode(sq.charCodeAt(0) + 1) + sq[1];
    // Only b8 → c6 can be hidden; c7 → c6 can't, so it's still Nc6.
    expect(inferMove(fen, { c6: 3 }, leanFromFront(front))).toMatchObject({ kind: "move", san: "Nc6" });
    // With nothing taller in front of b8, a lone change on c6 explains nothing.
    expect(inferMove(fen, { c6: 3 }, leanFromFront(() => null)).kind).toBe("none");
  });

  it("ignores changes too faint to count", () => {
    expect(inferMove(START, { e4: 3, e2: 0.3 }).kind).toBe("none");
  });

  it("allows a lean-in from a square the move touched", () => {
    // Seen from White's side, e5 sits behind e4: the pawn now on e4 shows over it.
    const front = (sq: string) => (sq[0] + (Number(sq[1]) - 1)) as string;
    expect(inferMove(START, clearly("e2", "e4", "e5"), leanFromFront(front))).toMatchObject({ kind: "move", san: "e4" });
    expect(inferMove(START, clearly("e2", "e4", "d5"), leanFromFront(front)).kind).toBe("none");
  });
});

// ── A whole simulated camera ────────────────────────────────────────────

const W = 480;
const H_ = 300;
/** A board seen from White's side at an angle: far edge narrower. */
const CORNERS: Pt[] = [
  { x: 60, y: 285 },
  { x: 420, y: 285 },
  { x: 350, y: 25 },
  { x: 130, y: 25 },
];

/** Paints a board with its pieces as discs, plus camera noise. */
/** A camera picture of `fen`; `nudge` moves pieces off the middle of their square (in squares). */
function render(fen: string, seed = 1, nudge: Record<string, [number, number]> = {}): Frame {
  const chess = new Chess(fen, { skipValidation: true }); // an empty or half set-up board too
  const inv = homography(CORNERS, [
    { x: 0, y: 0 },
    { x: 8, y: 0 },
    { x: 8, y: 8 },
    { x: 0, y: 8 },
  ]);
  const data = new Uint8ClampedArray(W * H_ * 4);
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) - 0.5;
  for (let y = 0; y < H_; y++)
    for (let x = 0; x < W; x++) {
      const b = apply(inv, { x, y });
      let c = [90, 90, 90];
      if (b.x >= 0 && b.x < 8 && b.y >= 0 && b.y < 8) {
        const f = Math.floor(b.x);
        const r = Math.floor(b.y);
        c = (f + r) % 2 ? [235, 220, 190] : [120, 150, 90];
        const p = chess.get(("abcdefgh"[f] + (r + 1)) as never);
        const sq = "abcdefgh"[f] + (r + 1);
        const [nx, ny] = nudge[sq] ?? [0, 0];
        const dx = b.x - f - 0.5 - nx;
        const dy = b.y - r - 0.5 - ny;
        if (p && dx * dx + dy * dy < 0.12) c = p.color === "w" ? [250, 250, 245] : [30, 25, 25];
      }
      const o = (y * W + x) * 4;
      const n = rnd() * 12;
      data[o] = c[0] + n;
      data[o + 1] = c[1] + n;
      data[o + 2] = c[2] + n;
      data[o + 3] = 255;
    }
  return { data, width: W, height: H_ };
}

describe("camera pipeline (simulated)", () => {
  const Hm = boardToImage(CORNERS);
  const pts = samplePoints(Hm, W, H_);
  const see = (fen: string, seed: number) => sample(render(fen, seed), pts);

  it("sees nothing changed between two noisy looks at the same position", () => {
    expect(changedSquares(squareDiffs(see(START, 1), see(START, 2)))).toEqual([]);
  });

  it("follows a short game, captures and castling included", () => {
    const game = new Chess();
    const moves = ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6", "Ng5", "d5", "exd5", "Nxd5", "Nxf7", "Kxf7", "O-O"];
    let seed = 10;
    for (const san of moves) {
      const before = see(game.fen(), seed++);
      const fenBefore = game.fen();
      game.move(san);
      const after = see(game.fen(), seed++);
      const d = squareDiffs(before, after);
      const t = changeThreshold(d);
      const changed = changedSquares(d);
      const changes = Object.fromEntries(Array.from(d, (v, i) => [squareName(i), v / t]).filter(([, v]) => (v as number) >= WEAK));
      const r = inferMove(fenBefore, changes, leanMap(boardToImage(CORNERS), W, H_));
      expect(r, `${san}: changed ${changed.join(",")}`).toMatchObject({ kind: "move", san });
    }
  });

  it("isn't fooled by the whole picture getting darker", () => {
    const a = see(START, 3);
    const b = see(START, 4).map((v) => v * 0.8);
    expect(changedSquares(squareDiffs(a, b))).toEqual([]);
  });
});

// ── The picture turning (an iPhone flipping orientation) ────────────────

/** The frame turned a quarter clockwise, anticlockwise, or upside down. */
function turnFrame(f: Frame, how: "cw" | "ccw" | "flip"): Frame {
  const { width: w, height: h, data } = f;
  const nw = how === "flip" ? w : h;
  const nh = how === "flip" ? h : w;
  const out = new Uint8ClampedArray(nw * nh * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [nx, ny] = how === "cw" ? [h - 1 - y, x] : how === "ccw" ? [y, w - 1 - x] : [w - 1 - x, h - 1 - y];
      const s = (y * w + x) * 4;
      const o = (ny * nw + nx) * 4;
      out.set(data.subarray(s, s + 4), o);
    }
  return { data: out, width: nw, height: nh };
}

describe("finding the board after the picture turns", () => {
  const norm: Pt[] = CORNERS.map((p) => ({ x: p.x / W, y: p.y / H_ }));
  const base = sample(render(START, 5), samplePoints(boardToImage(CORNERS), W, H_));

  it.each(["cw", "ccw", "flip"] as const)("follows a %s turn", (how) => {
    const turned = turnFrame(render(START, 6), how);
    const c = findTurn(turned, base, norm);
    expect(c).not.toBeNull();
    expect(c).toEqual(norm.map(TURNS[how]));
  });

  it("still follows it when a move was made as well", () => {
    const turned = turnFrame(render("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", 7), "cw");
    expect(findTurn(turned, base, norm)).toEqual(norm.map(TURNS.cw));
  });

  it("gives up rather than guess when the board isn't there", () => {
    const blank: Frame = { data: new Uint8ClampedArray(H_ * W * 4).fill(128), width: H_, height: W };
    expect(findTurn(blank, base, norm)).toBeNull();
  });
});

describe("outOfTurn", () => {
  it("names Black's castling when it's White's move (a white move skipped)", () => {
    const g = new Chess();
    for (const m of "e4 e5 Nf3 Nf6 Bc4 Bc5 d3 d6".split(" ")) g.move(m);
    const ch = clearly("e8", "f8", "g8", "h8");
    expect(inferMove(g.fen(), ch).kind).toBe("none");
    expect(outOfTurn(g.fen(), ch)).toBe("O-O");
  });
  it("castling through an attacked square fits nobody (the test game: Bc4 hits g8 after …f6)", () => {
    const g = new Chess();
    for (const m of "e4 e5 Nf3 Nc6 d4 exd4 Bc4 Nf6 e5 Ng4 O-O Ngxe5 Nxe5 Nxe5 Re1 f6 f4 Bd6 fxe5 Bxe5".split(" ")) g.move(m);
    const ch = clearly("e8", "f8", "g8", "h8");
    expect(outOfTurn(g.fen(), ch)).toBeNull();
    expect(castlingShape(ch)).toBe("Black");
  });
  it("finds nothing when no move of either side fits", () => {
    expect(outOfTurn(START, clearly("a1", "h8"))).toBeNull();
  });
});

/** The same picture, moved by (dx, dy) pixels: the camera bumped. */
function shiftFrame(f: Frame, dx: number, dy: number): Frame {
  const data = new Uint8ClampedArray(f.data.length);
  for (let y = 0; y < f.height; y++)
    for (let x = 0; x < f.width; x++) {
      const sx = Math.min(f.width - 1, Math.max(0, x - dx));
      const sy = Math.min(f.height - 1, Math.max(0, y - dy));
      const o = (y * f.width + x) * 4;
      const q = (sy * f.width + sx) * 4;
      data[o] = f.data[q];
      data[o + 1] = f.data[q + 1];
      data[o + 2] = f.data[q + 2];
      data[o + 3] = 255;
    }
  return { data, width: f.width, height: f.height };
}

describe("following a camera that moved a little", () => {
  const pts = samplePoints(boardToImage(CORNERS), W, H_);
  const ref = sample(render(START, 1), pts);

  it("leaves a still camera alone, move or no move", () => {
    expect(findShift(render(START, 2), pts, ref)).toBeNull();
    const g = new Chess();
    g.move("e4");
    expect(findShift(render(g.fen(), 3), pts, ref)).toBeNull();
  });

  it("finds the shift when the camera was bumped during a move, and the move still reads", () => {
    const g = new Chess();
    g.move("Nf3");
    const img = shiftFrame(render(g.fen(), 4), 5, -3);
    // Unaligned, far too much looks changed.
    expect(changedSquares(squareDiffs(ref, sample(img, pts))).length).toBeGreaterThan(4);
    const sh = findShift(img, pts, ref);
    expect(sh).toEqual({ dx: 5, dy: -3 });
    const moved = CORNERS.map((p) => ({ x: p.x + sh!.dx, y: p.y + sh!.dy }));
    const pts2 = samplePoints(boardToImage(moved), W, H_);
    const d = squareDiffs(ref, sample(img, pts2));
    const t = changeThreshold(d);
    const changes = Object.fromEntries(Array.from(d, (v, i) => [squareName(i), v / t]).filter(([, v]) => (v as number) >= WEAK));
    expect(inferMove(START, changes)).toMatchObject({ kind: "move", san: "Nf3" });
  });
});

describe("hand over the board", () => {
  // The board fills the middle of the picture (fractions 0.2–0.8).
  const Hn = boardToImage([
    { x: 0.2, y: 0.8 },
    { x: 0.8, y: 0.8 },
    { x: 0.8, y: 0.2 },
    { x: 0.2, y: 0.2 },
  ]);
  const hand = (x: number, y: number) => [[{ x, y }, { x: x + 0.02, y: y + 0.02 }]];
  it("counts a hand inside the corners, even just a fingertip", () => {
    expect(handOnBoard(hand(0.5, 0.5), Hn)).toBe(true);
    expect(handOnBoard([[{ x: 0.9, y: 0.5 }, { x: 0.79, y: 0.5 }]], Hn)).toBe(true);
  });
  it("ignores a hand outside the corners, however close", () => {
    expect(handOnBoard(hand(0.95, 0.05), Hn)).toBe(false);
    expect(handOnBoard(hand(0.81, 0.5), Hn)).toBe(false);
    expect(handOnBoard([], Hn)).toBe(false);
  });
});

describe("adjusted pieces vs real moves (empty or occupied)", () => {
  const pts = samplePoints(boardToImage(CORNERS), W, H_);
  const see = (fen: string, seed: number, nudge = {}) => sample(render(fen, seed, nudge), pts);
  const at = (fen: string) => {
    const c = new Chess(fen);
    return (sq: string) => !!c.get(sq as never);
  };
  /** The squares that changed against `ref`, faint ones included. */
  const changedVs = (ref: Float32Array, cur: Float32Array) => {
    const d = squareDiffs(ref, cur);
    const t = changeThreshold(d);
    return Array.from(d, (v, i) => [squareName(i), v / t] as const)
      .filter(([, v]) => v >= WEAK)
      .map(([n]) => n);
  };
  const model = (fen: string, samples: Float32Array) => {
    const m = new EmptyModel();
    const occ = at(fen);
    m.learn(samples, (i) => occ(squareName(i)));
    return m;
  };

  it("pieces straightened on their squares: the same position, no move", () => {
    const ref = see(START, 1);
    const m = model(START, ref);
    const cur = see(START, 2, { e2: [0.14, 0.1], g1: [-0.12, 0.12], d8: [0.1, -0.14] });
    const changed = changedVs(ref, cur);
    expect(changed.length).toBeGreaterThan(0);
    expect(inferMove(START, Object.fromEntries(changed.map((c) => [c, 2]))).kind).not.toBe("move");
    expect(checkPosition(m, cur, changed, at(START))).toEqual({ kind: "same" });
  });

  it("a piece knocked off the board: that square should have a piece", () => {
    const ref = see(START, 1);
    const m = model(START, ref);
    const gone = START.replace("PPPPPPPP", "PPPP1PPP"); // e2 pawn off the board
    const cur = see(gone, 3);
    const r = checkPosition(m, cur, changedVs(ref, cur), at(START));
    expect(r).toMatchObject({ kind: "mismatch", missing: ["e2"] });
    expect(mismatchText(r as never)).toBe("e2 should have a piece.");
  });

  it("a piece fallen onto an empty square: that square should be empty", () => {
    const g = new Chess();
    g.move("e4");
    const ref = see(g.fen(), 1);
    const m = model(g.fen(), ref);
    // A spare white piece lying on d5 (learned empty).
    const withExtra = g.fen().replace("8/8/4P3", "8/3P4/4P3");
    const cur = see(withExtra, 4);
    expect(checkPosition(m, cur, changedVs(ref, cur), at(g.fen()))).toMatchObject({ kind: "mismatch", extra: ["d5"] });
  });

  it("learns a square's empty look once a move empties it", () => {
    const g = new Chess();
    const m = model(START, see(START, 1));
    g.move("e4");
    const after = see(g.fen(), 5);
    m.learn(after, (i) => at(g.fen())(squareName(i)));
    // e2 is now known empty; the pawn put back there by mistake shows up.
    const back = see(START.replace(" w ", " b "), 6);
    expect(m.state(back, squareIndex("e2"))).toBe("occupied");
    expect(m.state(after, squareIndex("e2"))).toBe("empty");
  });
});

describe("the forearm behind a hand", () => {
  // Board in the middle of the picture (fractions 0.3–0.7), square picture for simple numbers.
  const Hn = boardToImage([
    { x: 0.3, y: 0.7 },
    { x: 0.7, y: 0.7 },
    { x: 0.7, y: 0.3 },
    { x: 0.3, y: 0.3 },
  ]);
  /** A flat hand: wrist at (wx, wy), fingers pointing along (fx, fy), 0.1 long. */
  const hand = (wx: number, wy: number, fx: number, fy: number) => {
    const pts = Array.from({ length: 21 }, () => ({ x: wx, y: wy }));
    const at = (k: number, side = 0) => ({ x: wx + fx * k - fy * side, y: wy + fy * k + fx * side });
    pts[0] = at(0);
    pts[5] = at(0.045, 0.02);
    pts[9] = at(0.05);
    pts[12] = at(0.1);
    pts[17] = at(0.04, -0.02);
    return pts;
  };

  it("counts an arm reaching across the board to something beyond it", () => {
    // Hand past the top of the board (y < 0.3), fingers pointing up: the arm runs back down over the board.
    const h = hand(0.5, 0.22, 0, -1);
    expect(h.some((p) => p.y > 0.3)).toBe(false); // the hand itself is off the board
    expect(handOnBoard([h], Hn, 1)).toBe(true);
  });

  it("ignores a hand beside the board with the arm running away from it", () => {
    // Hand left of the board, fingers pointing at it: the arm runs further left.
    const h = hand(0.15, 0.5, 1, 0); // fingertips at x 0.25, short of the board
    expect(forearm(h, 1).every((p) => p.x < 0.15)).toBe(true);
    expect(handOnBoard([h], Hn, 1)).toBe(false);
  });
});

describe("checking a move against the board (the false Qxd4)", () => {
  const pts = samplePoints(boardToImage(CORNERS), W, H_);
  const g = new Chess();
  for (const m of "e4 e5 Nf3 Nc6 d4 exd4".split(" ")) g.move(m);
  const fen = g.fen();
  const ref = sample(render(fen, 1), pts);
  const m = new EmptyModel();
  m.learn(ref, (i) => !!g.get(squareName(i) as never));
  const qxd4 = new Chess(fen);
  const mv = qxd4.move("Qxd4");
  const occAfter = (sq: string) => !!qxd4.get(sq as never);

  it("refuses Qxd4 when the queen is still standing on d1", () => {
    const now = sample(render(fen, 2), pts); // nothing moved
    expect(checkMove(m, now, touched(mv), occAfter)).toMatchObject({ kind: "contradicts", why: "d1 still looks occupied" });
  });
  it("still refuses it when d1 only flickered (a rough look, a weak change)", () => {
    const now = sample(render(fen, 2), pts);
    expect(checkMove(m, now, touched(mv), occAfter, { d1: 0.6, d4: 1.4 })).toMatchObject({ kind: "contradicts" });
  });
  it("lets a clearly changed square stand over a rough 'still occupied' (the Nc3 from b1)", () => {
    const now = sample(render(fen, 2), pts); // the rough look says d1 is occupied…
    expect(checkMove(m, now, touched(mv), occAfter, { d1: 1.8, d4: 1.5 })).toEqual({ kind: "fits" }); // …but d1 clearly changed
  });
  it("accepts Qxd4 when it was really played", () => {
    const now = sample(render(qxd4.fen(), 3), pts);
    expect(checkMove(m, now, touched(mv), occAfter)).toEqual({ kind: "fits" });
  });
});

describe("your opponent's move copied and yours played in one go", () => {
  const pts = samplePoints(boardToImage(CORNERS), W, H_);
  const see = (fen: string, seed: number) => sample(render(fen, seed), pts);
  const changesBetween = (a: Float32Array, b: Float32Array) => {
    const d = squareDiffs(a, b);
    const t = changeThreshold(d);
    return Object.fromEntries(Array.from(d, (v, i) => [squareName(i), v / t] as const).filter(([, v]) => v >= WEAK));
  };
  const f = leanMap(boardToImage(CORNERS), W, H_);

  it("reads Nf3 after copying 1. e4 e5 (playing White)", () => {
    const g = new Chess();
    g.move("e4");
    const before = see(g.fen(), 1);
    const fen = g.fen();
    const end = new Chess(fen);
    end.move("e5");
    end.move("Nf3");
    const ch = changesBetween(before, see(end.fen(), 2));
    expect(inferMove(fen, ch, f).kind).not.toBe("move");
    expect(inferAfter(fen, ["e5"], ch, f)).toMatchObject({ kind: "move", san: "Nf3" });
  });

  it("reads castling played straight after copying …Bd7", () => {
    const g = new Chess();
    for (const m of "e4 e5 Nf3 Nc6 d4 d6 Bb5".split(" ")) g.move(m);
    const fen = g.fen();
    const before = see(fen, 3);
    const end = new Chess(fen);
    end.move("Bd7");
    end.move("O-O");
    const ch = changesBetween(before, see(end.fen(), 4));
    expect(inferAfter(fen, ["Bd7"], ch, f)).toMatchObject({ kind: "move", san: "O-O" });
  });

  it("reads a recapture on the same square (copy exd5, then …Qxd5)", () => {
    const g = new Chess();
    for (const m of "e4 d5".split(" ")) g.move(m);
    const fen = g.fen();
    const before = see(fen, 7);
    const end = new Chess(fen);
    end.move("exd5");
    end.move("Qxd5");
    const ch = changesBetween(before, see(end.fen(), 8));
    expect(inferAfter(fen, ["exd5"], ch, f)).toMatchObject({ kind: "move", san: "Qxd5" });
  });

  it("doesn't read a lone copied move as a move of yours", () => {
    const g = new Chess();
    g.move("e4");
    const fen = g.fen();
    const before = see(fen, 5);
    const end = new Chess(fen);
    end.move("e5");
    const ch = changesBetween(before, see(end.fen(), 6));
    expect(inferAfter(fen, ["e5"], ch, f).kind).toBe("none");
  });
});

describe("waiting for the pieces to be set up", () => {
  const pts = samplePoints(boardToImage(CORNERS), W, H_);
  const see = (fen: string, seed: number) => sample(render(fen, seed), pts);
  const occ = (fen: string) => {
    const c = new Chess(fen);
    return (i: number) => !!c.get(squareName(i) as never);
  };

  it("an empty board isn't set up", () => {
    expect(looksSetUp(see("8/8/8/8/8/8/8/8 w - - 0 1", 1), occ(START)).ok).toBe(false);
  });

  it("a half set-up board isn't either", () => {
    expect(looksSetUp(see("8/8/8/8/8/8/PPPPPPPP/RNBQKBNR w KQ - 0 1", 2), occ(START)).ok).toBe(false);
  });

  it("the starting position is", () => {
    expect(looksSetUp(see(START, 3), occ(START))).toMatchObject({ ok: true });
  });
});

describe("copying your opponent's move (the Nc3 with b2 bumped)", () => {
  const pts = samplePoints(boardToImage(CORNERS), W, H_);
  const see = (fen: string, seed: number, nudge = {}) => sample(render(fen, seed, nudge), pts);
  const changesBetween = (a: Float32Array, b: Float32Array) => {
    const d = squareDiffs(a, b);
    const t = changeThreshold(d);
    return Object.fromEntries(Array.from(d, (v, i) => [squareName(i), v / t] as const).filter(([, v]) => v >= WEAK));
  };
  const g = new Chess();
  g.move("e4");
  g.move("e5");
  const fen = g.fen();
  const ref = see(fen, 1);
  const model = new EmptyModel();
  model.learn(ref, (i) => !!g.get(squareName(i) as never));

  it("takes the copy although the b2 pawn was knocked a little", () => {
    const end = new Chess(fen);
    end.move("Nc3");
    const cur = see(end.fen(), 2, { b2: [0.2, 0.15] });
    const ch = changesBetween(ref, cur);
    expect(ch.b2).toBeGreaterThanOrEqual(1); // the bump shows
    expect(inferMove(fen, ch).kind).not.toBe("move"); // so the strict reading fails
    expect(copyFits(model, cur, fen, "Nc3", ch)).toBe(true);
  });

  it("but not when the knight went somewhere else", () => {
    const end = new Chess(fen);
    end.move("Na3");
    const cur = see(end.fen(), 3);
    expect(copyFits(model, cur, fen, "Nc3", changesBetween(ref, cur))).toBe(false);
  });

  it("nor when another piece left its square too", () => {
    const end = new Chess(fen);
    end.move("Nc3");
    end.load(end.fen().replace("PPPP1PPP", "P1PP1PPP"), { skipValidation: true }); // b2 pawn gone
    const cur = see(end.fen(), 4);
    expect(copyFits(model, cur, fen, "Nc3", changesBetween(ref, cur))).toBe(false);
  });
});

describe("your own move with a square beside it changed too (the Qxg5 seen in h5)", () => {
  const pts = samplePoints(boardToImage(CORNERS), W, H_);
  const see = (fen: string, seed: number, nudge = {}) => sample(render(fen, seed, nudge), pts);
  const changesBetween = (a: Float32Array, b: Float32Array) => {
    const d = squareDiffs(a, b);
    const t = changeThreshold(d);
    return Object.fromEntries(Array.from(d, (v, i) => [squareName(i), v / t] as const).filter(([, v]) => v >= WEAK));
  };
  const g = new Chess();
  g.move("e4");
  g.move("e5");
  const fen = g.fen();
  const ref = see(fen, 1);
  const model = new EmptyModel();
  model.learn(ref, (i) => !!g.get(squareName(i) as never));

  it("offers the one move that fits, the neighbour put down to leaning", () => {
    const end = new Chess(fen);
    end.move("Nc3");
    const cur = see(end.fen(), 2, { b2: [0.2, 0.15] });
    const ch = changesBetween(ref, cur);
    expect(inferMove(fen, ch).kind).not.toBe("move");
    // Nothing in doubt (the b2 pawn knocked, still there): taken without asking.
    expect(leanFit(model, cur, fen, ch)).toEqual({ san: "Nc3", leaning: ["b2"], sure: true });
  });

  it("asks when the move's own squares changed only faintly", () => {
    const end = new Chess(fen);
    end.move("Nc3");
    const cur = see(end.fen(), 2, { b2: [0.2, 0.15] });
    const ch = { ...changesBetween(ref, cur), b1: 0.6 }; // the knight's square hardly changed
    expect(leanFit(model, cur, fen, ch)).toMatchObject({ san: "Nc3", sure: false });
  });

  it("but not for a change far from the move", () => {
    const end = new Chess(fen);
    end.move("Nc3");
    const cur = see(end.fen(), 3, { h2: [0.2, 0.15] });
    const ch = changesBetween(ref, cur);
    expect(ch.h2).toBeGreaterThanOrEqual(1);
    expect(leanFit(model, cur, fen, ch)).toBeNull();
  });

  it("nor when the neighbour's piece is gone", () => {
    const end = new Chess(fen);
    end.move("Nc3");
    end.load(end.fen().replace("PPPP1PPP", "P1PP1PPP"), { skipValidation: true }); // b2 pawn gone
    const cur = see(end.fen(), 4);
    expect(leanFit(model, cur, fen, changesBetween(ref, cur))).toBeNull();
  });
});

describe("a board the other way round from the corners", () => {
  const pts = samplePoints(boardToImage(CORNERS), W, H_);
  const colourAt = (i: number) => new Chess().get(squareName(i) as never)?.color ?? null;
  it("sees White's pieces where they should be", () => {
    expect(piecesFlipped(sample(render(START, 1), pts), colourAt)).toBe(false);
  });
  it("sees them on Black's side when the board is turned round", () => {
    const turned = "RNBKQBNR/PPPPPPPP/8/8/8/8/pppppppp/rnbkqbnr w - - 0 1";
    expect(piecesFlipped(sample(render(turned, 2), pts), colourAt)).toBe(true);
  });
  it("can't tell on an empty board", () => {
    expect(piecesFlipped(sample(render("8/8/8/8/8/8/8/8 w - - 0 1", 3), pts), colourAt)).toBeNull();
  });
});
