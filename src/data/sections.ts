// Finding sections and exercise parts in a book's chapters. Kept apart from
// the books' content so the app can use them with whichever books it ships.

import type { Chapter, Section, Exercise } from "../types.ts";

export interface SectionRef {
  chapter: Chapter;
  section: Section;
}

export function findSection(
  id: string,
  chapters: Chapter[],
): SectionRef | undefined {
  for (const chapter of chapters)
    for (const section of chapter.sections)
      if (section.id === id) return { chapter, section };
  return undefined;
}

/** Total exercises defined for a section (for progress display). */
export function exerciseCount(s: Section): number {
  return s.exercises.length;
}

// ── The book's own "Exercises" part ───────────────────────────────────────
// Hellsten prints the exercises at the END of each chapter, grouped by theme
// (Positions 1–20 "The bishop", 21–40 "The knight", …), not inside the theme's
// own text. The data keeps exercises on their section (that's where the theme
// and the progress badges live); these helpers present them the book's way.

/** One theme's block of exercises inside a chapter's exercise part. */
export interface ExerciseGroup {
  sectionId: string;
  theme: string;
  range?: [number, number];
  exercises: Exercise[];
}

/** All of a chapter's exercises, in book order. */
export interface ChapterExercises {
  /** Synthetic id used by the router/nav, e.g. "pieces-exercises". */
  id: string;
  chapter: Chapter;
  groups: ExerciseGroup[];
  /** Flat list, group by group — what the trainer walks through. */
  exercises: Exercise[];
  /** Printed position range for the whole chapter, if known. */
  range?: [number, number];
}

export const exercisesId = (chapterId: string) => `${chapterId}-exercises`;

export function chapterExercises(ch: Chapter): ChapterExercises {
  const groups: ExerciseGroup[] = ch.sections
    .filter((s) => !s.practice && (s.exercises.length > 0 || s.exerciseRange))
    .map((s) => ({
      sectionId: s.id,
      theme: s.title,
      range: s.exerciseRange,
      exercises: s.exercises,
    }));
  const bounds = ch.sections.flatMap((s) => s.exerciseRange ?? []);
  return {
    id: exercisesId(ch.id),
    chapter: ch,
    groups,
    exercises: groups.flatMap((g) => g.exercises),
    range: bounds.length
      ? [Math.min(...bounds), Math.max(...bounds)]
      : undefined,
  };
}

/** Resolve a synthetic exercises id (e.g. from the nav or a saved place). */
export function findChapterExercises(
  id: string,
  chapters: Chapter[],
): ChapterExercises | undefined {
  const ch = chapters.find((c) => exercisesId(c.id) === id);
  return ch ? chapterExercises(ch) : undefined;
}
