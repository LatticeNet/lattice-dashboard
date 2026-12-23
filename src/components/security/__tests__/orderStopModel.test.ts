import assert from "node:assert/strict";
import { test } from "node:test";

import type { OrderStop } from "../../../lib/api/orders.ts";
import { canLiftHere, endedParts, holdOn, stopOrigin, stopReason } from "../orderStopModel.ts";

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
