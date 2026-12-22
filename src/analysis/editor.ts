// The board editor behind Analysis' "New position" and "Edit position": build any position by hand.
//
// Pieces on the board move freely (no rules) and leave it when dragged off.
// The spare pieces above and below the board can be dragged on, or clicked
// to pick them as a tool and then placed square by square; the delete tool
// clears squares the same way. Side to move, castling and the FEN field stay
// in step with the board, and "Analyse" is only offered for a legal position.

import { Chessground } from "chessground";
import type { Api } from "chessground/api";
import type { Color, Key, MouchEvent, Piece, Role } from "chessground/types";
import { icon, paintIcons } from "../icons";
import { checkPosition, EMPTY_BOARD, possibleCastling, START_FEN } from "./fen";

export interface EditorOptions {
  /** Where editing starts: usually the position on the Analysis board. */
  fen: string;
  orientation: Color;
  onDone: (fen: string, orientation: Color) => void;
  onCancel: () => void;
}

const ROLES: Role[] = ["king", "queen", "rook", "bishop", "knight", "pawn"];
const ROLE_NAMES: Record<Role, string> = {
  king: "king",
  queen: "queen",
  rook: "rook",
  bishop: "bishop",
  knight: "knight",
  pawn: "pawn",
};
/** Castling flags with their labels, White's first. */
const CASTLES: [string, string][] = [
  ["K", "White O-O"],
  ["Q", "White O-O-O"],
  ["k", "Black O-O"],
  ["q", "Black O-O-O"],
];

/** What a click on the board does: move pieces, place a piece, or delete. */
type Tool = { kind: "move" } | { kind: "delete" } | { kind: "piece"; piece: Piece };

