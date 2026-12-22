import { notFound } from "next/navigation";
import { TrainerApp } from "../trainer-app";
import { isAppPath } from "../../src/routes";

// One page for every app URL (/library, /study, /book/mcs/pawns, …): the app
// reads the path itself, in the browser. Without this, opening or reloading
// any of them would 404.
//
// "/" is not the app: it is the landing page (app/page.tsx).

// Prerender the usual ways in; other paths are served by the same page.
export function generateStaticParams() {
  return [{ path: ["library"] }];
}

/**
 * Only the app's own pages load the app. Anything else (a mistyped address,
 * a book or section that doesn't exist, `/favicon.ico`) gets a real 404 with
 * the not-found page, instead of the app quietly resuming the last lesson.
 */
export default async function Page({ params }: PageProps<"/[...path]">) {
  const { path } = await params;
  let segments: string[];
  try {
    segments = path.map(decodeURIComponent);
  } catch {
    notFound(); // a malformed escape like `/%E0`
  }
  if (!isAppPath(segments)) notFound();
  return <TrainerApp />;
}
