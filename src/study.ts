import LichessPgnViewer from "lichess-pgn-viewer";
import type { StudyGame } from "./types";
import { mountGuess } from "./guessTrainer";
import { playMoveSound } from "./sound";
import {
  isStudyCompleted,
  toggleStudyCompleted,
  loadStudyCompleted,
} from "./progress";
import {
  isTtsEnabled,
  toggleTts,
  speakIfEnabled,
  stopSpeaking,
} from "./tts";
import { icon, paintIcons } from "./icons";
import { actionMenu } from "./games/dialog";
import { LAST_MOVE_BRUSHES } from "./study/board";
import type { Key } from "chessground/types";

/**
 * Arrow squares for a viewer move. chessops writes castling king-to-rook
 * (e1h1), so point it at the king's real destination instead.
 */
function arrowFor(uci: string, san: string): [Key, Key] {
  const from = uci.slice(0, 2);
  let to = uci.slice(2, 4);
  if (san.startsWith("O-O")) {
    to = (to[0] > from[0] ? "g" : "c") + from[1];
  }
  return [from as Key, to as Key];
}

/** Board orientation for a position: the side the student is playing. */
const sideToMove = (fen: string): "white" | "black" =>
  fen.split(" ")[1] === "b" ? "black" : "white";

export interface StudyOptions {
  games: StudyGame[];
  startIndex?: number;
  onSelect?: (i: number) => void;
  onStatusChange?: () => void;
}

const esc = (t: string) =>
  t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/**
 * A book section's annotated games, on the board page: a toolbar (which
 * example, Read or Guess the move, narration, finished) over the board and
 * the author's moves and comments. Returns its teardown.
 */