export function mountEditor(root: HTMLElement, opts: EditorOptions): () => void {
  const start = checkPosition(opts.fen);
  const startFen = start.ok ? start.fen : START_FEN;
  const [board0, turn0, castle0] = startFen.split(" ");
  let orientation: Color = opts.orientation;
  let turn: "w" | "b" = turn0 === "b" ? "b" : "w";
  let castling = new Set(castle0 === "-" ? [] : [...castle0]);
  let tool: Tool = { kind: "move" };

  root.innerHTML = `
    <div class="ed">
      <div class="ed__board-col">
        <div class="ed-spares cg-wrap" id="ed-spares-top"></div>
        <div class="ed__board"><div class="board" id="ed-board"></div></div>
        <div class="ed-spares cg-wrap" id="ed-spares-bottom"></div>
      </div>
      <div class="ed__side">
        <div class="ed__group">
          <span class="ed__lbl">Tool</span>
          <div class="ed-seg" id="ed-tools">
            <button class="ed-seg__b" type="button" data-tool="move" title="Drag pieces around; drag one off the board to remove it">${icon("hand")}<span>Move</span></button>
            <button class="ed-seg__b" type="button" data-tool="delete" title="Click a square to empty it">${icon("trash-2")}<span>Delete</span></button>
          </div>
          <p class="ed__hint">Drag a spare piece onto the board, or click one and then click squares to place it.</p>
        </div>
        <div class="ed__group">
          <span class="ed__lbl">Side to move</span>
          <div class="ed-seg" id="ed-turn">
            <button class="ed-seg__b" type="button" data-turn="w">White</button>
            <button class="ed-seg__b" type="button" data-turn="b">Black</button>
          </div>
        </div>
        <div class="ed__group">
          <span class="ed__lbl">Castling</span>
          <div class="ed-castles" id="ed-castles">
            ${CASTLES.map(([f, label]) => `<label class="chk"><input type="checkbox" data-castle="${f}"><span>${label}</span></label>`).join("")}
          </div>
        </div>
        <div class="ed__group ed__row">
          <button class="ui-btn ui-btn--ghost" type="button" id="ed-start">${icon("rotate-ccw")}<span>Starting position</span></button>
          <button class="ui-btn ui-btn--ghost" type="button" id="ed-clear">${icon("eraser")}<span>Clear board</span></button>
          <button class="ui-btn ui-btn--ghost" type="button" id="ed-flip" title="Flip board">${icon("refresh-ccw")}<span>Flip</span></button>
        </div>
        <div class="ed__group">
          <label class="ed__lbl" for="ed-fen">FEN</label>
          <div class="dlg__input"><input id="ed-fen" type="text" spellcheck="false" autocomplete="off"></div>
          <p class="ed__error" id="ed-error" role="status"></p>
        </div>
        <div class="ed__foot">
          <button class="ui-btn" type="button" id="ed-cancel">Cancel</button>
          <button class="ui-btn ui-btn--primary" type="button" id="ed-done">${icon("binoculars")}<span>Analyse</span></button>
        </div>
      </div>
    </div>`;

  const $ = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const boardEl = $("#ed-board");
  const fenInput = $<HTMLInputElement>("#ed-fen");
  const errorEl = $("#ed-error");
  const doneBtn = $<HTMLButtonElement>("#ed-done");

  const cg: Api = Chessground(boardEl, {
    fen: board0,
    orientation,
    coordinates: true,
    movable: { free: true, color: "both", showDests: false },
    premovable: { enabled: false },
    draggable: { deleteOnDropOff: true },
    highlight: { lastMove: false, check: false },
    drawable: { enabled: false, visible: false },
    animation: { enabled: false },
    events: { change: () => sync() },
  });

  // ── State → FEN ──────────────────────────────────────────────────────

  /** The full FEN for what's on screen; castling limited to what's possible. */
  function currentFen(): string {
    const board = cg.getFen();
    const possible = possibleCastling(board);
    const flags = ["K", "Q", "k", "q"].filter((f) => castling.has(f) && possible.has(f)).join("") || "-";
    return `${board} ${turn} ${flags} - 0 1`;
  }

  /** Brings the controls, the FEN field and the verdict in line with the board. */
  function sync(fromInput = false) {
    const possible = possibleCastling(cg.getFen());
    root.querySelectorAll<HTMLInputElement>("[data-castle]").forEach((b) => {
      const f = b.dataset.castle!;
      b.disabled = !possible.has(f);
      b.checked = possible.has(f) && castling.has(f);
    });
    root.querySelectorAll<HTMLElement>("[data-turn]").forEach((b) =>
      b.classList.toggle("ed-seg__b--on", b.dataset.turn === turn),
    );
    const fen = currentFen();
    if (!fromInput) fenInput.value = fen;
    const check = checkPosition(fen);
    errorEl.textContent = check.ok ? "" : check.error;
    doneBtn.disabled = !check.ok;
  }

  // ── Tools and spare pieces ───────────────────────────────────────────

  const sameTool = (a: Tool, b: Tool) =>
    a.kind === b.kind && (a.kind !== "piece" || (b.kind === "piece" && a.piece.color === b.piece.color && a.piece.role === b.piece.role));

  function setTool(t: Tool) {
    tool = t;
    root.querySelectorAll<HTMLElement>("[data-tool]").forEach((b) =>
      b.classList.toggle("ed-seg__b--on", b.dataset.tool === t.kind),
    );
    root.querySelectorAll<HTMLElement>("piece[data-role]").forEach((p) => {
      const on = t.kind === "piece" && p.dataset.color === t.piece.color && p.dataset.role === t.piece.role;
      p.classList.toggle("ed-spare--on", on);
    });
    boardEl.classList.toggle("ed-board--placing", t.kind !== "move");
  }

  function renderSpares() {
    const row = (color: Color) =>
      ROLES.map(
        (role) =>
          `<piece class="${color} ${role}" data-color="${color}" data-role="${role}" role="button" tabindex="0"
            title="${color === "white" ? "White" : "Black"} ${ROLE_NAMES[role]}" aria-label="${color === "white" ? "White" : "Black"} ${ROLE_NAMES[role]}"></piece>`,
      ).join("");
    const other: Color = orientation === "white" ? "black" : "white";
    $("#ed-spares-top").innerHTML = row(other);
    $("#ed-spares-bottom").innerHTML = row(orientation);
    root.querySelectorAll<HTMLElement>("piece[data-role]").forEach((el) => {
      const piece: Piece = { color: el.dataset.color as Color, role: el.dataset.role as Role };
      // A click picks the piece as a tool; pressing and moving drags a copy
      // onto the board. Deciding only once the pointer moves keeps the two
      // apart (a drag started on press would also drop at the next click).
      const press = (e: MouchEvent) => {
        if (e.button !== undefined && e.button !== 0) return;
        e.preventDefault();
        const start = pointOf(e);
        let dragging = false;
        const move = (m: MouchEvent) => {
          const at = pointOf(m);
          if (dragging || !start || !at || Math.hypot(at.x - start.x, at.y - start.y) < 5) return;
          dragging = true;
          setTool({ kind: "move" });
          cg.dragNewPiece(piece, m, true);
        };
        const up = () => {
          document.removeEventListener("mousemove", move);
          document.removeEventListener("touchmove", move);
          document.removeEventListener("mouseup", up);
          document.removeEventListener("touchend", up);
          if (dragging) return;
          const t: Tool = { kind: "piece", piece };
          // Clicking the chosen piece again puts the move tool back.
          setTool(sameTool(tool, t) ? { kind: "move" } : t);
        };
        document.addEventListener("mousemove", move);
        document.addEventListener("touchmove", move, { passive: false });
        document.addEventListener("mouseup", up);
        document.addEventListener("touchend", up);
      };
      el.addEventListener("mousedown", press);
      el.addEventListener("touchstart", press, { passive: false });
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          const t: Tool = { kind: "piece", piece };
          setTool(sameTool(tool, t) ? { kind: "move" } : t);
        }
      });
    });
    setTool(tool);
  }

  const pointOf = (e: MouchEvent): { x: number; y: number } | null => {
    const t = e.touches?.[0] ?? e.changedTouches?.[0];
    if (t) return { x: t.clientX, y: t.clientY };
    return e.clientX !== undefined && e.clientY !== undefined ? { x: e.clientX, y: e.clientY } : null;
  };

  /** The square under a pointer, honouring the board's orientation. */
  function squareAt(x: number, y: number): Key | null {
    const r = boardEl.querySelector("cg-board")!.getBoundingClientRect();
    let file = Math.floor(((x - r.left) / r.width) * 8);
    let rank = 7 - Math.floor(((y - r.top) / r.height) * 8);
    if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
    if (orientation === "black") {
      file = 7 - file;
      rank = 7 - rank;
    }
    return `${"abcdefgh"[file]}${rank + 1}` as Key;
  }

  // Placing and deleting by clicking: handled before chessground sees the
  // press, so it doesn't start selecting or dragging the piece underneath.
  const onBoardPress = (e: MouseEvent | TouchEvent) => {
    if (tool.kind === "move") return;
    const pt = "touches" in e ? e.touches[0] : e;
    if (!pt) return;
    const key = squareAt(pt.clientX, pt.clientY);
    if (!key) return;
    e.preventDefault();
    e.stopPropagation();
    const cur = cg.state.pieces.get(key);
    if (tool.kind === "delete") {
      cg.setPieces(new Map([[key, undefined]]));
    } else {
      const same = cur && cur.color === tool.piece.color && cur.role === tool.piece.role;
      // Clicking the same piece again takes it off: quick to fix a misclick.
      cg.setPieces(new Map([[key, same ? undefined : { ...tool.piece }]]));
    }
    sync();
  };
  boardEl.addEventListener("mousedown", onBoardPress, { capture: true });
  boardEl.addEventListener("touchstart", onBoardPress, { capture: true, passive: false });

  // ── Controls ─────────────────────────────────────────────────────────

  root.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((b) => {
    b.onclick = () => setTool(b.dataset.tool === "delete" ? { kind: "delete" } : { kind: "move" });
  });
  root.querySelectorAll<HTMLButtonElement>("[data-turn]").forEach((b) => {
    b.onclick = () => {
      turn = b.dataset.turn === "b" ? "b" : "w";
      sync();
    };
  });
  root.querySelectorAll<HTMLInputElement>("[data-castle]").forEach((b) => {
    b.onchange = () => {
      if (b.checked) castling.add(b.dataset.castle!);
      else castling.delete(b.dataset.castle!);
      sync();
    };
  });

  function load(fen: string) {
    const [board, t, c] = fen.split(" ");
    cg.set({ fen: board });
    turn = t === "b" ? "b" : "w";
    castling = new Set(!c || c === "-" ? [] : [...c]);
    sync();
  }
  $("#ed-start").onclick = () => load(START_FEN);
  $("#ed-clear").onclick = () => load(`${EMPTY_BOARD} w - - 0 1`);
  $("#ed-flip").onclick = () => {
    orientation = orientation === "white" ? "black" : "white";
    cg.set({ orientation });
    renderSpares();
  };

  // Typing or pasting a FEN moves the pieces as soon as the board part reads.
  fenInput.addEventListener("input", () => {
    const text = fenInput.value.trim();
    const check = checkPosition(text);
    const [board, t, c] = text.split(/\s+/);
    if (/^([pnbrqkPNBRQK1-8]+\/){7}[pnbrqkPNBRQK1-8]+$/.test(board ?? "")) {
      try {
        cg.set({ fen: board });
      } catch {
        /* half-typed rank: wait for more */
      }
      turn = t === "b" ? "b" : "w";
      castling = new Set(!c || c === "-" ? [] : [...c]);
    }
    sync(true);
    if (!check.ok) errorEl.textContent = check.error;
  });

  $("#ed-cancel").onclick = () => opts.onCancel();
  doneBtn.onclick = () => {
    const check = checkPosition(currentFen());
    if (check.ok) opts.onDone(check.fen, orientation);
  };

  renderSpares();
  sync();
  paintIcons();

  return () => {
    boardEl.removeEventListener("mousedown", onBoardPress, { capture: true });
    boardEl.removeEventListener("touchstart", onBoardPress, { capture: true });
    cg.destroy();
  };
}
