import type { Chapter } from "./types";

// Per-viewer progress (solved exercise ids, completed study games), persisted in localStorage.
const SOLVED_KEY = "mcs.solved";
const STUDY_KEY = "mcs.studyCompleted";
const LAST_KEY = "mcs.last";

const LEVELS_KEY = "mcs.levels";

/** Levels the practice-book task list shows; null = every level (user preference). */
export function loadLevelFilter(): Set<number> | null {
  try {
    const raw = JSON.parse(localStorage.getItem(LEVELS_KEY) ?? "null");
    return Array.isArray(raw) && raw.length ? new Set(raw.map(Number)) : null;
  } catch {
    return null;
  }
}

export function saveLevelFilter(levels: Set<number> | null): void {
  try {
    if (levels) localStorage.setItem(LEVELS_KEY, JSON.stringify([...levels].sort()));
    else localStorage.removeItem(LEVELS_KEY);
  } catch {
    /* private mode: ignore */
  }
}

/** Where the user last was, so we can land them back on reload. */
export interface LastPlace {
  /** Missing on places saved before the library existed — those are Hellsten's. */
  bookId?: string;
  sectionId: string;
  tab: "study" | "train";
  studyIndex: number;
  trainIndex: number;
}

export function loadLast(): LastPlace | null {
  try {
    const raw = localStorage.getItem(LAST_KEY);
    return raw ? (JSON.parse(raw) as LastPlace) : null;
  } catch {
    return null;
  }
}

export function saveLast(place: LastPlace): void {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify(place));
  } catch {
    /* private mode: ignore */
  }
}

// ── Training (Exercises) Solved State ─────────────────────────────────────────

export function loadSolved(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SOLVED_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}

export function saveSolved(s: Set<string>): void {
  try {
    localStorage.setItem(SOLVED_KEY, JSON.stringify([...s]));
  } catch {
    /* private mode: ignore */
  }
}

export function isSolved(id: string): boolean {
  return loadSolved().has(id);
}

export function toggleSolved(id: string): boolean {
  const solved = loadSolved();
  const isNowDone = !solved.has(id);
  if (isNowDone) solved.add(id);
  else solved.delete(id);
  saveSolved(solved);
  return isNowDone;
}

/** How many of the given exercise ids are solved. */
export function solvedCount(ids: string[]): number {
  const solved = loadSolved();
  return ids.reduce((n, id) => n + (solved.has(id) ? 1 : 0), 0);
}

// ── Study (Annotated Games) Completed State ───────────────────────────────────

export function loadStudyCompleted(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(STUDY_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}

export function saveStudyCompleted(s: Set<string>): void {
  try {
    localStorage.setItem(STUDY_KEY, JSON.stringify([...s]));
  } catch {
    /* private mode: ignore */
  }
}

export function isStudyCompleted(id: string): boolean {
  return loadStudyCompleted().has(id);
}

export function toggleStudyCompleted(id: string): boolean {
  const completed = loadStudyCompleted();
  const isNowDone = !completed.has(id);
  if (isNowDone) completed.add(id);
  else completed.delete(id);
  saveStudyCompleted(completed);
  return isNowDone;
}

/** How many of the given study game ids are completed. */
export function studyCompletedCount(ids: string[]): number {
  const completed = loadStudyCompleted();
  return ids.reduce((n, id) => n + (completed.has(id) ? 1 : 0), 0);
}

// ── Overall Progress Stats ───────────────────────────────────────────────────
// Solved/completed ids live in one store for every book; ids are unique across
// books, so passing one book's chapters gives that book's progress.

/** Computes overall progress across the given chapters (one book, or all of them). */
export function getGlobalStats(book: Chapter[]) {
  const solved = loadSolved();
  const studied = loadStudyCompleted();

  let totalEx = 0;
  let solvedEx = 0;
  let totalGames = 0;
  let studiedGames = 0;
  let totalSections = 0;

  for (const ch of book) {
    for (const sec of ch.sections) {
      totalSections++;
      totalGames += sec.games.length;
      totalEx += sec.exercises.length;

      for (const g of sec.games) {
        if (studied.has(g.id)) {
          studiedGames++;
        }
      }
      for (const ex of sec.exercises) {
        if (solved.has(ex.id)) {
          solvedEx++;
        }
      }
    }
  }

  const totalItems = totalEx + totalGames;
  const completedItems = solvedEx + studiedGames;
  const percent =
    totalItems > 0 ? Math.round((completedItems / totalItems) * 100) : 0;
  const exPercent = totalEx > 0 ? Math.round((solvedEx / totalEx) * 100) : 0;
  const studyPercent =
    totalGames > 0 ? Math.round((studiedGames / totalGames) * 100) : 0;

  return {
    solvedEx,
    totalEx,
    exPercent,
    studiedGames,
    totalGames,
    studyPercent,
    percent,
    totalSections,
    chaptersCount: book.length,
  };
}
