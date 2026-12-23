import assert from "node:assert/strict";
import { test } from "node:test";

import type { FleetService, ServiceCoverage } from "../../../lib/api/sovereignTypes.ts";
import {
  NO_SERVICE_FILTER,
  OTHER_GROUP,
  balanceCounts,
  balanceFilterCodec,
  categoriesOf,
  categoryCodec,
  filterServices,
  groupByCodec,
  hasPortDetail,
  healthCounts,
  healthFilterCodec,
  isFiltering,
  kindGroupKeys,
  listedCount,
  knownSupervisor,
  matchesServiceText,
  narrowServices,
  parseListener,
  reachOfHost,
  realName,
  revealStep,
  serviceGroupSummary,
  serviceListParams,
  serviceState,
  serviceUser,
  sortServices,
  summarizeCoverage,
  summarizePorts,
  systemCodec,
  systemParts,
} from "../serviceRosterModel.ts";

let seq = 0;
function svc(over: Partial<FleetService> = {}): FleetService {
  seq += 1;
  const name = over.name ?? `svc-${seq}.service`;
  return {
    id: `service:${over.node_id ?? "n1"}/systemd/${name}`,
    node_id: "n1",
    node_name: "edge-1",
    name,
    title: name,
    kind: "",
    category: "other",
    system: false,
    supervisor: "systemd",
    health: "running",
    ports: [],
    exposure: "none",
    ownership: "observed",
    balance: "undeclared",
    observed_at: "2026-12-22T08:30:00Z",
    links: [],
    ...over,
  };
}

/* ------------------------------- order ------------------------------- */

test("broken services lead: failed, flapping, unknown, running, stopped, then by name", () => {
  const rows = [
    svc({ title: "b", health: "stopped" }),
    svc({ title: "zeta", health: "running" }),
    svc({ title: "alpha", health: "running" }),
    svc({ title: "u", health: "unknown" }),
    svc({ title: "loop", health: "flapping" }),
    svc({ title: "oneshot", health: "failed" }),
    svc({ title: "another", health: "failed" }),
  ];
  assert.deepEqual(sortServices(rows).map((row) => row.title), ["another", "oneshot", "loop", "u", "alpha", "zeta", "b"]);
});

test("what differs from its signature follows what is broken, and leads everything else", () => {
  const rows = [
    svc({ title: "ok", balance: "ok" }),
    svc({ title: "quiet", health: "unknown", balance: "unknown" }),
    svc({ title: "back", balance: "returned" }),
    svc({ title: "missing", health: "stopped", balance: "gone" }),
    svc({ title: "changed", balance: "drifted" }),
    svc({ title: "changed and stopped", health: "stopped", balance: "drifted" }),
    svc({ title: "loop", health: "flapping" }),
    svc({ title: "failed and changed", health: "failed", balance: "drifted" }),
  ];
  assert.deepEqual(sortServices(rows).map((row) => row.title), ["failed and changed", "loop", "changed", "changed and stopped", "missing", "back", "quiet", "ok"]);
});

test("a service that is gone has no live state: no state counts it and no state filter shows it", () => {
  const gone = svc({ health: "stopped", balance: "gone" });
  const rows = [gone, svc({ health: "stopped" }), svc({ balance: "ok" })];
  assert.equal(healthCounts(rows).stopped, 1);
  assert.deepEqual(balanceCounts(rows), { ok: 1, drifted: 0, gone: 1, returned: 0, undeclared: 1, unknown: 0 });
  assert.equal(filterServices(rows, { health: "stopped", category: "" }).includes(gone), false);
  assert.deepEqual(filterServices(rows, { health: "all", category: "", balance: "gone" }), [gone]);
  assert.deepEqual(filterServices(rows, { health: "stopped", category: "", balance: "undeclared" }), [rows[1]]);
  assert.equal(isFiltering({ health: "all", category: "", balance: "ok" }), true);
  assert.equal(isFiltering({ health: "all", category: "" }), false);
});

