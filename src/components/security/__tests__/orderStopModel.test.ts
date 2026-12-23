import assert from "node:assert/strict";
import { test } from "node:test";

import type { OrderStop } from "../../../lib/api/orders.ts";
import { asStops, canLiftHere, endedParts, holdOn, liftFailureKey, liftQuestion, liftedParts, liftedTitle, stopOrigin, stopReason } from "../orderStopModel.ts";

const stop = (over: Partial<OrderStop> = {}): OrderStop => ({ source: "api", reason: "copying a disk", at: "2026-01-01T00:00:00Z", ...over });

test("the switch for all machines holds each of them; a machine's own holds only it", () => {
  assert.equal(holdOn(undefined, "n1"), null);
  assert.equal(holdOn({ fleet: null, nodes: [] }, "n1"), null);
  assert.equal(holdOn({ fleet: null, nodes: [stop({ node_id: "n1" })] }, "n1"), "node");
  assert.equal(holdOn({ fleet: null, nodes: [stop({ node_id: "n1" })] }, "n2"), null);
  assert.equal(holdOn({ fleet: null, nodes: [stop({ node_id: "n1" })] }), null);
  assert.equal(holdOn({ fleet: stop(), nodes: [stop({ node_id: "n1" })] }, "n1"), "fleet");
});

test("only the switch in a file cannot be lifted here", () => {
  assert.equal(canLiftHere(stop({ source: "file" })), false);
  assert.equal(canLiftHere(stop({ source: "start_option" })), true);
  assert.equal(canLiftHere(stop()), true);
  assert.equal(stopOrigin(stop({ source: "something new" })), "person");
});

test("the server's stand-ins for a missing reason are not shown as one", () => {
  assert.equal(stopReason(stop()), "copying a disk");
  for (const reason of ["no reason given", "the cut-off file is present", "the server was started with task execution disabled", " "]) assert.equal(stopReason(stop({ reason })), "");
});

test("what ended is named only where something did", () => {
  assert.deepEqual(endedParts({ terminals_closed: 2, sessions_ended: 0 }), [{ key: "terminals", n: 2 }]);
  assert.deepEqual(endedParts({}), []);
});

const view = (fleet: unknown, nodes: unknown[] = []) => asStops({ fleet, nodes })!;

test("how many tasks wait is kept as a number, as not known, or as not said by a server that has no such field", () => {
  assert.equal(view(stop({ waiting_tasks: 5 })).fleet!.waiting_tasks, 5);
  assert.equal(view(stop({ waiting_tasks: null })).fleet!.waiting_tasks, null);
  assert.equal("waiting_tasks" in view(stop()).fleet!, false);
  for (const odd of ["5", -1, 2.5, {}]) assert.equal(view({ ...stop(), waiting_tasks: odd }).fleet!.waiting_tasks, null, JSON.stringify(odd));
  assert.equal(view(null, [stop({ node_id: "n1", waiting_tasks: 2 })]).nodes[0]!.waiting_tasks, 2);
});

test("the question before lifting: none without the field and none for no task, else the number or that it is not known", () => {
  assert.equal(liftQuestion(undefined, true), null);
  assert.equal(liftQuestion(stop(), true), null);
  assert.equal(liftQuestion(stop(), false), null);
  assert.equal(liftQuestion(stop({ waiting_tasks: 0 }), true), null);
  assert.deepEqual(liftQuestion(stop({ waiting_tasks: 5 }), true), { waiting: 5 });
  assert.deepEqual(liftQuestion(stop({ waiting_tasks: null }), true), { waiting: null });
  for (const waiting_tasks of [0, 5]) assert.deepEqual(liftQuestion(stop({ waiting_tasks }), false), { waiting: null }, "a number from an old read is not known");
});

