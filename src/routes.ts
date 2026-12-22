import { findSection, findChapterExercises } from "./data/sections.ts";
import { findBook, DEFAULT_BOOK_ID } from "./data/library.ts";

/** Areas whose address is just their name: `/games`, `/play`, … */
const AREAS = new Set(["library", "games", "study", "analysis", "play"]);

/** Whether `sectionId` is a section (or a chapter's exercise part) of that book. */
function isSection(bookId: string, sectionId: string): boolean {
  const b = findBook(bookId);
  return !!b && !!(findSection(sectionId, b.chapters) || findChapterExercises(sectionId, b.chapters));
}

/**
 * Whether a path (split into segments, without the leading "/") is a page of
 * the app. Anything else gets the 404 page, rather than the app quietly
 * resuming the last lesson. The shapes match `parseRoute` in src/main.ts:
 *
 * - `/library`, `/games`, `/study`, `/analysis`, `/play`
 * - `/book` (the shelf), `/book/<book>`, `/book/<book>/<section>`
 * - `/book/<section>`: from before the library, always Hellsten's book
 */
export function isAppPath(segments: string[]): boolean {
  const [head, a, b, ...rest] = segments;
  if (rest.length) return false;
  if (AREAS.has(head)) return a === undefined;
  if (head !== "book") return false;
  if (a === undefined) return true;
  if (b === undefined) return !!findBook(a) || isSection(DEFAULT_BOOK_ID, a);
  return isSection(a, b);
}
