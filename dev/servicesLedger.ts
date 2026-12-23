/**
 * What was signed about the services of dev/servicesFixture.ts (design 35,
 * slice S3), kept in memory: signing, retiring and removing work, and the next
 * read shows it. It compares the way the server does and is no test of it.
 *
 * `?signed=` picks what is signed when the page opens:
 *
 *   mix    (default) every balance: ok on every machine, changed (one field and
 *          several, a port that moved, a thousand ports, a failed service, and
 *          on app-4 a port in one report only, which cannot be accepted yet),
 *          missing (three, one with a long name), back again (two), not known
 *          with every reason that a machine here can have, and withheld (two on
 *          node_031). knockd.service on node_007 does not run: signing it again
 *          keeps its program and port from the last signature
 *   none   nothing, and no baseline
 *   all    everything that runs, as it runs, and a baseline on every machine
 *
 * The answers to a signature, `?sign=`:
 *
 *   conflict   what runs changes just before the first signature of a service:
 *              409 with the new values; the second one goes through
 *   moved      someone else retires the service (or signs it) just before the
 *              first signature: 409, and what is signed takes that back
 *   settling   what differs goes back just before the first signature, and a
 *              port opens in one report only: 409, and nothing is left to accept
 *   partial    of several, every fifth changed, every fifth is a packaged job,
 *              every fifth is no longer listed
 *   refused    every one is refused (409, one status for all)
 *   fail       502
 *
 * The answers to a baseline, `?baseline=`: `conflict` (409 once, with a new
 * port on the machine), `fail` (502), `none` (no machine has one). A machine
 * whose lists are old, cut or withheld cannot get one: node_012, node_034 and
 * node_031. On node_003 a job and a port seen once are open and not covered. On
 * node_032 two services are left out, on node_009 one that does not run, and on
 * node_018, which has a baseline, a system part that is not listed now and has no
 * row. On node_020 it brings back a retired one, and node_012 has one from before
 * it went silent. With `?signed=all` every one of these is a renewal.
 */
import { differencesOf } from "@/components/services/serviceBalanceModel";
import { ApiError } from "@/lib/api/client";
import type { FleetService, PendingWorkload, ServiceBaseline, ServiceCoverage, ServiceDeclaration, ServiceProposal, ServiceReason, ServiceSignItem, ServiceSignResult, ServiceSnapshot } from "@/lib/api/index";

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

type Signed = ServiceDeclaration & { snapshot: ServiceSnapshot; revision: number };
const ledger = new Map<string, Signed>();
/** The revision at which the signature of a service was removed. */
const removed = new Map<string, number>();
const baselines = new Map<string, { signed_by: string; signed_at: string }>();

const hashes = new Map<string, string>();
/** A stand-in for the server's hash: one name per set of values. */
function hashOf(value: unknown): string {
  const text = JSON.stringify(value);
  const known = hashes.get(text) ?? `hash-${hashes.size + 1}`;
  hashes.set(text, known);
  return known;
}

/** Why the list of one source of a node says nothing whole and current; undefined when it does. */
export type SourceReason = (nodeId: string, source: ServiceCoverage["source"]) => "node_silent" | "source_silent" | "list_cut" | "withheld" | undefined;

const up = (row: FleetService) => row.health === "running" && row.active !== "activating";
/** Ports that only the latest report has: on app-1, app-4 and edge-03. */
const SEEN_ONCE = new Set(["tcp/0.0.0.0:18090", "tcp/0.0.0.0:18091", "tcp/0.0.0.0:18092", "udp/0.0.0.0:47123"]);
/** Which ports it has cannot be told yet: here, because it started a moment ago. */
const isStarting = (row: FleetService) => row.name === "gitea-runner.service";
const JOBS = new Set(["certbot-renew.service", "mirror-sync.service"]);
const isJob = (row: FleetService) => JOBS.has(row.name);
const inContainers = (row: FleetService) => row.supervisor === "compose" || row.supervisor === "container";
const observed = ({ supervisor, origin, enabled, exe, image, ports }: FleetService): ServiceSnapshot => ({ supervisor, origin, enabled, exe, image, listen: ports });

