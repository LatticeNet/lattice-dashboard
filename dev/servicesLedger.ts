/**
 * What was signed about the services of dev/servicesFixture.ts (design 35,
 * slice S3), kept in memory: signing, retiring and removing work, and the next
 * read shows it. It compares the way the server does and is no test of it.
 *
 * `?signed=` picks what is signed when the page opens:
 *
 *   mix    (default) every balance: ok on every machine, changed (one field and
 *          several, a port that moved, a thousand ports, a failed service),
 *          missing (three, one with a long name), back again (two), not known
 *          (a silent machine, a cut port list, a unit that is not listed now)
 *   none   nothing, and no baseline
 *   all    everything that runs, as it runs, and a baseline on every machine
 *
 * The answers to a signature, `?sign=`:
 *
 *   conflict   what runs changes just before the first signature of a service:
 *              409 with the new values; the second one goes through
 *   partial    of several, every fifth changed, every fifth is a packaged job,
 *              every fifth is no longer listed
 *   refused    every one is refused (409, one status for all)
 *   fail       502
 *
 * The answers to a baseline, `?baseline=`: `conflict` (409 once, with a new
 * port on the machine), `fail` (502), `none` (no machine has one). A machine
 * whose lists are old or cut cannot get one: node_012 and node_034. On node_032
 * the port list of one service is cut, and node_012 has one from before it went
 * silent.
 */
import { differencesOf, snapshotOf } from "@/components/services/serviceBalanceModel";
import { ApiError } from "@/lib/api/client";
import type { FleetService, PendingWorkload, ServiceBaseline, ServiceCoverage, ServiceDeclaration, ServiceSignItem, ServiceSignResult, ServiceSnapshot } from "@/lib/api/index";

import { rowOf, rowsOn, type FixtureMachine } from "./servicesFixture";

const PARAMS = new URLSearchParams(window.location.search);
const SIGNED = PARAMS.get("signed") ?? "mix";
const SIGN = PARAMS.get("sign") ?? "";
const BASELINE = PARAMS.get("baseline") ?? "";
const DAY = 24 * 3_600_000;
/** What auth.me of the harness is called, so "by you" shows. */
let me = "operator";
export function signAs(actor: string): void {
  me = actor;
}

const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

interface Signed {
  declaration: ServiceDeclaration;
  snapshot: ServiceSnapshot;
}
const ledger = new Map<string, Signed>();
const baselines = new Map<string, { signed_by: string; signed_at: string }>();

const hashes = new Map<string, string>();
/** A stand-in for the server's hash: one name per set of values. */
function hashOf(value: unknown): string {
  const text = JSON.stringify(value);
  const known = hashes.get(text) ?? `hash-${hashes.size + 1}`;
  hashes.set(text, known);
  return known;
}

/** Current evidence, which a signature needs. */
const current = (row: FleetService) => row.health !== "unknown";
const observedHash = (row: FleetService) => (current(row) ? hashOf([row.id, snapshotOf(row)]) : undefined);

function put(id: string, snapshot: ServiceSnapshot, over: Partial<ServiceDeclaration> = {}): Signed {
  const prior = ledger.get(id)?.declaration;
  const signed: Signed = {
    snapshot: structuredClone(snapshot),
    declaration: { name: id.slice(id.lastIndexOf("/") + 1), state: "declared", version: (prior?.version ?? 0) + 1, signed_by: me, signed_at: new Date().toISOString(), ...over },
  };
  ledger.set(id, signed);
  return signed;
}

/* --------------------------------- seeds --------------------------------- */

const id = (node: number, rest: string) => `service:node_${String(node).padStart(3, "0")}/${rest}`;

