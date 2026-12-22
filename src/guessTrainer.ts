import { Chessground } from "chessground";
import type { Api } from "chessground/api";
import type { Key, Color } from "chessground/types";
import { Chess, type Square } from "chess.js";
import type { StudyGame } from "./types";
import { playMoveSound } from "./sound";
import { loadStudyCompleted, saveStudyCompleted } from "./progress";
import { speakIfEnabled } from "./tts";
import { createBoardPage } from "./ui/boardPage";
import { icon, paintIcons } from "./icons";

interface PgnMove {
  san: string;
  comment?: string;
}

/** Parse a study game's PGN into its start FEN + mainline moves (with comments). */
function parseGame(pgn: string): { fen: string; moves: PgnMove[] } {
  const fenMatch = pgn.match(/\[FEN\s+"([^"]+)"\]/);
  const fen = fenMatch ? fenMatch[1] : new Chess().fen();
  let body = pgn.replace(/\[[^\]]*\]/g, " "); // strip headers
  let prev: string; // strip (possibly nested) variations
  do {
    prev = body;
    body = body.replace(/\([^()]*\)/g, " ");
  } while (body !== prev);

  const moves: PgnMove[] = [];
  const re =
    /\{([^}]*)\}|(\d+\.(?:\.\.)?)|(1-0|0-1|1\/2-1\/2|\*)|([^\s{}()]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    if (m[1] !== undefined) {
      if (moves.length) {
        const last = moves[moves.length - 1];
        last.comment = (last.comment ? last.comment + " " : "") + m[1].trim();
      }
    } else if (m[4]) {
      moves.push({ san: m[4] });
    }
    // move numbers (m[2]) and results (m[3]) are ignored
  }
  return { fen, moves };
}

const norm = (s: string) => s.replace(/[!?]/g, "");