/** What the evidence about the service itself lacks. A list that is cut says nothing about the services on it. */
function gapOf(row: FleetService): ServiceReason | undefined {
  // Only app-3 has a source that went quiet by itself.
  if (row.health === "unknown") return inContainers(row) && row.node_name !== "edge-12" ? "source_silent" : "node_silent";
  return row.truncated ? "listen_cut" : undefined;
}
/** Why the service cannot be signed. "starting" is no reason against a comparison. */
const refusalOf = (row: FleetService): ServiceReason | undefined => gapOf(row) ?? (isJob(row) ? "packaged_job" : isStarting(row) ? "starting" : undefined);

/** What a signature would store: values that cannot be seen, because the service does not run, stay as they were signed. */
function propose(row: FleetService): ServiceProposal {
  const next: ServiceProposal = { ...observed(row), listen: row.ports.filter((port) => !SEEN_ONCE.has(port)) };
  const once = row.ports.filter((port) => SEEN_ONCE.has(port));
  if (once.length && up(row)) next.seen_once = once;
  const prior = ledger.get(row.id);
  if (!prior) {
    const revision = removed.get(row.id);
    if (revision) next.replaces = { state: "undeclared", revision };
    return next;
  }
  next.replaces = { state: prior.state, version: prior.version, revision: prior.revision };
  const kept: ServiceProposal["carried_over"] = [];
  for (const field of ["exe", "image"] as const) {
    if (next[field] || !prior.snapshot[field]) continue;
    next[field] = prior.snapshot[field];
    kept.push(field);
  }
  if (!up(row) && JSON.stringify(prior.snapshot.listen) !== JSON.stringify(next.listen)) {
    next.listen = prior.snapshot.listen;
    kept.push("listen");
  }
  if (kept.length) next.carried_over = kept;
  return next;
}
/** A port seen once is shown and not part of the hash. */
const hashOn = (row: FleetService) => hashOf([row.id, { ...propose(row), seen_once: undefined }]);
/** What a row shows of a signature: the revision is only in `replaces`. */
const viewOf = ({ revision: _revision, ...declaration }: Signed): ServiceDeclaration => declaration;

let revisions = 0;
function put(id: string, snapshot: ServiceSnapshot, over: Partial<ServiceDeclaration> = {}): Signed {
  const { supervisor, origin, enabled, exe, image, listen } = structuredClone(snapshot);
  const signed: Signed = {
    name: id.slice(id.lastIndexOf("/") + 1),
    state: "declared",
    version: (ledger.get(id)?.version ?? 0) + 1,
    signed_by: me,
    signed_at: new Date().toISOString(),
    ...over,
    snapshot: { supervisor, origin, enabled, exe, image, listen: listen?.filter((port) => !SEEN_ONCE.has(port)) ?? [] },
    revision: (revisions += 1),
  };
  if (seeded) decided.add(id);
  ledger.set(id, signed);
  return signed;
}

/* --------------------------------- seeds --------------------------------- */

const id = (node: number, rest: string) => `service:node_${String(node).padStart(3, "0")}/${rest}`;

