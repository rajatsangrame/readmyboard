import { createElement } from "react";
import Image from "next/image";
import cornersPhoto from "./step-corners.jpg";
import sendPhoto from "./step-send.jpg";
import replyPhoto from "./step-reply.jpg";

// Pictures for the landing page: the hero's board, drawn with the app's own
// squares and pieces (cg.cburnett.css), and the photos for each step.

const ROLE: Record<string, string> = { k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn" };

/** A static board from a FEN's piece placement, with the last move's squares lit. */
export function MiniBoard({ fen, last = [] }: { fen: string; last?: string[] }) {
  const squares: React.ReactNode[] = [];
  const pieces: React.ReactNode[] = [];
  fen.split("/").forEach((row, r) => {
    let f = 0;
    for (const c of row) {
      if (/\d/.test(c)) {
        f += Number(c);
        continue;
      }
      pieces.push(
        // <piece> is chessground's element; the vendored CSS gives it its picture.
        createElement("piece", {
          key: `${f}${r}`,
          className: `${c === c.toUpperCase() ? "white" : "black"} ${ROLE[c.toLowerCase()]}`,
          style: { left: `${f * 12.5}%`, top: `${r * 12.5}%` },
        }),
      );
      f++;
    }
  });
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const name = "abcdefgh"[f] + (8 - r);
      const light = (f + r) % 2 === 0;
      const cls = `lp-sq ${light ? "lp-sq--l" : "lp-sq--d"}${last.includes(name) ? " lp-sq--last" : ""}`;
      squares.push(<span key={name} className={cls} />);
    }
  }
  return (
    <div className="cg-wrap lp-board">
      {squares}
      {pieces}
    </div>
  );
}

/**
 * The photo above each "How it works" step, by step number (0-based): the
 * same real board through one game's first moves (1.e4 Nc6).
 */
const STEP_PHOTOS = [
  cornersPhoto, // 1: corners set and saved
  sendPhoto, // 2: a hand plays e4 on the board
  replyPhoto, // 3: the reply Nc6, read out loud
];

export function StepPicture({ step }: { step: number }) {
  return (
    <div className="lp-ill" aria-hidden="true">
      <Image className="lp-ill__photo" src={STEP_PHOTOS[step]} alt="" sizes="(max-width: 760px) 100vw, 360px" />
    </div>
  );
}

// ── The study, as the Study page shows it ────────────────────────────────
// Lucide paths, drawn inline (the site pages don't load the app's icons).
const P = {
  file: "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7ZM14 2v4a2 2 0 0 0 2 2h4",
  filePlus: "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7ZM14 2v4a2 2 0 0 0 2 2h4M9 15h6M12 18v-6",
  folderPlus:
    "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2ZM12 10v6M9 13h6",
  lock: "M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM7 11V7a5 5 0 0 1 10 0v4",
  x: "M18 6 6 18M6 6l12 12",
  first: "m11 17-5-5 5-5M18 17l-5-5 5-5",
  prev: "m15 18-6-6 6-6",
  next: "m9 18 6-6-6-6",
  last: "m6 17 5-5-5-5M13 17l5-5-5-5",
  down: "m6 9 6 6 6-6",
  folder:
    "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
  folderOpen:
    "m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2",
  collapse: "m7 20 5-5 5 5M7 4l5 5 5-5",
};
const Ic = ({ d }: { d: string }) => (
  <svg className="lp-si" viewBox="0 0 24 24" aria-hidden="true">
    <path d={d} />
  </svg>
);

/** The Italian after 5...Be7: White's queen comes to d5 (6.Qd5!), hitting f7 and e4 at once. */
const STUDY_FEN = "r1bqk2r/ppppbppp/2n5/3QP3/2B1n3/5N2/PPP2PPP/RNB1K2R";

/**
 * The study's folders, as the Chapters tab lists them: one folder open, with
 * the chapter on the board picked. Counts add up to the 14 chapters.
 */
const TREE: { name: string; count: number; open?: string[] }[] = [
  { name: "French", count: 4 },
  { name: "Italian", count: 3, open: ["Black d6 Variation 1", "f7 weakness", "Two Knights"] },
  { name: "Pirc", count: 1 },
  { name: "Scandinavian", count: 2 },
  { name: "Scotch", count: 3 },
  { name: "Sicilian", count: 1 },
];
const ON_CHAPTER = "f7 weakness";

/** A study, drawn from the app's own parts: open chapters as tabs, the board with an arrow, the Chapters tab. */
export function StudyMock() {
  return (
    <div className="lp-st" aria-hidden="true">
      <div className="lp-st__top">
        <span className="lp-st__tab">
          <Ic d={P.file} />
          Black d6 Variation 1
        </span>
        <span className="lp-st__tab is-on">
          <Ic d={P.file} />
          f7 weakness
          <Ic d={P.x} />
        </span>
        <span className="lp-st__grow" />
        <span className="lp-st__act">
          <Ic d={P.filePlus} />
          New chapter
        </span>
        <span className="lp-st__act">
          <Ic d={P.folderPlus} />
          New folder
        </span>
      </div>
      <div className="lp-st__main">
        <div className="lp-st__board">
          <MiniBoard fen={STUDY_FEN} last={["d1", "d5"]} />
          {/* The arrow, in squares: from the middle of d1 to just short of d5's middle. */}
          <svg className="lp-st__arrow" viewBox="0 0 8 8" aria-hidden="true">
            <defs>
              <marker id="lp-st-head" markerWidth="4" markerHeight="4" refX="2.05" refY="2" orient="auto">
                <path d="M0,0 V4 L3,2 Z" fill="#f2a33a" />
              </marker>
            </defs>
            <line x1="3.5" y1="7.5" x2="3.5" y2="3.95" stroke="#f2a33a" strokeWidth="0.17" strokeLinecap="round" markerEnd="url(#lp-st-head)" />
          </svg>
        </div>
        <div className="lp-st__panel">
          <div className="lp-st__head">
            <p className="lp-st__title">
              f7 weakness <Ic d={P.lock} />
            </p>
            <p className="lp-st__sub">Italian · 14 chapters</p>
            <div className="lp-st__seg">
              <span className="is-on">Chapters (14)</span>
              <span>Moves</span>
            </div>
          </div>
          <div className="lp-st__tree">
            <p className="lp-st__count">
              14 chapters
              <span className="lp-st__grow" />
              <span className="lp-st__collapse">
                <Ic d={P.collapse} />
                Collapse all
              </span>
            </p>
            {TREE.map((f) => (
              <div key={f.name}>
                <p className="lp-st__row">
                  <Ic d={f.open ? P.down : P.next} />
                  <span className="lp-st__folder">
                    <Ic d={f.open ? P.folderOpen : P.folder} />
                  </span>
                  <span className="lp-st__name">{f.name}</span>
                  <span className="lp-st__n">{f.count}</span>
                </p>
                {f.open && (
                  <div className="lp-st__kids">
                    {f.open.map((c) => (
                      <p key={c} className={`lp-st__row lp-st__row--ch${c === ON_CHAPTER ? " is-on" : ""}`}>
                        <Ic d={P.file} />
                        <span className="lp-st__name">{c}</span>
                      </p>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="lp-st__foot">
            <span className="lp-st__nav">
              <Ic d={P.first} />
            </span>
            <span className="lp-st__nav">
              <Ic d={P.prev} />
            </span>
            <span className="lp-st__nav">
              <Ic d={P.next} />
            </span>
            <span className="lp-st__nav">
              <Ic d={P.last} />
            </span>
            <span className="lp-st__grow" />
            <span className="lp-st__locked">
              <Ic d={P.lock} />
              Locked
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
