import type { Metadata } from "next";
import { SiteHeader, SiteFooter, SOURCE_URL } from "../_site/chrome";
import { APP_NAME } from "../../src/brand";

export const metadata: Metadata = {
  title: "Terms of use",
  description: `The terms of use for ${APP_NAME}, and the open-source work it is built on.`,
};

export default function Terms() {
  return (
    <div className="site">
      <SiteHeader />
      <main className="lg">
        <p className="lp-lbl">Last updated December 23, 2026</p>
        <h1 className="lg-h1">Terms of use</h1>
        <p className="lg-lead">
          {APP_NAME} needs no account. How your data is handled is on the{" "}
          <a href="/privacy">Privacy</a> page.
        </p>

        <ul>
          <li>
            <b>Not Lichess.</b> {APP_NAME} is an independent project. It isn&apos;t made, run or endorsed by
            Lichess; it uses Lichess&apos;s public API.
          </li>
          <li>
            <b>Play fair on Lichess.</b> Use the camera and the app within Lichess&apos;s{" "}
            <a href="https://lichess.org/terms-of-service">terms of service</a>. The app never runs an engine during
            your live games.
          </li>
          <li>
            <b>Your moves are yours.</b> Moves the camera reads are sent to Lichess for you. Check them: you can have
            each move wait a moment before it&apos;s sent, to cancel a wrong one. We aren&apos;t responsible for a
            misread move, a lost game or a rating change.
          </li>
          <li>
            <b>Your data is yours.</b> Back up anything important: browser storage can be cleared, and we can&apos;t
            restore it.
          </li>
          <li>
            <b>Use it fairly.</b> Don&apos;t use the site for anything illegal, or try to break, overload or misuse
            it.
          </li>
          <li>
            <b>Stream it.</b> You&apos;re welcome to stream, record and share videos of yourself using {APP_NAME}.
          </li>
          <li>
            <b>Support is a gift.</b> Support through Buy Me a Coffee is voluntary, and doesn&apos;t buy features or
            help.
          </li>
          <li>
            <b>As it is.</b> {APP_NAME} is offered without warranty. We do our best to keep it working and correct,
            but can&apos;t promise it always will be, and we aren&apos;t liable for any loss from using it, or from
            not being able to.
          </li>
          <li>
            <b>Changes.</b> Features may change or be removed, and the site may be unavailable at times. We may
            update these terms too; the date at the top shows the latest version.
          </li>
        </ul>

        <h2 id="free-software">Free software</h2>
        <p>
          Because it builds on GPL software, {APP_NAME} is free software too: its{" "}
          <a href={SOURCE_URL}>source code is on GitHub</a> under GPL-3.0-or-later. The licence covers the code,
          not the readmyboard name and logo: a modified version should use its own name.
        </p>

        <h2 id="credits">Credits</h2>
        <p>
          {APP_NAME} is built on open-source work. Thank you to everyone who makes it:
        </p>
        <ul>
          <li>
            <a href="https://lichess.org">Lichess</a>: online play, through its public API. The move sounds come from
            Lichess too.
          </li>
          <li>
            <a href="https://github.com/lichess-org/chessground">Chessground</a>: the board (GPL-3.0-or-later).
          </li>
          <li>
            <a href="https://github.com/lichess-org/pgn-viewer">Lichess PGN Viewer</a>: the game viewer
            (GPL-3.0-or-later).
          </li>
          <li>
            <a href="https://github.com/niklasf/chessops">chessops</a> (GPL-3.0-or-later) and{" "}
            <a href="https://github.com/jhlywa/chess.js">chess.js</a> (BSD-2-Clause): the rules of chess.
          </li>
          <li>
            <a href="https://stockfishchess.org">Stockfish</a>, in the{" "}
            <a href="https://github.com/nmrugg/stockfish.js">stockfish.js</a> build: analysis (GPL-3.0).
          </li>
          <li>
            The <b>cburnett</b> pieces by Colin M.L. Burnett.
          </li>
          <li>
            <a href="https://ai.google.dev/edge/mediapipe">MediaPipe</a> by Google: the hand check while you play
            (Apache-2.0).
          </li>
          <li>
            <a href="https://lucide.dev">Lucide</a> icons (ISC), <a href="https://nextjs.org">Next.js</a> and{" "}
            <a href="https://react.dev">React</a> (MIT).
          </li>
        </ul>
      </main>
      <SiteFooter />
    </div>
  );
}
