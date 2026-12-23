import assert from "node:assert/strict";
import { test } from "node:test";

import { proofState } from "../../../components/common/proofModel.ts";
import { hasAnswer, latencyLayerState, oldReadGroups, readState, serviceLayerState } from "../mapReadsModel.ts";

const now = 1_000_000;
const proof = (over: Partial<Parameters<typeof proofState>[0]> = {}) => proofState({ hasData: true, pending: false, error: undefined, observedAt: now - 1000, pollMs: 30_000, now, ...over });
const failed = new Error("upstream timed out");

test("an answer whose refresh failed, or that is overdue, is old and never passes for current", () => {
  assert.equal(readState(true, proof()), "ready");
  assert.equal(readState(true, proof({ pending: true })), "ready");
  assert.equal(readState(true, proof({ error: failed })), "stale");
  assert.equal(readState(true, proof({ observedAt: now - 46_000 })), "stale");
  assert.equal(readState(true, proof({ hasData: false, error: failed })), "failed");
  assert.equal(readState(true, proof({ hasData: false, pending: true })), "loading");
  assert.equal(readState(false, proof()), "denied");
});

test("an old answer is still drawn, a missing one is not", () => {
  assert.deepEqual(["ready", "stale", "loading", "failed", "denied", undefined].map((state) => hasAnswer(state)), [true, true, false, false, false, false]);
});

test("a server without the services route is told apart from a failed read, and a 503 after an answer is old", () => {
  const read = (over: Partial<Parameters<typeof proofState>[0]>, status?: number, canRead = true) => serviceLayerState({ canRead, proof: proof(over), error: status === undefined ? undefined : { status } });
  const nothing = { hasData: false };
  assert.equal(read(nothing), "loading");
  assert.equal(read({ ...nothing, error: failed }, 404), "missing");
  assert.equal(read({ ...nothing, error: failed }, 502), "failed");
  assert.equal(read({ ...nothing, error: failed }), "failed");
  assert.equal(read({ ...nothing, error: failed }, 403), "denied");
  assert.equal(read({ error: failed }, 503), "stale");
  assert.equal(read({}, undefined, false), "denied");
});

test("the latency layer reads as loading until the paths matrix has answered, and says when nothing measures", () => {
  const state = (over: Partial<Parameters<typeof proofState>[0]>, hasSource = true, canRead = true) => latencyLayerState({ canRead, proof: proof(over), hasSource });
  assert.equal(state({ hasData: false }, false), "loading");
  assert.equal(state({}), "ready");
  assert.equal(state({ hasData: false, error: failed }, false), "failed");
  assert.equal(state({ error: failed }), "stale");
  assert.equal(state({}, false), "nosource");
  assert.equal(state({ error: failed }, false), "stale", "an old empty answer is no claim about now");
  assert.equal(state({ observedAt: now - 46_000 }, false), "stale");
  assert.equal(state({}, true, false), "denied");
});

test("old reads share a line only when both their age and their reason are the same", () => {
  const read = (name: string, at: number, reason: string) => ({ name, at, reason });
  assert.deepEqual(oldReadGroups([read("services", 60_000, "503"), read("incidents", 61_000, "503")]), [{ names: ["services", "incidents"], at: 60_000, reason: "503" }]);
  assert.deepEqual(oldReadGroups([read("services", 60_000, "503"), read("latency", 60_000, "")]).map(({ names, reason }) => [names, reason]), [[["services"], "503"], [["latency"], ""]]);
  assert.deepEqual(oldReadGroups([read("latency", 90_000, "503"), read("services", 60_000, "503")]).map(({ names, at }) => [names, at]), [[["services"], 60_000], [["latency"], 90_000]]);
  assert.deepEqual(oldReadGroups([]), []);
});