/** Signed values that differ from what the fixture runs. */
const CHANGED: Record<string, Partial<ServiceSnapshot>> = {
  // Stopped since: the server compares neither its ports nor its program, so only the start at boot differs.
  [id(7, "systemd/knockd.service")]: { enabled: "enabled", exe: "knockd", listen: ["udp/0.0.0.0:7001"] },
  [id(38, "systemd/mail-stack.service")]: { listen: ["tcp/10.0.0.4:25", "tcp/0.0.0.0:110", "tcp/0.0.0.0:143", "tcp/0.0.0.0:465", "tcp/0.0.0.0:587", "tcp/0.0.0.0:993", "tcp/127.0.0.1:10025"] },
  [id(23, "systemd/nginx.service")]: { listen: ["tcp/0.0.0.0:80"] },
  [id(23, "compose/shop/web")]: { image: "ghcr.io/example/shop-web:2026.11.9", listen: ["tcp/127.0.0.1:8080"] },
  // Runs under the image's id now, which can be the signed image.
  [id(28, "compose/shop/web")]: { image: "ghcr.io/example/shop-web:2026.12.3" },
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
const ABSENT: { id: string; row: Partial<FleetService> & { name: string }; days: number; signed?: Partial<ServiceSnapshot> }[] = [
  { id: id(5, "systemd/status-page.service"), row: { name: "status-page.service", unit: "status-page.service", origin: "local", exe: "status-page" }, days: 40, signed: { enabled: "enabled", listen: ["tcp/0.0.0.0:8088", "tcp/127.0.0.1:9100"] } },
  { id: id(26, "compose/shop/cron"), row: { name: "cron", supervisor: "compose", compose_project: "shop", image: "ghcr.io/example/shop-cron:2026.11.9" }, days: 9 },
  { id: id(33, `systemd/${LONG}`), row: { name: LONG, unit: LONG, origin: "local", exe: "runner" }, days: 2 },
  { id: id(24, "systemd/apt-daily.service"), row: { name: "apt-daily.service", unit: "apt-daily.service", origin: "package", exe: "" }, days: 12, signed: { enabled: "static" } },
  // Runs only while its user is logged in.
  { id: id(24, "systemd-user/1000/sync.service"), row: { name: "sync.service", unit: "sync.service", supervisor: "systemd-user", local_name: "1000/sync.service", origin: "local", exe: "sync" }, days: 6, signed: { enabled: "enabled" } },
  // On the machine that withholds its services.
  ...["lattice-agent", "worker"].map((name) => ({ id: id(31, `systemd/${name}.service`), row: { name: `${name}.service`, unit: `${name}.service`, origin: "local", exe: name }, days: 25, signed: { enabled: "enabled" } })),
];
const IDLE = id(24, "systemd/apt-daily.service");

let seeded = false;
function seed(rows: readonly FleetService[]): void {
  if (seeded) return;
  if (SIGNED !== "none") seedRows(rows);
  seeded = true;
}
function seedRows(rows: readonly FleetService[]): void {
  const as = (days: number, over: Partial<ServiceDeclaration> = {}) => ({ signed_at: ago(days), ...over });
  for (const row of rows) {
    if (SIGNED === "all") {
      if (!row.system && !refusalOf(row)) put(row.id, observed(row), as(20));
    } else if (CHANGED[row.id]) put(row.id, { ...observed(row), ...CHANGED[row.id] }, as(30, { note: row.name === "proxy-pool.service" ? "Pool for the nightly checks.\nAsk before closing ports." : undefined }));
    else if (row.name === "lattice-agent.service" || row.id === id(1, "systemd/cron.service")) put(row.id, observed(row), as(60));
    else if (row.workload_id?.startsWith("wl_pg_")) put(row.id, observed(row), as(3, { name: "Main database" }));
    else if (row.id === id(20, "systemd/realm.service")) put(row.id, observed(row), as(8, { state: "retired", note: "Moved to relay-7." }));
    else if (row.id === id(3, "process/0/python3")) put(row.id, observed(row), as(400, { state: "retired", signed_by: "second-operator" }));
    else if (row.name === "forgejo.service") put(row.id, observed(row), as(11));
    // Its port list is cut now, so nothing can be said about the ports.
    else if (row.id === id(32, "systemd/log-collector.service")) put(row.id, { ...observed(row), listen: ["tcp/0.0.0.0:514"] }, as(5));
    // Its container source is quiet, and the other one here runs on a machine whose list is cut.
    else if (row.id === id(25, "compose/shop/web") || row.id === id(34, "container/minio") || row.id === id(34, "systemd/docker.service")) put(row.id, observed(row), as(15));
  }
  if (SIGNED === "mix") for (const { id: key, row, days, signed } of ABSENT) put(key, { supervisor: row.supervisor ?? "systemd", origin: row.origin, exe: row.exe, image: row.image, listen: [], ...signed }, as(days));
  if (BASELINE === "none") return;
  const machines = new Set(rows.map((row) => row.node_id));
  for (const node of SIGNED === "all" ? machines : ["node_001", "node_012", "node_016", "node_018", "node_037"]) baselines.set(node, { signed_by: node === "node_016" ? "second-operator" : me, signed_at: ago(20) });
}

/* -------------------------------- reading -------------------------------- */

function weighRow(row: FleetService, reasonOf: SourceReason): FleetService {
  const out: FleetService = { ...row, balance: "undeclared" };
  const refusal = refusalOf(row);
  if (refusal) Object.assign(out, { signable: false, signable_reason: refusal });
  else Object.assign(out, { signable: true, proposed: propose(row), observed_hash: hashOn(row) });
  const signed = ledger.get(row.id);
  if (!signed) return out;
  out.declaration = viewOf(signed);
  out.ownership = signed.state === "retired" ? "retired" : "declared";
  const doubt = (reasonOf(row.node_id, inContainers(row) ? "containers" : "units") === "list_cut" ? "list_cut" : undefined) ?? gapOf(row);
  if (doubt) return { ...out, balance: "unknown", balance_reason: doubt };
  if (signed.state === "retired") return { ...out, balance: row.health === "running" || row.health === "flapping" ? "returned" : "ok" };
  const now = observed(row);
  const byId = !!now.image && !!signed.snapshot.image && now.image !== signed.snapshot.image && now.image.startsWith("sha256:") !== signed.snapshot.image.startsWith("sha256:");
  const drift = differencesOf(signed.snapshot, now).filter(({ field, declared, observed: runs }) => {
    if (field === "listen") return up(row);
    if (field === "image" && byId) return false;
    return field === "exe" || field === "image" ? !!declared && !!runs : true;
  });
  if (drift.length) return { ...out, balance: "drifted", drift };
  return byId ? { ...out, balance: "unknown", balance_reason: "image_by_id" } : { ...out, balance: "ok" };
}

/** The rows of these machines with their balance, and a row for each signed service that is on no list. */
export function weigh(rows: readonly FleetService[], machines: readonly FixtureMachine[], reasonOf: SourceReason): FleetService[] {
  seed(rows);
  const names = new Map(machines.map((machine) => [machine.id, machine.name]));
  const present = new Set(rows.map((row) => row.id));
  const absent = ABSENT.flatMap(({ id: key, row }): FleetService[] => {
    const node = key.slice("service:".length, key.indexOf("/"));
    const signed = ledger.get(key);
    const name = names.get(node);
    if (!signed || !name || signed.state === "retired" || present.has(key)) return [];
    const reason = reasonOf(node, row.supervisor === "compose" ? "containers" : "units") ?? (key === IDLE ? "not_listed_now" : row.supervisor === "systemd-user" ? "session_ended" : undefined);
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
        health: reason ? "unknown" : "stopped",
        ports: [],
        exposure: reason ? "unknown" : "none",
        ownership: "declared",
        balance: reason ? "unknown" : "gone",
        balance_reason: reason,
        signable: false,
        signable_reason: reason === "withheld" ? "withheld" : "not_found",
        declaration: viewOf(signed),
        observed_at: reason ? undefined : new Date(Date.now() - 40_000).toISOString(),
        expires_at: reason ? undefined : new Date(Date.now() + 3_000_000).toISOString(),
        links: [],
        ...row,
      },
    ];
  });
  return [...rows.filter((row) => names.has(row.node_id)).map((row) => weighRow(row, reasonOf)), ...absent];
}

