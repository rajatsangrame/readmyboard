import type { Metadata } from "next";
import { SiteHeader, SiteFooter } from "../_site/chrome";
import { APP_NAME } from "../../src/brand";

export const metadata: Metadata = {
  title: "Privacy",
  description: `${APP_NAME} needs no account and keeps your data in your own browser. The camera picture never leaves your device.`,
};

export default function Privacy() {
  return (
    <div className="site">
      <SiteHeader />
      <main className="lg lg--compact">
        <p className="lp-lbl">Last updated December 19, 2026</p>
        <h1 className="lg-h1">Privacy</h1>
        <p className="lg-lead">
          The short version: {APP_NAME} needs no account and keeps your data in your own browser. The camera
          picture never leaves your device.
        </p>

        <h2>What stays on your device</h2>
        <p>
          Your progress, studies, imported games, analysis, settings and camera corners are saved in your
          browser&apos;s storage on this device. They are not sent to us, and we can&apos;t see them. Clearing your
          browser data, or using another device, starts you fresh.
        </p>
        <h2>The camera</h2>
        <p>
          When you use the camera to play on a real board, the picture is processed in your browser. It is never
          recorded, uploaded or shared. The hand check uses a model that is served from this site; it does not contact
          anyone else.
        </p>
        <h2>Lichess</h2>
        <p>
          When you log in with Lichess, you approve access on lichess.org. The app asks only to play your games, start
          games against the computer or a friend, and read your promotion setting (the <b>board:play</b>,{" "}
          <b>challenge:write</b> and <b>preference:read</b> permissions). The access token is kept in your browser,
          and the app talks to Lichess directly. Disconnect at any time from Play; it also revokes the token on
          Lichess. Lichess&apos;s own <a href="https://lichess.org/privacy">privacy policy</a> covers what happens
          there.
        </p>
        <h2>chess.com</h2>
        <p>
          When you add a chess.com username under Games, the app downloads that account&apos;s public games from
          chess.com&apos;s public API, directly from your browser. Nothing is sent to chess.com except the request for
          those games.
        </p>
        <h2>Page views</h2>
        <p>We count page views anonymously, without cookies.</p>
        <h2>Support payments</h2>
        <p>
          If you choose to support {APP_NAME}, you pay on Buy Me a Coffee, which handles the payment under its own
          privacy policy. We receive only what Buy Me a Coffee shares with creators, such as your name or message if you
          leave one. Nothing about the payment passes through this site.
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}