test("what a machine withholds is in no state's count and stands last", () => {
  const withheld = svc({ title: "a", health: "unknown", balance: "unknown", balance_reason: "withheld" });
  const quiet = svc({ title: "b", health: "unknown", balance: "unknown", balance_reason: "node_silent" });
  const rows = [withheld, quiet, svc({ title: "c" }), svc({ title: "d", health: "stopped" })];
  assert.equal(healthCounts(rows).unknown, 1);
  assert.deepEqual(filterServices(rows, { health: "unknown", category: "" }), [quiet]);
  assert.deepEqual(filterServices(rows, { health: "all", category: "", balance: "unknown" }), [withheld, quiet]);
  assert.deepEqual(sortServices(rows).map((row) => row.title), ["b", "c", "d", "a"]);
});

test("the page has one number of services: missing ones and signed system parts are in it, the other parts never", () => {
  const declaration = { name: "x", state: "declared" as const, version: 1, signed_by: "me", signed_at: "2026-12-23T08:00:00Z" };
  const rows = [svc(), svc({ balance: "gone", declaration }), svc({ system: true, balance: "ok", declaration }), svc({ system: true })];
  assert.equal(listedCount(rows), 3);
  assert.equal(listedCount(rows.filter((row) => !row.system || row.declaration)), 3, "the same whether the parts were asked for or not");
});

test("names sort the way a person reads them, and the machine then the id settle ties", () => {
  const rows = [
    svc({ title: "worker@10", id: "c" }),
    svc({ title: "worker@2", id: "b" }),
    svc({ title: "Worker@2", id: "a", node_name: "edge-9" }),
    svc({ title: "worker@2", id: "a2", node_name: "edge-1" }),
  ];
  assert.deepEqual(sortServices(rows).map((row) => row.id), ["a2", "b", "a", "c"]);
});

test("a health the console does not know is counted and ranked as unknown, never as running", () => {
  const odd = svc({ title: "odd", health: "degraded" as FleetService["health"] });
  const rows = sortServices([svc({ title: "ok" }), odd]);
  assert.equal(rows[0], odd);
  assert.deepEqual(healthCounts(rows), { failed: 0, flapping: 0, unknown: 1, running: 1, stopped: 0 });
  assert.equal(serviceState(odd).health, "unknown");
  assert.deepEqual(filterServices(rows, { health: "unknown", category: "" }), [odd]);
});

test("sorting leaves the given rows alone", () => {
  const rows = [svc({ title: "b" }), svc({ title: "a" })];
  sortServices(rows);
  assert.deepEqual(rows.map((row) => row.title), ["b", "a"]);
});

/* ------------------------------- names ------------------------------- */

test("the real name shows only when the title does not already say it", () => {
  assert.equal(realName(svc({ title: "Nezha agent", name: "nezha-agent", unit: "nezha-agent.service" })), "nezha-agent.service");
  assert.equal(realName(svc({ title: "shop-web-1", name: "shop-web-1" })), undefined);
  assert.equal(realName(svc({ title: "Worker.Service", name: "worker", unit: "worker.service" })), undefined);
  assert.equal(realName(svc({ title: "Redis", name: "cache", supervisor: "container" })), "cache");
});

test("the user comes from the front of local_name, for user units and loose processes only", () => {
  assert.equal(serviceUser(svc({ supervisor: "systemd-user", local_name: "1000/sync.service" })), "1000");
  assert.equal(serviceUser(svc({ supervisor: "process", local_name: "0/croc" })), "0");
  // A Compose name has a slash too, and a system unit may start with digits.
  assert.equal(serviceUser(svc({ supervisor: "compose", local_name: "shop/web" })), undefined);
  assert.equal(serviceUser(svc({ supervisor: "compose", local_name: "2048/web" })), undefined);
  assert.equal(serviceUser(svc({ supervisor: "systemd", local_name: "bark-server.service" })), undefined);
  assert.equal(serviceUser(svc({ supervisor: "process", local_name: "croc" })), undefined);
  assert.equal(serviceUser(svc({ supervisor: "process" })), undefined);
});