/** A part of the system that the baseline of its machine knows and the current list does not have. */
const UNLISTED = { node: "node_018", id: id(18, "systemd/fwupd.service") };

/** Everything a baseline of these rows would sign, and what it leaves out. */
function offer(nodeId: string, rows: readonly FleetService[]): { hash: string; services: FleetService[]; left_out: NonNullable<ServiceBaseline["left_out"]> } {
  const left_out = rows.flatMap((row) => {
    const refusal = refusalOf(row);
    const rests = !refusal && !up(row) && (!row.system || row.enabled === "enabled") && !ledger.has(row.id);
    const reason = refusal === "packaged_job" ? undefined : (refusal ?? (rests ? "not_running" : undefined));
    return reason ? [{ id: row.id, reason }] : [];
  });
  if (nodeId === UNLISTED.node && baselines.has(nodeId)) left_out.push({ id: UNLISTED.id, reason: "not_listed_now" });
  const services = rows.filter((row) => !refusalOf(row) && !row.system && up(row));
  return { hash: hashOf([services.map(hashOn), left_out]), services, left_out };
}

export function baselineOf(machine: FixtureMachine, rows: readonly FleetService[], reasonOf: SourceReason): ServiceBaseline {
  const base = { node_id: machine.id, node_name: machine.name, ...baselines.get(machine.id) };
  const own = rows.filter((row) => row.node_id === machine.id && row.signable_reason !== "not_found");
  const reason = reasonOf(machine.id, "units") ?? (own.some(inContainers) ? reasonOf(machine.id, "containers") : undefined);
  if (reason) return { ...base, reason, services: 0 };
  const { hash, services, left_out } = offer(machine.id, own);
  const reactivates = services.filter((row) => row.ownership === "retired").map((row) => row.id);
  return { ...base, hash, services: services.length, ...(reactivates.length && { reactivates }), ...(left_out.length && { left_out }) };
}

