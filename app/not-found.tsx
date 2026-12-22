import type { Metadata } from "next";
import { SiteHeader, SiteFooter } from "./_site/chrome";

export const metadata: Metadata = {
  title: "Page not found",
};

// Any address that isn't a page: a mistyped link, a removed lesson, …
export default function NotFound() {
  return (
    <div className="site">
      <SiteHeader />
      <main className="lp-wrap nf">
        <p className="lp-lbl">404</p>
        <h1 className="lg-h1">Page not found</h1>
        <p className="nf-text">There&apos;s nothing at this address. The link may be mistyped, or the page has moved.</p>
        <div className="lp-actions">
          <a className="lp-btn lp-btn--p" href="/library">
            Open the app
          </a>
          <a className="lp-btn" href="/">
            Home
          </a>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
