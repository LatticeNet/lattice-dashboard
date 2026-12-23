import assert from "node:assert/strict";
import { test } from "node:test";

import { summarizeCoverage } from "@/components/services/serviceRosterModel";
import en from "@/i18n/locales/en/orders";
import zh from "@/i18n/locales/zh-CN/orders";
import type { NodeNetworkView, ServiceCoverage, ServiceReport } from "@/lib/api/types";
import { ORDER_ITEMS, REPORT_ITEMS, acceptanceList, isKnownItem, levelMark, levelStatus, orderedItems, refusal, unaccepted, withholds } from "@/lib/nodeLevel";
import { sourceSupport } from "@/views/fleet/checkRulesModel";
import { serviceTotals, servicesByMachine, servicesOf } from "@/views/fleet/mapServicesModel";
import { attentionTables, withoutReality } from "@/views/fleet/nodeNetworkModel";
import { metricCellKind } from "@/views/fleet/nodesTableModel";
import { isChosenUnknown, pathMeasure, reasonCode } from "@/views/fleet/pathsModel";
import { foldReality } from "@/views/networking/sshGuardBoardModel";

test("a machine that says nothing about itself has no mark, no refusal and nothing to accept", () => {
  for (const node of [undefined, null, {}, { agent_level: "open", agent_withheld: [] }]) {
    assert.equal(levelMark(node), null);
    assert.equal(refusal(node, "tasks"), null);
    assert.equal(unaccepted(node), null);
    assert.equal(withholds(node, "metrics"), false);
  }
});

test("the mark names the level, and an unknown one that withholds something reads less", () => {
  assert.equal(levelMark({ agent_level: "private" }), "private");
  assert.equal(levelMark({ agent_level: "observe" }), "observe");
  assert.equal(levelMark({ agent_level: "open", agent_withheld: ["logins"] }), "less");
});

test("a frozen machine refuses everything, a level only what it withholds", () => {
  assert.equal(refusal({ agent_frozen: true }, "terminal"), "frozen");
  assert.equal(refusal({ agent_withheld: ["terminal"] }, "terminal"), "level");
  assert.equal(refusal({ agent_withheld: ["terminal"] }, "tasks"), null);
});

test("items read orders first, then reports, then what the console has no words for", () => {
  assert.deepEqual(orderedItems(["zeta", "metrics", "tasks", "services"]), ["tasks", "services", "metrics", "zeta"]);
  assert.equal(isKnownItem("zeta"), false);
});

test("an acceptance names all that was shown as withheld, once", () => {
  assert.deepEqual(acceptanceList({ agent_withheld: ["tasks", "metrics"], agent_withheld_unaccepted: ["metrics"] }), ["metrics", "tasks"]);
});

test("every item, level and reason has words in both languages", () => {
  for (const messages of [en, zh] as unknown as { orders: { level: Record<string, { label: string; sentence: string }>; block: Record<string, string>; withheld: { items: Record<string, string> } } }[]) {
    assert.deepEqual(Object.keys(messages.orders.withheld.items).sort(), [...ORDER_ITEMS, ...REPORT_ITEMS].sort());
    for (const mark of ["private", "observe", "less", "frozen"]) assert.ok(messages.orders.level[mark]?.label && messages.orders.level[mark]?.sentence, mark);
    for (const block of ["fleet", "node", "frozen", "level"]) assert.ok(messages.orders.block[block], block);
  }
});

const row = (node_id: string, status: ServiceCoverage["status"]): ServiceCoverage => ({ node_id, node_name: node_id, source: "units", status, ...(status === "fresh" ? { observed_at: "2026-12-23T10:00:00Z" } : {}) });

test("a machine that withholds its services is neither reporting nor missing", () => {
  const summary = summarizeCoverage([row("a", "fresh"), row("b", "withheld")]);
  assert.equal(summary.machines, 1);
  assert.equal(summary.reporting, 1);
  assert.equal(summary.complete, true);
  assert.deepEqual(summary.silent, []);
  assert.deepEqual(summary.withheld.map((machine) => machine.nodeId), ["b"]);
  assert.equal(summarizeCoverage([row("a", "stale"), row("b", "withheld")]).complete, false, "another machine's gap still counts");
});

test("the map counts it apart as well", () => {
  const report = { services: [], coverage: [row("a", "fresh"), row("b", "withheld")] } as unknown as ServiceReport;
  const byMachine = servicesByMachine(report);
  assert.deepEqual(servicesOf(["a", "b"], byMachine), { total: 0, failed: 0, machines: 1, reporting: 1, cut: 0, withheld: 1, complete: true });
  assert.equal(servicesOf(["b"], byMachine)?.machines, 0);
  assert.equal(serviceTotals(report, new Set(["b"])).coverage.withheld.length, 1);
});

test("a metric cell reads withheld before it reads missing or stale", () => {
  assert.equal(metricCellKind({ agent_withheld: ["metrics"], status: "offline" } as never, undefined), "withheld");
  assert.equal(metricCellKind({ status: "online" } as never, 4), "none");
});

test("a path from a machine that runs no checks is skipped, not a fault and not a pause", () => {
  assert.equal(reasonCode("source_withheld"), "source_withheld");
  assert.equal(pathMeasure({ state: "unknown", reason: "source_withheld" }), "skipped");
  assert.equal(isChosenUnknown("source_withheld"), false);
  assert.deepEqual(sourceSupport({ agent_withheld: ["monitors"], probe_methods: ["icmp", "tcp"] } as never, "icmp", true), { ok: false, reason: "source_withheld" });
});

test("a withheld firewall shows no older reading and no drift", () => {
  const summaries = new Map([["a", { node_id: "a", snapshot_status: "withheld", drift_state: "withheld", collected_at: "2026-12-01T00:00:00Z" }]]);
  const details = new Map([["a", { collected_at: "2026-12-01T00:00:00Z", listeners: [] }]]);
  assert.deepEqual(foldReality("a", summaries as never, details as never), { status: "withheld" });
  const view = { tables: [{ table: "inet lattice_guard", state: "ok", drift_state: "drift" }, { table: "inet other", state: "ok" }] } as unknown as NodeNetworkView;
  assert.equal(attentionTables(view).length, 1);
  assert.equal(attentionTables(withoutReality(view)).length, 0);
  assert.equal("drift_state" in withoutReality(view).tables[1]!, false);
});

test("what online and offline mean depends on the level: a private machine was checked for nothing", () => {
  const node = (agent_level: string, agent_withheld: string[] = []) => ({ agent_level, agent_withheld });
  assert.equal(levelStatus(node("private", ["metrics"]), "online"), "privateOnline");
  assert.equal(levelStatus(node("private"), "offline"), "privateOffline");
  assert.equal(levelStatus(node("private"), "disabled"), null);
  assert.equal(levelStatus(node("open", ["services"]), "online"), "lessOnline");
  assert.equal(levelStatus(node("observe", ["tasks", "terminal"]), "online"), null, "it refuses orders and still reports everything");
  assert.equal(levelStatus({}, "online"), null);
  for (const messages of [en, zh] as unknown as { orders: { level: { status: Record<string, string> } } }[]) {
    for (const key of ["privateOnline", "privateOffline", "lessOnline"]) assert.ok(messages.orders.level.status[key], key);
  }
});
