// Storage for the Study section: a folder tree and the chapters inside it.
//
// Shares the app's IndexedDB database (schema lives in games/db.ts) rather than
// opening a second one — two databases with separate version counters over the
// same app is a migration hazard for no benefit.

import { LOCAL_OWNER, STORES, openDb, putAll, tx, wrap } from "../games/db";
import { EXAMPLE_CHAPTER, EXAMPLE_FOLDER, EXAMPLE_PGN } from "./example";
import { chapterFromSans, chapterToPgn, START_FEN } from "./tree";

export interface Folder {
  id: string;
  name: string;
  /** null = top level. Folders nest arbitrarily. */
  parentId: string | null;
  /** Position among its siblings, set by dragging. Unset sorts after, by name. */
  order?: number;
  createdAt: number;
  owner: string;
}

export interface StudyChapter {
  id: string;
  folderId: string | null;
  name: string;
  /** Position within its folder, set by dragging. Unset sorts after, newest first. */
  order?: number;
  /** The chapter itself: moves, variations and comments, as PGN. */
  pgn: string;
  startFen: string;
  orientation: "white" | "black";
  createdAt: number;
  updatedAt: number;
  /** Locked: moves, comments, name and deletion are refused until it's unlocked. */
  locked?: boolean;
  /** Where it came from, when it was saved out of a game. */
  source?: {
    gameId?: string;
    accountId?: string;
    openingFamily?: string;
    url?: string;
  };
  owner: string;
}

const id = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

// ── Folders ──────────────────────────────────────────────────────────────

export async function listFolders(): Promise<Folder[]> {
  const rows = await tx(STORES.folders, "readonly", (s) =>
    wrap(s.getAll() as IDBRequest<Folder[]>),
  );
  return rows.sort((a, b) => byOrder(a, b) || a.name.localeCompare(b.name));
}

/**
 * Manual order first; rows never reordered keep the old sort after them.
 * (Infinity - Infinity is NaN, which is falsy, so ties fall through.)
 */
const byOrder = (a: { order?: number }, b: { order?: number }) =>
  (a.order ?? Infinity) - (b.order ?? Infinity) || 0;

/**
 * Puts `ids` in that order inside one container, moving any that live
 * elsewhere into it. Doesn't touch updatedAt: reordering isn't an edit.
 */
async function reorder(
  store: string,
  field: "folderId" | "parentId",
  ids: string[],
  containerId: string | null,
): Promise<void> {
  const db = await openDb();
  const t = db.transaction(store, "readwrite");
  const s = t.objectStore(store);
  ids.forEach((rowId, i) => {
    const req = s.get(rowId);
    req.onsuccess = () => {
      const row = req.result;
      if (!row) return;
      row.order = i;
      row[field] = containerId;
      s.put(row);
    };
  });
  await new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

/** Sets the order of the folders under `parentId` (null = top level). */
export const reorderFolders = (ids: string[], parentId: string | null) =>
  reorder(STORES.folders, "parentId", ids, parentId);

/** Sets the order of the chapters in `folderId` (null = top level). */
export const reorderChapters = (ids: string[], folderId: string | null) =>
  reorder(STORES.chapters, "folderId", ids, folderId);

export async function createFolder(
  name: string,
  parentId: string | null = null,
): Promise<Folder> {
  const folder: Folder = {
    id: id("fld"),
    name: name.trim() || "New folder",
    parentId,
    createdAt: Date.now(),
    owner: LOCAL_OWNER,
  };
  await tx(STORES.folders, "readwrite", (s) => wrap(s.put(folder)));
  return folder;
}

export async function renameFolder(
  folderId: string,
  name: string,
): Promise<void> {
  const folder = await tx(STORES.folders, "readonly", (s) =>
    wrap(s.get(folderId) as IDBRequest<Folder | undefined>),
  );
  if (!folder) return;
  folder.name = name.trim() || folder.name;
  await tx(STORES.folders, "readwrite", (s) => wrap(s.put(folder)));
}

/** Re-parents a folder (null = top level). The caller rules out cycles. */
export async function moveFolder(
  folderId: string,
  parentId: string | null,
): Promise<void> {
  const folder = await tx(STORES.folders, "readonly", (s) =>
    wrap(s.get(folderId) as IDBRequest<Folder | undefined>),
  );
  if (!folder || folder.id === parentId) return;
  folder.parentId = parentId;
  await tx(STORES.folders, "readwrite", (s) => wrap(s.put(folder)));
}

/**
 * Deletes a folder, everything nested inside it, and all their chapters.
 *
 * Descendants are collected first so the walk isn't reading a tree it is
 * simultaneously deleting.
 */
export async function deleteFolder(folderId: string): Promise<void> {
  const folders = await listFolders();
  const doomed = new Set<string>([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders) {
      if (f.parentId && doomed.has(f.parentId) && !doomed.has(f.id)) {
        doomed.add(f.id);
        grew = true;
      }
    }
  }

  const db = await openDb();
  const t = db.transaction([STORES.folders, STORES.chapters], "readwrite");
  const chapters = t.objectStore(STORES.chapters);
  for (const fid of doomed) {
    t.objectStore(STORES.folders).delete(fid);
    const req = chapters.index("folderId").openKeyCursor(IDBKeyRange.only(fid));
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) return;
      chapters.delete(cur.primaryKey);
      cur.continue();
    };
  }
  await new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

// ── Chapters ─────────────────────────────────────────────────────────────