test("a supervisor without words is passed through as sent", () => {
  assert.equal(knownSupervisor("systemd-user"), "systemd-user");
  assert.equal(knownSupervisor("launchd"), undefined);
});

/* ------------------------------- ports ------------------------------- */

test("a listener parses with ranges, brackets and zones, and refuses what is not one", () => {
  assert.deepEqual(parseListener("tcp/127.0.0.1:7001"), { proto: "tcp", host: "127.0.0.1", first: 7001, last: 7001 });
  assert.deepEqual(parseListener("tcp/0.0.0.0:20000-20999"), { proto: "tcp", host: "0.0.0.0", first: 20000, last: 20999 });
  assert.deepEqual(parseListener("tcp/[::]:22"), { proto: "tcp", host: "::", first: 22, last: 22 });
  assert.deepEqual(parseListener("udp/[fe80::1%eth0]:546"), { proto: "udp", host: "fe80::1", first: 546, last: 546 });
  assert.deepEqual(parseListener("udp/*:53"), { proto: "udp", host: "*", first: 53, last: 53 });
  for (const bad of ["7001", "tcp/127.0.0.1", "tcp/1.2.3.4:0", "tcp/1.2.3.4:70000", "tcp/1.2.3.4:90-80", "tcp/1.2.3.4:http", "tcp/1.2.3.4:80-"]) {
    assert.equal(parseListener(bad), undefined, bad);
  }
});

test("reach follows the bound address, as exposureOf does on the server", () => {
  const cases: Record<string, string[]> = {
    any: ["*", "0.0.0.0", "::", "::ffff:0.0.0.0"],
    local: ["127.0.0.1", "127.0.0.53", "::1", "::ffff:127.0.0.1"],
    private: ["10.66.0.4", "172.16.0.1", "172.31.255.1", "192.168.1.9", "169.254.169.254", "100.64.0.1", "100.127.255.254", "224.0.0.251", "fd7a:115c:a1e0::1", "fc00::1", "fe80::1", "febf::1", "ff02::fb", "::ffff:10.0.0.1"],
    public: ["203.0.113.5", "172.32.0.1", "100.128.0.1", "100.63.0.1", "2001:db8::1", "fec0::1", "::2", "not-an-address", ""],
  };
  for (const [reach, hosts] of Object.entries(cases)) {
    for (const host of hosts) assert.equal(reachOfHost(host), reach, `${host || "(empty)"} should be ${reach}`);
  }
});

test("a port list shows three entries, widest reach first, and counts the rest", () => {
  const summary = summarizePorts([
    "tcp/127.0.0.1:9100",
    "tcp/0.0.0.0:443",
    "tcp/[::]:443",
    "tcp/0.0.0.0:80",
    "tcp/10.66.0.4:5432",
    "tcp/127.0.0.1:6060",
  ]);
  assert.deepEqual(summary.shown, [
    { reach: "any", ports: ["80", "443"] },
    { reach: "private", ports: ["5432"] },
  ]);
  assert.equal(summary.more, 2);
  assert.deepEqual(summary.all, [
    { reach: "any", ports: ["80", "443"] },
    { reach: "private", ports: ["5432"] },
    { reach: "local", ports: ["6060", "9100"] },
  ]);
});

test("one port over TCP and UDP is one entry, and UDP alone says so", () => {
  const summary = summarizePorts(["udp/0.0.0.0:53", "tcp/0.0.0.0:53", "udp/0.0.0.0:853", "tcp/203.0.113.5:8443"]);
  assert.deepEqual(summary.all, [
    { reach: "any", ports: ["53/tcp+udp", "853/udp"] },
    { reach: "public", ports: ["8443"] },
  ]);
  assert.equal(summary.more, 0);
});

test("a pool of a thousand ports stays one entry", () => {
  const summary = summarizePorts(["tcp/127.0.0.1:25300-26365", "tcp/[::]:22"]);
  assert.deepEqual(summary.shown, [
    { reach: "any", ports: ["22"] },
    { reach: "local", ports: ["25300-26365"] },
  ]);
  assert.equal(summary.more, 0);
});

