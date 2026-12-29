import type { Chapter } from "../types.ts";
import { fundamentalsChapters } from "./fundamentals.ts";
import { privateBooks } from "#private-books";

/** One book on the shelf. Its chapters carry the digitized content. */
export interface BookInfo {
  /** Route segment, e.g. `#/book/mcs/bishop`. */
  id: string;
  title: string;
  /** Title with the emphasized word in <b>, for the brand slots. */
  titleHtml: string;
  /** Byline: left out for the app\'s own material (no author or publisher to credit). */
  author?: string;
  publisher?: string;
  year?: number;
  /** One-line pitch on the library card. */
  blurb: string;
  /** How to use the book, under its title on the book's home page. */
  intro: string;
  chapters: Chapter[];
}

/**
 * The day the books last changed, shown on the Library page. Set by hand when
 * lessons, puzzles or books are added or changed, not for other work on the app.
 */
export const LIBRARY_UPDATED = "2026-12-28";

export const library: BookInfo[] = [
  {
    id: "fundamentals",
    title: "Chess Fundamentals",
    titleHtml: "Chess <b>Fundamentals</b>",
    blurb: "Tactics, attacking the king, strategy, endgames and calculation: short lessons with puzzles.",
    intro:
      "Each topic opens with a short lesson, then a few puzzles. Play the moves on the board: the opponent replies, and a wrong move shows why it fails.",
    chapters: fundamentalsChapters,
  },
  // Books not published yet: production builds get an empty list here
  // (next.config.ts).
  ...privateBooks,
];

/** The book that existed before the library — old `#/book/<section>` links mean it. */
export const DEFAULT_BOOK_ID = "mcs";

export const findBook = (id: string | null | undefined): BookInfo | undefined =>
  library.find((b) => b.id === id);

/** Whether a book has anything digitized yet (else it shows as "coming soon"). */
export const hasContent = (b: BookInfo): boolean =>
  b.chapters.some((ch) => ch.sections.some((s) => s.games.length || s.exercises.length));
