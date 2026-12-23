import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { api } from "@/lib/api/index";
import { ApiError, clearGetCache, http } from "@/lib/api/client";
import { dropOrderGrant, endOrders, isOrderNotSent, setOrderPrompt } from "@/lib/api/orders";

interface Sent {
  line: string;
  body: Record<string, unknown> | undefined;
}
const realFetch = globalThis.fetch;
let sent: Sent[] = [];
let asked = 0;
let answer: (request: Sent) => Response;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const refuse = (code: string, status = 403) => json(status, { error: { code, message: "server words" } });
const later = () => new Date(Date.now() + 600_000).toISOString();
/** Wants `good`, and says so before it does anything. */
const gated = (good: string) => (request: Sent) => (request.body?.step_up_grant === good ? json(200, { ok: true }) : refuse("step_up_required"));

beforeEach(() => {
  sent = [];
  asked = 0;
  clearGetCache();
  answer = gated("g1");
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    const request = { line: `${init?.method} ${path}`, body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined };
    sent.push(request);
    return answer(request);
  }) as typeof fetch;
  setOrderPrompt({ ask: async () => ((asked += 1), "g1"), notSent: () => "Nothing was sent.", refusedAgain: () => "refused again", stopped: () => "Orders are stopped." });
});
afterEach(() => {
  globalThis.fetch = realFetch;
  setOrderPrompt(undefined);
  dropOrderGrant();
});

test("an endpoint this console never heard of: every way to change something is asked once and sent again", async () => {
  const calls: [string, () => Promise<unknown>, Record<string, unknown>][] = [
    ["POST /api/new", () => http.post("/api/new", { a: 1 }), { a: 1 }],
    ["PUT /api/new", () => http.put("/api/new", { a: 1 }), { a: 1 }],
    ["PATCH /api/new", () => http.patch("/api/new", { a: 1 }), { a: 1 }],
    ["DELETE /api/new", () => http.del("/api/new", undefined, { a: 1 }), { a: 1 }],
    ["DELETE /api/bare", () => http.del("/api/bare"), {}],
    ["POST /api/bare", () => http.post("/api/bare"), {}],
  ];
  for (const [line, send, body] of calls) {
    sent = [];
    asked = 0;
    await send();
    assert.equal(asked, 1, line);
    assert.deepEqual(sent.map((r) => r.line), [line, line]);
    assert.equal("step_up_grant" in (sent[0]!.body ?? {}), false, line);
    assert.deepEqual(sent[1]!.body, { ...body, step_up_grant: "g1" }, line);
  }
});

test("reading asks nobody", async () => {
  answer = () => refuse("step_up_required");
  await assert.rejects(http.get("/api/new"));
  assert.equal(asked, 0);
  assert.equal(sent.length, 1);
});

test("the calls the server begins to ask for", async () => {
  const calls: [string, () => Promise<unknown>][] = [
    ["enroll", () => api.auth.totpEnroll()],
    ["activate", () => api.auth.totpActivate("123456")],
    ["passkey begin", () => api.security.webauthn.registerBegin()],
    ["passkey finish", () => api.security.webauthn.registerFinish({ challenge_id: "c", credential: {} as never, step_up_grant: undefined })],
    ["passkey removal", () => api.security.webauthn.delete("k1")],
    ["a plan approved without a queue", () => api.approvals.approve("a1", false, "sha")],
    ["resolvers", () => api.nodes.ipConfig({ node_id: "n1", mode: "resolver", resolvers: ["https://example.net"] })],
  ];
  for (const [name, send] of calls) {
    sent = [];
    asked = 0;
    await send();
    assert.equal(asked, 1, name);
    assert.equal(sent.length, 2, name);
    assert.deepEqual(sent[1]!.body, { ...sent[0]!.body, step_up_grant: "g1" }, name);
  }
});

test("what must not be sent twice is not: signing in and out, the check itself, keystrokes, and calls whose page asks by itself", async () => {
  const calls: [string, () => Promise<unknown>][] = [
    ["password", () => api.auth.login("u", "p")],
    ["code at sign-in", () => api.auth.loginTotp("c", "123456")],
    ["passkey at sign-in", () => api.auth.webauthnLoginBegin()],
    ["passkey at sign-in, finish", () => api.auth.webauthnLoginFinish("c", {} as never)],
    ["leaving the second step of sign-in", () => api.auth.cancelPendingSecondFactor()],
    ["sign out", () => api.auth.logout()],
    ["the check", () => api.security.stepUp("123456")],
    ["the check by passkey", () => api.security.stepUpWebAuthnBegin()],
    ["the check by passkey, finish", () => api.security.stepUpWebAuthnFinish("c", {} as never)],
    ["turning the authenticator off, whose code is the check", () => api.auth.totpDisable("123456")],
    ["keystrokes", () => api.terminal.input("s1", "ls")],
    ["window size", () => api.terminal.resize("s1", 80, 24)],
    ["a plugin's call", () => api.plugins.call("p", "s", "m", {})],
    ["a sign-in provider", () => api.oidc.upsertProvider({ issuer: "https://example.net" } as never)],
    ["a reveal that carries its own check", () => api.tasks.revealScript("t1", "old")],
  ];
  for (const [name, send] of calls) {
    sent = [];
    answer = () => refuse("step_up_required");
    await assert.rejects(send(), (error: unknown) => error instanceof ApiError && error.code === "step_up_required", name);
    assert.equal(sent.length, 1, name);
  }
  assert.equal(asked, 0);
});

