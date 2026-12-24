import assert from "node:assert/strict";
import { test } from "node:test";

import type { Node } from "../../../lib/api/types.ts";
import {
  nameParts,
  DEFAULT_HIDDEN_COLUMNS,
  NODE_COLUMNS,
  agentVersions,
  canonicalLayoutQuery,
  compareNodeIdentity,
  metricCellKind,
  metricReadingAge,
  metricSortValue,
  networkReading,
  networkSortValue,
  NODE_SORT_COLUMN,
  nodeGroupByCodec,
  nodeGroupKey,
  nodeGroupOrder,
  nodeGroupSummary,
  nodeListCodec,
  nodeSearchCodec,
  nodeStatusFilterCodec,
  parseHiddenColumns,
  searchScore,
  serializeHiddenColumns,
  shownPercent,
  uniformColumns,
} from "../nodesTableModel.ts";

const node = (id: string, over: Partial<Node> = {}): Node => ({ id, name: id, online: true, status: "online", ...over } as Node);

test("the default columns prioritize substrate hardware, capacity, OS/arch, and live throughput; status is not a column", () => {
  const shown = NODE_COLUMNS.filter((column) => !DEFAULT_HIDDEN_COLUMNS.has(column.id)).map((column) => column.id);
  assert.deepEqual(shown, [
    "name",
    "address",
    "archOs",
    "cpu",
    "memory",
    "swap",
    "disk",
    "upload",
    "download",
    "lastSeen",
  ]);
  assert.ok(!NODE_COLUMNS.some((column) => column.id === "status"));
});

test("hidden columns round-trip; never configured gets the defaults, empty keeps every column", () => {
  assert.deepEqual([...parseHiddenColumns(null)].sort(), [...DEFAULT_HIDDEN_COLUMNS].sort());
  assert.deepEqual([...parseHiddenColumns("")], []);
  const hidden = parseHiddenColumns("cpu,name,nope,tags");
  assert.deepEqual([...hidden].sort(), ["cpu", "tags"]);
  assert.equal(serializeHiddenColumns(hidden), "cpu,tags");
});

test("a column that prints one value on every node leaves for the head", () => {
  const nodes = [
    node("a", { agent_version: "0.3.9", role: "edge", name: "[team-a]-a" }),
    node("b", { agent_version: "0.3.9", role: "edge", name: "[Team-B]-b" }),
  ];
  assert.deepEqual(uniformColumns(nodes, ["agent", "role", "owner", "archOs"]), [
    { id: "agent", value: "0.3.9" },
    { id: "role", value: "edge" },
  ]);
  // One node is not a pattern; an empty value everywhere is not a value.
  assert.deepEqual(uniformColumns(nodes.slice(0, 1), ["agent"]), []);
  assert.deepEqual(uniformColumns([node("x"), node("y")], ["role"]), []);
});

test("agent versions are distinct and newest first", () => {
  const nodes = [{ agent_version: "0.3.8" }, { agent_version: "0.3.10" }, { agent_version: "0.3.9" }, { agent_version: "" }, { agent_version: "0.3.9" }];
  assert.deepEqual(agentVersions(nodes), ["0.3.10", "0.3.9", "0.3.8"]);
});

test("a printed percent is what the sort ranks", () => {
  assert.equal(shownPercent(7.51), 8);
  assert.equal(shownPercent(7.92), 8);
  assert.equal(shownPercent(140), 100);
  assert.equal(shownPercent(undefined), undefined);
});

test("owners group by size with the unowned last; statuses worst first; versions newest first", () => {
  const nodes = [
    node("1", { name: "[team-a]-a" }),
    node("2", { name: "[Team-B]-b" }),
    node("3", { name: "[Team-B]-c", status: "offline", online: false }),
    node("4", { name: "plain" }),
    node("5", { name: "[team-a]-d", agent_version: "0.3.10" }),
    node("6", { name: "[team-a]-e", agent_version: "0.3.9", status: "never_reported", online: false }),
  ];
  assert.equal(nodeGroupKey(nodes[0]!, "owner"), "team-a");
  assert.deepEqual(nodeGroupOrder(nodes, "owner"), ["team-a", "Team-B", ""]);
  assert.deepEqual(nodeGroupOrder(nodes, "status"), ["never_reported", "offline", "online"]);
  assert.deepEqual(nodeGroupOrder(nodes, "agent"), ["0.3.10", "0.3.9", ""]);
  assert.deepEqual(nodeGroupOrder(nodes, "none"), []);
});

