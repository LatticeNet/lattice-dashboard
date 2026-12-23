import assert from "node:assert/strict";
import { test } from "node:test";

import type { FleetService, ServiceCoverage } from "../../../lib/api/sovereignTypes.ts";
import { countCategories, serviceTotals, servicesByMachine, servicesOf } from "../mapServicesModel.ts";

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

test("a signed service that is on no list of its machine is not one the machine provides", () => {
  const gone = service("edge", "old app", "app", { health: "stopped", balance: "gone", signable_reason: "not_found" });
  const withheld = service("edge", "kept back", "app", { health: "unknown", balance: "unknown", balance_reason: "withheld", signable_reason: "withheld" });
  const services = [...report.services, gone, withheld];
  assert.equal(servicesByMachine({ ...report, services }).get("edge")!.total, 8);
  assert.equal(serviceTotals({ ...report, services }, new Set(["edge"])).total, 8);
});

test("operating-system parts are neither counted nor called failed", () => {
  const edge = servicesByMachine(report).get("edge")!;
  assert.deepEqual({ total: edge.total, failed: edge.failed }, { total: 8, failed: 2 });
});

test("a machine's list is whole only when every source of it is, in the service list's own words", () => {
  const machines = servicesByMachine({
    services: report.services,
    coverage: [...report.coverage, covered("app", "fresh"), covered("app", "stale", "containers"), covered("store", "partial"), covered("empty", "stale")],
  });
  const gaps = (id: string) => [...machines.get(id)!.coverage.silent, ...machines.get(id)!.coverage.cut].flatMap((machine) => machine.gaps.map((gap) => gap.kind));
  assert.deepEqual(gaps("edge"), []);
  assert.ok(machines.get("edge")!.coverage.complete);
  assert.deepEqual(gaps("old"), ["never"]);
  assert.deepEqual(gaps("quiet"), ["stale"]);
  assert.deepEqual(gaps("app"), ["stale"], "quiet containers are a gap although the units report");
  assert.deepEqual(gaps("store"), ["partial"], "a list cut short is not all there is");
  assert.equal(machines.get("empty")!.total, 0);
  assert.equal(machines.get("empty")!.coverage.complete, false, "an empty old list is not a machine without services");
});

test("categories with something broken come first, then the fullest", () => {
  assert.deepEqual(countCategories([service("a", "x", "dns"), service("a", "y", "dns"), service("a", "z", "web", { health: "failed" })]), [
    { category: "web", count: 1, failed: 1 },
    { category: "dns", count: 2, failed: 0 },
  ]);
});

test("a mark counts its machines together and says how many of them report", () => {
  const machines = servicesByMachine(report);
  assert.deepEqual(servicesOf(["edge", "quiet", "old"], machines), { total: 9, failed: 2, machines: 3, reporting: 1, cut: 0, withheld: 0, complete: false });
  assert.deepEqual(servicesOf(["old"], machines), { total: 0, failed: 0, machines: 1, reporting: 0, cut: 0, withheld: 0, complete: false }, "never reported is not zero services");
  assert.equal(servicesOf(["edge"], machines)!.complete, true);
  assert.equal(servicesOf(["not in the report"], machines), undefined);
  const cut = servicesByMachine({ services: [], coverage: [covered("a", "partial")] });
  assert.deepEqual(servicesOf(["a"], cut), { total: 0, failed: 0, machines: 1, reporting: 1, cut: 1, withheld: 0, complete: false });
});

test("the panel's totals follow the filters", () => {
  const totals = serviceTotals(report, new Set(["quiet", "old"]));
  assert.deepEqual({ total: totals.total, failed: totals.failed, machines: totals.coverage.machines, reporting: totals.coverage.reporting }, { total: 1, failed: 0, machines: 2, reporting: 0 });
});