export function mountGuess(
  root: HTMLElement,
  game: StudyGame,
  onComplete?: () => void,
) {
  const { fen, moves } = parseGame(game.pgn);
  const guess: Color = fen.split(" ")[1] === "w" ? "white" : "black";
  const guessName = guess[0].toUpperCase() + guess.slice(1);

  // The board page: board left; the panel holds the game, the prompt and
  // what each move means, and the action bar.
  const page = createBoardPage({ panelLabel: "Guess the move", className: "gt-bp" });
  root.replaceChildren(page.root);
  page.board.innerHTML = `<div class="bp__cg" id="gt-board"></div>`;
  page.head.innerHTML = `
    <div class="st-title">
      <h2 class="bp__title">${game.white} – ${game.black}</h2>
      <p class="st-sub">${game.label ?? `Example ${game.example}`} · ${game.event}</p>
    </div>
    <div class="gt__prompt" id="gt-prompt"></div>`;
  page.body.innerHTML = `<div class="feedback" id="gt-fb"></div>`;
  page.body.id = "gt-body";
  page.foot.innerHTML = `
    <button class="ui-btn ui-btn--ghost ui-btn--icon" type="button" id="gt-restart" title="Restart (R)" aria-label="Restart">${icon("rotate-ccw")}</button>
    <button class="ui-btn ui-btn--ghost" type="button" id="gt-hint" title="Hint (H)">${icon("lightbulb")}<span>Hint</span><kbd>H</kbd></button>
    <button class="ui-btn ui-btn--ghost" type="button" id="gt-reveal" title="Show the move (S)">${icon("eye")}<span>Show move</span><kbd>S</kbd></button>`;
  paintIcons();

  const boardEl = root.querySelector<HTMLElement>("#gt-board")!;
  const promptEl = root.querySelector<HTMLElement>("#gt-prompt")!;
  const fbEl = root.querySelector<HTMLElement>("#gt-fb")!;
  const bodyEl = root.querySelector<HTMLElement>("#gt-body")!;

  const chess = new Chess(fen);
  let idx = 0; // index of the next expected move
  let cg: Api;

  const isGuessTurn = () =>
    idx < moves.length && (chess.turn() === "w") === (guess === "white");

  function dests(): Map<Key, Key[]> {
    const d = new Map<Key, Key[]>();
    for (const mv of chess.moves({ verbose: true })) {
      const a = d.get(mv.from as Key) ?? [];
      a.push(mv.to as Key);
      d.set(mv.from as Key, a);
    }
    return d;
  }

  function moveNumberLabel(): string {
    const parts = chess.fen().split(" ");
    return `${parts[5]}${chess.turn() === "w" ? "." : "..."}`;
  }

  function setPrompt() {
    if (idx >= moves.length) {
      promptEl.innerHTML = `<strong>Game complete.</strong> You played through the whole line.`;
      return;
    }
    promptEl.innerHTML = isGuessTurn()
      ? `Find <strong>${guessName}'s</strong> move · ${moveNumberLabel()}`
      : `…`;
  }

  function refreshBoard(last?: [Key, Key]) {
    cg.set({
      fen: chess.fen(),
      turnColor: chess.turn() === "w" ? "white" : "black",
      lastMove: last,
      movable: {
        color: isGuessTurn() ? guess : undefined,
        dests: isGuessTurn() ? dests() : new Map(),
      },
    });
    cg.setShapes([]);
  }

  function fb(kind: "ok" | "no" | "reveal" | "", html: string) {
    fbEl.className = `feedback feedback--${kind}`;
    fbEl.innerHTML = html;
    if (bodyEl) bodyEl.scrollTop = bodyEl.scrollHeight;
  }

  function applyExpected(): [Key, Key] {
    const expected = moves[idx];
    const mv = chess.move(norm(expected.san));
    idx++;
    return [mv!.from as Key, mv!.to as Key];
  }

  function markCompleted() {
    const s = loadStudyCompleted();
    if (!s.has(game.id)) {
      s.add(game.id);
      saveStudyCompleted(s);
      onComplete?.();
    }
  }

  // After a correct guess, auto-play the opponent's reply (if any).
  function autoReply() {
    if (idx < moves.length && (chess.turn() === "w") !== (guess === "white")) {
      const played = moves[idx];
      playMoveSound(played.san.includes("x"));
      const last = applyExpected();
      const note = played.comment
        ? ` <span class="plan">${played.comment}</span>`
        : "";
      fbEl.innerHTML += `<div class="gt__reply">Reply: <b>${played.san}</b>${note}</div>`;
      refreshBoard(last);
      if (bodyEl) bodyEl.scrollTop = bodyEl.scrollHeight;
    }
  }

  function onUserMove(orig: Key, dest: Key) {
    const expected = moves[idx];
    const probe = new Chess(chess.fen());
    let san: string | null = null;
    try {
      san =
        probe.move({ from: orig as Square, to: dest as Square, promotion: "q" })
          ?.san ?? null;
    } catch {
      san = null;
    }
    if (!san) return refreshBoard();

    if (norm(san) === norm(expected.san)) {
      playMoveSound(expected.san.includes("x"));
      const last = applyExpected();
      const note = expected.comment
        ? ` <span class="plan">${expected.comment}</span>`
        : "";
      fb("ok", `<strong>Correct — ${expected.san}.</strong>${note}`);
      if (expected.comment) speakIfEnabled(expected.comment);
      refreshBoard(last);
      autoReply();
      setPrompt();
      if (idx >= moves.length) {
        endGame();
        markCompleted();
      }
    } else {
      fb("no", `<strong>${san}?</strong> Not the game move — try again.`);
      refreshBoard();
    }
  }

  function endGame() {
    cg.set({ movable: { color: undefined, dests: new Map() } });
    setPrompt();
  }

  function reveal() {
    if (idx >= moves.length) return;
    const expected = moves[idx];
    playMoveSound(expected.san.includes("x"));
    const last = applyExpected();
    const note = expected.comment
      ? ` <span class="plan">${expected.comment}</span>`
      : "";
    fb("reveal", `<strong>${expected.san}.</strong>${note}`);
    if (expected.comment) speakIfEnabled(expected.comment);
    refreshBoard(last);
    autoReply();
    setPrompt();
    if (idx >= moves.length) {
      endGame();
      markCompleted();
    }
  }

  function hint() {
    if (!isGuessTurn()) return;
    const probe = new Chess(chess.fen());
    const mv = probe.move(norm(moves[idx].san));
    if (mv) cg.setShapes([{ orig: mv.from as Key, brush: "green" }]);
  }

  function restart() {
    chess.load(fen);
    idx = 0;
    fb("", "Play the moves as they were played in the game.");
    refreshBoard();
    setPrompt();
  }

  cg = Chessground(boardEl, {
    fen,
    // Play from the guessing side's side of the board.
    orientation: guess,
    turnColor: chess.turn() === "w" ? "white" : "black",
    highlight: { lastMove: true, check: true },
    movable: {
      free: false,
      color: guess,
      dests: dests(),
      showDests: true,
      events: { after: onUserMove },
    },
    drawable: {
      enabled: true,
      visible: true,
      defaultSnapToValidMove: true,
      eraseOnClick: false,
    },
  });
  boardEl.addEventListener("contextmenu", (e) => e.preventDefault());
  new ResizeObserver(() => cg.redrawAll()).observe(boardEl);

  root.querySelector("#gt-hint")!.addEventListener("click", hint);
  root.querySelector("#gt-reveal")!.addEventListener("click", reveal);
  root.querySelector("#gt-restart")!.addEventListener("click", restart);

  const onKey = (e: KeyboardEvent) => {
    // Leave browser and app shortcuts (Cmd+R, Cmd/Ctrl+K) and open dialogs alone.
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.querySelector("dialog[open]")) return;
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement
    )
      return;
    if (!root.isConnected) {
      window.removeEventListener("keydown", onKey);
      return;
    }
    if (e.key === "h" || e.key === "H") {
      e.preventDefault();
      hint();
    } else if (e.key === "s" || e.key === "S") {
      e.preventDefault();
      reveal();
    } else if (e.key === "r" || e.key === "R") {
      e.preventDefault();
      restart();
    }
  };
  window.addEventListener("keydown", onKey);

  boardEl.tabIndex = 0;
  fb("", "Play the moves as they were played in the game.");
  setPrompt();
  setTimeout(() => boardEl.focus({ preventScroll: true }), 50);
}
