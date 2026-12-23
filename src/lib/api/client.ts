// Lattice API client.
//
// Auth model: cookie session (`lattice_session`, sent automatically with
// credentials:"include"). The server returns a `csrf_token` from /api/login
// and /api/me which must be echoed as `X-Lattice-CSRF` on every unsafe method.
// All errors share the shape {error:{code, message, request_id}} with a stable
// machine code; we surface that as a typed ApiError carrying the request id.
// A refused save may also name the request field at fault ({error:{field}},
// design 32 R6), a path into the request body such as "targets.exclude[1]".
// ApiError.message is display-ready for toast-style call sites; serverMessage
// keeps the raw text for views that render request_id separately.

import { ApiError, type ApiErrorBody } from "./errors";
import { withSecondFactor, type OrderOrigin } from "./orders";

export { ApiError, type ApiErrorBody };

/** Retry-After in seconds. The server sends whole seconds; a date or anything else counts as not said. */
function retryAfterSeconds(header: string | null): number | undefined {
  const seconds = header && /^\s*\d+\s*$/.test(header) ? Number(header) : 0;
  return seconds > 0 ? seconds : undefined;
}

let csrfToken = "";
export function setCsrfToken(token: string | undefined | null): void {
  csrfToken = token || "";
}
export function getCsrfToken(): string {
  return csrfToken;
}

/**
 * Told about every 401 with the path that answered it. The router installs
 * the listener (lib/sessionExpiry decides whether the session is gone); the
 * client only reports. The dev fakes report through reportUnauthorized too,
 * so the harness exercises the same path as the real client.
 */
let unauthorizedListener: ((path: string) => void) | undefined;
export function setUnauthorizedListener(listener: ((path: string) => void) | undefined): void {
  unauthorizedListener = listener;
}
export function reportUnauthorized(path: string): void {
  try {
    unauthorizedListener?.(path);
  } catch {
    // A listener that throws must not turn the caller's ApiError into its own.
  }
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface RequestOptions {
  signal?: AbortSignal;
  /**
   * Read from the server even when the same GET was answered a moment ago or is
   * on its way. For a read after a refusal: a write that failed leaves the
   * cache alone, and the cached answer is the one that was just refused.
   */
  fresh?: boolean;
}

/** Options of a request that changes something. */
export interface ChangeOptions extends RequestOptions {
  /**
   * Sent once whatever the server answers, and its answer handed back as it
   * is. Every other change is sent a second time after a second factor check
   * (withSecondFactor), so a new endpoint needs nothing here. For what must
   * not be repeated: signing in and out, the check itself, a change that
   * carries a code of its own, keystrokes in their order, and calls whose
   * page asks in its own words.
   */
  once?: boolean;
  /** What the order belongs to; the page it was given on unless the caller says otherwise. */
  origin?: OrderOrigin;
  /** A refusal because orders are stopped keeps the server's words: for the switch itself. */
  ownRefusal?: boolean;
}

/* ------------------------------------------------------------------ */
/* Lightweight request timing. Surfaces perceived slowness in the     */
/* browser console without a build flag. Every call logs at `debug`    */
/* (filter via the devtools log-level menu); anything slower than      */
/* SLOW_MS (or a 0/5xx) is promoted to `warn` and kept in a small ring */
/* on `window.__latticePerf` for ad-hoc inspection.                    */
/* ------------------------------------------------------------------ */
const SLOW_MS = 1200;
const PERF_RING = 50;
const GET_CACHE_MS = 750;

interface PerfEntry {
  method: Method;
  path: string;
  status: number;
  ms: number;
  requestId?: string;
}

interface GETCacheEntry {
  expiresAt: number;
  value: unknown;
}

interface GETInflightEntry {
  controller: AbortController;
  promise: Promise<unknown>;
  waiters: number;
}

const getCache = new Map<string, GETCacheEntry>();
const getInflight = new Map<string, GETInflightEntry>();

function abortError(): Error {
  if (typeof DOMException !== "undefined") {
    return new DOMException("The operation was aborted.", "AbortError");
  }
  const err = new Error("The operation was aborted.");
  err.name = "AbortError";
  return err;
}

function createAbortRace<T>(
  path: string,
  entry: GETInflightEntry,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(abortError());
  }
  entry.waiters += 1;
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const release = () => {
      if (settled) return false;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      entry.waiters -= 1;
      return true;
    };
    const onAbort = () => {
      if (!release()) return;
      if (entry.waiters === 0) {
        // Evict before aborting so a caller arriving synchronously right after
        // unmount starts a fresh fetch instead of joining this cancelled one.
        if (getInflight.get(path) === entry) {
          getInflight.delete(path);
        }
        entry.controller.abort();
      }
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    entry.promise.then(
      (value) => {
        if (!release()) return;
        resolve(value as T);
      },
      (error) => {
        if (!release()) return;
        reject(error);
      },
    );
  });
}

/** Clear cached and in-flight GET state. Exported for unit tests and auth resets. */
export function clearGetCache(): void {
  getCache.clear();
  getInflight.clear();
}

function nowMs(): number {
  return typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
}

