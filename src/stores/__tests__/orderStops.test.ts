import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createPinia, setActivePinia } from "pinia";
import { nextTick } from "vue";

import type { Principal } from "../../lib/api/types.ts";
import { useAuthStore } from "../auth.ts";
import { useOrderStopsStore } from "../orderStops.ts";

const realFetch = globalThis.fetch;
let asked: string[] = [];
let answer: () => Response;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const FLEET = { fleet: { source: "api", reason: "r", at: "2026-01-01T00:00:00Z" }, nodes: [] };

function signIn(over: Partial<Principal> = {}): void {
  useAuthStore().principal = { actor_id: "u1", scopes: ["*"], server_allowlist: [], csrf_token: "", order_step_up: "required", ...over };
}

beforeEach(() => {
  setActivePinia(createPinia());
  asked = [];
  answer = () => json(200, FLEET);
  globalThis.fetch = (async (path: string) => {
    asked.push(String(path));
    return answer();
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("a server without the switches is never asked, and nothing holds", async () => {
  signIn({ order_step_up: undefined });
  const stops = useOrderStopsStore();
  await stops.read();
  assert.deepEqual(asked, []);
  assert.equal(stops.known, false);
  assert.equal(stops.hold("n1"), null);
  assert.equal(stops.canStopFleet, false);
});

test("a failed read keeps what was known, so the banner stays", async () => {
  signIn();
  const stops = useOrderStopsStore();
  await stops.read();
  assert.equal(stops.hold("n1"), "fleet");
  answer = () => json(502, {});
  await stops.read(true);
  assert.equal(stops.failed, true);
  assert.equal(stops.hold("n1"), "fleet");
});

test("another principal starts from nothing", async () => {
  signIn();
  const stops = useOrderStopsStore();
  await stops.read();
  signIn({ actor_id: "u2" });
  await nextTick();
  assert.equal(stops.stops, undefined);
});

test("the answer to a change wins over a read that was still on its way", async () => {
  signIn();
  const stops = useOrderStopsStore();
  const slow = stops.read();
  stops.take({ fleet: null, nodes: [] });
  await slow;
  assert.equal(stops.fleet, null);
});

test("the switch for all machines is for an administrator of all machines", () => {
  signIn({ scopes: ["node:read", "node:admin"], server_allowlist: ["n1"] });
  const stops = useOrderStopsStore();
  assert.equal(stops.canStopFleet, false);
  assert.equal(stops.canStopNode, true);
});
