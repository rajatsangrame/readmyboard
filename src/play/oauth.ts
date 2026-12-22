// "Log in with Lichess": OAuth 2 authorization code flow with PKCE.
// https://lichess.org/api#tag/OAuth
//
// Lichess accepts unregistered public clients, so there is no app to register
// and no secret: the browser does the whole flow.
//
//   1. startLogin(): make a random code_verifier + state, keep them in
//      sessionStorage, and send the user to lichess.org/oauth.
//   2. Lichess sends them back to this page with ?code=…&state=….
//      captureOAuthRedirect() (run first thing at app start) takes those off
//      the URL and points the app at /play.
//   3. finishLogin() (the Play page) checks state and swaps the code for an
//      access token at /api/token. Tokens last about a year; there is no refresh.

import { forgetStoredToken, saveOAuthToken, type TokenSource } from "./auth";
import { LICHESS } from "./lichessApi";

/** Any unique string; Lichess shows nothing of it but uses it to bind code and token. */
const CLIENT_ID = "chess-trainer-play";
/** Play your games; start games against the computer or a friend; read your promotion setting. */
const SCOPE = "board:play challenge:write preference:read";
const PENDING = "play.oauth.pending";
const RESULT = "play.oauth.result";

interface Pending {
  verifier: string;
  state: string;
  redirectUri: string;
}

interface Result {
  code?: string;
  state?: string;
  error?: string;
  errorDescription?: string;
}

const b64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const randomString = (bytes = 32) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));

async function challengeOf(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(digest));
}

/** Where Lichess sends the user back: this page, without query or hash. */
const redirectUri = () => `${location.origin}${location.pathname}`;

/** Sends the browser to Lichess to log in. Doesn't return (the page navigates away). */
export async function startLogin(): Promise<void> {
  const p: Pending = { verifier: randomString(48), state: randomString(16), redirectUri: redirectUri() };
  sessionStorage.setItem(PENDING, JSON.stringify(p));
  const q = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: p.redirectUri,
    code_challenge_method: "S256",
    code_challenge: await challengeOf(p.verifier),
    scope: SCOPE,
    state: p.state,
  });
  location.assign(`${LICHESS}/oauth?${q}`);
}

/**
 * If this page load is Lichess sending the user back, move the result off the
 * URL (so the code never lingers in history) and route to the Play page.
 * Synchronous, and must run before the app reads the URL.
 */
export function captureOAuthRedirect(): void {
  const q = new URLSearchParams(location.search);
  if (!q.has("state") || !(q.has("code") || q.has("error"))) return;
  if (!sessionStorage.getItem(PENDING)) return; // not a login we started
  const r: Result = {
    code: q.get("code") ?? undefined,
    state: q.get("state") ?? undefined,
    error: q.get("error") ?? undefined,
    errorDescription: q.get("error_description") ?? undefined,
  };
  sessionStorage.setItem(RESULT, JSON.stringify(r));
  history.replaceState(null, "", "/play");
}

/** True when a login has come back and finishLogin() has work to do. */
export const loginReturned = (): boolean => !!sessionStorage.getItem(RESULT);

/**
 * Completes a login that has just come back. Resolves to null when there was
 * none, otherwise to what happened.
 */
export async function finishLogin(): Promise<null | { ok: true } | { ok: false; error: string }> {
  const rawResult = sessionStorage.getItem(RESULT);
  const rawPending = sessionStorage.getItem(PENDING);
  if (!rawResult) return null;
  sessionStorage.removeItem(RESULT);
  sessionStorage.removeItem(PENDING);
  if (!rawPending) return { ok: false, error: "The login expired. Please try again." };

  const r = JSON.parse(rawResult) as Result;
  const p = JSON.parse(rawPending) as Pending;
  if (r.state !== p.state) return { ok: false, error: "The login reply didn't match this request. Please try again." };
  if (r.error) {
    return {
      ok: false,
      error: r.error === "access_denied" ? "Login cancelled on Lichess." : `Lichess refused the login: ${r.errorDescription ?? r.error}`,
    };
  }
  if (!r.code) return { ok: false, error: "Lichess sent no login code. Please try again." };

  try {
    const res = await fetch(`${LICHESS}/api/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: r.code,
        code_verifier: p.verifier,
        redirect_uri: p.redirectUri,
        client_id: CLIENT_ID,
      }),
    });
    const j = (await res.json().catch(() => ({}))) as { access_token?: string; error_description?: string; error?: string };
    if (!res.ok || !j.access_token) {
      return { ok: false, error: `Couldn't finish logging in: ${j.error_description ?? j.error ?? `HTTP ${res.status}`}` };
    }
    saveOAuthToken(j.access_token);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `Couldn't reach Lichess to finish logging in: ${(err as Error).message}` };
  }
}

/**
 * Logs out: forgets the token here and revokes it on Lichess.
 */
export async function logout(token: string | null, source: TokenSource | null): Promise<void> {
  if (token && source === "oauth") {
    try {
      await fetch(`${LICHESS}/api/token`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
    } catch {
      /* offline: forgetting it locally still logs out here */
    }
  }
  forgetStoredToken();
}
