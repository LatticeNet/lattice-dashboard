import assert from "node:assert/strict";
import test from "node:test";

import { clearGetCache, http } from "../api/client.ts";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function withMockFetch(
  impl: typeof fetch,
  run: () => Promise<void>,
): Promise<void> {
  const prev = globalThis.fetch;
  globalThis.fetch = impl;
  clearGetCache();
  return run().finally(() => {
    globalThis.fetch = prev;
    clearGetCache();
  });
}

test("concurrent GETs with distinct AbortSignals share one underlying fetch", async () => {
  const gate = deferred<Response>();
  let calls = 0;

  await withMockFetch(
    async (_input, init) => {
      calls += 1;
      assert.ok(init?.signal, "underlying fetch must carry a shared AbortSignal");
      return gate.promise;
    },
    async () => {
      const c1 = new AbortController();
      const c2 = new AbortController();
      const p1 = http.get<{ ok: boolean }>("/api/nodes", undefined, { signal: c1.signal });
      const p2 = http.get<{ ok: boolean }>("/api/nodes", undefined, { signal: c2.signal });

      assert.equal(calls, 1);
      gate.resolve(jsonResponse({ ok: true }));

      const [r1, r2] = await Promise.all([p1, p2]);
      assert.deepEqual(r1, { ok: true });
      assert.deepEqual(r2, { ok: true });
      assert.equal(calls, 1);
    },
  );
});

test("aborting one signalled waiter leaves another waiter resolved", async () => {
  const gate = deferred<Response>();
  let underlyingAborted = false;

  await withMockFetch(
    async (_input, init) => {
      init?.signal?.addEventListener("abort", () => {
        underlyingAborted = true;
      });
      return gate.promise;
    },
    async () => {
      const c1 = new AbortController();
      const c2 = new AbortController();
      const p1 = http.get<{ n: number }>("/api/approvals", undefined, { signal: c1.signal });
      const p2 = http.get<{ n: number }>("/api/approvals", undefined, { signal: c2.signal });

      c1.abort();
      await assert.rejects(p1, (err: unknown) => (err as Error)?.name === "AbortError");
      assert.equal(underlyingAborted, false, "underlying fetch stays alive while another waiter remains");

      gate.resolve(jsonResponse({ n: 7 }));
      const r2 = await p2;
      assert.deepEqual(r2, { n: 7 });
    },
  );
});

test("aborting the last waiter aborts the underlying fetch and lets the next call retry", async () => {
  let calls = 0;
  let firstAborted = false;

  await withMockFetch(
    async (_input, init) => {
      calls += 1;
      if (calls === 1) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            firstAborted = true;
            reject(new DOMException("aborted", "AbortError"));
          });
        });
      }
      return jsonResponse({ retry: true });
    },
    async () => {
      const c1 = new AbortController();
      const c2 = new AbortController();
      const p1 = http.get("/api/tasks", undefined, { signal: c1.signal });
      const p2 = http.get("/api/tasks", undefined, { signal: c2.signal });

      c1.abort();
      assert.equal(firstAborted, false);
      c2.abort();

      await assert.rejects(p1, (err: unknown) => (err as Error)?.name === "AbortError");
      await assert.rejects(p2, (err: unknown) => (err as Error)?.name === "AbortError");
      assert.equal(firstAborted, true);

      const retried = await http.get<{ retry: boolean }>("/api/tasks");
      assert.deepEqual(retried, { retry: true });
      assert.equal(calls, 2);
    },
  );
});

test("caller arriving immediately after last waiter aborts gets a fresh fetch, not AbortError", async () => {
  let calls = 0;
  const secondGate = deferred<Response>();

  await withMockFetch(
    async (_input, init) => {
      calls += 1;
      if (calls === 1) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            // Defer rejection to a microtask/macrotask to simulate real fetch teardown.
            setTimeout(() => reject(new DOMException("aborted", "AbortError")), 5);
          });
        });
      }
      return secondGate.promise;
    },
    async () => {
      const c1 = new AbortController();
      const p1 = http.get<{ fresh: boolean }>("/api/remount", undefined, { signal: c1.signal });
      c1.abort();
      // Synchronously before the first fetch rejects, a remounted view calls GET again.
      const c2 = new AbortController();
      const p2 = http.get<{ fresh: boolean }>("/api/remount", undefined, { signal: c2.signal });

      assert.equal(calls, 2, "remounted caller must start a fresh fetch instead of joining cancelled entry");
      secondGate.resolve(jsonResponse({ fresh: true }));

      await assert.rejects(p1, (err: unknown) => (err as Error)?.name === "AbortError");
      assert.deepEqual(await p2, { fresh: true });
    },
  );
});

