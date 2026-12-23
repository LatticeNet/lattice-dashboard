import assert from "node:assert/strict";
import { test } from "node:test";

import en from "@/i18n/locales/en/networking";
import zh from "@/i18n/locales/zh-CN/networking";
import { POSTURE_FILTERS, filterByPosture, foldReality, postureCounts, postureTone, realityWithheld, rowPosture } from "@/views/networking/sshGuardBoardModel";
import { GUARD_POSTURES } from "@/views/networking/sshGuardQuery";

const secured = { posture: { state: "secured", reason: "key only" }, knock_gate: true } as never;
const detail = { sshd: { password_authentication: true }, foreign_tables: ["inet lattice_knock"], listeners: [] } as never;

test("a machine goes from a known posture to withheld: nothing it sent before speaks for it, whichever side says so", () => {
  assert.deepEqual(rowPosture(false, secured, undefined, detail), { posture: "secured", gate: true, reason: "key only" });
  for (const status of [secured, { posture: { state: "withheld" } } as never, undefined]) {
    assert.deepEqual(rowPosture(true, status, { gate_present: true }, detail), { posture: "withheld", gate: false });
  }
  // The server may say it by itself.
  assert.deepEqual(rowPosture(false, { posture: { state: "withheld", reason: "x" }, knock_gate: true } as never, undefined, detail), { posture: "withheld", gate: false });
});

test("either the machine's own list or the snapshot's status is enough", () => {
  assert.equal(realityWithheld({ agent_withheld: ["guard_reality"] }, undefined), true);
  assert.equal(realityWithheld({}, { snapshot_status: "withheld" }), true);
  assert.equal(realityWithheld(undefined, { snapshot_status: "fresh" }), false);
  const summaries = new Map([["a", { node_id: "a", snapshot_status: "fresh", collected_at: "2026-01-01T00:00:00Z" }]]) as never;
  assert.deepEqual(foldReality("a", summaries, new Map([["a", detail]]) as never, true), { status: "withheld" });
});

test("it is in no other count, has a filter of its own and no colour", () => {
  const counts = postureCounts(["secured", "withheld", "withheld"]);
  assert.deepEqual(counts, { secured: 1, password_open: 0, partial: 0, unknown: 0, withheld: 2 });
  assert.equal(postureTone("withheld"), "muted");
  assert.deepEqual(filterByPosture([{ nodeId: "a" }, { nodeId: "b" }], "secured", (id) => (id === "a" ? "secured" : "withheld")).map((s) => s.nodeId), ["a"]);
  assert.ok(POSTURE_FILTERS.includes("withheld") && GUARD_POSTURES.includes("withheld"));
  for (const messages of [en, zh] as unknown as { networking: { sshGuard: { posture: Record<string, string>; coverage: { posture: Record<string, string> } } } }[]) {
    assert.ok(messages.networking.sshGuard.posture.withheld && messages.networking.sshGuard.posture.withheldTitle && messages.networking.sshGuard.coverage.posture.withheld);
  }
});
