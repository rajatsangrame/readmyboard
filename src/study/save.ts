// Saving a line out of a game and into the Study section.
//
// The point of a saved position is the road to it, not the position alone: a
// chapter gets the moves from move one up to the point you saved, so you can
// replay how it arose and keep editing from there.

import { saveToStudyDialog, type FolderChoice } from "../games/dialog";
import { createChapter, createFolder, listFolders, type Folder } from "./db";
import { addMove, chapterFromSans, chapterToPgn, setComment } from "./tree";

/** Flattens the folder tree into an indented picker list. */
export function folderChoices(folders: Folder[]): FolderChoice[] {
  const out: FolderChoice[] = [];
  const walk = (parentId: string | null, depth: number) => {
    for (const f of folders.filter((x) => x.parentId === parentId)) {
      out.push({ id: f.id, name: f.name, depth });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export interface SaveLineOptions {
  /** Moves from the start of the game up to and including the saved move. */
  sans: string[];
  defaultName: string;
  orientation: "white" | "black";
  /** Comment attached to the final move. */
  comment?: string;
  /** The engine's preference, added as a variation on the last move. */
  alternativeSan?: string;
  headers?: Record<string, string>;
  /** Where the moves start, when not the usual starting position. */
  startFen?: string;
  source?: {
    gameId?: string;
    accountId?: string;
    openingFamily?: string;
    url?: string;
  };
}

/**
 * Asks where to file the line, then writes it. Returns the chapter name on
 * success, or null if the dialog was dismissed.
 */
export async function saveLineToStudy(
  opts: SaveLineOptions,
): Promise<string | null> {
  const folders = await listFolders();
  const moveNo = Math.ceil(opts.sans.length / 2);
  const last = opts.sans[opts.sans.length - 1];
  const answer = await saveToStudyDialog(folderChoices(folders), {
    chapterName: opts.defaultName,
    folderId: null,
    summary: last
      ? `${opts.sans.length} half-moves — move 1 through ${moveNo}. ${last}`
      : undefined,
  });
  if (!answer) return null;

  let folderId = answer.folderId;
  if (answer.newFolderName) {
    folderId = (await createFolder(answer.newFolderName)).id;
  }

  const chapter = chapterFromSans(opts.sans, { headers: opts.headers, startFen: opts.startFen });

  // The played move is the main line; the engine's choice sits beside it as a
  // variation, which is exactly the comparison you want when revising.
  const lastPath = opts.sans.map(() => 0);
  if (opts.comment && opts.sans.length) {
    setComment(chapter, lastPath, opts.comment);
  }
  if (opts.alternativeSan && opts.sans.length) {
    // Added at the branch point before the played move, so it lands as a
    // sibling variation rather than a continuation.
    const alt = addMove(chapter, lastPath.slice(0, -1), opts.alternativeSan);
    if (alt) setComment(chapter, alt.path, "Engine's choice.");
  }

  await createChapter({
    folderId,
    name: answer.chapterName,
    pgn: chapterToPgn(chapter),
    startFen: chapter.startFen,
    orientation: opts.orientation,
    source: opts.source,
  });
  return answer.chapterName;
}