test("an entry that does not parse is kept for the full list and never counted as a port", () => {
  const summary = summarizePorts(["tcp/0.0.0.0:80", "unix//run/app.sock"]);
  assert.deepEqual(summary.shown, [{ reach: "any", ports: ["80"] }]);
  assert.deepEqual(summary.unread, ["unix//run/app.sock"]);
  assert.equal(hasPortDetail(svc(), summary), true);
});

test("a row has more to show when ports were hidden, cut, or held in the high UDP list", () => {
  const few = summarizePorts(["tcp/0.0.0.0:80"]);
  assert.equal(hasPortDetail(svc(), few), false);
  assert.equal(hasPortDetail(svc({ truncated: true }), few), true);
  assert.equal(hasPortDetail(svc({ udp_high: ["udp/0.0.0.0:51820"] }), few), true);
  assert.equal(hasPortDetail(svc(), summarizePorts(["tcp/0.0.0.0:1", "tcp/0.0.0.0:2", "tcp/0.0.0.0:3", "tcp/0.0.0.0:4"])), true);
});

/* ------------------------------ filters ------------------------------ */

test("text finds a service by any of its names", () => {
  const row = svc({ name: "nezha-agent", title: "Nezha agent", unit: "nezha-agent.service", exe: "nezha-agent", image: "" });
  for (const text of ["nezha", "AGENT", " agent.service ", ""]) assert.equal(matchesServiceText(row, text), true, text);
  assert.equal(matchesServiceText(row, "bark"), false);
  assert.equal(matchesServiceText(svc({ image: "ghcr.io/latticenet/lattice-server:alpha-7a3" }), "lattice-server"), true);
});

test("':7001' is only a port, '7001' is a port or part of a name, and a range holds its ports", () => {
  const listening = svc({ name: "bark", ports: ["tcp/127.0.0.1:7001"] });
  const named = svc({ name: "relay-7001", ports: [] });
  const pool = svc({ name: "pool", ports: ["tcp/127.0.0.1:25300-26365"], udp_high: ["udp/0.0.0.0:51820"] });
  assert.equal(matchesServiceText(listening, ":7001"), true);
  assert.equal(matchesServiceText(named, ":7001"), false);
  assert.equal(matchesServiceText(named, "7001"), true);
  assert.equal(matchesServiceText(listening, "7001"), true);
  assert.equal(matchesServiceText(listening, ":700"), false);
  assert.equal(matchesServiceText(pool, ":25999"), true);
  assert.equal(matchesServiceText(pool, ":26366"), false);
  assert.equal(matchesServiceText(pool, ":51820"), true);
  assert.equal(matchesServiceText(pool, ":"), false);
});

test("state counts are taken before the state filter, so the other states stay offered", () => {
  const rows = [
    svc({ title: "dns", category: "dns", health: "failed" }),
    svc({ title: "dns2", category: "dns" }),
    svc({ title: "web", category: "web" }),
  ];
  const filter = { health: "failed" as const, category: "dns" };
  assert.deepEqual(healthCounts(narrowServices(rows, filter)), { failed: 1, flapping: 0, unknown: 0, running: 1, stopped: 0 });
  assert.deepEqual(filterServices(rows, filter).map((row) => row.title), ["dns"]);
  assert.equal(isFiltering(filter), true);
  assert.equal(isFiltering(NO_SERVICE_FILTER), false);
});

test("system parts: counted but left out, on their way, not delivered, or in the list", () => {
  const totals = (system: number) => ({ services: 1, running: 1, failed: 0, flapping: 0, stopped: 0, unknown: 0, loose: 0, system });
  const without = { services: [svc()], totals: totals(3) };
  const withParts = { services: [svc(), svc({ system: true })], totals: totals(3) };
  assert.equal(systemParts(undefined, true, true), "none");
  assert.equal(systemParts({ ...without, totals: totals(0) }, false, false), "none");
  assert.equal(systemParts(without, false, true), "hidden");
  assert.equal(systemParts(without, true, true), "reading");
  assert.equal(systemParts(without, true, false), "missing");
  assert.equal(systemParts(withParts, true, false), "here");
  // Turned off again: the last read still has them, the list does not.
  assert.equal(systemParts(withParts, false, false), "hidden");
});

