import type { Metadata } from "next";
import { Landing } from "./_site/landing";
import { APP_NAME } from "../src/brand";

export const metadata: Metadata = {
  title: { absolute: `Play Lichess on your physical board | ${APP_NAME}` },
  description:
    "Play online chess on a real board: your phone or webcam sends your moves to Lichess from an ordinary chess set. Train with lessons, puzzles and your own games. No sign-up.",
  // Link previews; the picture is app/opengraph-image.tsx.
  openGraph: {
    type: "website",
    url: "/",
    siteName: APP_NAME,
    title: "Play Lichess on your physical board",
    description: "Play your Lichess games on an ordinary chess set. The camera reads your moves and your opponent's are read out loud.",
  },
  twitter: { card: "summary_large_image" },
};

// Everyone lands here and "Open the app" goes to the Library, except someone
// logged in with Lichess, who goes straight there (see app/_site/landing.tsx).
export default function Home() {
  return <Landing />;
}
