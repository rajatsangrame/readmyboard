// Header and footer shared by the site pages (landing, Terms, Privacy).

import { APP_NAME, BRAND_MARK_SVG, BRAND_PARTS } from "../../src/brand";

export const CHESSDIAL_URL = "https://chessdial.com/coaches/6aeb26b9eefc7b6c11972129";
export const SUPPORT_URL = "https://buymeacoffee.com/rajatsangrame";
export const DISCORD_URL = "https://discord.gg/Mnmz3a4JH";
export const YOUTUBE_URL = "https://www.youtube.com/@readmyboard";
export const INSTAGRAM_URL = "https://www.instagram.com/readmyboard";
/** The site's public source code (GPL), exported by scripts/publish-source.mjs. */
export const SOURCE_URL = "https://github.com/rajatsangrame/readmyboard";

/**
 * `sections`: on the landing page, the brand scrolls to the top and the nav
 * jumps between its sections. Elsewhere the brand goes to the landing page.
 */
export function SiteHeader({ sections = false }: { sections?: boolean }) {
  return (
    <header className="lp-header">
      <div className="lp-wrap lp-header__in">
        <a className="lp-brand" href={sections ? "#top" : "/"}>
          <span className="sh-mark-box" aria-hidden="true" dangerouslySetInnerHTML={{ __html: BRAND_MARK_SVG }} />
          <span className="brand-word">
            {BRAND_PARTS.name}
            <span className="brand-tld">{BRAND_PARTS.tld}</span>
          </span>
        </a>
        {sections && (
          <nav className="lp-navl" aria-label="Sections">
            <a href="#play">How it works</a>
            <a href="#more">Features</a>
            <a href="#support">Support</a>
          </nav>
        )}
        <a className="lp-btn lp-header__cta" href="/library">
          Open the app
        </a>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="lp-footer">
      <div className="lp-wrap lp-footer__in">
        <span className="lp-muted">© {new Date().getFullYear()} {APP_NAME}</span>
        <span className="lp-grow" />
        <a href={DISCORD_URL} target="_blank" rel="noopener">
          Discord
        </a>
        <a href={YOUTUBE_URL} target="_blank" rel="noopener">
          YouTube
        </a>
        <a href={INSTAGRAM_URL} target="_blank" rel="noopener">
          Instagram
        </a>
        <a href={SUPPORT_URL} target="_blank" rel="noopener">
          Support
        </a>
        <a href="/terms">Terms</a>
        <a href="/privacy">Privacy</a>
      </div>
    </footer>
  );
}
