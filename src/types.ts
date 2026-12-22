// Data model for the Mastering Chess Strategy trainer (personal study).

/** A worked, annotated game/fragment from the book ("Example N"). */
export interface StudyGame {
  id: string;
  /** Book chapter / section this belongs to, e.g. "The bishop". */
  section: string;
  /** Example number as printed in the book. */
  example: number;
  /** Heading replacing "Example N" (e.g. "Game 177" in a book that numbers games). */
  label?: string;
  white: string;
  black: string;
  event: string;
  /** Starting position of the fragment (the printed diagram), as FEN. */
  fen: string;
  /**
   * Full PGN of the fragment: move numbers continue from the book, comments in
   * { } are the author's annotations, variations in ( ) are real sub-lines.
   * Must be a legal continuation of `fen` (verified by scripts/validate.mjs).
   */
  pgn: string;
  /** Short teaching hook shown in the list. */
  blurb: string;
}

/** A teaching subsection of the book (e.g. "The bishop", "Passed pawns"). */
export interface Section {
  id: string;
  title: string;
  /** Inclusive exercise-number range for this theme, if any (e.g. [1, 20]). */
  exerciseRange?: [number, number];
  /**
   * The section's exercises ARE its content (a practice book, e.g. Ramesh), so it
   * opens straight into the trainer and isn't repeated in a chapter "Exercises" part.
   */
  practice?: boolean;
  games: StudyGame[];
  exercises: Exercise[];
  /** The book's running text, read in order (a practice book's "Read" section). */
  reading?: ReadingPart[];
}

/** A book chapter grouping several sections. */
export interface Chapter {
  id: string;
  number: number;
  title: string;
  sections: Section[];
}

/** A single training position ("Position N" from the Exercises section). */
export interface Exercise {
  id: string;
  /** Exercise number as printed in the book. */
  number: number;
  /** Theme group, e.g. "The bishop". */
  theme: string;
  fen: string;
  sideToMove: 'w' | 'b';
  /**
   * Accepted first moves in SAN (the book asks for "1st move + short plan").
   * Any of these counts as correct; the plan is in `explanation`.
   */
  solution: string[];
  /**
   * Full solution mainline in SAN from `fen` (space-separated), alternating the
   * solving side's moves and the opponent's replies — e.g. "Be8 Bg4 Qb6+ Kh1 Bg6".
   * When present, the trainer lets you play the whole line: you find your moves,
   * the opponent's replies auto-play. The first token must match `solution`.
   */
  line?: string;
  /** The author's solution text (plan + key follow-up). May contain <p>/<b> markup. */
  explanation: string;
  /** Heading in lists and the stage, replacing "Position N" (e.g. "Game 12 · Task 2"). */
  label?: string;
  /** Difficulty 1–5 on the author's scale (Ramesh: Level 1 = Elo 1200–1600). */
  level?: number;
  /** The author's task wording, e.g. "Refute 41...f4? in 5 minutes." */
  prompt?: string;
  /** Suggested thinking time in minutes; the trainer offers a countdown. */
  minutes?: number;
  white?: string;
  black?: string;
  event?: string;
}

/** One block of a book's running text, in reading order. */
export type ReadingBlock =
  | { t: "h"; text: string }
  /** A paragraph (already HTML-escaped, wrapped in <p>). */
  | { t: "p"; html: string }
  /** A printed diagram; `task` when the book sets a task on it. */
  | {
      t: "board";
      fen?: string;
      side?: "w" | "b";
      analysis: boolean;
      /** `id` is the trainer exercise for this task, when it was digitized. */
      task?: { id?: string; label: string; prompt: string };
    }
  /** The text behind a "Show/Hide Solution" button. */
  | { t: "sol"; html: string };

/** A readable stretch of a book: a chapter intro, a topic, or one game. */
export interface ReadingPart {
  id: string;
  title: string;
  subtitle?: string;
  level?: number;
  /** Game number, when this part is a game. */
  game?: number;
  blocks: ReadingBlock[];
}
