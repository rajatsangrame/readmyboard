import { SiteHeader, SiteFooter, CHESSDIAL_URL, SUPPORT_URL, DISCORD_URL } from "./chrome";
import Image from "next/image";
import { MiniBoard, StepPicture, StudyMock } from "./boards";
import camShot from "./live-cam.webp";
import { APP_NAME_SHORT } from "../../src/brand";

// A live game, as the Play screen shows it: you played 1.e4 on your board
// (the camera saw it and sent it), and the reply 1...Nc6 has just been read
// out. The camera picture is the same position on a real board.
const HERO_FEN = "r1bqkbnr/pppppppp/2n5/8/4P3/8/PPPP1PPP/RNBQKBNR";

const Arrow = () => (
  <svg className="lp-i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);
/** Discord's logo (filled, in the button's colour). */
const DiscordLogo = () => (
  <svg className="lp-discord__logo" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z" />
  </svg>
);

const External = () => (
  <svg className="lp-i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
  </svg>
);

const FEATURES: [string, string][] = [
  ["Lessons and puzzles", "Short lessons on tactics, attacking the king, strategy, endgames and calculation, each followed by puzzles. A wrong move shows you why it fails."],
  ["Your own games", "Bring in your chess.com games. The engine checks your openings, middlegames and endgames in your browser and shows where they go wrong."],
  ["Study", "Keep lines, ideas and repertoires in chapters and folders, with comments and variations. Import and export PGN to use them anywhere else, like Lichess."],
  ["Analysis", "A board with Stockfish. Set up any position, or see which of your games reached it."],
];

const Speaker = () => (
  <svg className="lp-i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M11 5 6 9H2v6h4l5 4V5zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" />
  </svg>
);

const tipIcon = (d: string) => (
  <svg className="lp-i" viewBox="0 0 24 24" aria-hidden="true">
    <path d={d} />
  </svg>
);
/** Setup that helps the camera; the same advice as the Camera panel in Play. */
const TIPS: [React.ReactNode, string][] = [
  // camera
  [tipIcon("M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"), "Camera above the board, looking down"],
  // frame
  [tipIcon("M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"), "All four corners in view, camera kept still"],
  // sun
  [tipIcon("M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"), "Even light, no glare on the squares"],
  // grid
  [tipIcon("M3 3h18v18H3zM3 12h18M12 3v18"), "Pieces that stand out: a green-and-white board is best"],
];

const STEPS: [string, string][] = [
  ["Set the corners once", "Point the camera at your board and click its four corners. Save them for your table and use them again next time."],
  ["Play your move on the board", "The camera sees the move and sends it to Lichess instantly."],
  ["Hear the reply", "Your opponent's move is read out loud. Copy it onto your board, and the camera checks you got it right."],
];

/**
 * Before first paint:
 * - Old `/#/study` links (from before plain URLs) go to their page.
 * - Someone logged in with Lichess (the keys in src/play/auth.ts) uses the
 *   app, so they go straight to the Library, unless they came from one of
 *   our own pages (the app's logo or Support link): then they asked for this.
 */
const firstPaintScript = `(function(){try{var h=location.hash;if(h.indexOf("#/")===0){location.replace(h.slice(1)+location.search);return}var r=document.referrer;if(r&&new URL(r).origin===location.origin)return;if(localStorage.getItem("play.lichessTokenKind")==="oauth"&&localStorage.getItem("play.lichessToken"))location.replace("/library")}catch(e){}})()`;

/**
 * The logo scrolls back to the top without leaving "#top" in the address, and
 * an address that already ends in "#top" (a bookmark, the browser's own
 * suggestion) is shown without it.
 */
const topScript = `(function(){if(location.hash==="#top")history.replaceState(null,"",location.pathname+location.search);document.addEventListener("click",function(e){var a=e.target.closest&&e.target.closest('a[href="#top"]');if(!a||e.metaKey||e.ctrlKey||e.shiftKey)return;e.preventDefault();window.scrollTo({top:0,behavior:"smooth"});if(location.hash)history.replaceState(null,"",location.pathname+location.search)})})()`;

export function Landing() {
  return (
    <div className="site">
      <script dangerouslySetInnerHTML={{ __html: firstPaintScript }} />
      <script dangerouslySetInnerHTML={{ __html: topScript }} />
      <SiteHeader sections />

      <main id="top">
        <section className="lp-wrap lp-hero">
          <div>
            <p className="lp-lbl lp-lbl--lead">No special board needed</p>
            <h1 className="lp-h1">Play Lichess on your physical board.</h1>
            <p className="lp-lede">
              All you need is a computer and a phone or webcam. <strong className="lp-name">{APP_NAME_SHORT}</strong> watches an ordinary set, sends your moves
              to Lichess, and reads your opponent&apos;s replies out loud.
            </p>
            <div className="lp-actions">
              <a className="lp-btn lp-btn--p" href="/play">
                Start playing <Arrow />
              </a>
              <a className="lp-btn" href="#more">
                Explore the trainer
              </a>
            </div>
          </div>

          <figure className="lp-fig" aria-label="A live Lichess game in the app, with the camera watching a real board">
            <div className="lp-live">
              <div className="lp-live__board">
                <MiniBoard fen={HERO_FEN} last={["b8", "c6"]} />
              </div>
              <div className="lp-live__panel">
                <div className="lp-live__player">
                  <span className="lp-live__side lp-live__side--b" aria-hidden="true" />
                  <b>knight_rider</b>
                  <span className="lp-live__rating">1418</span>
                  <span className="lp-live__clock">9:42</span>
                </div>
                <div className="lp-live__body">
                  <p className="lp-live__turn">Your move</p>
                  <div className="lp-live__moves">
                    <span className="lp-live__no">1.</span>
                    <span>e4</span>
                    <span className="is-last">Nc6</span>
                  </div>
                  <div className="lp-live__cam">
                    <Image src={camShot} alt="" sizes="240px" preload placeholder="blur" />
                  </div>
                  <p className="lp-live__status">
                    <span className="lp-dot" aria-hidden="true" />
                    Watching your board
                  </p>
                </div>
                <div className="lp-live__player lp-live__player--me">
                  <span className="lp-live__side" aria-hidden="true" />
                  <b>You</b>
                  <span className="lp-live__rating">1392</span>
                  <span className="lp-live__clock">9:51</span>
                </div>
                <div className="lp-live__actions" aria-hidden="true">
                  <span>Offer draw</span>
                  <span>Resign</span>
                </div>
              </div>
            </div>
            <figcaption className="lp-seen">
              <span className="lp-seen__row">
                <span className="lp-dot" aria-hidden="true" />
                <span>
                  Seen: <b>e4</b> · sent to Lichess
                </span>
              </span>
              <span className="lp-seen__row">
                <Speaker />
                <span>
                  “Knight c6.” <b>Copy it on your board.</b>
                </span>
              </span>
            </figcaption>
          </figure>
        </section>

        <section id="play" className="lp-band">
          <div className="lp-wrap">
            <p className="lp-lbl">Play</p>
            <h2 className="lp-h2 lp-h2--gap">How playing on your board works</h2>
            <div className="lp-steps">
              {STEPS.map(([title, text], i) => (
                <div key={title}>
                  <StepPicture step={i} />
                  <p className="lp-lbl">{i + 1}</p>
                  <h3 className="lp-h3">{title}</h3>
                  <p className="lp-p2">{text}</p>
                </div>
              ))}
            </div>
            <div className="lp-tips" aria-label="Camera tips">
              {TIPS.map(([ic, text]) => (
                <p className="lp-tip" key={text}>
                  {ic}
                  {text}
                </p>
              ))}
            </div>
            <div className="lp-first">
              <p>
                <b>New to it? Play the computer first.</b> A casual game against Stockfish on Lichess, from level 1 to
                8, is an easy way to get used to the camera, with no rating at stake.
              </p>
              <a className="lp-btn" href="/play?vs=computer">
                Play the computer <Arrow />
              </a>
            </div>
            <p className="lp-note">
              The camera picture stays on your device. Nothing is uploaded, and no engine runs during your games.
            </p>
          </div>
        </section>

        <section id="more" className="lp-band">
          <div className="lp-wrap lp-feat">
            <div>
              <p className="lp-lbl">Train</p>
              <h2 className="lp-h2">What else you need to improve</h2>
            </div>
            <div className="lp-rows">
              {FEATURES.map(([title, text]) => (
                <div className="lp-row" key={title}>
                  <strong>{title}</strong>
                  <span>{text}</span>
                </div>
              ))}
              <figure className="lp-shot" aria-label="A study: open chapters as tabs, the chapters in their folders, and an arrow on the board">
                <StudyMock />
              </figure>
            </div>
          </div>
        </section>

        <section id="about" className="lp-band">
          <div className="lp-wrap lp-feat">
            <div>
              <p className="lp-lbl">About</p>
              <h2 className="lp-h2">Rajat Sangrame</h2>
              <p className="lp-sub">Developer</p>
            </div>
            <div className="lp-prose">
              <p className="lp-big">Hi, I&apos;m Rajat. I&apos;m a developer by profession and a hobby chess player.</p>
              <p className="lp-p2">
                I play over-the-board chess tournaments, and playing chess online just doesn&apos;t feel the same as
                moving real pieces on a board. So I built a way to play online chess on a physical board using just a
                phone or webcam.
              </p>
              <p className="lp-p2">
                <strong className="lp-name">{APP_NAME_SHORT}</strong> started as a personal project and slowly grew into something I use every day. It holds my
                chess books, my games and my opening notes: everything I need to improve, and to keep track of what
                I&apos;m learning.
              </p>
              <p className="lp-p2">I&apos;m still working on it, adding whatever makes my own chess journey a little better.</p>
              <p className="lp-p2">
                If you&apos;re a beginner working towards your first FIDE rating, I&apos;m available for 1-on-1 chess
                lessons on ChessDial.
              </p>
              <div className="lp-actions lp-actions--top">
                <a className="lp-btn" href={CHESSDIAL_URL} target="_blank" rel="noopener">
                  <External /> Coach profile on ChessDial
                </a>
              </div>
            </div>
          </div>
        </section>

        <section id="support" className="lp-band">
          <div className="lp-wrap lp-feat">
            <div>
              <p className="lp-lbl">Support</p>
              <h2 className="lp-h2">Support the project</h2>
            </div>
            <div className="lp-prose">
              <p className="lp-p2">
                <strong className="lp-name">{APP_NAME_SHORT}</strong> is free, ad-free, and requires no sign-up. Built for
                chess players, improved with their feedback. Join the Discord to suggest features, report problems or ask
                for help, and support the project on Buy Me a Coffee if you&apos;d like.
              </p>
              <div className="lp-actions lp-actions--top">
                <a className="lp-bmc" href={SUPPORT_URL} target="_blank" rel="noopener">
                  {/* Buy Me a Coffee's own button, served from here: no request to their site until clicked. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/bmc-button.png" alt="Buy Me a Coffee" width={171} height={48} />
                </a>
                <a className="lp-discord" href={DISCORD_URL} target="_blank" rel="noopener">
                  <DiscordLogo /> Join the Discord
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