function logTiming(e: PerfEntry): void {
  const line = `[lattice/api] ${e.method} ${e.path} -> ${e.status} ${e.ms.toFixed(0)}ms${
    e.requestId ? ` (req ${e.requestId})` : ""
  }`;
  if (e.ms >= SLOW_MS || e.status === 0 || e.status >= 500) {
    console.warn(line);
    try {
      const g = globalThis as unknown as { __latticePerf?: PerfEntry[] };
      const ring = (g.__latticePerf ||= []);
      ring.push(e);
      if (ring.length > PERF_RING) ring.splice(0, ring.length - PERF_RING);
    } catch {
      /* locked-down global. Ignore */
    }
  } else {
    console.debug(line);
  }
}

async function performRequest<T>(
  method: Method,
  path: string,
  body?: unknown,
  opts?: RequestOptions,
): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  let payload: string | undefined;

  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  if (method !== "GET") {
    headers["X-Lattice-CSRF"] = csrfToken;
  }

  const t0 = nowMs();
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: payload,
      credentials: "include",
      signal: opts?.signal,
    });
  } catch (err) {
    if ((err as Error)?.name === "AbortError") throw err;
    logTiming({ method, path, status: 0, ms: nowMs() - t0 });
    throw new ApiError(0, "network_error", "Cannot reach the control plane. Check your connection.");
  }

  const raw = await res.text();
  const ms = nowMs() - t0;
  const requestId = res.headers.get("X-Lattice-Request-ID") || undefined;
  let data: unknown = undefined;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = raw;
    }
  }

  logTiming({ method, path, status: res.status, ms, requestId });

  if (!res.ok) {
    const errBody = data as ApiErrorBody;
    const code = errBody?.error?.code || String(res.status);
    const message =
      errBody?.error?.message ||
      (typeof data === "string" && data ? data : res.statusText || "Request failed");
    if (res.status === 401) reportUnauthorized(path);
    throw new ApiError(res.status, code, message, requestId || errBody?.error?.request_id, data, retryAfterSeconds(res.headers.get("Retry-After")));
  }

  return data as T;
}

async function request<T>(
  method: Method,
  path: string,
  body?: unknown,
  opts?: ChangeOptions,
): Promise<T> {
  if (method === "GET" && body === undefined) {
    if (opts?.signal?.aborted) {
      throw abortError();
    }
    if (opts?.fresh) {
      getCache.delete(path);
      getInflight.delete(path);
    }
    const cached = getCache.get(path);
    const now = nowMs();
    if (cached && cached.expiresAt > now) {
      return cached.value as T;
    }
    let entry = getInflight.get(path);
    if (!entry) {
      const controller = new AbortController();
      const created: GETInflightEntry = {
        controller,
        waiters: 0,
        promise: Promise.resolve(),
      };
      const generation = created;
      created.promise = performRequest<T>(method, path, body, { signal: controller.signal }).then(
        (result) => {
          // Only cache if a mutation did not clear this in-flight entry while it ran.
          if (getInflight.get(path) === generation) {
            getCache.set(path, { value: result, expiresAt: nowMs() + GET_CACHE_MS });
            getInflight.delete(path);
          }
          return result;
        },
        (error) => {
          if (getInflight.get(path) === generation) {
            getInflight.delete(path);
          }
          throw error;
        },
      );
      getInflight.set(path, created);
      entry = created;
    }
    return createAbortRace<T>(path, entry, opts?.signal);
  }

  const send = (payload: unknown) => performRequest<T>(method, path, payload, opts);
  const result = await (method === "GET" ? send(body) : withSecondFactor(`${method} ${path}`, body, send, opts));
  if (method !== "GET") {
    getCache.clear();
    getInflight.clear();
  }
  return result;
}

function withQuery(path: string, query?: Record<string, unknown>): string {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === "") continue;
    params.set(k, String(v));
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

export const http = {
  get: <T>(path: string, query?: Record<string, unknown>, opts?: RequestOptions) =>
    request<T>("GET", withQuery(path, query), undefined, opts),
  post: <T>(path: string, body?: unknown, opts?: ChangeOptions) =>
    request<T>("POST", path, body, opts),
  // PATCH rather than PUT because the share update endpoint distinguishes "not
  // supplied" from "cleared": it takes pointers, so omitting expires_at leaves
  // the expiry alone while clear_expiry removes it. A PUT would invite callers
  // to send the whole record and silently drop whatever they forgot.
  patch: <T>(path: string, body?: unknown, opts?: ChangeOptions) =>
    request<T>("PATCH", path, body, opts),
  // PUT for a record that is always sent whole and versioned: the latency
  // probe configuration names the version it was read at, and the server
  // refuses a save made from a stale one, so nothing is dropped silently.
  put: <T>(path: string, body?: unknown, opts?: ChangeOptions) =>
    request<T>("PUT", path, body, opts),
  // First DELETE the dashboard has needed. It goes through the same `request`
  // as the others, so it inherits the CSRF header that every unsafe method
  // requires. Which is the reason this belongs here rather than as a one-off
  // fetch at the call site.
  del: <T>(path: string, opts?: ChangeOptions, body?: unknown) => request<T>("DELETE", path, body, opts),
};
