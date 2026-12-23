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

const OFF = { fleet: null, nodes: [] };
const nodeStop = (id: string) => ({ node_id: id, source: "api", reason: "r", at: "2026-01-01T00:00:00Z" });

test("off is said only after a read that succeeded: any failure after it makes the state unknown", async () => {
  for (const [status, body] of [[403, {}], [404, {}], [502, {}], [200, { fleet: null }], [200, {}], [200, "<html>"], [200, { fleet: null, nodes: null }], [200, { fleet: "yes", nodes: [] }]] as const) {
    setActivePinia(createPinia());
    signIn();
    const stops = useOrderStopsStore();
    assert.equal(stops.stateOf(), "unknown", "before the first read");
    answer = () => json(200, OFF);
    await stops.read(true);
    assert.equal(stops.stateOf(), "off");
    assert.equal(stops.stateOf("n1"), "off");
    answer = () => json(status, body);
    await stops.read(true);
    assert.equal(stops.stateOf(), "unknown", `${status} ${JSON.stringify(body)}`);
    assert.equal(stops.stateOf("n1"), "unknown");
    assert.equal(stops.nodeStop("n1"), null);
  }
});

test("a server that cannot be reached leaves the state unknown", async () => {
  signIn();
  const stops = useOrderStopsStore();
  answer = () => json(200, OFF);
  await stops.read(true);
  answer = () => {
    throw new TypeError("network");
  };
  await stops.read(true);
  assert.equal(stops.stateOf(), "unknown");
});

test("an old answer is no answer: off turns into unknown when no read follows, on stays on and is not sure", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-01-01T00:00:00Z") });
  signIn();
  const stops = useOrderStopsStore();
  answer = () => json(200, OFF);
  await stops.read(true);
  t.mock.timers.tick(60_000);
  assert.equal(stops.stateOf(), "off", "one missed poll is not old");
  t.mock.timers.tick(60_000);
  assert.equal(stops.stateOf(), "unknown");
  answer = () => json(200, FLEET);
  await stops.read(true);
  assert.equal(stops.sure, true);
  t.mock.timers.tick(120_000);
  assert.equal(stops.stateOf(), "on");
  assert.equal(stops.sure, false);
});

test("a machine under the switch for all machines: its own switch is off, and orders do not go to it", async () => {
  signIn();
  const stops = useOrderStopsStore();
  await stops.read();
  assert.equal(stops.stateOf("n1"), "off");
  assert.equal(stops.hold("n1"), "fleet");
});

test("the answer to a change is checked like a read", async () => {
  signIn();
  const stops = useOrderStopsStore();
  answer = () => json(502, {});
  stops.take({} as never);
  assert.equal(stops.stateOf(), "unknown");
  assert.equal(stops.hold("n1"), null);
});

/** Turn a switch on against a server whose POST answers `post` and whose next read answers `get`. */
async function turnOn(scope: { scope: "fleet" } | { scope: "node"; node_id: string }, post: () => Response, get: () => Response) {
  setActivePinia(createPinia());
  signIn();
  const stops = useOrderStopsStore();
  answer = () => json(200, OFF);
  await stops.read(true);
  globalThis.fetch = (async (_path: string, init?: RequestInit) => (init?.method === "POST" ? post() : get())) as typeof fetch;
  stops.ask(scope, "edge-01");
  const outcome = await stops.turnOn(scope, "edge-01", "why");
  return { stops, outcome: outcome.kind };
}
const lost = (): Response => {
  throw new TypeError("network");
};
const says = (status: number, message: string) => () => json(status, { error: { code: "x", message } });

test("what a switch-on came to is read from the state, not from the answer alone", async () => {
  const fleet = { scope: "fleet" } as const;
  const node = { scope: "node", node_id: "n1" } as const;
  const cases: [typeof fleet | typeof node, () => Response, () => Response, string, string][] = [
    [fleet, () => json(200, { ...FLEET, terminals_closed: 1, sessions_ended: 0 }), lost, "done", "a plain success"],
    [fleet, lost, () => json(200, FLEET), "done", "the answer was lost, the switch is on"],
    [fleet, says(502, "gateway"), () => json(200, FLEET), "done", "a gateway lost the answer"],
    [fleet, says(500, "disk"), () => json(200, FLEET), "unsaved", "on, but not written down"],
    [fleet, says(403, "no"), () => json(200, OFF), "off", "refused"],
    [fleet, lost, lost, "unknown", "nothing is known"],
    [fleet, lost, says(403, "no"), "unknown", "the read is refused"],
    [node, lost, () => json(200, { fleet: null, nodes: [nodeStop("n1")] }), "done", "one machine, lost answer"],
    [node, says(500, "disk"), () => json(200, FLEET), "underFleet", "its own switch did not go on, the one for all is on"],
    [node, says(403, "no"), () => json(200, OFF), "off", "one machine, refused"],
  ];
  for (const [scope, post, get, expected, name] of cases) {
    const { outcome, stops } = await turnOn(scope, post, get);
    assert.equal(outcome, expected, name);
    assert.equal(!!stops.failure, expected !== "done", name);
  }
});

test("a failed switch-on stays until it is dealt with", async () => {
  const { stops } = await turnOn({ scope: "fleet" }, says(403, "no"), () => json(200, OFF));
  stops.asking = null;
  await stops.read(true);
  assert.equal(stops.failure?.kind, "off", "closing the dialog and the next poll do not take it down");
  stops.dismiss();
  assert.equal(stops.failure, null);
  const again = await turnOn({ scope: "fleet" }, lost, lost);
  answer = () => json(200, FLEET);
  globalThis.fetch = (async () => answer()) as typeof fetch;
  await again.stops.read(true);
  assert.equal(again.stops.failure, null, "the switch turned out to be on: that is the answer");
});

