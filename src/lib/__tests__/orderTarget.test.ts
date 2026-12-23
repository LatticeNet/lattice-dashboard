import assert from "node:assert/strict";
import { test } from "node:test";

import type { OrderStops } from "@/lib/api/orders";
import { blockedTargets, orderBlock, orderTarget, type OrderNeed } from "@/lib/orderTarget";

const stop = (node_id?: string) => ({ node_id, source: "api", reason: "", at: "2026-01-01T00:00:00Z" });
const NONE: OrderStops = { fleet: null, nodes: [] };
const FLEET: OrderStops = { fleet: stop(), nodes: [stop("n1")] };
const ONE: OrderStops = { fleet: null, nodes: [stop("n1")] };
const NEEDS: OrderNeed[] = ["tasks", "terminal", "ip_script"];

test("the causes, the widest first, for every kind of order", () => {
  for (const need of NEEDS) {
    assert.equal(orderBlock(FLEET, { id: "n2" }, need), "fleet");
    assert.equal(orderBlock(ONE, { id: "n1", agent_frozen: true }, need), "node");
    assert.equal(orderBlock(NONE, { id: "n1", agent_frozen: true, agent_withheld: [need] }, need), "frozen");
    assert.equal(orderBlock(NONE, { id: "n1", agent_withheld: [need] }, need), "level");
    assert.equal(orderBlock(NONE, { id: "n1", agent_withheld: ["metrics"] }, need), null);
  }
});

test("a level refuses only what it names", () => {
  assert.equal(orderBlock(NONE, { id: "n1", agent_withheld: ["ip_script"] }, "tasks"), null);
  assert.equal(orderBlock(NONE, { id: "n1", agent_withheld: ["tasks"] }, "ip_script"), null);
});

test("a plan waits for the switches, and is useless for a machine that takes no orders", () => {
  assert.equal(orderBlock(FLEET, { id: "n1" }, "plan"), null);
  assert.equal(orderBlock(ONE, { id: "n1" }, "plan"), null);
  assert.equal(orderBlock(NONE, { id: "n1", agent_frozen: true }, "plan"), "frozen");
  assert.equal(orderBlock(NONE, { id: "n1", agent_withheld: ["tasks"] }, "plan"), "level");
});

test("nothing known is in nobody's way: the server decides", () => {
  assert.equal(orderBlock(undefined, { id: "n1" }), null);
  assert.equal(orderBlock(undefined, undefined), null);
  assert.equal(orderBlock(FLEET, undefined), "fleet");
});

test("a machine the page has not read still answers to its switches", () => {
  assert.deepEqual(orderTarget("n1", []), { id: "n1" });
  assert.deepEqual(blockedTargets(ONE, ["n1", "n2", "n1"], []), [{ id: "n1", block: "node" }]);
});

test("a batch for three machines names the two that cannot take it, each with its own cause", () => {
  const nodes = [{ id: "n1" }, { id: "n2", agent_frozen: true }, { id: "n3", agent_withheld: ["terminal"] }];
  assert.deepEqual(blockedTargets(ONE, ["n1", "n2", "n3"], nodes), [{ id: "n1", block: "node" }, { id: "n2", block: "frozen" }]);
});

test("a setting pushed to a machine waits for no switch: it is refused while one is on, by a server that says so", () => {
  const counted = (stops: OrderStops): OrderStops => ({ fleet: stops.fleet && { ...stops.fleet, waiting_tasks: 0 }, nodes: stops.nodes.map((entry) => ({ ...entry, waiting_tasks: null })) });
  assert.equal(orderBlock(counted(FLEET), { id: "n2" }, "setting"), "fleet");
  assert.equal(orderBlock(counted(FLEET), undefined, "setting"), "fleet");
  assert.equal(orderBlock(counted(ONE), { id: "n1" }, "setting"), "node");
  assert.equal(orderBlock(counted(ONE), { id: "n2" }, "setting"), null);
  // A server from before takes the setting and sends it later.
  assert.equal(orderBlock(FLEET, { id: "n1" }, "setting"), null);
  assert.equal(orderBlock(ONE, { id: "n1" }, "setting"), null);
  // The machine reads its settings when it takes them again.
  assert.equal(orderBlock(NONE, { id: "n1", agent_frozen: true, agent_withheld: ["tasks", "beacon"] }, "setting"), null);
});