export async function listChapters(): Promise<StudyChapter[]> {
  const rows = await tx(STORES.chapters, "readonly", (s) =>
    wrap(s.getAll() as IDBRequest<StudyChapter[]>),
  );
  return rows.sort((a, b) => byOrder(a, b) || b.updatedAt - a.updatedAt);
}

export async function getChapter(
  chapterId: string,
): Promise<StudyChapter | undefined> {
  return tx(STORES.chapters, "readonly", (s) =>
    wrap(s.get(chapterId) as IDBRequest<StudyChapter | undefined>),
  );
}

export type NewChapter = Omit<
  StudyChapter,
  "id" | "createdAt" | "updatedAt" | "owner"
>;

export async function createChapter(
  input: NewChapter,
): Promise<StudyChapter> {
  const now = Date.now();
  const chapter: StudyChapter = {
    // Locked from the start, so nothing changes it by accident; the caller
    // passes locked: false for a chapter meant to be written in (a blank one).
    locked: true,
    ...input,
    id: id("ch"),
    createdAt: now,
    updatedAt: now,
    owner: LOCAL_OWNER,
  };
  await tx(STORES.chapters, "readwrite", (s) => wrap(s.put(chapter)));
  return chapter;
}

export async function saveChapter(chapter: StudyChapter): Promise<void> {
  chapter.updatedAt = Date.now();
  await tx(STORES.chapters, "readwrite", (s) => wrap(s.put(chapter)));
}

export async function deleteChapter(chapterId: string): Promise<void> {
  await tx(STORES.chapters, "readwrite", (s) => wrap(s.delete(chapterId)));
}

export async function moveChapter(
  chapterId: string,
  folderId: string | null,
): Promise<void> {
  const chapter = await getChapter(chapterId);
  if (!chapter) return;
  chapter.folderId = folderId;
  await saveChapter(chapter);
}

// ── Migration from the old flat "saved positions" ────────────────────────

const MIGRATED_KEY = "mcs.study.migrated";

interface LegacySaved {
  id: string;
  fen: string;
  orientation: "white" | "black";
  bestSan?: string;
  playedSan?: string;
  title: string;
  note: string;
  tags: string[];
  gameId?: string;
  accountId?: string;
  openingFamily?: string;
  createdAt: number;
}

/**
 * Carries positions saved before the Study section existed into a folder of
 * their own. Runs once; the old rows are left alone in case anything needs
 * looking at later.
 */
export async function migrateLegacySaved(): Promise<number> {
  try {
    if (localStorage.getItem(MIGRATED_KEY) === "1") return 0;
  } catch {
    /* private mode: just attempt it */
  }

  const legacy = await tx(STORES.saved, "readonly", (s) =>
    wrap(s.getAll() as IDBRequest<LegacySaved[]>),
  );
  if (legacy.length === 0) {
    try {
      localStorage.setItem(MIGRATED_KEY, "1");
    } catch {
      /* ignore */
    }
    return 0;
  }

  const folder = await createFolder("Saved positions");
  const now = Date.now();
  const rows: StudyChapter[] = legacy.map((p) => {
    // The old format kept only a position plus the engine's move, so the
    // chapter starts from that FEN rather than from move one.
    const chapter = chapterFromSans(p.bestSan ? [p.bestSan] : [], {
      startFen: p.fen,
      headers: { Event: p.title || "Saved position" },
    });
    if (p.note) {
      const first = chapter.root.children[0];
      if (first) first.data.comments = [p.note];
      else chapter.headers.set("Annotator", p.note);
    }
    return {
      id: `ch_legacy_${p.id}`,
      folderId: folder.id,
      name: p.title || "Saved position",
      pgn: chapterToPgn(chapter),
      startFen: p.fen || START_FEN,
      orientation: p.orientation,
      createdAt: p.createdAt ?? now,
      updatedAt: p.createdAt ?? now,
      source: {
        gameId: p.gameId,
        accountId: p.accountId,
        openingFamily: p.openingFamily,
      },
      owner: LOCAL_OWNER,
    };
  });

  await putAll(STORES.chapters, rows);
  try {
    localStorage.setItem(MIGRATED_KEY, "1");
  } catch {
    /* ignore */
  }
  return rows.length;
}

// ── The first visit ──────────────────────────────────────────────────────

const EXAMPLE_KEY = "mcs.study.example";

/**
 * Gives an empty Study its example folder and chapter, once: someone who
 * deletes them doesn't get them back, and a Study with anything in it is left
 * as it is. Fixed ids, so two tabs opening at once can't add it twice.
 */
export async function addExampleOnce(): Promise<void> {
  try {
    if (localStorage.getItem(EXAMPLE_KEY) === "1") return;
    // Marked first: without storage to remember it, it would keep coming back.
    localStorage.setItem(EXAMPLE_KEY, "1");
  } catch {
    return;
  }
  const [folders, chapters] = await Promise.all([listFolders(), listChapters()]);
  if (folders.length || chapters.length) return;

  const now = Date.now();
  const folder: Folder = {
    id: "fld_example",
    name: EXAMPLE_FOLDER,
    parentId: null,
    createdAt: now,
    owner: LOCAL_OWNER,
  };
  const chapter: StudyChapter = {
    id: "ch_example",
    folderId: folder.id,
    name: EXAMPLE_CHAPTER,
    pgn: EXAMPLE_PGN,
    startFen: START_FEN,
    orientation: "white",
    // A sample: theirs to change or delete right away.
    locked: false,
    createdAt: now,
    updatedAt: now,
    owner: LOCAL_OWNER,
  };
  await putAll(STORES.folders, [folder]);
  await putAll(STORES.chapters, [chapter]);
}