const RECORDS: PendingWorkload[] = [
  { record_id: "wl_new_front", node_id: "node_006", name: "Front page", service_id: id(6, "systemd/nginx.service"), reason: "needs_signature" },
  { record_id: "wl_wiki", node_id: "node_026", name: "Shop", service_id: id(26, "compose/shop/web"), reason: "needs_signature" },
  { record_id: "wl_start", node_id: "node_033", name: "Runner", service_id: id(33, "systemd/gitea-runner.service"), reason: "needs_signature" },
  { record_id: "wl_knock", node_id: "node_009", name: "Port knocking", service_id: id(9, "systemd/knockd.service"), reason: "not_running" },
  { record_id: "wl_old_blog", node_id: "node_023", name: "Old blog", reason: "no_match" },
];
/** `?records=many`: one for every service that can be signed. With `&services=many` that is more than one request takes. */
const manyRecords = (nodes: ReadonlySet<string>): PendingWorkload[] =>
  [...nodes].flatMap((node) => rowsOn(node).filter((row) => !row.system && !refusalOf(row) && !ledger.has(row.id)).map((row): PendingWorkload => ({ record_id: `wl_${row.id}`, node_id: node, name: row.title, service_id: row.id, reason: "needs_signature" })));
/** An operator decided on its service (signed, retired, removed) or dismissed the record, by either id. Such a record never comes back. */
const decided = new Set<string>();
export const pendingRecords = (nodes: ReadonlySet<string>): PendingWorkload[] =>
  SIGNED === "all" || PARAMS.get("records") === "none" ? [] : [...RECORDS, ...(PARAMS.get("records") === "many" ? manyRecords(nodes) : [])].filter((record) => nodes.has(record.node_id) && !decided.has(record.service_id ?? "") && !decided.has(record.record_id));