test("a pre-aborted signal rejects immediately without issuing fetch", async () => {
  let calls = 0;

  await withMockFetch(
    async () => {
      calls += 1;
      return jsonResponse({});
    },
    async () => {
      const c = new AbortController();
      c.abort();
      await assert.rejects(
        http.get("/api/version", undefined, { signal: c.signal }),
        (err: unknown) => (err as Error)?.name === "AbortError",
      );
      assert.equal(calls, 0);
    },
  );
});

test("POST clears GET cache and prevents an in-flight pre-mutation GET from poisoning cache", async () => {
  const firstGetGate = deferred<Response>();
  let getCalls = 0;

  await withMockFetch(
    async (_input, init) => {
      if (init?.method === "POST") {
        return jsonResponse({ saved: true });
      }
      getCalls += 1;
      if (getCalls === 1) return firstGetGate.promise;
      return jsonResponse({ version: getCalls });
    },
    async () => {
      const c1 = new AbortController();
      const staleGet = http.get<{ version: number }>("/api/groups", undefined, { signal: c1.signal });
      await http.post("/api/groups", { name: "team-b" });

      firstGetGate.resolve(jsonResponse({ version: 1 }));
      const firstResult = await staleGet;
      assert.deepEqual(firstResult, { version: 1 });

      const freshResult = await http.get<{ version: number }>("/api/groups");
      assert.deepEqual(freshResult, { version: 2 });
      assert.equal(getCalls, 2);

      // A second immediate GET hits the short cache window.
      const cachedResult = await http.get<{ version: number }>("/api/groups");
      assert.deepEqual(cachedResult, { version: 2 });
      assert.equal(getCalls, 2);

      // A subsequent POST clears that cache.
      await http.post("/api/groups", { name: "team-a" });
      const afterSecondPost = await http.get<{ version: number }>("/api/groups");
      assert.deepEqual(afterSecondPost, { version: 3 });
      assert.equal(getCalls, 3);
    },
  );
});

test("a fresh GET goes to the server although the same path was just answered, as after a refused write", async () => {
  let version = 1;
  let calls = 0;
  await withMockFetch(
    async (_input, init) => {
      if (init?.method === "POST") {
        version = 2;
        return jsonResponse({ error: { code: "changed", message: "no" } }, 409);
      }
      calls += 1;
      return jsonResponse({ version });
    },
    async () => {
      const read = (fresh?: boolean) => http.get<{ version: number }>("/api/services", { node_id: "n1" }, { fresh });
      assert.deepEqual(await read(), { version: 1 });
      await assert.rejects(http.post("/api/services/baseline", {}));
      assert.deepEqual(await read(), { version: 1 }, "a refused write leaves the cache alone");
      assert.deepEqual(await read(true), { version: 2 });
      assert.deepEqual(await read(), { version: 2 }, "and the fresh answer is the one kept");
      assert.equal(calls, 2);
    },
  );
});

test("a fresh GET does not join one that was already on its way", async () => {
  const gates = [deferred<Response>(), deferred<Response>()];
  let calls = 0;
  await withMockFetch(
    async () => gates[calls++]!.promise,
    async () => {
      const early = http.get<{ version: number }>("/api/services");
      const fresh = http.get<{ version: number }>("/api/services", undefined, { fresh: true });
      gates[1]!.resolve(jsonResponse({ version: 2 }));
      assert.deepEqual(await fresh, { version: 2 });
      gates[0]!.resolve(jsonResponse({ version: 1 }));
      assert.deepEqual(await early, { version: 1 });
      assert.deepEqual(await http.get("/api/services"), { version: 2 }, "the late old answer does not replace the new one");
    },
  );
});