test("categories come with their counts, by name", () => {
  const rows = [svc({ category: "web" }), svc({ category: "dns" }), svc({ category: "web" })];
  assert.deepEqual(categoriesOf(rows), [
    { category: "dns", count: 1 },
    { category: "web", count: 2 },
  ]);
});

/* ------------------------------- state ------------------------------- */

test("running says since when, and a zero or broken time says nothing", () => {
  assert.deepEqual(serviceState(svc({ since: "2026-11-11T08:30:00Z" })), { health: "running", tone: "success", since: "2026-11-11T08:30:00Z", replicas: undefined });
  assert.equal(serviceState(svc({ since: "0001-01-01T00:00:00Z" })).since, undefined);
  assert.equal(serviceState(svc({ since: "n/a" })).since, undefined);
});

test("failed carries its exit code, a result with a plain reading, or the machine's own word", () => {
  assert.deepEqual(serviceState(svc({ health: "failed", result: "exit-code", exit_code: 203 })).reason, { kind: "exitCode", code: 203 });
  assert.deepEqual(serviceState(svc({ health: "failed", result: "oom-kill" })).reason, { kind: "result", result: "oom-kill" });
  assert.deepEqual(serviceState(svc({ health: "failed", result: "exec-condition" })).reason, { kind: "raw", text: "exec-condition" });
  assert.equal(serviceState(svc({ health: "failed", result: "exit-code" })).reason, undefined);
  assert.equal(serviceState(svc({ health: "failed" })).tone, "destructive");
});

test("a crash loop carries its rounded restart count", () => {
  const state = serviceState(svc({ health: "flapping", sub: "auto-restart", result: "exit-code", restarts: 140000 }));
  assert.equal(state.tone, "warning");
  assert.equal(state.restarts, 140000);
  assert.equal(serviceState(svc({ health: "flapping" })).restarts, undefined);
});

test("replicas show when a service has several containers, and a missing one is a warning", () => {
  const short = serviceState(svc({ supervisor: "compose", count: 2, replicas: 3 }));
  assert.deepEqual(short.replicas, { running: 2, total: 3 });
  assert.equal(short.tone, "warning");
  const full = serviceState(svc({ supervisor: "compose", count: 3, replicas: 3 }));
  assert.equal(full.tone, "success");
  assert.equal(serviceState(svc({ supervisor: "container", count: 1 })).replicas, undefined);
  // A loose process counts its processes in `count`; that is not a replica count.
  assert.equal(serviceState(svc({ supervisor: "process", count: 7 })).replicas, undefined);
  assert.deepEqual(serviceState(svc({ health: "failed", count: 0, replicas: 3 })).replicas, { running: 0, total: 3 });
});

test("unknown says when the service was last seen", () => {
  assert.deepEqual(serviceState(svc({ health: "unknown", observed_at: "2026-12-22T05:00:00Z" })), { health: "unknown", tone: "muted", lastSeen: "2026-12-22T05:00:00Z" });
});

/* ------------------------------ coverage ----------------------------- */

function cov(node: string, source: ServiceCoverage["source"], status: ServiceCoverage["status"], observed_at?: string): ServiceCoverage {
  return { node_id: node, node_name: `host-${node}`, source, status, observed_at, services: 0 };
}

test("a fleet where every machine reports is complete, and names its oldest report", () => {
  const summary = summarizeCoverage([
    cov("a", "units", "fresh", "2026-12-22T08:30:00Z"),
    cov("a", "containers", "fresh", "2026-12-22T08:29:20Z"),
    cov("b", "units", "fresh", "2026-12-22T08:29:50Z"),
  ]);
  assert.deepEqual(summary, { machines: 2, reporting: 2, silent: [], cut: [], withheld: [], oldest: "2026-12-22T08:29:20Z", complete: true });
});