/** Signed values that differ from what the fixture runs. */
const CHANGED: Record<string, Partial<ServiceSnapshot>> = {
  // Stopped since, so the server compares no ports: only the start at boot differs.
  [id(7, "systemd/knockd.service")]: { enabled: "enabled", listen: ["udp/0.0.0.0:7001"] },
  [id(38, "systemd/mail-stack.service")]: { listen: ["tcp/10.0.0.4:25", "tcp/0.0.0.0:110", "tcp/0.0.0.0:143", "tcp/0.0.0.0:465", "tcp/0.0.0.0:587", "tcp/0.0.0.0:993", "tcp/127.0.0.1:10025"] },
  [id(23, "systemd/nginx.service")]: { listen: ["tcp/0.0.0.0:80"] },
  [id(23, "compose/shop/web")]: { image: "ghcr.io/example/shop-web:2026.11.9", listen: ["tcp/127.0.0.1:8080"] },
  [id(37, "systemd/redis-server.service")]: { listen: ["tcp/127.0.0.1:6379", "tcp/10.66.0.4:6379"] },
  [id(44, "systemd/grafana-server.service")]: { listen: ["tcp/127.0.0.1:3000"], exe: "grafana", enabled: "disabled", origin: "local" },
  [id(16, "systemd/proxy-pool.service")]: { listen: ["tcp/127.0.0.1:25300-25999", "tcp/[::]:1080"] },
  [id(17, "systemd/port-farm.service")]: { listen: Array.from({ length: 1000 }, (_, i) => `tcp/0.0.0.0:${30001 + 2 * i + (i % 2) * 4000}`) },
  [id(19, "systemd/xray.service")]: { enabled: "disabled" },
  [id(32, "container/buildkitd-rootless-cache-warmer-for-the-nightly-multi-arch-release-pipeline")]: {
    image: "registry.internal.example.org/platform/build/buildkit-rootless-cache-warmer:v0.17.1-nightly.20261113",
  },
};

const LONG = "actions-runner-organization-example-infrastructure-monorepo-linux-arm64-ephemeral-pool-07@9.service";
/** Signed, and on no list. */
const ABSENT: { id: string; row: Partial<FleetService> & { name: string }; days: number }[] = [
  { id: id(5, "systemd/status-page.service"), row: { name: "status-page.service", unit: "status-page.service", origin: "local", exe: "status-page" }, days: 40 },
  { id: id(26, "compose/shop/cron"), row: { name: "cron", supervisor: "compose", compose_project: "shop", image: "ghcr.io/example/shop-cron:2026.11.9" }, days: 9 },
  { id: id(33, `systemd/${LONG}`), row: { name: LONG, unit: LONG, origin: "local", exe: "runner" }, days: 2 },
  { id: id(24, "systemd/apt-daily.service"), row: { name: "apt-daily.service", unit: "apt-daily.service", origin: "package", exe: "" }, days: 12 },
];
const IDLE = id(24, "systemd/apt-daily.service");

let seeded = false;
function seed(rows: readonly FleetService[]): void {
  if (seeded) return;
  seeded = true;
  if (SIGNED === "none") return;
  const as = (days: number, over: Partial<ServiceDeclaration> = {}) => ({ signed_at: ago(days), ...over });
  for (const row of rows) {
    if (SIGNED === "all") {
      if (!row.system && current(row)) put(row.id, snapshotOf(row), as(20));
    } else if (CHANGED[row.id]) put(row.id, { ...snapshotOf(row), ...CHANGED[row.id] }, as(30, { note: row.name === "proxy-pool.service" ? "Pool for the nightly checks.\nAsk before closing ports." : undefined }));
    else if (row.name === "lattice-agent.service" || row.id === id(1, "systemd/cron.service")) put(row.id, snapshotOf(row), as(60));
    else if (row.workload_id) put(row.id, snapshotOf(row), as(3, { signed_by: "migration", name: "Main database" }));
    else if (row.id === id(20, "systemd/realm.service")) put(row.id, snapshotOf(row), as(8, { state: "retired", note: "Moved to relay-7." }));
    else if (row.id === id(3, "process/0/python3")) put(row.id, snapshotOf(row), as(400, { state: "retired", signed_by: "second-operator" }));
    // Its port list is cut now, so nothing can be said about the ports.
    else if (row.id === id(32, "systemd/log-collector.service")) put(row.id, { ...snapshotOf(row), listen: ["tcp/0.0.0.0:514"] }, as(5));
    // Signed while the agent had cut the port list, so nothing can be said about the ports.
    else if (row.id === id(31, "systemd/worker.service")) put(row.id, { ...snapshotOf(row), listen: null }, as(5));
  }
  if (SIGNED === "mix") for (const { id: key, days } of ABSENT) put(key, { supervisor: "systemd", listen: [] }, as(days));
  if (BASELINE === "none") return;
  const machines = new Set(rows.map((row) => row.node_id));
  for (const node of SIGNED === "all" ? machines : ["node_001", "node_012", "node_016", "node_018", "node_037"]) baselines.set(node, { signed_by: node === "node_016" ? "second-operator" : me, signed_at: ago(20) });
}

/* -------------------------------- reading -------------------------------- */