test("the result says how many were cancelled or run, what is not known, and whose tasks still wait", () => {
  const fleet = { scope: "fleet" } as const;
  const node = { scope: "node", node_id: "n1" } as const;
  const lifted = (over: object) => ({ fleet: null, nodes: [], ...over });
  assert.deepEqual(liftedParts(lifted({}), fleet, undefined), [], "a server without the counts");
  assert.deepEqual(liftedParts(lifted({ tasks_cancelled: 5, tasks_released: 0 }), fleet, false), [{ key: "cancelled", n: 5 }]);
  assert.deepEqual(liftedParts(lifted({ tasks_cancelled: 0, tasks_released: 3 }), fleet, true), [{ key: "released", n: 3 }]);
  assert.deepEqual(liftedParts(lifted({ tasks_cancelled: null, tasks_released: null }), fleet, false), [{ key: "cancelledUnknown" }]);
  assert.deepEqual(liftedParts(lifted({ tasks_cancelled: null, tasks_released: null }), fleet, true), [{ key: "releasedUnknown" }]);
  assert.deepEqual(liftedParts(lifted({ tasks_cancelled: 0, tasks_released: 0 }), fleet, false), [{ key: "noneLeft" }]);
  assert.deepEqual(liftedParts(lifted({ tasks_cancelled: 0, tasks_released: 0 }), fleet, undefined), [], "nobody was asked, nothing was there");
  const own = [stop({ node_id: "n1", waiting_tasks: 2 }), stop({ node_id: "n2", waiting_tasks: 0 }), stop({ node_id: "n3", waiting_tasks: null })];
  assert.deepEqual(liftedParts(lifted({ nodes: own, tasks_cancelled: 0, tasks_released: 3 }), fleet, true), [{ key: "released", n: 3 }, { key: "stillWaiting", nodes: ["n1", "n3"] }]);
  assert.deepEqual(liftedParts(lifted({ nodes: own, tasks_cancelled: 0, tasks_released: 0 }), fleet, true), [{ key: "stillWaiting", nodes: ["n1", "n3"] }], "all of them wait there: not 'no task was left'");
  assert.deepEqual(liftedParts(lifted({ nodes: own, tasks_cancelled: 5, tasks_released: 0 }), fleet, false), [{ key: "cancelled", n: 5 }]);
  const under = { fleet: stop({ waiting_tasks: 9 }) };
  for (const keep of [true, false, undefined]) assert.deepEqual(liftedParts(lifted({ ...under, tasks_cancelled: 0, tasks_released: 0 }), node, keep), [{ key: "stillStopped" }], `the switch for all machines still holds this one, choice ${keep}`);
  assert.deepEqual(liftedParts(lifted({ ...under, tasks_cancelled: 2, tasks_released: 0 }), node, false), [{ key: "cancelled", n: 2 }, { key: "stillStopped" }]);
  assert.deepEqual(liftedParts(lifted({ ...under, tasks_cancelled: null, tasks_released: null }), node, true), [{ key: "stillStopped" }], "nothing runs under it");
  assert.deepEqual(liftedParts(lifted(under), node, undefined), [{ key: "stillStopped" }], "a server without the counts");
});

test("orders are said to go out again only where they do", () => {
  const node = { scope: "node", node_id: "n1" } as const;
  assert.equal(liftedTitle({ scope: "fleet" }, null), "lifted");
  assert.equal(liftedTitle(node, null), "liftedNode");
  assert.equal(liftedTitle(node, stop()), "liftedNodeOwn");
});

test("the sentence after a failed lift follows the state, not the error", () => {
  assert.equal(liftFailureKey("on", stop(), false), "liftFailed");
  assert.equal(liftFailureKey("on", stop({ source: "file" }), false), "heldByFile");
  assert.equal(liftFailureKey("on", stop(), true), "heldByFile", "the server said a file holds it");
  assert.equal(liftFailureKey("unknown", stop(), true), "liftUnknown");
  assert.equal(liftFailureKey("off", null, true), null);
});
