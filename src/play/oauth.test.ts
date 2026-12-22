import { beforeEach, describe, expect, it, vi } from "vitest";

// A minimal browser: URL, history, storage, fetch.
function storage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  };
}
const session = storage();
const local = storage();
let url = new URL("http://localhost:5173/play");
const loc = {
  get origin() { return url.origin; },
  get pathname() { return url.pathname; },
  get search() { return url.search; },
  get hash() { return url.hash; },
  assign: vi.fn((to: string) => void (url = new URL(to))),
};
vi.stubGlobal("location", loc);
vi.stubGlobal("history", { replaceState: (_s: unknown, _t: string, to: string) => void (url = new URL(to, url)) });
vi.stubGlobal("sessionStorage", session);
vi.stubGlobal("localStorage", local);

const { startLogin, captureOAuthRedirect, finishLogin, loginReturned, logout } = await import("./oauth");
const { tokenProvider } = await import("./auth");

/** Plays the part of lichess.org: sends the browser back with these params. */
function comeBack(params: Record<string, string>) {
  url = new URL(`http://localhost:5173/play?${new URLSearchParams(params)}`);
  captureOAuthRedirect();
}

describe("Log in with Lichess", () => {
  beforeEach(() => {
    session.clear();
    local.clear();
    url = new URL("http://localhost:5173/play");
  });

  it("sends the user to lichess.org with a PKCE challenge", async () => {
    await startLogin();
    expect(url.origin).toBe("https://lichess.org");
    expect(url.pathname).toBe("/oauth");
    const q = url.searchParams;
    expect(q.get("response_type")).toBe("code");
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(q.get("scope")).toBe("board:play challenge:write preference:read");
    expect(q.get("redirect_uri")).toBe("http://localhost:5173/play");
    expect(q.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(q.get("state")).toBeTruthy();
  });

  it("swaps the code for a token, and tidies the URL", async () => {
    await startLogin();
    const sent = Object.fromEntries(url.searchParams);
    comeBack({ code: "abc", state: sent.state });
    expect(url.search).toBe("");
    expect(url.pathname).toBe("/play");
    expect(url.hash).toBe("");
    expect(loginReturned()).toBe(true);

    const fetchMock = vi.fn(async (_u: string, init: RequestInit) => {
      const body = new URLSearchParams(init.body as URLSearchParams);
      expect(body.get("code")).toBe("abc");
      expect(body.get("grant_type")).toBe("authorization_code");
      expect(body.get("redirect_uri")).toBe("http://localhost:5173/play");
      expect(body.get("code_verifier")).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
      return new Response(JSON.stringify({ token_type: "Bearer", access_token: "lio_TOKEN", expires_in: 31536000 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    expect(await finishLogin()).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith("https://lichess.org/api/token", expect.anything());
    expect(tokenProvider.getToken()).toBe("lio_TOKEN");
    expect(tokenProvider.source()).toBe("oauth");
    expect(loginReturned()).toBe(false);
  });

  it("rejects a reply whose state doesn't match", async () => {
    await startLogin();
    comeBack({ code: "abc", state: "forged" });
    const r = await finishLogin();
    expect(r).toMatchObject({ ok: false });
    expect(tokenProvider.getToken()).toBe(null);
  });

  it("reports a cancelled login", async () => {
    await startLogin();
    const state = url.searchParams.get("state")!;
    comeBack({ error: "access_denied", state });
    expect(await finishLogin()).toEqual({ ok: false, error: "Login cancelled on Lichess." });
  });

  it("leaves unrelated ?code= links alone", () => {
    url = new URL("http://localhost:5173/library?code=x&state=y");
    captureOAuthRedirect(); // no login was started in this tab
    expect(url.search).toBe("?code=x&state=y");
    expect(loginReturned()).toBe(false);
  });

  it("ignores old hand-pasted tokens", () => {
    local.setItem("play.lichessToken", "lip_old");
    expect(tokenProvider.getToken()).toBe(null);
  });

  it("disconnect revokes a login on Lichess", async () => {
    local.setItem("play.lichessToken", "lio_X");
    local.setItem("play.lichessTokenKind", "oauth");
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    await logout(tokenProvider.getToken(), tokenProvider.source());
    expect(fetchMock).toHaveBeenCalledWith(
      "https://lichess.org/api/token",
      expect.objectContaining({ method: "DELETE", headers: { Authorization: "Bearer lio_X" } }),
    );
    expect(tokenProvider.getToken()).toBe(null);
  });
});