test("a group row counts its members and names the ones not reporting, worst first", () => {
  const summary = nodeGroupSummary([
    node("1", { name: "[Team-B]-DOOR-4", status: "offline", online: false }),
    node("2", { name: "[Team-B]-DOOR-1" }),
    node("3", { name: "[Team-B]-gpu", status: "never_reported", online: false }),
    node("4", { name: "[Team-B]-harbor", status: "degraded" }),
    node("5", { name: "[Team-B]-kix", status: "disabled", disabled: true }),
  ]);
  assert.deepEqual(summary, { total: 5, online: 1, degraded: 1, disabled: 1, down: ["gpu", "DOOR-4"] });
});

test("search ranks exact over prefix over substring over subsequence, and mac finds darwin", () => {
  const n = node("node_1", { name: "gate-hkg", public_ip: "203.0.113.9", host_facts: { os: "darwin", hostname: "air" } as Node["host_facts"] });
  assert.equal(searchScore(n, "gate-hkg"), 100);
  assert.equal(searchScore(n, "gat"), 70);
  assert.equal(searchScore(n, "113"), 50);
  assert.equal(searchScore(n, "gthk"), 20);
  assert.equal(searchScore(n, "mac"), 60);
  assert.equal(searchScore(n, "zzz"), 0);
});

test("identity orders by name then id, so two nodes sharing a name never trade places", () => {
  assert.ok(compareNodeIdentity({ id: "b", name: "x" }, { id: "a", name: "x" }) > 0);
  assert.ok(compareNodeIdentity({ id: "a", name: "a" }, { id: "b", name: "b" }) < 0);
});

test("the address keys: owner grouping, an empty search and no list are the bare URL", () => {
  assert.equal(nodeGroupByCodec.parse(undefined), "owner");
  assert.equal(nodeGroupByCodec.parse("tag"), "owner");
  assert.equal(nodeGroupByCodec.parse("status"), "status");
  assert.equal(nodeGroupByCodec.format("owner"), undefined);
  assert.equal(nodeGroupByCodec.format("none"), "none");
  assert.equal(nodeSearchCodec.format("  "), undefined);
  assert.equal(nodeSearchCodec.format("door"), "door");
  assert.deepEqual(nodeListCodec.parse("root, terminal,root,"), ["root", "terminal"]);
  assert.equal(nodeListCodec.format([]), undefined);
  assert.equal(nodeListCodec.format(["root", "no-source"]), "root,no-source");
});

test("the status filter reads one status word and writes all as the bare URL", () => {
  assert.equal(nodeStatusFilterCodec.parse("offline"), "offline");
  assert.equal(nodeStatusFilterCodec.parse("queued"), "all");
  assert.equal(nodeStatusFilterCodec.parse(undefined), "all");
  assert.equal(nodeStatusFilterCodec.format("all"), undefined);
  assert.equal(nodeStatusFilterCodec.format("never_reported"), "never_reported");
});

test("an old ?view=card|list link moves to ?layout=, and ?layout= wins", () => {
  assert.deepEqual(canonicalLayoutQuery({ view: "card", status: "offline" }), {
    layout: "card",
    query: { status: "offline", layout: "card" },
  });
  assert.deepEqual(canonicalLayoutQuery({ view: "card", layout: "list" }), { layout: "list", query: { layout: "list" } });
  assert.equal(canonicalLayoutQuery({ layout: "card" }), null);
  // ?view= that is not a layout is a layer name; it is not Nodes' to move.
  assert.equal(canonicalLayoutQuery({ view: "history" }), null);
});

test("a long name keeps its last part, so siblings stay apart when cut", () => {
  assert.deepEqual(nameParts("Cache-Fiber-NAT"), ["Cache-Fiber", "-NAT"]);
  assert.deepEqual(nameParts("Cache-Fiber-VDS"), ["Cache-Fiber", "-VDS"]);
  assert.deepEqual(nameParts("cron-la"), ["cron-la", ""]);
  assert.deepEqual(nameParts("[Workshop-Data]-gpu-box"), ["[Workshop-Data]-gpu", "-box"]);
  assert.deepEqual(nameParts("averyverylongnamewithoutbreaks"), ["averyverylongnamewithoutbr", "eaks"]);
});

