// "Camera test": point a camera at the real board, mark its corners, and play
// moves on it — both sides. Each move the camera sees is listed; nothing is
// sent to Lichess. It's for finding out whether a given camera and setup are
// reliable before any game depends on them.
//
// The camera work itself is the shared CameraReader (also used in live games);
// this adds the preview board, an engine bar (test only — never in a game) and
// the move list.

import type { Key } from "chessground/types";
import { StudyBoard } from "../../study/board";
import { LiveEval } from "../../study/eval";
import { icon } from "../../icons";
import { repaint } from "../../games/select";
import { esc } from "../../games/ui";
import { CameraReader } from "./reader";
import { moveRowsHtml } from "../moveList";

// The setup photo (public/images/camera-setup-*.webp) is cached for a year
// (vercel.json): a new photo needs new file names, or visitors keep the old one.
export function mountCameraTest(el: HTMLElement): () => void {
  if (!CameraReader.supported()) {
    el.innerHTML = `<h2>${icon("camera")} Camera test</h2><p class="pl-error">${icon("circle-alert")} This browser can't use a camera.</p>`;
    repaint(el);
    return () => {};
  }

  el.innerHTML = `
    <h2>${icon("camera")} Camera test</h2>
    <p class="pl-hint pl-hint--top">Point a camera at your board and play some moves for both sides. You will see each move it reads.
      This is only a test: nothing goes to Lichess, and the video stays on your computer.
      <a href="/#play" data-site target="_blank" rel="noopener">How playing on your board works</a></p>
    <p class="pl-hint">${icon("info")} The camera can misread a move, especially in poor light. It is an extra:
      during a game you can always play your moves on the board on screen instead.</p>
    <div class="pl-test__row" id="cam-controls"></div>
    <div class="pl-cam__view" id="cam-view">
      <div class="pl-cam__preview" id="cam-preview" hidden>
        <div class="pl-cam__board-row">
          <div class="pl-cam__board" id="cam-board"></div>
          <div class="pl-cam__moves" id="cam-moves"></div>
        </div>
        <div class="pl-cam__preview-bar">
          <span class="pl-hint" id="cam-board-note"></span>
          <span class="pl-btns">
            <button class="ui-btn ui-btn--ghost" type="button" id="cam-engine" title="Engine evaluation (camera test only — never during a Lichess game)">${icon("gauge")}<span></span></button>
            <button class="ui-btn ui-btn--ghost" type="button" id="cam-flip" title="Show the other side at the bottom">${icon("arrow-up-down")}<span>Flip</span></button>
          </span>
        </div>
      </div>
      <!-- Right of the board: the camera picture, then what the camera says and
           its buttons, all in view without scrolling. -->
      <div class="pl-cam__side">
        <div id="cam-picture" hidden></div>
        <div class="pl-cam__panel" id="cam-panel"></div>
      </div>
    </div>
    <figure class="pl-cam__example" id="cam-example">
      <img src="/images/camera-setup-640.webp"
        srcset="/images/camera-setup-640.webp 640w, /images/camera-setup-1280.webp 1280w"
        sizes="(max-width: 680px) 100vw, 640px" width="1280" height="720" loading="lazy"
        alt="A player moves a pawn on a green-and-white chessboard. A phone on an arm above the board films it, and this Camera test page is open on a laptop beside it." />
      <figcaption class="pl-hint">A good setup: the phone above the board, looking down, with the whole board in view and even daylight.</figcaption>
    </figure>
    <div class="pl-cam__tips">
      <button class="pl-cam__tips-btn" type="button" id="cam-tips-btn" aria-expanded="false" aria-controls="cam-tips">
        <span class="pl-cam__chev">${icon("chevron-right")}</span>${icon("lightbulb")}<span>Tips for better results</span>
      </button>
      <ul id="cam-tips" hidden>
        <li><b>Keep the camera above the board,</b> looking down. All four corners should be visible. Once corners are set, don't move
          the camera or the board, even a little, otherwise the squares won't line up and moves will be read wrong.</li>
        <li><b>Playing with Black?</b> Just turn the board around at the same place. Corners will still match, no need to set them again.
          The camera sees the pieces are the other way and adjusts by itself. Use <b>Saved corners</b> to keep your usual setup.</li>
        <li><b>Light should come from above.</b> A ceiling light is best: pieces don't throw shadows onto the next squares.
          A table lamp from the side makes long shadows. If you see a shiny spot on the board, tilt the camera a bit.</li>
        <li><b>Pieces should be clearly visible on the squares.</b> Black pieces on dark brown squares are hard to read, for you
          and for the camera. Same for cream pieces on light squares.</li>
        <li><b>Green and white board works best.</b> The normal tournament roll-up board. Both colours show up nicely on it,
          and it's cheap and easy to find.</li>
        <li><b>Have some patience.</b> Make your move, take your hand away and wait a second. Don't keep your hand over the board,
          the camera can't see through it. Still cheaper than buying an electronic board!</li>
      </ul>
    </div>`;

  const $ = <T extends HTMLElement>(sel: string) => el.querySelector<T>(sel)!;
  // Tips: a plain button showing and hiding the list (one click, every time).
  const tipsBtn = $<HTMLButtonElement>("#cam-tips-btn");
  tipsBtn.addEventListener("click", () => {
    const open = tipsBtn.getAttribute("aria-expanded") !== "true";
    tipsBtn.setAttribute("aria-expanded", String(open));
    $("#cam-tips").hidden = !open;
  });
  const view = $("#cam-view");
  const preview = $("#cam-preview");
  const boardNote = $("#cam-board-note");
  const engineBtn = $<HTMLButtonElement>("#cam-engine");
  const movesEl = $("#cam-moves");

  const reader: CameraReader = new CameraReader({
    controls: $("#cam-controls"),
    picture: $("#cam-picture"),
    panel: $("#cam-panel"),
    onBoard: () => updateBoard(),
    onLayout: () => layout(),
    extraButtons: () => {
      const b = (id: string, label: string, ic: string, primary = false) =>
        `<button class="ui-btn ${primary ? "ui-btn--primary" : ""}" type="button" data-act="${id}">${icon(ic)}<span>${esc(label)}</span></button>`;
      return reader.watching
        ? (reader.log.length ? b("t-undo", "Undo last move (put it back on the board too)", "undo-2") : "") +
            b("t-new", "New game", "refresh-cw") +
            b("t-stop", "Stop watching", "square")
        : b("t-watch", "Start watching", "play", true);
    },
    onExtra: (id) => {
      if (id === "t-watch") reader.setWatching(true);
      else if (id === "t-stop") reader.setWatching(false);
      else if (id === "t-undo") reader.undo();
      else if (id === "t-new") reader.setBoard([]);
      layout();
    },
  });

  // The position as the camera has followed it. The engine bar is for this
  // test only: a live Lichess game must never show one.
  const board = new StudyBoard($("#cam-board"), {
    orientation: reader.settings.orientation ?? "white",
    onMove: () => {},
    readOnly: true,
  });
  const live = new LiveEval();
  let shownFen = "";
  let disposed = false;

  function layout() {
    preview.hidden = !reader.cameraOn;
    // The example photo is for before the camera starts; after that, the real picture takes its place.
    $("#cam-example").hidden = reader.cameraOn;
    fitBoard();
    view.classList.toggle("pl-cam__view--solo", reader.pictureHidden);
    engineBtn.querySelector("span")!.textContent = reader.settings.engineOff ? "Engine off" : "Engine on";
    engineBtn.classList.toggle("is-off", !!reader.settings.engineOff);
  }

  /**
   * The preview board as big as the space below it allows: with the page at
   * the top, the whole board and the bar under it are on screen, no scrolling.
   */
  function fitBoard() {
    const boardEl = $("#cam-board");
    if (preview.hidden || !boardEl.offsetParent) return;
    const top = boardEl.getBoundingClientRect().top + window.scrollY;
    const room = window.innerHeight - top - 64; // the bar under the board, and a margin
    // The eval bar and coordinates add ~35px beside the squares.
    boardEl.style.width = `${Math.max(300, room + 35)}px`;
  }
  const onResize = () => fitBoard();
  window.addEventListener("resize", onResize);
  // Shown again (its tab chosen): sizes come back, fit the board to them.
  const shown = new ResizeObserver(() => fitBoard());
  shown.observe(el);

  function updateBoard() {
    const g = reader.board;
    const fen = g.fen();
    const turn = g.turn() === "w" ? "White" : "Black";
    const n = g.history().length;
    boardNote.textContent = g.isGameOver() ? "Game over" : `${n ? `${n} move${n === 1 ? "" : "s"} seen · ` : ""}${turn} to move`;
    renderMoves();
    layout();
    if (fen === shownFen) return;
    shownFen = fen;
    const lm = reader.lastMove;
    board.setPosition(fen, lm.length === 2 ? (lm as [Key, Key]) : undefined);
    runEval();
  }

  /**
   * The moves beside the board, as in a game (moveList.ts). A move's time is
   * the gap since the camera read the one before it.
   */
  function renderMoves() {
    const log = reader.log;
    if (!log.length) {
      movesEl.innerHTML = `<div class="pl-cam__moves-in"><p class="pl-hint">Moves the camera sees show up here.</p></div>`;
      return;
    }
    const times = log.map((m, i) => {
      const prev = log[i - 1]?.at;
      return m.at != null && prev != null ? Math.round((m.at - prev) / 100) / 10 : null;
    });
    movesEl.innerHTML = `<div class="pl-cam__moves-in"><div class="pl-cam__list">${moveRowsHtml(
      log.map((m) => m.san),
      times,
    )}</div></div>`;
    const list = movesEl.querySelector(".pl-cam__list")!;
    list.scrollTop = list.scrollHeight;
  }

  function runEval() {
    board.setEvalVisible(!reader.settings.engineOff);
    if (reader.settings.engineOff) return live.stop();
    const fen = shownFen;
    board.showEval(null);
    void live.analyse(fen, (v) => {
      if (!disposed && live.isCurrent(fen)) board.showEval(v);
    });
  }

  $("#cam-flip").addEventListener("click", () => {
    reader.saveSettings({ orientation: board.getOrientation() === "white" ? "black" : "white" });
    board.setOrientation(reader.settings.orientation!);
  });
  engineBtn.addEventListener("click", () => {
    reader.saveSettings({ engineOff: !reader.settings.engineOff });
    layout();
    runEval();
  });

  // The preview shows once the camera is on (the reader re-renders its panel on every change).
  const obs = new MutationObserver(() => layout());
  obs.observe($("#cam-panel"), { childList: true });
  updateBoard();

  return () => {
    disposed = true;
    obs.disconnect();
    shown.disconnect();
    window.removeEventListener("resize", onResize);
    reader.destroy();
    live.terminate();
    board.destroy();
  };
}