/** A server that counts the waiting tasks: every request but the reads is recorded. */
function counting(first: unknown, lifted: () => Response) {
  const bodies: Record<string, unknown>[] = [];
  let reads = 0;
  let now = first;
  globalThis.fetch = (async (_path: string, init?: RequestInit) => {
    if (init?.method === "DELETE") {
      bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return lifted();
    }
    reads += 1;
    return now === null ? json(502, {}) : json(200, now);
  }) as typeof fetch;
  return { bodies, reads: () => reads, next: (value: unknown) => (now = value) };
}
const withTasks = (waiting_tasks: number | null) => ({ fleet: { ...FLEET.fleet, waiting_tasks }, nodes: [] });

test("lifting asks by a fresh number, and sends the choice", async () => {
  signIn();
  const stops = useOrderStopsStore();
  const server = counting(withTasks(2), () => json(200, { ...OFF, tasks_cancelled: 7, tasks_released: 0 }));
  await stops.read(true);
  server.next(withTasks(7));
  assert.deepEqual(await stops.beforeLift({ scope: "fleet" }), { waiting: 7 });
  const answer = await stops.turnOff({ scope: "fleet" }, false);
  assert.deepEqual(server.bodies, [{ scope: "fleet", keep_waiting: false }]);
  assert.equal(answer.tasks_cancelled, 7);
  assert.equal(stops.stateOf(), "off");
  await stops.turnOff({ scope: "node", node_id: "n1" }, true);
  assert.deepEqual(server.bodies[1], { scope: "node", node_id: "n1", keep_waiting: true });
});

test("a number that cannot be read now is not known, and the question stays", async () => {
  signIn();
  const stops = useOrderStopsStore();
  const server = counting(withTasks(0), () => json(200, OFF));
  await stops.read(true);
  server.next(null);
  assert.deepEqual(await stops.beforeLift({ scope: "fleet" }), { waiting: null });
});

test("a server without the field: no question, no second read, and the request of before", async () => {
  signIn();
  const stops = useOrderStopsStore();
  const server = counting(FLEET, () => json(200, OFF));
  await stops.read(true);
  assert.equal(await stops.beforeLift({ scope: "fleet" }), null);
  assert.equal(server.reads(), 1);
  await stops.turnOff({ scope: "fleet" });
  assert.deepEqual(server.bodies, [{ scope: "fleet" }]);
});

test("a failed lift reads the switch again, and what is said follows: still on, off now, or not known", async () => {
  const fleet = { scope: "fleet" } as const;
  const node = { scope: "node", node_id: "n1" } as const;
  const cases: [typeof fleet | typeof node, () => Response, () => Response, string, string][] = [
    [fleet, lost, () => json(200, OFF), "off", "the answer was lost, the switch is off"],
    [fleet, says(500, "disk"), () => json(200, OFF), "off", "an error after the write"],
    [fleet, says(500, "disk"), () => json(200, FLEET), "on", "still on"],
    [fleet, says(409, "held"), () => json(200, FLEET), "on", "refused"],
    [fleet, lost, lost, "unknown", "nothing is known"],
    [fleet, lost, says(403, "no"), "unknown", "the read is refused"],
    [node, lost, () => json(200, FLEET), "off", "its own is off, the one for all is on"],
  ];
  for (const [scope, del, get, expected, name] of cases) {
    setActivePinia(createPinia());
    signIn();
    const stops = useOrderStopsStore();
    answer = () => json(200, { ...FLEET, nodes: [nodeStop("n1")] });
    await stops.read(true);
    globalThis.fetch = (async (_path: string, init?: RequestInit) => (init?.method === "DELETE" ? del() : get())) as typeof fetch;
    await assert.rejects(stops.turnOff(scope, true), name);
    assert.equal(stops.confirmedState(scope.scope === "node" ? scope.node_id : undefined), expected, name);
  }
});

test("a failed lift is not called still on because a poll overtook its read", async () => {
  signIn();
  const stops = useOrderStopsStore();
  await stops.read(true);
  const reads: ((response: Response) => void)[] = [];
  globalThis.fetch = (async (_path: string, init?: RequestInit) => (init?.method === "DELETE" ? lost() : new Promise<Response>((resolve) => reads.push(resolve)))) as typeof fetch;
  const lift = assert.rejects(stops.turnOff({ scope: "fleet" }));
  while (!reads.length) await new Promise((resolve) => setImmediate(resolve));
  const poll = stops.read(true);
  while (reads.length < 2) await new Promise((resolve) => setImmediate(resolve));
  reads[0]!(json(200, FLEET));
  await lift;
  assert.equal(stops.confirmedState(), "unknown");
  reads[1]!(json(200, OFF));
  await poll;
  assert.equal(stops.confirmedState(), "off");
});

test("a server rolled back during a stop holds nothing: it has no switch, and it sends", async () => {
  signIn();
  const stops = useOrderStopsStore();
  await stops.read(true);
  stops.ask({ scope: "fleet" });
  assert.equal(stops.hold("n1"), "fleet");
  signIn({ order_step_up: undefined });
  await nextTick();
  assert.equal(stops.hold("n1"), null);
  assert.equal(stops.fleet, null);
  assert.equal(stops.asking, null);
  assert.equal(stops.failed, false);
});

test("a read on its way when the server was rolled back brings nothing", async () => {
  signIn();
  const stops = useOrderStopsStore();
  let arrive!: (response: Response) => void;
  globalThis.fetch = (() => new Promise<Response>((resolve) => (arrive = resolve))) as typeof fetch;
  const read = stops.read(true);
  signIn({ order_step_up: undefined });
  await nextTick();
  arrive(json(200, FLEET));
  await read;
  assert.equal(stops.hold("n1"), null);
});