export function mountStudy(host: HTMLElement, o: StudyOptions): () => void {
  const { games, onSelect, onStatusChange } = o;
  if (games.length === 0) {
    host.innerHTML = `<div class="empty">No study games digitized for this section yet.</div>`;
    return () => {};
  }

  let current = Math.min(Math.max(o.startIndex ?? 0, 0), games.length - 1);
  let mode: "read" | "guess" = "read";

  host.innerHTML = `
    <div class="sg-bar" role="toolbar" aria-label="Annotated games">
      <button class="tr-picker sg-pick" type="button" id="sg-pick" aria-haspopup="dialog"></button>
      <button class="ui-btn ui-btn--ghost ui-btn--icon" type="button" id="sg-prev" title="Previous game" aria-label="Previous game">${icon("chevron-left")}</button>
      <button class="ui-btn ui-btn--ghost ui-btn--icon" type="button" id="sg-next" title="Next game" aria-label="Next game">${icon("chevron-right")}</button>
      <span class="bp__spacer"></span>
      <div class="ui-steps" role="tablist" aria-label="Mode">
        <button class="ui-step" type="button" role="tab" data-mode="read">Read</button>
        <button class="ui-step" type="button" role="tab" data-mode="guess">Guess the move</button>
      </div>
      <button class="ui-btn ui-btn--ghost sg-tts" type="button" id="tts-toggle"></button>
      <button class="tr-mark" type="button" id="study-status-toggle"></button>
    </div>
    <div class="sg-slot" id="viewer-slot"></div>`;

  const slotEl = host.querySelector<HTMLElement>("#viewer-slot")!;
  const pickBtn = host.querySelector<HTMLButtonElement>("#sg-pick")!;
  const statusBtn = host.querySelector<HTMLButtonElement>("#study-status-toggle")!;
  const ttsBtn = host.querySelector<HTMLButtonElement>("#tts-toggle")!;
  const modeBtns = host.querySelectorAll<HTMLButtonElement>("[data-mode]");
  const label = (g: StudyGame) => g.label ?? `Example ${g.example}`;

  function updateTtsButton() {
    const on = isTtsEnabled();
    ttsBtn.setAttribute("aria-pressed", String(on));
    ttsBtn.title = on ? "Turn off commentary narration" : "Read comments aloud";
    ttsBtn.innerHTML = `${icon(on ? "audio-lines" : "speech")}<span>${on ? "Narration on" : "Narration"}</span>`;
    paintIcons();
  }
  ttsBtn.onclick = () => {
    toggleTts();
    updateTtsButton();
  };

  function updateStatusButton() {
    const done = isStudyCompleted(games[current].id);
    statusBtn.setAttribute("aria-pressed", String(done));
    statusBtn.innerHTML = `${icon(done ? "circle-check" : "circle")}<span>${done ? "Finished" : "Mark as finished"}</span>`;
    paintIcons();
  }

  /** The toolbar's picker: which example, and where it is in the section. */
  function updatePicker() {
    const g = games[current];
    pickBtn.innerHTML = `<span class="tr-picker__t">${esc(label(g))} · ${esc(g.white)} – ${esc(g.black)}</span>
      <span class="tr-picker__n">${current + 1} of ${games.length}</span>${icon("chevron-down")}`;
    host.querySelector<HTMLButtonElement>("#sg-prev")!.disabled = current === 0;
    host.querySelector<HTMLButtonElement>("#sg-next")!.disabled = current === games.length - 1;
    paintIcons();
  }

  pickBtn.onclick = async () => {
    const done = loadStudyCompleted();
    const key = await actionMenu({
      title: "Annotated games",
      iconName: "book-open",
      actions: games.map((g, i) => ({
        key: String(i),
        label: `${label(g)} · ${g.white} – ${g.black}${done.has(g.id) ? " ✓" : ""}`,
        iconName: i === current ? "chevron-right" : undefined,
      })),
    });
    if (key !== null) show(Number(key));
  };
  host.querySelector<HTMLButtonElement>("#sg-prev")!.onclick = () => current > 0 && show(current - 1);
  host.querySelector<HTMLButtonElement>("#sg-next")!.onclick = () => current < games.length - 1 && show(current + 1);

  function draw() {
    stopSpeaking();
    const g = games[current];
    modeBtns.forEach((b) => {
      const on = b.dataset.mode === mode;
      b.setAttribute("aria-selected", String(on));
      b.setAttribute("tabindex", on ? "0" : "-1");
    });
    updateStatusButton();
    updatePicker();

    if (mode === "read") {
      // The viewer is the board page here: its board on the left, its moves
      // and comments as the panel, its controls at the panel's foot.
      slotEl.innerHTML = `<div class="bp sg-read"><div class="viewer"></div></div>`;
      const target = slotEl.querySelector<HTMLElement>(".viewer")!;
      const viewer = LichessPgnViewer(target, {
        pgn: g.pgn,
        showPlayers: false,
        showClocks: false,
        showMoves: "right",
        scrollToMove: false,
        // Show the position from the side that is to move in the printed
        // diagram - that is the side whose plan the example demonstrates.
        orientation: sideToMove(g.fen),
        chessground: {
          coordinates: true,
          drawable: {
            enabled: true,
            visible: true,
            defaultSnapToValidMove: true,
            eraseOnClick: false,
            brushes: LAST_MOVE_BRUSHES,
          },
        },
        menu: {
          getPgn: { enabled: false },
          analysisBoard: { enabled: true },
          practiceWithComputer: { enabled: true },
        },
      });
      target.addEventListener("contextmenu", (e) => e.preventDefault());
      setTimeout(() => target.focus({ preventScroll: true }), 50);
      const origToPath = viewer.toPath;
      let lastPath = viewer.path;
      const drawLastMove = () => {
        const data = viewer.curData() as { uci?: string; san?: string };
        viewer.ground?.setAutoShapes(
          data.uci && data.san
            ? (() => {
                const [orig, dest] = arrowFor(data.uci, data.san);
                return [{ orig, dest, brush: "last" }];
              })()
            : [],
        );
      };
      // The board mounts asynchronously; draw once it's there.
      setTimeout(drawLastMove, 60);
      viewer.toPath = (path, focus = true) => {
        const isDiff = path !== lastPath;
        origToPath(path, focus);
        drawLastMove();
        if (isDiff) {
          lastPath = path;
          const data = viewer.curData();
          if (data && "san" in data && (data as { san?: string }).san) {
            playMoveSound((data as { san?: string }).san!.includes("x"));
          }
          // Read the comment aloud if narration is on.
          if (data && "comments" in data) {
            const comments = (data as { comments?: string[] }).comments;
            if (comments && comments.length > 0) speakIfEnabled(comments.join(" "));
          }
        }
      };
    } else {
      slotEl.innerHTML = "";
      mountGuess(slotEl, g, () => {
        // Played through in guess mode: the status button reflects it.
        updateStatusButton();
        onStatusChange?.();
      });
    }
  }

  statusBtn.onclick = () => {
    toggleStudyCompleted(games[current].id);
    updateStatusButton();
    onStatusChange?.();
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.querySelector("dialog[open]")) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (mode !== "read") return;
    const target = slotEl.querySelector<HTMLElement>(".viewer");
    // The viewer reads arrow keys only while focused: send them its way.
    if (target && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", " "].includes(e.key)) {
      target.focus({ preventScroll: true });
    }
  };
  window.addEventListener("keydown", onKey);

  function show(i: number) {
    current = i;
    onSelect?.(i);
    draw();
  }

  modeBtns.forEach((b) => {
    b.addEventListener("click", () => {
      mode = b.dataset.mode as "read" | "guess";
      draw();
    });
  });

  updateTtsButton();
  show(current);

  return () => {
    window.removeEventListener("keydown", onKey);
    stopSpeaking();
  };
}
