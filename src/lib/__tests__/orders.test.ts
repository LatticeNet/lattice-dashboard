import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { api } from "../api/index.ts";
import { ApiError, clearGetCache } from "../api/client.ts";
import { dropOrderGrant, isOrderNotSent, setOrderPrompt } from "../api/orders.ts";

interface Sent {
  method: string;
  path: string;
  body: Record<string, unknown> | undefined;
}

const realFetch = globalThis.fetch;

/** Stand in for the server: every request is recorded, then answered by `answer`. */
function serve(answer: (request: Sent) => Response | Promise<Response>): Sent[] {
  const sent: Sent[] = [];
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const request: Sent = {
      method: init?.method ?? "GET",
      path: String(input),
      body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined,
    };
    sent.push(request);
    return answer(request);
  }) as typeof fetch;
  clearGetCache();
  return sent;
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
const refused = (code: string, status = 403, message = code) => json(status, { error: { code, message } });

/** A server that wants `good` in every order. */
const gated = (good: string) => (request: Sent) =>
  request.body?.step_up_grant === good ? json(200, { ok: true }) : refused("step_up_required");

let asked = 0;
function promptWith(ask: () => Promise<string>): void {
  asked = 0;
  setOrderPrompt({
    ask: () => {
      asked += 1;
      return ask();
    },
    refusedAgain: () => "refused again",
  });
}

const inTenMinutes = () => new Date(Date.now() + 600_000).toISOString();

afterEach(() => {
  globalThis.fetch = realFetch;
  setOrderPrompt(undefined);
  dropOrderGrant();
});

/** Every endpoint the server may ask in front of. */
const ORDERS: [string, () => Promise<unknown>][] = [
  ["POST /api/tasks", () => api.tasks.create({ targets: ["n1"], interpreter: "sh", script: "true" })],
  ["POST /api/tasks/rerun", () => api.tasks.rerun("t1")],
  ["POST /api/tasks/rerun-node", () => api.tasks.rerunNode("t1", "n1")],
  ["POST /api/terminal/sessions", () => api.terminal.create({ node_id: "n1" })],
  ["POST /api/network/approvals/approve", () => api.approvals.approve("a1", true, "sha")],
  ["POST /api/tokens", () => api.tokens.create({ name: "ci", scopes: ["node:read"] })],
  ["POST /api/users", () => api.users.create({ username: "u", scopes: ["node:read"] })],
  ["POST /api/users/update", () => api.users.update({ id: "u1", scopes: ["node:read"] })],
  ["POST /api/users/delete", () => api.users.delete("u1")],
  ["POST /api/nodes/enroll-token", () => api.nodes.enrollToken({ name: "n" })],
  ["POST /api/nodes/rotate-token", () => api.nodes.rotateToken("n1")],
  ["DELETE /api/security/cutoff", () => api.security.orderStops.off({ scope: "fleet" })],
  ["POST /api/nodes/ip-config", () => api.nodes.ipConfig({ node_id: "n1", mode: "script", script: "echo" })],
];

for (const [name, send] of ORDERS) {
  test(`${name}: refused, asked once, sent again unchanged but for the answer`, async () => {
    const sent = serve(gated("g1"));
    promptWith(async () => "g1");
    await send();
    assert.equal(asked, 1);
    assert.deepEqual(sent.map((r) => `${r.method} ${r.path}`), [name, name]);
    assert.equal("step_up_grant" in (sent[0]!.body ?? {}), false);
    assert.deepEqual(sent[1]!.body, { ...sent[0]!.body, step_up_grant: "g1" });
  });

  test(`${name}: a server that never asks gets the request of today, once`, async () => {
    const sent = serve(() => json(200, { ok: true }));
    promptWith(async () => "g1");
    await send();
    assert.equal(sent.length, 1);
    assert.equal(asked, 0);
    assert.equal("step_up_grant" in (sent[0]!.body ?? {}), false);
  });
}

test("a decision that only records, and an address setting, are not orders", async () => {
  const sent = serve(() => refused("step_up_required"));
  promptWith(async () => "g1");
  await assert.rejects(api.approvals.approve("a1", false));
  await assert.rejects(api.nodes.ipConfig({ node_id: "n1", mode: "auto" }));
  assert.equal(asked, 0);
  assert.equal(sent.length, 2);
});

test("a completed check covers the next orders until the server's time, and no longer", async () => {
  let until = inTenMinutes();
  const sent = serve((r) =>
    r.path === "/api/security/step-up"
      ? json(200, { ok: true, grant: "g1", expires_at: inTenMinutes(), order_expires_at: until })
      : gated("g1")(r),
  );
  promptWith(async () => (await api.security.stepUp("123456")).grant);
  await api.tasks.rerun("t1");
  await api.tokens.create({ name: "ci", scopes: ["node:read"] });
  assert.equal(asked, 1);
  assert.equal(sent.at(-1)!.body!.step_up_grant, "g1");

  dropOrderGrant();
  until = new Date(Date.now() - 1000).toISOString();
  await api.tasks.rerun("t1");
  await api.tasks.rerun("t1");
  assert.equal(asked, 3);
});