/** A check that covers what follows for ten minutes. */
async function check(grant: string): Promise<void> {
  const before = answer;
  answer = () => json(200, { grant, expires_at: later(), order_expires_at: later() });
  await api.security.stepUp("123456");
  answer = before;
  sent = [];
}

test("a held answer goes only to an endpoint that asked: any other refuses a field it does not know", async () => {
  await check("g1");
  answer = (request) => ("step_up_grant" in (request.body ?? {}) ? refuse("bad_request", 400) : json(200, {}));
  await http.post("/api/plain", { a: 1 });
  assert.deepEqual(sent.map((r) => r.body), [{ a: 1 }]);
  sent = [];
  answer = gated("g1");
  await http.post("/api/asks", {});
  await http.post("/api/asks", {});
  assert.equal(asked, 0, "the held answer is enough");
  assert.deepEqual(sent.map((r) => "step_up_grant" in r.body!), [false, true, true], "the second time it goes along at once");
});

test("a held answer too old for this call: the person is asked once, and nothing goes out a fourth time", async () => {
  await check("g-old");
  await http.post("/api/fresh", {});
  assert.equal(asked, 1);
  assert.deepEqual(sent.map((r) => r.body!.step_up_grant), [undefined, "g-old", "g1"]);
  sent = [];
  answer = () => refuse("step_up_required");
  await assert.rejects(http.post("/api/fresh", {}), (error: unknown) => isOrderNotSent(error) && error.message === "refused again");
  assert.ok(sent.length <= 3);
});

test("any other answer is final, whatever the method", async () => {
  for (const reply of [() => refuse("forbidden"), () => refuse("step_up_required", 409), () => json(500, {}), () => json(502, {})]) {
    sent = [];
    answer = reply;
    await assert.rejects(http.put("/api/new", {}));
    assert.equal(sent.length, 1);
  }
  assert.equal(asked, 0);
});

test("a page that was left gets no dialog for whatever it had sent", async () => {
  answer = () => (endOrders(), refuse("step_up_required"));
  await assert.rejects(http.patch("/api/new", {}), (error: unknown) => isOrderNotSent(error));
  assert.equal(asked, 0);
  assert.equal(sent.length, 1);
});

test("a change held back by the switch reads in the console's words, whoever sends it, but for the switch itself", async () => {
  answer = () => refuse("cutoff_active", 409);
  const calls = [
    () => api.nodes.ipConfig({ node_id: "n1", mode: "resolver", resolvers: ["x"] }),
    () => api.nodes.ipConfig({ node_id: "n1", mode: "static", static_ipv4: "198.51.100.7" }),
    () => api.monitors.create({} as never),
    () => api.monitors.update({} as never),
    () => api.monitors.definitions.update({} as never),
    () => api.monitors.latency.save({} as never),
    () => api.nodes.beacon.plan({} as never),
    () => api.nodes.beacon.rotate("n1"),
    () => http.post("/api/new", {}),
  ];
  for (const send of calls) await assert.rejects(send(), (error: unknown) => (error as Error).message === "Orders are stopped." && (error as ApiError).code === "cutoff_active");
  await assert.rejects(api.security.orderStops.off({ scope: "fleet" }), (error: unknown) => (error as ApiError).serverMessage === "server words");
});

test("a server rolled back a moment ago could not read a body with the held answer: it goes out without, once", async () => {
  await check("g1");
  await http.post("/api/asks", { a: 1 });
  sent = [];
  answer = (request) => ("step_up_grant" in (request.body ?? {}) ? json(400, { error: { code: "bad_request", message: "invalid request body" } }) : json(200, {}));
  await http.post("/api/asks", { a: 1 });
  assert.deepEqual(sent.map((r) => r.body), [{ a: 1, step_up_grant: "g1" }, { a: 1 }]);
  sent = [];
  await http.post("/api/asks", { a: 1 });
  assert.deepEqual(sent.map((r) => r.body), [{ a: 1 }], "and the field stays away");
  assert.equal(asked, 0);
});

test("any other 400 is final, and so is an unreadable body without the held answer", async () => {
  await check("g1");
  await http.post("/api/asks", {});
  for (const [code, message] of [["bad_request", "name is required"], ["conflict", "invalid request body"]] as const) {
    sent = [];
    answer = () => json(400, { error: { code, message } });
    await assert.rejects(http.post("/api/asks", {}));
    assert.equal(sent.length, 1, message);
  }
  sent = [];
  answer = () => json(400, { error: { code: "bad_request", message: "invalid request body" } });
  await assert.rejects(http.post("/api/plain", {}));
  assert.equal(sent.length, 1);
  sent = [];
  await assert.rejects(http.post("/api/asks", {}));
  assert.equal(sent.length, 2, "never a third time");
});
