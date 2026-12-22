// A small reader for newline-delimited JSON streams, which is how Lichess
// pushes live events: one JSON object per line, with an empty line every few
// seconds as a keep-alive.
//
// `streamNdjson` owns one long-lived request: it reconnects with backoff when
// the connection drops (if the caller wants it to), and `close()` aborts it.

/** Feeds each JSON line of `body` to `onLine`; blank keep-alive lines are skipped. */
export async function readNdjson(
  body: ReadableStream<Uint8Array>,
  onLine: (value: unknown) => void,
  onBadLine?: (line: string, err: unknown) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const flush = (line: string) => {
    const t = line.trim();
    if (!t) return; // keep-alive
    let value: unknown;
    try {
      value = JSON.parse(t);
    } catch (err) {
      onBadLine?.(t, err);
      return;
    }
    onLine(value);
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        flush(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
      }
    }
    buf += decoder.decode();
    flush(buf);
  } finally {
    reader.releaseLock();
  }
}

/** A request that failed with an HTTP status, rather than a dropped connection. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface NdjsonStreamOptions {
  url: string;
  /** Read on every (re)connect, so a changed token is picked up. */
  headers?: () => Record<string, string>;
  onMessage: (value: unknown) => void;
  /** The response arrived and the body is being read. */
  onOpen?: () => void;
  /**
   * The connection ended: `err` is undefined when the server closed it
   * normally. `willRetry` says whether a reconnect is scheduled.
   */
  onClose?: (info: { err?: unknown; willRetry: boolean }) => void;
  /**
   * Whether to reconnect after the stream ends or fails. Defaults to yes,
   * except for errors that won't fix themselves (bad token, not found).
   */
  shouldReconnect?: (err?: unknown) => boolean;
  minDelayMs?: number;
  maxDelayMs?: number;
}

export interface StreamHandle {
  close(): void;
}

/** Statuses where retrying the same request is pointless. */
const FATAL = new Set([400, 401, 403, 404]);

export function streamNdjson(opts: NdjsonStreamOptions): StreamHandle {
  const min = opts.minDelayMs ?? 1000;
  const max = opts.maxDelayMs ?? 30_000;
  let delay = min;
  let closed = false;
  let ctrl: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const shouldReconnect = (err?: unknown): boolean => {
    if (closed) return false;
    if (err instanceof HttpError && FATAL.has(err.status)) return false;
    return opts.shouldReconnect ? opts.shouldReconnect(err) : true;
  };

  async function connect(): Promise<void> {
    ctrl = new AbortController();
    let err: unknown;
    try {
      const res = await fetch(opts.url, {
        headers: { Accept: "application/x-ndjson", ...opts.headers?.() },
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        throw new HttpError(res.status, await errorText(res));
      }
      delay = min; // a good connection resets the backoff
      opts.onOpen?.();
      await readNdjson(res.body, (v) => {
        if (!closed) opts.onMessage(v);
      });
    } catch (e) {
      err = e;
    }
    if (closed) return; // close() aborted us: say nothing
    const retry = shouldReconnect(err);
    opts.onClose?.({ err, willRetry: retry });
    if (!retry) return;
    // Lichess asks clients that hit the rate limit to wait a full minute.
    const wait = err instanceof HttpError && err.status === 429 ? 60_000 : delay;
    delay = Math.min(max, delay * 2);
    timer = setTimeout(() => void connect(), wait);
  }

  void connect();
  return {
    close() {
      closed = true;
      clearTimeout(timer);
      ctrl?.abort();
    },
  };
}

/** The `error` field of a Lichess JSON error body, or the status text. */
export async function errorText(res: Response): Promise<string> {
  try {
    const text = await res.text();
    try {
      const j = JSON.parse(text) as { error?: unknown };
      if (typeof j.error === "string") return j.error;
      if (j.error && typeof j.error === "object") return JSON.stringify(j.error);
    } catch {
      /* not JSON */
    }
    return text.trim() || `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}