test("machines that never reported or went quiet are listed with the reason, worst first", () => {
  const summary = summarizeCoverage([
    cov("ok", "units", "fresh", "2026-12-22T08:30:00Z"),
    cov("quiet", "units", "stale", "2026-12-22T02:00:00Z"),
    cov("old-b", "units", "never"),
    cov("old-a", "units", "never"),
    cov("docker", "units", "fresh", "2026-12-22T08:30:00Z"),
    cov("docker", "containers", "stale", "2026-12-21T08:30:00Z"),
  ]);
  assert.equal(summary.machines, 5);
  // A machine whose containers went quiet is not counted as reporting, though its units are current.
  assert.equal(summary.reporting, 1);
  assert.equal(summary.complete, false);
  assert.deepEqual(summary.silent.map((machine) => [machine.nodeName, machine.gaps]), [
    ["host-old-a", [{ kind: "never" }]],
    ["host-old-b", [{ kind: "never" }]],
    ["host-docker", [{ kind: "stale", source: "containers", observedAt: "2026-12-21T08:30:00Z" }]],
    ["host-quiet", [{ kind: "stale", source: "units", observedAt: "2026-12-22T02:00:00Z" }]],
  ]);
});

test("a list cut short still counts as reporting, and the fleet is not complete", () => {
  const summary = summarizeCoverage([cov("big", "units", "partial", "2026-12-22T08:30:00Z"), cov("ok", "units", "fresh", "2026-12-22T08:30:00Z")]);
  assert.equal(summary.reporting, 2);
  assert.equal(summary.complete, false);
  assert.deepEqual(summary.cut.map((machine) => machine.gaps), [[{ kind: "partial", source: "units" }]]);
  assert.deepEqual(summary.silent, []);
});

test("no machine at all is an empty, complete summary", () => {
  assert.deepEqual(summarizeCoverage([]), { machines: 0, reporting: 0, silent: [], cut: [], withheld: [], oldest: undefined, complete: true });
});

/* ------------------------------ grouping ----------------------------- */

test("by kind: a catalogued kind is one group, a shared unknown name another, one-offs fold together", () => {
  const rows = [
    svc({ id: "1", kind: "nezha-agent", title: "Nezha agent", node_id: "a" }),
    svc({ id: "2", kind: "nezha-agent", title: "Nezha agent", node_id: "b" }),
    svc({ id: "3", title: "Billing-Worker.service", node_id: "a" }),
    svc({ id: "4", title: "billing-worker.service", node_id: "b" }),
    svc({ id: "5", title: "one-off.service", node_id: "a" }),
    svc({ id: "6", title: "twice.service", node_id: "a" }),
    svc({ id: "7", title: "twice.service", node_id: "a" }),
    svc({ id: "8", kind: "forgejo", title: "Forgejo", node_id: "c" }),
  ];
  assert.deepEqual(Object.fromEntries(kindGroupKeys(rows)), {
    1: "kind:nezha-agent",
    2: "kind:nezha-agent",
    3: "name:billing-worker.service",
    4: "name:billing-worker.service",
    5: OTHER_GROUP,
    6: OTHER_GROUP,
    7: OTHER_GROUP,
    8: "kind:forgejo",
  });
});

test("a group row counts its services, its machines and what is broken", () => {
  const rows = [
    svc({ node_id: "a" }),
    svc({ node_id: "a", health: "failed" }),
    svc({ node_id: "b", health: "flapping" }),
    svc({ node_id: "c", health: "unknown" }),
    svc({ node_id: "c", health: "stopped", balance: "gone" }),
  ];
  assert.deepEqual(serviceGroupSummary(rows), { services: 5, machines: 3, failed: 1, flapping: 1, unknown: 1, drifted: 0, gone: 1, returned: 0 });
});

