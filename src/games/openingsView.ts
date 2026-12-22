// The opening report: every opening you play, how it scores, and the positions
// where it keeps going wrong.
//
// This is the view the whole section exists for. A per-game blunder list is
// something chess.com already shows you; what it doesn't show is that the same
// mistake has cost you four games in the same variation.

import { icon } from "../icons";
import { repaint } from "./select";
import { buildOpeningRows, type LeakRow, type OpeningRow } from "./analysis";
import type { GamesCtx } from "./view";
import { esc, moveLabel, SEVERITY_LABEL, orientationOf } from "./ui";
import { mountBoard } from "./board";
import { saveLineToStudy } from "../study/save";
import { getGame } from "./db";

const STORE_KEY = "mcs.games.openFam";

function scoreClass(score: number): string {
  if (score >= 55) return "ok";
  if (score >= 45) return "mid";
  return "bad";
}

export function renderOpenings(
  root: HTMLElement,
  ctx: GamesCtx,
  onPickFamily: (family: string) => void,
): void {
  const rows = buildOpeningRows(ctx.games, ctx.analyses);
  // Keep showing whichever opening the user had expanded across re-renders.
  let open = localStorage.getItem(STORE_KEY) ?? "";
  if (!rows.some((r) => r.family === open)) open = "";

  const asWhite = rows.map((r) => r);

  if (rows.length === 0) {
    root.innerHTML = `<p class="empty">Sync some games first — the report is built from them.</p>`;
    return;
  }

  const analysed = ctx.analyses.length;
  const total = ctx.games.length;

  root.innerHTML = `
    ${
      analysed < total
        ? `<p class="note-line">${icon("circle-alert")}<span>${analysed} of ${total} games analysed so far — the report fills in as the engine works through them.</span></p>`
        : ""
    }
    <div class="op-table">
      <div class="op-head">
        <span>Opening</span>
        <span class="num">Games</span>
        <span class="num">Score</span>
        <span class="num" title="Average centipawn loss over the opening phase">ACPL</span>
        <span class="num">Leaks</span>
        <span></span>
      </div>
      ${asWhite.map((r) => rowHtml(r, r.family === open)).join("")}
    </div>`;

  function rowHtml(r: OpeningRow, expanded: boolean): string {
    const leaks = r.leaks.filter((l) => !l.inBook);
    return `
      <div class="op-row ${expanded ? "op-row--open" : ""}">
        <button class="op-cells" data-fam="${esc(r.family)}">
          <span class="op-name">
            <span class="chev">${icon(expanded ? "chevron-down" : "chevron-right")}</span>
            ${esc(r.family)}
          </span>
          <span class="num">${r.games}</span>
          <span class="num op-score op-score--${scoreClass(r.score)}">${r.score}%</span>
          <span class="num">${r.analyzed ? r.acpl : "—"}</span>
          <span class="num">${leaks.length || "—"}</span>
          <span class="op-wdl" title="${r.wins}W ${r.draws}D ${r.losses}L">
            <i style="flex:${r.wins}"></i><i style="flex:${r.draws}"></i><i style="flex:${r.losses}"></i>
          </span>
        </button>
        ${expanded ? leaksHtml(r, leaks) : ""}
      </div>`;
  }

  function leaksHtml(r: OpeningRow, leaks: LeakRow[]): string {
    return `
      <div class="op-detail">
        <div class="op-detail__bar">
          <span>${r.wins}W · ${r.draws}D · ${r.losses}L over ${r.games} game${r.games === 1 ? "" : "s"}${r.analyzed < r.games ? ` (${r.analyzed} analysed)` : ""}</span>
          <button class="btn btn--sm" data-see="${esc(r.family)}"><span>See these games</span>${icon("arrow-right")}</button>
        </div>
        ${
          leaks.length === 0
            ? `<p class="empty empty--inline">${r.analyzed ? "No repeated mistakes found in this opening. " : "Not analysed yet. "}</p>`
            : `<div class="leaks">
                ${leaks
                  .slice(0, 8)
                  .map(
                    (l, i) => `
                  <div class="leak leak--${l.severity}">
                    <div class="leak__text">
                      <div class="leak__top">
                        ${l.count > 1 ? `<span class="leak__count">×${l.count}</span>` : ""}
                        <span class="leak__move">${esc(moveLabel(l.fenBefore, l.san))}</span>
                        <span class="leak__sev">${SEVERITY_LABEL[l.severity]}</span>
                        <span class="leak__loss">−${l.avgLoss.toFixed(0)}% win</span>
                      </div>
                      <div class="leak__best">${l.bestSan ? `Engine prefers <b>${esc(l.bestSan)}</b>` : "Engine prefers another move"}</div>
                      <div class="leak__acts">
                        <button class="btn btn--sm" data-show="${esc(r.family)}|${i}">${icon("eye")}<span>Show position</span></button>
                        <button class="btn btn--sm btn--ghost" data-save="${esc(r.family)}|${i}">${icon("bookmark")}<span>Save</span></button>
                      </div>
                    </div>
                    <div class="leak__board" id="leak-board-${i}" hidden></div>
                  </div>`,
                  )
                  .join("")}
              </div>`
        }
      </div>`;
  }

  function wire() {
    root.querySelectorAll<HTMLButtonElement>("[data-fam]").forEach((b) => {
      b.onclick = () => {
        const fam = b.dataset.fam!;
        open = open === fam ? "" : fam;
        localStorage.setItem(STORE_KEY, open);
        redraw();
      };
    });

    root.querySelectorAll<HTMLButtonElement>("[data-see]").forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        onPickFamily(b.dataset.see!);
      };
    });

    const leaksOf = (fam: string) =>
      (rows.find((r) => r.family === fam)?.leaks ?? []).filter(
        (l) => !l.inBook,
      );

    root.querySelectorAll<HTMLButtonElement>("[data-show]").forEach((b) => {
      b.onclick = () => {
        const [fam, idx] = b.dataset.show!.split("|");
        const leak = leaksOf(fam)[Number(idx)];
        const host = root.querySelector<HTMLElement>(`#leak-board-${idx}`);
        if (!leak || !host) return;
        if (!host.hidden) {
          host.hidden = true;
          host.innerHTML = "";
          b.innerHTML = `${icon("eye")}<span>Show position</span>`;
          repaint();
          return;
        }
        host.hidden = false;
        // The engine's move is the mainline, so stepping forward shows the fix.
        mountBoard(host, {
          fen: leak.fenBefore,
          san: leak.bestSan,
          orientation: orientationOf(leak.fenBefore),
        });
        b.innerHTML = `${icon("eye-off")}<span>Hide position</span>`;
        repaint();
      };
    });

    root.querySelectorAll<HTMLButtonElement>("[data-save]").forEach((b) => {
      b.onclick = async () => {
        const [fam, idx] = b.dataset.save!.split("|");
        const leak = leaksOf(fam)[Number(idx)];
        if (!leak) return;
        // Pull the game this leak came from so the chapter can carry the moves
        // that led into it, not just the position.
        const game = await getGame(leak.gameIds[0]);
        if (!game) {
          ctx.toast("That game is no longer stored — sync it again first.");
          return;
        }
        const sans = game.moves.slice(0, leak.ply + 1);
        const saved = await saveLineToStudy({
          sans,
          defaultName: `${fam} · ${moveLabel(leak.fenBefore, leak.san)}`,
          orientation: game.myColor === "w" ? "white" : "black",
          comment:
            `Played ${leak.san} in ${leak.count} game${leak.count === 1 ? "" : "s"}, ` +
            `costing ${leak.avgLoss.toFixed(0)}% on average.`,
          alternativeSan: leak.bestSan || undefined,
          headers: {
            Event: fam,
            White: game.white,
            Black: game.black,
            Result: "*",
          },
          source: {
            gameId: game.id,
            accountId: ctx.account?.id,
            openingFamily: fam,
            url: game.url,
          },
        });
        if (saved) ctx.toast(`Saved "${saved}" to Study.`);
      };
    });

    repaint();
  }

  function redraw() {
    const table = root.querySelector<HTMLElement>(".op-table");
    if (!table) return;
    table.innerHTML =
      `<div class="op-head">
        <span>Opening</span>
        <span class="num">Games</span>
        <span class="num">Score</span>
        <span class="num" title="Average centipawn loss over the opening phase">ACPL</span>
        <span class="num">Leaks</span>
        <span></span>
      </div>` + asWhite.map((r) => rowHtml(r, r.family === open)).join("");
    wire();
  }

  wire();
}
