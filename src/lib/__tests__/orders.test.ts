import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { api } from "../api/index.ts";
import { ApiError, clearGetCache } from "../api/client.ts";
import { beginOrder, dropOrderGrant, endOrders, isOrderNotSent, leavePage, pageOrderOrigin, setOrderPrompt } from "../api/orders.ts";
import { runWithConcurrency } from "@/views/operations/approvalsModel";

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
    notSent: () => "Nothing was sent.",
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

/** A promise the test settles, so every order of arrival is its own test. */
function control<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => ((resolve = yes), (reject = no)));
  return { promise, resolve, reject };
}
/** Let everything that is already settled run. */
const settle = async () => {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
};
const stepUpNeeded = () => refused("step_up_required");
const notSent = (error: unknown) => isOrderNotSent(error);

/** A server whose answers the test hands out, in any order: answers[i] is the answer to request i. */
function serveByHand() {
  const answers: ReturnType<typeof control<Response>>[] = [];
  const sent = serve(() => {
    const next = control<Response>();
    answers.push(next);
    return next.promise;
  });
  return { sent, answers };
}

test("orders refused at the same time share one dialog, whichever refusal comes first", async () => {
  for (const order of [[0, 1], [1, 0]] as const) {
    const { sent, answers } = serveByHand();
    const dialog = control<string>();
    promptWith(() => dialog.promise);
    const both = Promise.all([api.tasks.rerun("t1"), api.tasks.rerun("t2")]);
    answers[order[0]]!.resolve(stepUpNeeded());
    await settle();
    answers[order[1]]!.resolve(stepUpNeeded());
    await settle();
    dialog.resolve("g1");
    await settle();
    assert.equal(asked, 1);
    assert.equal(sent.length, 4);
    for (const answer of answers.slice(2)) answer.resolve(json(200, {}));
    await both;
  }
});

/** What ends an order before it goes out: the page is left, or another person or nobody is signed in. */
const ENDINGS: [string, () => void][] = [
  ["the page is left", () => leavePage()],
  ["cancel is pressed", () => endOrders()],
  ["the session ends", () => dropOrderGrant()],
];
for (const [name, end] of ENDINGS) {
  test(`${name} while the dialog is open: the order is over, and a late answer sends nothing`, async () => {
    const { sent, answers } = serveByHand();
    const dialog = control<string>();
    promptWith(() => dialog.promise);
    const order = api.tasks.rerun("t1");
    answers[0]!.resolve(stepUpNeeded());
    await settle();
    end();
    await assert.rejects(order, notSent);
    dialog.resolve("g1");
    await settle();
    assert.equal(sent.length, 1);
  });

  test(`${name} before the refusal arrives: no dialog for a page that is gone`, async () => {
    const { sent, answers } = serveByHand();
    promptWith(async () => "g1");
    const order = api.tasks.rerun("t1");
    end();
    answers[0]!.resolve(stepUpNeeded());
    await assert.rejects(order, notSent);
    assert.equal(asked, 0);
    assert.equal(sent.length, 1);
  });

  test(`${name} in the moment between the answer and the second request`, async () => {
    const { sent, answers } = serveByHand();
    const dialog = control<string>();
    promptWith(() => dialog.promise);
    const order = api.tasks.rerun("t1");
    answers[0]!.resolve(stepUpNeeded());
    await settle();
    dialog.resolve("g1");
    end();
    await assert.rejects(order, notSent);
    assert.equal(sent.length, 1);
  });

  test(`${name}, and the next order asks for itself and goes out`, async () => {
    const { sent, answers } = serveByHand();
    const dialogs = [control<string>(), control<string>()];
    promptWith(() => dialogs[asked - 1]!.promise);
    const first = api.tasks.rerun("t1");
    answers[0]!.resolve(stepUpNeeded());
    await settle();
    end();
    await assert.rejects(first, notSent);
    const second = api.tasks.rerun("t2");
    answers[1]!.resolve(stepUpNeeded());
    await settle();
    // The dialog of the first order answers now: it is nobody's.
    dialogs[0]!.resolve("g-old");
    await settle();
    assert.equal(sent.length, 2);
    dialogs[1]!.resolve("g-new");
    await settle();
    assert.equal(sent[2]!.body!.step_up_grant, "g-new");
    answers[2]!.resolve(json(200, {}));
    await second;
    assert.equal(asked, 2);
  });
}

test("cancel ends every order that was under way, also one whose refusal arrives later", async () => {
  const { sent, answers } = serveByHand();
  const dialog = control<string>();
  promptWith(() => dialog.promise);
  const first = api.tasks.rerun("t1");
  const second = api.tasks.rerun("t2");
  answers[0]!.resolve(stepUpNeeded());
  await settle();
  endOrders();
  await assert.rejects(first, notSent);
  answers[1]!.resolve(stepUpNeeded());
  await assert.rejects(second, notSent);
  assert.equal(asked, 1);
  assert.equal(sent.length, 2);
});

test("an order the server let through is a success, whatever was cancelled meanwhile", async () => {
  const { answers } = serveByHand();
  promptWith(async () => "g1");
  const order = api.tasks.rerun("t1");
  endOrders();
  answers[0]!.resolve(json(200, { id: "t9" }));
  assert.deepEqual(await order, { id: "t9" });
});

test("a check that was cancelled gives nothing: its late answer covers no order", async () => {
  const { sent, answers } = serveByHand();
  const check = api.security.stepUp("123456");
  endOrders();
  answers[0]!.resolve(json(200, { grant: "g1", expires_at: inTenMinutes(), order_expires_at: inTenMinutes() }));
  await check;
  void api.tasks.rerun("t1");
  assert.equal("step_up_grant" in sent[1]!.body!, false);
  answers[1]!.resolve(json(200, {}));
});

