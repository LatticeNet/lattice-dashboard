import assert from "node:assert/strict";
import { test } from "node:test";

import type { FleetService, ServiceCoverage } from "../../../lib/api/sovereignTypes.ts";
import { countCategories, serviceLayerState, serviceTotals, servicesByMachine, servicesOf } from "../mapServicesModel.ts";

let next = 0;
function service(node: string, title: string, category: string, over: Partial<FleetService> = {}): FleetService {
  next += 1;
  return { id: `service:${node}/${next}`, node_id: node, node_name: node, name: title, title, kind: "", category, system: false, supervisor: "systemd", health: "running", ports: [], exposure: "none", ownership: "observed", observed_at: "2026-12-23T00:00:00Z", links: [], ...over };
}
const covered = (node: string, status: ServiceCoverage["status"], source: ServiceCoverage["source"] = "units"): ServiceCoverage => ({ node_id: node, node_name: node, source, status, services: 0 });

const report = {
  services: [
    service("edge", "Lattice agent", "lattice"),
    service("edge", "OpenSSH server", "access"),
    service("edge", "Node exporter", "monitoring"),
    service("edge", "sing-box", "proxy"),
    service("edge", "AdGuard Home", "dns"),
    service("edge", "Certbot renewal", "web", { health: "failed" }),
    service("edge", "worker", "other", { health: "flapping" }),
    service("edge", "old", "other", { health: "stopped" }),
    service("edge", "journald", "system", { system: true, health: "failed" }),
    service("quiet", "nginx", "web", { health: "unknown" }),
  ],
  coverage: [covered("edge", "fresh"), covered("quiet", "stale"), covered("old", "never"), covered("old", "never", "containers")],
};

test("a card names what is broken, then what the machine provides, and its plumbing last", () => {
  const edge = servicesByMachine(report, 6).get("edge")!;
  assert.deepEqual(edge.main.map((row) => row.title), ["Certbot renewal", "worker", "sing-box", "AdGuard Home", "old", "Lattice agent"]);
  assert.equal(edge.more, 2);
});

test("sing-box, databases and web servers come first, whatever their names, and the agent and SSH last", () => {
  const services = [service("a", "OpenSSH server", "access"), service("a", "AdGuard Home", "dns"), service("a", "Lattice agent", "lattice"), service("a", "nginx", "web"), service("a", "PostgreSQL", "database"), service("a", "sing-box", "proxy"), service("a", "app", "other")];
  const machine = servicesByMachine({ services, coverage: [covered("a", "fresh")] }, 9).get("a")!;
  assert.deepEqual(machine.main.map((row) => row.title), ["sing-box", "PostgreSQL", "nginx", "AdGuard Home", "app", "Lattice agent", "OpenSSH server"]);
});

test("beside a mark stand at most three services, once each: no agent, SSH or exporter even when it failed, and nothing stopped", () => {
  const services = [service("a", "OpenSSH server", "access", { health: "failed" }), service("a", "nginx", "web"), service("a", "nginx", "web"), service("a", "sing-box", "proxy"), service("a", "PostgreSQL", "database"), service("a", "app", "other"), service("a", "Redis", "database", { health: "stopped" })];
  assert.deepEqual(servicesByMachine({ services, coverage: [covered("a", "fresh")] }).get("a")!.label, ["sing-box", "PostgreSQL", "nginx"]);
  assert.deepEqual(servicesByMachine({ services: [service("b", "Node exporter", "monitoring")], coverage: [] }).get("b")!.label, []);
});

test("plumbing that is broken is named before what works", () => {
  const services = [service("a", "sing-box", "proxy"), service("a", "OpenSSH server", "access", { health: "failed" })];
  assert.deepEqual(servicesByMachine({ services, coverage: [covered("a", "fresh")] }).get("a")!.main.map((row) => row.title), ["OpenSSH server", "sing-box"]);
});

test("operating-system parts are neither counted nor called failed", () => {
  const edge = servicesByMachine(report).get("edge")!;
  assert.deepEqual({ total: edge.total, failed: edge.failed }, { total: 8, failed: 2 });
});

test("a machine that never reported is silent, not empty; one that went quiet is stale", () => {
  const machines = servicesByMachine(report);
  assert.equal(machines.get("old")!.state, "silent");
  assert.equal(machines.get("quiet")!.state, "stale");
  assert.equal(machines.get("edge")!.state, "reported");
});

test("quiet containers do not make a reporting machine stale", () => {
  const machines = servicesByMachine({ services: [], coverage: [covered("a", "fresh"), covered("a", "stale", "containers")] });
  assert.equal(machines.get("a")!.state, "reported");
});

test("categories with something broken come first, then the fullest", () => {
  assert.deepEqual(countCategories([service("a", "x", "dns"), service("a", "y", "dns"), service("a", "z", "web", { health: "failed" })]), [
    { category: "web", count: 1, failed: 1 },
    { category: "dns", count: 2, failed: 0 },
  ]);
});

test("a mark counts its machines together, and carries nothing when none reported a service", () => {
  const machines = servicesByMachine(report);
  assert.deepEqual(servicesOf(["edge", "quiet", "old"], machines), { total: 9, failed: 2 });
  assert.equal(servicesOf(["old"], machines), undefined);
  assert.equal(servicesOf(["not in the report"], machines), undefined);
});

test("the panel's totals follow the filters", () => {
  const totals = serviceTotals(report, new Set(["quiet", "old"]));
  assert.deepEqual({ total: totals.total, failed: totals.failed, silent: totals.silent }, { total: 1, failed: 0, silent: 1 });
});

test("a server without the route is told apart from a failed read, and an old answer outlives a failed refresh", () => {
  const read = (over: Partial<Parameters<typeof serviceLayerState>[0]>) => serviceLayerState({ canRead: true, hasData: false, error: undefined, ...over });
  assert.equal(read({}), "loading");
  assert.equal(read({ error: { status: 404 } }), "missing");
  assert.equal(read({ error: { status: 502 } }), "failed");
  assert.equal(read({ error: {} }), "failed");
  assert.equal(read({ error: { status: 403 } }), "denied");
  assert.equal(read({ hasData: true, error: { status: 502 } }), "ready");
  assert.equal(read({ canRead: false, hasData: true }), "denied");
});