function weighRow(row: FleetService): FleetService {
  const out: FleetService = { ...row, balance: "undeclared", observed_hash: observedHash(row) };
  const signed = ledger.get(row.id);
  if (!signed) return out;
  out.declaration = { ...signed.declaration };
  if (signed.declaration.state === "retired") {
    out.ownership = "retired";
    out.balance = !current(row) ? "unknown" : row.health === "running" || row.health === "flapping" ? "returned" : "ok";
    return out;
  }
  out.ownership = "declared";
  if (!current(row)) return { ...out, balance: "unknown" };
  const up = row.health === "running";
  const drift = differencesOf(signed.snapshot, snapshotOf(row)).filter(({ field, declared, observed }) => {
    if (field === "listen") return up && !!declared && !!observed;
    return field === "exe" || field === "image" ? !!declared && !!observed : true;
  });
  if (drift.length) return { ...out, balance: "drifted", drift };
  return { ...out, balance: up && (!signed.snapshot.listen || row.truncated) ? "unknown" : "ok" };
}

/** The rows of these machines with their balance, and a row for each signed service that is on no list. */
export function weigh(rows: readonly FleetService[], machines: readonly FixtureMachine[], fresh: (nodeId: string) => boolean): FleetService[] {
  seed(rows);
  const names = new Map(machines.map((machine) => [machine.id, machine.name]));
  const absent = ABSENT.flatMap(({ id: key, row }): FleetService[] => {
    const node = key.slice("service:".length, key.indexOf("/"));
    const signed = ledger.get(key);
    const name = names.get(node);
    if (!signed || !name || signed.declaration.state === "retired") return [];
    const gone = fresh(node) && key !== IDLE;
    const local = key.slice(key.indexOf("/", key.indexOf("/") + 1) + 1);
    return [
      {
        id: key,
        node_id: node,
        node_name: name,
        title: row.name,
        local_name: local,
        kind: "",
        category: "other",
        system: false,
        supervisor: "systemd",
        health: gone ? "stopped" : "unknown",
        ports: [],
        exposure: gone ? "none" : "unknown",
        ownership: "declared",
        balance: gone ? "gone" : "unknown",
        declaration: { ...signed.declaration },
        observed_at: fresh(node) ? new Date(Date.now() - 40_000).toISOString() : undefined,
        expires_at: fresh(node) ? new Date(Date.now() + 3_000_000).toISOString() : undefined,
        links: [],
        ...row,
      },
    ];
  });
  return [...rows.filter((row) => names.has(row.node_id)).map(weighRow), ...absent];
}

const up = (row: FleetService) => row.health === "running" && row.active !== "activating";

function offer(rows: readonly FleetService[]): { hash: string; services: FleetService[] } {
  const services = rows.filter((row) => !row.system && up(row));
  return { hash: hashOf(services.map((row) => [row.id, snapshotOf(row)])), services };
}

export function baselineOf(machine: FixtureMachine, rows: readonly FleetService[], coverage: readonly ServiceCoverage[]): ServiceBaseline {
  const own = coverage.filter((entry) => entry.node_id === machine.id);
  const base = { node_id: machine.id, node_name: machine.name, ...baselines.get(machine.id) };
  if (own.some((entry) => entry.status === "partial")) return { ...base, reason: "list_cut", services: 0 };
  if (own.some((entry) => entry.status !== "fresh")) return { ...base, reason: "no_current_evidence", services: 0 };
  const { hash, services } = offer(rows.filter((row) => row.node_id === machine.id && row.balance !== "gone" && current(row)));
  return { ...base, hash, services: services.length };
}

const RECORDS: PendingWorkload[] = [
  { workload_id: "wl_old_blog", node_id: "node_023", name: "Old blog", service_unit_name: "blog.service", reason: "no_match" },
  { workload_id: "wl_image", node_id: "node_024", name: "Image without a unit", service_unit_name: "", reason: "names_no_service" },
  { workload_id: "wl_quiet", node_id: "node_012", name: "Quiet proxy", service_unit_name: "sing-box.service", reason: "no_current_evidence" },
];
export const pendingRecords = (nodes: ReadonlySet<string>): PendingWorkload[] => (SIGNED === "none" ? [] : RECORDS.filter((record) => nodes.has(record.node_id)));
/** The old records of the workloads tab: three that are pending and the databases that were taken over. */
export const oldRecords = (): { id: string; name: string; node: string; unit: string }[] =>
  SIGNED === "none"
    ? []
    : [
        ...RECORDS.map((record) => ({ id: record.workload_id, name: record.name, node: record.node_id, unit: record.service_unit_name })),
        ...[1, 2].map((n) => ({ id: `wl_pg_${n}`, name: `Main database ${n}`, node: `node_${String(36 + n).padStart(3, "0")}`, unit: "postgresql@16-main.service" })),
      ];

