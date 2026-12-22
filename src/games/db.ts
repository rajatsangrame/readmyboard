// IndexedDB layer for the games side of the app.
//
// Why IndexedDB and not localStorage (which the book progress uses): a few
// hundred games of PGN plus their engine evals run to several MB, well past
// localStorage's ~5MB ceiling.
//
// Every read/write goes through this file. If the app ever grows a login, a
// second implementation of these same functions talks to a server instead and
// nothing above this layer changes.

import type {
  Account,
  EvalRec,
  GameAnalysis,
  GameRec,
  SavedPosition,
  SyncRec,
} from "./types";

const DB_NAME = "mcs.games";
/**
 * 4, not 3: a build that briefly had server sync added a v4 store, and a
 * browser that opened it can't open the database at a lower version again.
 * v4 changes nothing here; the leftover store, if any, is unused.
 */
const DB_VERSION = 4;

/** Owner of every row written on this device, until there are real accounts. */
export const LOCAL_OWNER = "local";

export const STORES = {
  accounts: "accounts",
  games: "games",
  analysis: "analysis",
  evals: "evals",
  saved: "saved",
  sync: "sync",
  positions: "positions",
  folders: "folders",
  chapters: "chapters",
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;

      if (!db.objectStoreNames.contains(STORES.accounts)) {
        db.createObjectStore(STORES.accounts, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORES.games)) {
        const s = db.createObjectStore(STORES.games, { keyPath: "id" });
        s.createIndex("accountId", "accountId");
        s.createIndex("byAccountTime", ["accountId", "endTime"]);
        s.createIndex("byAccountOpening", ["accountId", "openingFamily"]);
      }
      if (!db.objectStoreNames.contains(STORES.analysis)) {
        const s = db.createObjectStore(STORES.analysis, { keyPath: "gameId" });
        s.createIndex("accountId", "accountId");
      }
      // Not scoped to an account on purpose: a position's evaluation is the
      // same whoever played it, so every account shares one cache.
      if (!db.objectStoreNames.contains(STORES.evals)) {
        db.createObjectStore(STORES.evals, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(STORES.saved)) {
        const s = db.createObjectStore(STORES.saved, { keyPath: "id" });
        s.createIndex("accountId", "accountId");
        s.createIndex("createdAt", "createdAt");
      }
      if (!db.objectStoreNames.contains(STORES.sync)) {
        const s = db.createObjectStore(STORES.sync, { keyPath: "key" });
        s.createIndex("accountId", "accountId");
      }

      // v2 — the Study section: a folder tree, and chapters holding PGN.
      if (!db.objectStoreNames.contains(STORES.folders)) {
        const s = db.createObjectStore(STORES.folders, { keyPath: "id" });
        s.createIndex("parentId", "parentId");
      }
      if (!db.objectStoreNames.contains(STORES.chapters)) {
        const s = db.createObjectStore(STORES.chapters, { keyPath: "id" });
        s.createIndex("folderId", "folderId");
      }

      // v3 — one row per position a game passed through, so the analysis
      // board can ask "which of my games reached this?" with a single indexed
      // lookup instead of replaying every game on every move.
      if (!db.objectStoreNames.contains(STORES.positions)) {
        const s = db.createObjectStore(STORES.positions, { keyPath: "key" });
        s.createIndex("fen4", "fen4");
        s.createIndex("gameId", "gameId");
        // Also by account, so deleting an account drops its rows the same way
        // every other owned store does.
        s.createIndex("accountId", "accountId");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

export function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function tx<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => Promise<T> | T,
): Promise<T> {
  const db = await openDb();
  const t = db.transaction(store, mode);
  const result = await fn(t.objectStore(store));
  await new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
  return result;
}

/** Put many records in one transaction — one round trip per sync, not per game. */
export async function putAll<T>(store: string, rows: T[]): Promise<void> {
  if (rows.length === 0) return;
  const db = await openDb();
  const t = db.transaction(store, "readwrite");
  const s = t.objectStore(store);
  for (const row of rows) s.put(row);
  await new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

// ── Accounts ─────────────────────────────────────────────────────────────

export async function listAccounts(): Promise<Account[]> {
  const rows = await tx(STORES.accounts, "readonly", (s) =>
    wrap(s.getAll() as IDBRequest<Account[]>),
  );
  return rows.sort((a, b) => a.addedAt - b.addedAt);
}

export async function getAccount(id: string): Promise<Account | undefined> {
  return tx(STORES.accounts, "readonly", (s) =>
    wrap(s.get(id) as IDBRequest<Account | undefined>),
  );
}

export async function putAccount(a: Account): Promise<void> {
  await tx(STORES.accounts, "readwrite", (s) => wrap(s.put(a)));
}

/** Removes the account and everything derived from it — but not the eval cache. */
export async function deleteAccount(id: string): Promise<void> {
  const db = await openDb();
  const t = db.transaction(
    [
      STORES.accounts,
      STORES.games,
      STORES.analysis,
      STORES.saved,
      STORES.sync,
      STORES.positions,
    ],
    "readwrite",
  );
  t.objectStore(STORES.accounts).delete(id);
  for (const store of [
    STORES.games,
    STORES.analysis,
    STORES.saved,
    STORES.sync,
    STORES.positions,
  ]) {
    const idx = t.objectStore(store).index("accountId");
    const req = idx.openKeyCursor(IDBKeyRange.only(id));
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) return;
      t.objectStore(store).delete(cur.primaryKey);
      cur.continue();
    };
  }
  await new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

// ── Games ────────────────────────────────────────────────────────────────

export async function putGames(games: GameRec[]): Promise<void> {
  await putAll(STORES.games, games);
}

export async function listGames(accountId: string): Promise<GameRec[]> {
  const rows = await tx(STORES.games, "readonly", (s) =>
    wrap(
      s.index("accountId").getAll(IDBKeyRange.only(accountId)) as IDBRequest<
        GameRec[]
      >,
    ),
  );
  return rows.sort((a, b) => b.endTime - a.endTime);
}

export async function getGame(id: string): Promise<GameRec | undefined> {
  return tx(STORES.games, "readonly", (s) =>
    wrap(s.get(id) as IDBRequest<GameRec | undefined>),
  );
}

export async function countGames(accountId: string): Promise<number> {
  return tx(STORES.games, "readonly", (s) =>
    wrap(s.index("accountId").count(IDBKeyRange.only(accountId))),
  );
}

// ── Analysis ─────────────────────────────────────────────────────────────

export async function putAnalysis(a: GameAnalysis): Promise<void> {
  await tx(STORES.analysis, "readwrite", (s) => wrap(s.put(a)));
}

export async function listAnalysis(
  accountId: string,
): Promise<GameAnalysis[]> {
  return tx(STORES.analysis, "readonly", (s) =>
    wrap(
      s.index("accountId").getAll(IDBKeyRange.only(accountId)) as IDBRequest<
        GameAnalysis[]
      >,
    ),
  );
}

export async function getAnalysis(
  gameId: string,
): Promise<GameAnalysis | undefined> {
  return tx(STORES.analysis, "readonly", (s) =>
    wrap(s.get(gameId) as IDBRequest<GameAnalysis | undefined>),
  );
}

/** Ids of this account's games that already have a verdict, for the queue. */
export async function analyzedGameIds(accountId: string): Promise<Set<string>> {
  const rows = await listAnalysis(accountId);
  return new Set(rows.map((r) => r.gameId));
}

// ── Eval cache (global) ──────────────────────────────────────────────────

export async function getEval(key: string): Promise<EvalRec | undefined> {
  return tx(STORES.evals, "readonly", (s) =>
    wrap(s.get(key) as IDBRequest<EvalRec | undefined>),
  );
}

export async function putEvals(rows: EvalRec[]): Promise<void> {
  await putAll(STORES.evals, rows);
}

export async function countEvals(): Promise<number> {
  return tx(STORES.evals, "readonly", (s) => wrap(s.count()));
}

/** Pre-loads the cache for a game's positions — one read instead of N. */
export async function getEvals(
  keys: string[],
): Promise<Map<string, EvalRec>> {
  const out = new Map<string, EvalRec>();
  if (keys.length === 0) return out;
  const db = await openDb();
  const t = db.transaction(STORES.evals, "readonly");
  const s = t.objectStore(STORES.evals);
  for (const key of keys) {
    const req = s.get(key) as IDBRequest<EvalRec | undefined>;
    req.onsuccess = () => {
      if (req.result) out.set(key, req.result);
    };
  }
  await new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
  return out;
}

// ── Saved positions ──────────────────────────────────────────────────────

export async function listSaved(): Promise<SavedPosition[]> {
  const rows = await tx(STORES.saved, "readonly", (s) =>
    wrap(s.getAll() as IDBRequest<SavedPosition[]>),
  );
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export async function putSaved(p: SavedPosition): Promise<void> {
  await tx(STORES.saved, "readwrite", (s) => wrap(s.put(p)));
}

export async function deleteSaved(id: string): Promise<void> {
  await tx(STORES.saved, "readwrite", (s) => wrap(s.delete(id)));
}

/** Which of these FENs are already saved, so buttons can show the right state. */
export async function savedFens(): Promise<Set<string>> {
  const rows = await listSaved();
  return new Set(rows.map((r) => r.fen));
}

// ── Sync bookkeeping ─────────────────────────────────────────────────────

export async function listSync(accountId: string): Promise<SyncRec[]> {
  return tx(STORES.sync, "readonly", (s) =>
    wrap(
      s.index("accountId").getAll(IDBKeyRange.only(accountId)) as IDBRequest<
        SyncRec[]
      >,
    ),
  );
}

export async function putSync(rows: SyncRec[]): Promise<void> {
  await putAll(STORES.sync, rows);
}

/** Rough bytes held by games + evals, for the storage line in the UI. */
export async function estimateUsage(): Promise<number> {
  if (!navigator.storage?.estimate) return 0;
  const est = await navigator.storage.estimate();
  return est.usage ?? 0;
}