test("a check answered by an older server is not kept: that server refuses a field it does not know", async () => {
  const sent = serve((r) => (r.path === "/api/security/step-up" ? json(200, { ok: true, grant: "g1", expires_at: inTenMinutes() }) : json(200, {})));
  await api.security.stepUp("123456");
  await api.tasks.rerun("t1");
  assert.equal("step_up_grant" in sent.at(-1)!.body!, false);
});

test("a held answer the server refuses is replaced once", async () => {
  let good = "g1";
  serve((r) =>
    r.path === "/api/security/step-up" ? json(200, { ok: true, grant: good, expires_at: inTenMinutes(), order_expires_at: inTenMinutes() }) : gated(good)(r),
  );
  promptWith(async () => (await api.security.stepUp("123456")).grant);
  await api.tasks.rerun("t1");
  good = "g2";
  await api.tasks.rerun("t1");
  assert.equal(asked, 2);
});

test("closing the dialog sends nothing more and says so", async () => {
  const sent = serve(gated("g1"));
  promptWith(async () => {
    throw new Error("Nothing was sent.");
  });
  await assert.rejects(api.tasks.rerun("t1"), (error: unknown) => isOrderNotSent(error) && (error as ApiError).message === "Nothing was sent.");
  assert.equal(sent.length, 1);
});

test("orders that wait at the same time share one dialog", async () => {
  serve(gated("g1"));
  let answer!: (grant: string) => void;
  promptWith(() => new Promise((resolve) => (answer = resolve)));
  const both = Promise.all([api.tasks.rerun("t1"), api.tasks.rerun("t2")]);
  await new Promise((resolve) => setTimeout(resolve, 10));
  answer("g1");
  await both;
  assert.equal(asked, 1);
});

test("only step_up_required is ever sent again: any other failure may have come after the order took effect", async () => {
  promptWith(async () => "g1");
  for (const answer of [
    () => refused("forbidden"),
    () => refused("step_up_required", 409),
    () => json(500, { error: { code: "internal", message: "x" } }),
    () => json(502, {}),
    () => Promise.reject(new TypeError("network")),
  ]) {
    const sent = serve(answer);
    await assert.rejects(api.tasks.rerun("t1"));
    assert.equal(sent.length, 1);
  }
  assert.equal(asked, 0);
});

test("refused again after a completed check: two requests, no third, and no answer in the error", async () => {
  const sent = serve(() => refused("step_up_required"));
  promptWith(async () => "g-secret");
  await assert.rejects(api.tasks.rerun("t1"), (error: unknown) => {
    assert.ok(isOrderNotSent(error));
    assert.equal(JSON.stringify({ ...(error as object), message: (error as Error).message }).includes("g-secret"), false);
    return true;
  });
  assert.equal(sent.length, 2);
});

test("Retry-After reaches the caller in seconds", async () => {
  serve(() => json(429, { error: { code: "rate_limited", message: "x" } }, { "Retry-After": "700" }));
  await assert.rejects(api.security.stepUp("1"), (error: unknown) => (error as ApiError).retryAfter === 700);
  serve(() => json(429, { error: { code: "rate_limited", message: "x" } }));
  await assert.rejects(api.security.stepUp("1"), (error: unknown) => (error as ApiError).retryAfter === undefined);
});

test("a refusal by a switch reads in the console's words; an older server and the switch itself keep theirs", async () => {
  let words = "Orders are stopped.";
  setOrderPrompt({ ask: async () => "g1", refusedAgain: () => "", stopped: () => words });
  for (const code of ["cutoff_active", "task_execution_disabled"]) {
    serve(() => refused(code, 409, "server words"));
    await assert.rejects(api.tasks.rerun("t1"), (error: unknown) => (error as ApiError).message === "Orders are stopped." && (error as ApiError).code === code);
    await assert.rejects(api.security.orderStops.off({ scope: "fleet" }), (error: unknown) => (error as ApiError).serverMessage === "server words");
  }
  words = "";
  await assert.rejects(api.tasks.rerun("t1"), (error: unknown) => (error as ApiError).serverMessage === "server words");
  words = "x";
  serve(() => refused("approval_stale", 409, "server words"));
  await assert.rejects(api.approvals.approve("a1", true), (error: unknown) => (error as ApiError).serverMessage === "server words");
});

test("stopping orders sends the scope and the reason, and never asks for the second factor", async () => {
  const sent = serve(() => json(200, { fleet: null, nodes: [], terminals_closed: 0, sessions_ended: 0 }));
  promptWith(async () => "g1");
  await api.security.orderStops.on({ scope: "node", node_id: "n1" }, "why");
  await api.security.orderStops.off({ scope: "node", node_id: "n1" });
  assert.deepEqual(sent.map((r) => [r.method, r.body]), [
    ["POST", { scope: "node", node_id: "n1", reason: "why" }],
    ["DELETE", { scope: "node", node_id: "n1" }],
  ]);
  assert.equal(asked, 0);
});