/* -------------------------------- writing -------------------------------- */

const bumped = new Set<string>();
/** What runs changes, once for each service. */
function bump(row: FleetService): boolean {
  if (bumped.has(row.id)) return false;
  bumped.add(row.id);
  if (row.image) row.image = row.image.replace(/:[^:/]*$/, ":2026.12.4");
  row.ports = [...row.ports, "tcp/0.0.0.0:9999"];
  return true;
}

export function declare(items: readonly ServiceSignItem[], note?: string): { results: ServiceSignResult[] } {
  if (SIGN === "fail") throw new ApiError(502, "bad_gateway", "sign services: upstream timed out after 10s", "req-harness-1");
  const several = items.length > 1;
  const results = items.map((item, index): ServiceSignResult => {
    const row = rowOf(item.id);
    const refuse = (status: number, error: string): ServiceSignResult => ({ id: item.id, status, error });
    if (!row) return refuse(404, "not_found");
    if (!current(row)) return refuse(409, "no_current_evidence");
    if (SIGN === "refused") return refuse(409, "packaged_job");
    if (SIGN === "partial" && several && index % 5 === 3) return refuse(409, "packaged_job");
    if (SIGN === "partial" && several && index % 5 === 4) return refuse(404, "not_found");
    if (SIGN === "conflict" || (SIGN === "partial" && several && index % 5 === 1)) bump(row);
    const hash = observedHash(row)!;
    if (hash !== item.observed_hash) return { ...refuse(409, "changed"), observed_hash: hash, observed: snapshotOf(row) };
    const prior = ledger.get(row.id)?.declaration;
    return { id: item.id, status: 200, declaration: put(row.id, snapshotOf(row), { note: note ?? (prior?.state === "declared" ? prior.note : undefined) }).declaration };
  });
  const status = results.every((result) => result.status === results[0]!.status) ? results[0]!.status : 207;
  if (status >= 400) throw new ApiError(status, results[0]!.error!, "no service was declared", undefined, { results, error: { code: results[0]!.error } });
  return { results };
}

function signedOrThrow(key: string): Signed {
  const signed = ledger.get(key);
  if (!signed) throw new ApiError(404, "not_declared", "the service is not declared");
  return signed;
}

export function retire(key: string, note: string): { id: string; declaration: ServiceDeclaration } {
  if (SIGN === "fail") throw new ApiError(502, "bad_gateway", "retire service: upstream timed out after 10s", "req-harness-2");
  const { snapshot } = signedOrThrow(key);
  return { id: key, declaration: put(key, snapshot, { state: "retired", note }).declaration };
}

export function undeclare(key: string): { ok: boolean } {
  if (SIGN === "fail") throw new ApiError(502, "bad_gateway", "remove declaration: upstream timed out after 10s", "req-harness-3");
  signedOrThrow(key);
  ledger.delete(key);
  return { ok: true };
}

export function signBaseline(nodeId: string, hash: string): { node_id: string; services: number; signed: number } {
  if (BASELINE === "fail") throw new ApiError(502, "bad_gateway", "sign baseline: upstream timed out after 10s", "req-harness-4");
  const rows = rowsOn(nodeId).filter(current);
  const first = rows.find((row) => !row.system && up(row));
  if (BASELINE === "conflict" && first) bump(first);
  const now = offer(rows);
  if (now.hash !== hash) throw new ApiError(409, "changed", "the baseline was not signed", undefined, { error: { code: "changed" } });
  for (const row of now.services) put(row.id, snapshotOf(row));
  baselines.set(nodeId, { signed_by: me, signed_at: new Date().toISOString() });
  return { node_id: nodeId, services: now.services.length, signed: now.services.length };
}

export function removeBaseline(nodeId: string): { ok: boolean } {
  if (BASELINE === "fail") throw new ApiError(502, "bad_gateway", "remove baseline: upstream timed out after 10s", "req-harness-5");
  if (!baselines.delete(nodeId)) throw new ApiError(404, "not_found", "the node has no baseline");
  return { ok: true };
}