test("an order that prepares something first is held to the moment it was given", async () => {
  const sent = serve(() => json(200, {}));
  promptWith(async () => "g1");
  const order = beginOrder();
  order.check();
  endOrders();
  assert.throws(() => order.check(), notSent);
  assert.equal(sent.length, 0);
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
  setOrderPrompt({ ask: async () => "g1", notSent: () => "", refusedAgain: () => "", stopped: () => words });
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

/** An order of the session: given in the command palette, say. */
const approveFromPalette = (id: string) => api.approvals.approve(id, true, "sha", { origin: "session" });

test("a batch that belongs to no page goes on when the page changes, and ends with cancel and with the session", async () => {
  for (const [name, end, goes] of [["page", leavePage, 12], ["cancel", endOrders, 4], ["session", dropOrderGrant, 4]] as const) {
    const sent = serve(() => json(200, {}));
    const order = beginOrder("session");
    const plans = Array.from({ length: 12 }, (_, i) => `a${i}`);
    let ended = false;
    await runWithConcurrency(plans, 4, async (id) => {
      order.check();
      await approveFromPalette(id);
      if (!ended) end();
      ended = true;
    }, undefined, isOrderNotSent);
    assert.equal(sent.length, goes, name);
  }
});

test("the open dialog outlives the page for an order of the session, and an order of the page that waits with it does not", async () => {
  const { sent, answers } = serveByHand();
  const dialog = control<string>();
  promptWith(() => dialog.promise);
  const page = api.tasks.rerun("t1");
  const palette = approveFromPalette("a1");
  answers[0]!.resolve(stepUpNeeded());
  answers[1]!.resolve(stepUpNeeded());
  await settle();
  leavePage();
  await assert.rejects(page, notSent);
  dialog.resolve("g1");
  await settle();
  assert.equal(asked, 1);
  assert.deepEqual(sent.slice(2).map((r) => [r.path, r.body!.step_up_grant]), [["/api/network/approvals/approve", "g1"]]);
  answers[2]!.resolve(json(200, {}));
  await palette;
});

test("a check given for an order of the session still covers the next ones when the page was left meanwhile", async () => {
  const { sent, answers } = serveByHand();
  promptWith(async () => (await api.security.stepUp("1")).grant);
  const first = approveFromPalette("a1");
  answers[0]!.resolve(stepUpNeeded());
  await settle();
  leavePage();
  answers[1]!.resolve(json(200, { grant: "g1", expires_at: inTenMinutes(), order_expires_at: inTenMinutes() }));
  await settle();
  answers[2]!.resolve(json(200, {}));
  await first;
  void approveFromPalette("a2");
  assert.equal(sent.at(-1)!.body!.step_up_grant, "g1");
  assert.equal(asked, 1);
  answers.at(-1)!.resolve(json(200, {}));
});

test("an order that ended because its page was left says that, not that a check was missing", () => {
  setOrderPrompt({ ask: async () => "g1", notSent: () => "not confirmed", refusedAgain: () => "", left: () => "you left the page" });
  const left = beginOrder();
  leavePage();
  assert.throws(() => left.check(), (error: unknown) => isOrderNotSent(error) && error.message === "you left the page");
  const cancelled = beginOrder();
  endOrders();
  assert.throws(() => cancelled.check(), /not confirmed/);
});

test("a server that asks nobody sends what a page started, whether the page is still there or not", () => {
  assert.equal(pageOrderOrigin(undefined), "session");
  assert.equal(pageOrderOrigin({}), "session");
  assert.equal(pageOrderOrigin({ order_step_up: "required" }), "page");
  assert.equal(pageOrderOrigin({ order_step_up: "no_second_factor" }), "page");
});

test("a service that changed while the second factor was asked for: the new values come through, and signing them does not ask again", async () => {
  let runs = "h2";
  const sent = serve((r) => {
    if (r.path === "/api/security/step-up") return json(200, { ok: true, grant: "g1", expires_at: inTenMinutes(), order_expires_at: inTenMinutes() });
    if (r.body?.step_up_grant !== "g1") return refused("step_up_required");
    const [item] = r.body.items as { id: string; observed_hash: string }[];
    if (item!.observed_hash === runs) return json(200, { results: [{ id: item!.id, status: 200 }] });
    return json(409, { results: [{ id: item!.id, status: 409, error: "changed", observed_hash: runs, proposed: { supervisor: "systemd", listen: [] } }], error: { code: "changed", message: "no service was declared" } });
  });
  promptWith(async () => (await api.security.stepUp("123456")).grant);
  const sign = (hash: string) => api.services.declare({ items: [{ id: "service:n1/systemd/web.service", observed_hash: hash }] });
  const error = await sign("h1").then(() => undefined, (failure: unknown) => failure as ApiError);
  assert.equal(error?.status, 409);
  assert.equal((error?.body as { results: { observed_hash: string }[] }).results[0]!.observed_hash, "h2");
  assert.equal((await sign("h2")).results[0]!.status, 200);
  assert.equal(asked, 1);
  assert.deepEqual(sent.filter((r) => r.path === "/api/services/declare").map((r) => [(r.body!.items as { observed_hash: string }[])[0]!.observed_hash, r.body!.step_up_grant]), [["h1", undefined], ["h1", "g1"], ["h2", "g1"]]);
});

test("a baseline is removed with the second factor in the body, its node in the address", async () => {
  const sent = serve(gated("g1"));
  promptWith(async () => "g1");
  await api.services.baseline.remove("n1");
  assert.deepEqual(sent.map((r) => [r.method, r.path, r.body]), [["DELETE", "/api/services/baseline?node_id=n1", undefined], ["DELETE", "/api/services/baseline?node_id=n1", { step_up_grant: "g1" }]]);
});