/**
 * Every node carries a metrics object, all zeros for one that never reported,
 * and since the server omits the zero collected_at it arrives with none at
 * all. The sample is checked before contact: a node online before its first
 * beat has no reading either, and printing its zeros claimed one.
 */
test("a metric cell reads the sample before the node's contact", () => {
  const SAMPLE = { cpu_percent: 41, collected_at: "2026-10-17T09:30:00Z" } as Node["metrics"];
  const EMPTY = { cpu_percent: 0 } as Node["metrics"];
  const ZERO = { cpu_percent: 0, collected_at: "0001-01-01T00:00:00Z" } as Node["metrics"];
  assert.equal(metricCellKind({ status: "online", metrics: SAMPLE }, undefined), "blank");
  assert.equal(metricCellKind({ status: "online", metrics: SAMPLE }, 41), "live");
  assert.equal(metricCellKind({ status: "offline", metrics: SAMPLE }, 41), "stale");
  for (const metrics of [EMPTY, ZERO]) {
    assert.equal(metricCellKind({ status: "never_reported", metrics }, 0), "none");
    assert.equal(metricCellKind({ status: "disabled", metrics }, 0), "none");
    assert.equal(metricCellKind({ status: "online", metrics }, 0), "none");
  }
});

test("a node with no reading ranks below every real reading, a real 0% included", () => {
  const SAMPLE = { collected_at: "2026-10-17T09:30:00Z" } as Node["metrics"];
  assert.equal(metricSortValue({ metrics: SAMPLE }, 0), 0);
  assert.equal(metricSortValue({ metrics: SAMPLE }, 41), 41);
  assert.equal(metricSortValue({ metrics: SAMPLE }, undefined), -1);
  assert.equal(metricSortValue({ metrics: {} as Node["metrics"] }, 0), -1);
  assert.equal(metricSortValue({ metrics: { collected_at: "0001-01-01T00:00:00Z" } as Node["metrics"] }, 0), -1);
});

// Design 32 D6 and R5: the list could not show traffic, then showed both
// rates in one cell that sorted by their sum. Upload and Download are two
// columns, each sorting by its own rate, and sort:tx and sort:rx mark them.
test("upload and download are two columns, each sorting by its own rate and owning sort:tx or sort:rx", () => {
  const SAMPLE = { collected_at: "2026-10-17T09:30:00Z", net_rx_speed: 1200, net_tx_speed: 300, net_rx_bytes: 9e9, net_tx_bytes: 4e9 } as Node["metrics"];
  assert.deepEqual(networkReading({ metrics: SAMPLE }), { rx: 1200, tx: 300, rxTotal: 9e9, txTotal: 4e9 });
  assert.equal(networkSortValue({ metrics: SAMPLE }, "rx"), 1200);
  assert.equal(networkSortValue({ metrics: SAMPLE }, "tx"), 300);
  for (const metrics of [{} as Node["metrics"], { collected_at: "0001-01-01T00:00:00Z", net_rx_speed: 0 } as Node["metrics"]]) {
    assert.equal(networkReading({ metrics }), undefined);
    assert.equal(networkSortValue({ metrics }, "rx"), -1);
    assert.equal(networkSortValue({ metrics }, "tx"), -1);
  }
  assert.equal(NODE_SORT_COLUMN.rx, "download");
  assert.equal(NODE_SORT_COLUMN.tx, "upload");
  for (const id of ["upload", "download"]) assert.ok(NODE_COLUMNS.some((column) => column.id === id && column.optional));
  assert.ok(!NODE_COLUMNS.some((column) => column.id === "network"));
});

test("a stored choice that hid the one Network column hides both rate columns", () => {
  assert.deepEqual([...parseHiddenColumns("network,tags")].sort(), ["download", "tags", "upload"]);
  assert.deepEqual([...parseHiddenColumns("download")], ["download"]);
});

test("a stale reading's age comes from its sample, else the last beat", () => {
  const now = Date.parse("2026-10-17T12:30:00Z");
  assert.equal(metricReadingAge({ metrics: { collected_at: "2026-10-17T09:30:00Z" } as Node["metrics"] }, now), 3 * 3_600_000);
  assert.equal(
    metricReadingAge({ metrics: { collected_at: "0001-01-01T00:00:00Z" } as Node["metrics"], last_seen: "2026-10-17T12:00:00Z" }, now),
    30 * 60_000,
  );
  assert.equal(metricReadingAge({ metrics: {} as Node["metrics"] }, now), undefined);
});