/** The old records of the workloads tab: the ones that wait and the databases that are signed. */
export const oldRecords = (): { id: string; name: string; node: string; unit: string }[] => [
  ...RECORDS.map((record) => ({ id: record.record_id, name: record.name, node: record.node_id, unit: record.service_id?.slice(record.service_id.lastIndexOf("/") + 1) ?? "blog.service" })),
  ...(SIGNED === "none" ? [] : [1, 2]).map((n) => ({ id: `wl_pg_${n}`, name: `Main database ${n}`, node: `node_${String(36 + n).padStart(3, "0")}`, unit: "postgresql@16-main.service" })),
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
    const refusal = refusalOf(row);
    if (refusal) return refuse(409, refusal);
    if (SIGN === "refused") return refuse(409, "packaged_job");
    if (SIGN === "partial" && several && index % 5 === 3) return refuse(409, "packaged_job");
    if (SIGN === "partial" && several && index % 5 === 4) return refuse(404, "not_found");
    if (SIGN === "conflict" || (SIGN === "partial" && several && index % 5 === 1)) bump(row);
    if (SIGN === "settling" && !bumped.has(row.id)) {
      bumped.add(row.id);
      const { listen, ...values } = ledger.get(row.id)?.snapshot ?? observed(row);
      Object.assign(row, values, { ports: [...(listen ?? []), "tcp/0.0.0.0:18092"] });
    }
    if (SIGN === "moved" && !bumped.has(row.id)) {
      bumped.add(row.id);
      const theirs = ledger.get(row.id);
      put(row.id, theirs?.snapshot ?? observed(row), { state: theirs ? "retired" : "declared", signed_by: "second-operator" });
    }
    const hash = hashOn(row);
    if (hash !== item.observed_hash) return { ...refuse(409, "changed"), observed_hash: hash, proposed: propose(row) };
    const prior = ledger.get(row.id);
    return { id: item.id, status: 200, declaration: viewOf(put(row.id, propose(row), { note: note ?? (prior?.state === "declared" ? prior.note : undefined) })) };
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
  return { id: key, declaration: viewOf(put(key, snapshot, { state: "retired", note })) };
}

export function undeclare(key: string): { ok: boolean } {
  if (SIGN === "fail") throw new ApiError(502, "bad_gateway", "remove declaration: upstream timed out after 10s", "req-harness-3");
  signedOrThrow(key);
  decided.add(key);
  ledger.delete(key);
  removed.set(key, (revisions += 1));
  return { ok: true };
}

export function dismissRecord(recordId: string): { ok: boolean } {
  if (SIGN === "fail") throw new ApiError(502, "bad_gateway", "dismiss record: upstream timed out after 10s", "req-harness-6");
  const waits = RECORDS.some((record) => record.record_id === recordId && !decided.has(recordId) && !decided.has(record.service_id ?? ""));
  if (PARAMS.get("records") === "taken") decided.add(recordId);
  if (!waits || decided.has(recordId)) throw new ApiError(404, "not_found", "no adopted record waits under this id");
  decided.add(recordId);
  return { ok: true };
}

export function signBaseline(nodeId: string, hash: string): { node_id: string; services: number; signed: number } {
  if (BASELINE === "fail") throw new ApiError(502, "bad_gateway", "sign baseline: upstream timed out after 10s", "req-harness-4");
  const rows = rowsOn(nodeId);
  const first = rows.find((row) => !row.system && !refusalOf(row) && up(row));
  if (BASELINE === "conflict" && first) bump(first);
  const now = offer(nodeId, rows);
  if (now.hash !== hash) throw new ApiError(409, "changed", "the baseline was not signed", undefined, { error: { code: "changed" } });
  for (const row of now.services) put(row.id, propose(row));
  baselines.set(nodeId, { signed_by: me, signed_at: new Date().toISOString() });
  return { node_id: nodeId, services: now.services.length, signed: now.services.length };
}

export function removeBaseline(nodeId: string): { ok: boolean } {
  if (BASELINE === "fail") throw new ApiError(502, "bad_gateway", "remove baseline: upstream timed out after 10s", "req-harness-5");
  if (!baselines.delete(nodeId)) throw new ApiError(404, "not_found", "the node has no baseline");
  return { ok: true };
}