/* ---------------------------- address keys --------------------------- */

test("the list's keys sit under the table's state key", () => {
  assert.deepEqual(serviceListParams("services"), {
    q: "services.q",
    health: "services.health",
    balance: "services.balance",
    category: "services.category",
    system: "services.system",
    group: "services.group",
    row: "services.row",
  });
  assert.equal(serviceListParams("").q, "q");
});

test("address values fall back to the default instead of filtering everything away", () => {
  assert.equal(healthFilterCodec.parse("failed"), "failed");
  assert.equal(healthFilterCodec.parse("broken"), "all");
  assert.equal(healthFilterCodec.parse(["flapping", "failed"]), "flapping");
  assert.equal(healthFilterCodec.format("all"), undefined);
  assert.equal(balanceFilterCodec.parse("drifted"), "drifted");
  assert.equal(balanceFilterCodec.parse("changed"), "all");
  assert.equal(balanceFilterCodec.format("all"), undefined);
  assert.equal(groupByCodec.parse("machine"), "machine");
  assert.equal(groupByCodec.parse("owner"), "none");
  assert.equal(groupByCodec.format("none"), undefined);
  assert.equal(systemCodec.parse("1"), true);
  assert.equal(systemCodec.parse("true"), false);
  assert.equal(systemCodec.format(false), undefined);
  assert.equal(categoryCodec.parse(" dns "), "dns");
  assert.equal(categoryCodec.format(""), undefined);
});

/* ------------------------------- linked ------------------------------ */

test("a row opened by link is brought into view step by step, whatever hides it", () => {
  const shown = svc({ name: "nginx.service" });
  const system = svc({ name: "cron.service", system: true });
  const totals = { services: 1, running: 2, failed: 0, flapping: 0, stopped: 0, unknown: 0, loose: 0, system: 1 };
  const list = { report: { services: [shown], totals }, current: true, showSystem: false, keeps: () => true };
  const withSystem = { ...list, showSystem: true, report: { services: [shown, system], totals } };

  assert.equal(revealStep(shown.id, { ...list, report: undefined }), "wait");
  assert.equal(revealStep(shown.id, list), "mark");
  assert.equal(revealStep(shown.id, { ...list, keeps: (row) => filterServices([row], { ...NO_SERVICE_FILTER, health: "failed" }).length > 0 }), "clearFilters");
  assert.equal(revealStep(shown.id, { ...list, keeps: (row) => matchesServiceText(row, "postgres") }), "clearFilters");

  // A system part is not in the read, only counted: ask for them, wait for the read that has them.
  assert.equal(revealStep(system.id, list), "showSystem");
  assert.equal(revealStep(system.id, { ...list, showSystem: true, current: false }), "wait");
  assert.equal(revealStep(system.id, withSystem), "mark");
  // A signed part is in every read, so nothing has to be turned on for it.
  const signed = svc({ name: "cron.service", system: true, balance: "ok", declaration: { name: "cron", state: "declared", version: 1, signed_by: "me", signed_at: "2026-12-23T08:00:00Z" } });
  assert.equal(revealStep(signed.id, { ...list, report: { services: [shown, signed], totals } }), "mark");
  // Turned off again, its rows are still in the last read.
  assert.equal(revealStep(system.id, { ...withSystem, showSystem: false }), "showSystem");
});

test("a link to a row that is gone ends, and one to a certificate does not go through the system parts", () => {
  const totals = { services: 0, running: 0, failed: 0, flapping: 0, stopped: 0, unknown: 0, loose: 0, system: 3 };
  const list = { report: { services: [], totals }, current: true, showSystem: false, keeps: () => true };
  assert.equal(revealStep("service:n1/systemd/gone.service", { ...list, showSystem: true }), "missing");
  assert.equal(revealStep("service:n1/systemd/gone.service", { ...list, report: { services: [], totals: { ...totals, system: 0 } } }), "missing");
  assert.equal(revealStep("cert:n1/lineage/certbot/shop.example", list), "missing");
});
