import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createPinia, setActivePinia } from "pinia";
import { effectScope, nextTick, ref } from "vue";

import { api, serverBoundsOrders } from "@/lib/api/index";
import { clearGetCache } from "@/lib/api/client";
import { useAuthStore } from "@/stores/auth";
import { useOrderStopsStore } from "@/stores/orderStops";
import { buildOf, useCapabilityRefresh } from "@/composables/useCapabilityRefresh";

const g = globalThis as unknown as Record<string, unknown>;
const realFetch = globalThis.fetch;
let sent: string[] = [];
let me: () => Response;
const OLD = { actor_id: "u1", scopes: ["*"], server_allowlist: [], csrf_token: "a" };
const NEW = { ...OLD, csrf_token: "b", order_step_up: "required" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const settle = async () => {
  for (let i = 0; i < 40; i += 1) await Promise.resolve();
  await nextTick();
};

beforeEach(() => {
  setActivePinia(createPinia());
  clearGetCache();
  sent = [];
  me = () => json(OLD);
  g.window = new EventTarget();
  g.document = Object.assign(new EventTarget(), { visibilityState: "visible" });
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    sent.push(`${init?.method ?? "GET"} ${path}`);
    if (path === "/api/me") return me();
    if (path === "/api/security/cutoff") return json({ fleet: null, nodes: [] });
    return json({ error: { code: "bad_request", message: "ttl_hours is required" } }, 400);
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete g.window;
  delete g.document;
});

async function open() {
  const auth = useAuthStore();
  await auth.bootstrap();
  const build = ref<string | undefined>(undefined);
  const scope = effectScope();
  scope.run(() => useCapabilityRefresh(() => build.value));
  sent = [];
  return { auth, build, scope };
}

test("another server build in a poll: the console asks once what the server can do now, and repeats nothing that failed", async () => {
  const { auth, build, scope } = await open();
  await assert.rejects(api.tokens.create({ name: "ci", scopes: ["node:read"] }));
  build.value = "a";
  await settle();
  assert.deepEqual(sent, ["POST /api/tokens"], "the first build seen is no change");
  me = () => json(NEW);
  build.value = "b";
  await settle();
  assert.equal(serverBoundsOrders(auth.principal), true);
  assert.deepEqual(sent.filter((line) => line !== "GET /api/security/cutoff"), ["POST /api/tokens", "GET /api/me"]);
  scope.stop();
});

test("the switches are read as soon as the server turns out to have them", async () => {
  const { build, scope } = await open();
  const stops = useOrderStopsStore();
  assert.equal(stops.known, false);
  build.value = "a";
  await settle();
  me = () => json(NEW);
  build.value = "b";
  await settle();
  assert.ok(sent.includes("GET /api/security/cutoff"));
  assert.equal(stops.stateOf(), "off");
  scope.stop();
});

test("coming back to the tab asks again", async () => {
  const { auth, scope } = await open();
  me = () => json(NEW);
  (g.window as EventTarget).dispatchEvent(new Event("focus"));
  await settle();
  assert.equal(serverBoundsOrders(auth.principal), true);
  scope.stop();
});

test("a build the server does not tell is no change, and a read that fails signs nobody out", async () => {
  const { auth, build, scope } = await open();
  build.value = "a";
  await settle();
  build.value = undefined;
  await settle();
  assert.deepEqual(sent, []);
  me = () => json({}, 502);
  build.value = "b";
  await settle();
  assert.equal(auth.principal?.actor_id, "u1");
  scope.stop();
});

test("a build is what the server says of itself; the public answer says nothing", () => {
  assert.equal(buildOf(undefined), undefined);
  assert.equal(buildOf({ status: "ok" } as never), undefined);
  assert.notEqual(buildOf({ server_version: "a130", server_commit: "1" } as never), buildOf({ server_version: "a131", server_commit: "1" } as never));
  assert.notEqual(buildOf({ server_version: "a130", server_commit: "1" } as never), buildOf({ server_version: "a130", server_commit: "2" } as never));
});
