// Where the Lichess token comes from.
//
// Everything that talks to Lichess asks a TokenProvider, never localStorage
// directly. The one source is "Log in with Lichess" (src/play/oauth.ts).

export type TokenSource = "oauth";

export interface TokenProvider {
  /** The token to send as `Authorization: Bearer …`, or null when signed out. */
  getToken(): string | null;
  /** Where the current token came from, for the settings UI. */
  source(): TokenSource | null;
}

// app/_site/landing.tsx reads these too (a logged-in user skips the landing page).
const KEY = "play.lichessToken";
const KIND_KEY = "play.lichessTokenKind";

/** The login token, if this browser has logged in with Lichess. */
function readStored(): string | null {
  try {
    if (localStorage.getItem(KIND_KEY) !== "oauth") {
      // A token pasted by hand in an earlier version: no longer supported.
      localStorage.removeItem(KEY);
      return null;
    }
    return localStorage.getItem(KEY) || null;
  } catch {
    return null;
  }
}

export const tokenProvider: TokenProvider = {
  getToken: () => readStored(),
  source: () => (readStored() ? "oauth" : null),
};

export function saveOAuthToken(token: string): void {
  localStorage.setItem(KEY, token);
  localStorage.setItem(KIND_KEY, "oauth");
}

export function forgetStoredToken(): void {
  localStorage.removeItem(KEY);
  localStorage.removeItem(KIND_KEY);
}
