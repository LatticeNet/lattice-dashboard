/**
 * Incidents and leftovers for the services harness (design 35, slice S2),
 * about the machines and services of dev/servicesFixture.ts, so a link from
 * a row lands on a real row and back.
 *
 * `?attention=` picks the incidents:
 *
 *   kinds     (default) every kind once: affects named, more than three,
 *             none and unknown; a certificate at each stage; an acknowledged,
 *             an unrouted and a resolved one; an advice code the console does
 *             not know; a name long enough to break a phone
 *   withheld  the same for a session that may not read what is on the nodes
 *   many      forty services at once
 *   old       a server from before S2: old kinds, none of the new fields,
 *             and /api/cleanup answers 404
 *   none      nothing open
 *
 * `?cleanup=` picks the leftovers: some (default), many, empty, fail (502),
 * fail:later (the first read lands), missing (404).
 *
 * `?fail=incidents` fails every incident read, `?fail=incidents:later` all but
 * the first of each question.
 */
import { ApiError } from "@/lib/api/client";
import type { CleanupItem, CleanupReport, Incident, IncidentAffected, IncidentListQuery, IncidentListResponse } from "@/lib/api/index";
import { eventSeverity } from "@/lib/incidentSeverity";

import { MACHINES, OLD_SERVER } from "./servicesFixture";

const PARAMS = new URLSearchParams(window.location.search);
export const ATTENTION = PARAMS.get("attention") ?? "kinds";
const CLEANUP = PARAMS.get("cleanup") ?? (ATTENTION === "old" ? "missing" : "some");

const NOW = Date.now();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(NOW - ms).toISOString();

const idOf = (machine: string) => MACHINES.find((entry) => entry.name === machine)!.id;
const unit = (machine: string, name: string, supervisor = "systemd") => `service:${idOf(machine)}/${supervisor}/${name}`;
const host = (name: string): IncidentAffected => ({ kind: "hostname", name, id: "" });
const capability = (name: string, id: string): IncidentAffected => ({ kind: "capability", name, id });
const named = (...items: IncidentAffected[]) => ({ status: "named", items });
const UNKNOWN = { status: "unknown", items: [] as IncidentAffected[] };

let seq = 0;
function open(kind: string, machine: string, age: number, over: Partial<Incident>): Incident {
  seq += 1;
  return {
    id: `inc_s2_${seq}`,
    key: `${kind}/${idOf(machine)}/${seq}`,
    kind,
    severity: eventSeverity(kind),
    state: "open",
    node_id: idOf(machine),
    node_name: machine,
    subject: machine,
    title: `${kind} on ${machine}`,
    detail: "",
    since: ago(age),
    opened_at: ago(age - MINUTE),
    first_opened_at: ago(age - MINUTE),
    updated_at: ago(age - MINUTE),
    notified: "open",
    notified_at: ago(age - MINUTE),
    open_notified_at: ago(age - MINUTE),
    affects: UNKNOWN,
    ...over,
  };
}

function service(kind: "service.failed" | "service.crash_loop", machine: string, local: string, age: number, over: Partial<Incident>, supervisor = "systemd"): Incident {
  return open(kind, machine, age, {
    subject: `${local} on ${machine}`,
    subject_kind: "service",
    subject_id: unit(machine, local, supervisor),
    advice: kind === "service.failed" ? "unit_failed" : "crash_loop",
    ...over,
  });
}

function signature(kind: "ledger.drift" | "exposure.unexpected", machine: string, local: string, age: number, over: Partial<Incident>, supervisor = "systemd"): Incident {
  return open(kind, machine, age, { subject: `${local} on ${machine}`, subject_kind: "service", subject_id: unit(machine, local, supervisor), ...over });
}

function certificate(machine: string, name: string, age: number, over: Partial<Incident>): Incident {
  return open("cert.renewal_failing", machine, age, {
    subject: `Certificate ${name} on ${machine}`,
    subject_kind: "certificate",
    subject_id: `cert:${idOf(machine)}/lineage/certbot/${name}`,
    ...over,
  });
}

const RUNNER = "actions-runner-organization-example-infrastructure-monorepo-linux-arm64-ephemeral-pool-07@3.service";

function kinds(): Incident[] {
  return [
    open("control.lost", "edge-05", 52 * MINUTE, {
      subject: "SSH knock gate on edge-05",
      subject_kind: "control",
      subject_id: `control:${idOf("edge-05")}/knock-gate`,
      affects: named(capability("SSH login", "sshd")),
      advice: "gate_missing",
    }),
    certificate("edge-03", "shop.example.org", 27 * DAY, {
      severity: "critical",
      affects: named(host("shop.example.org"), host("www.shop.example.org"), { kind: "service", name: "nginx.service", id: unit("edge-03", "nginx.service") }),
      advice: "renewal_failed",
      days_left: 4,
    }),
    service("service.failed", "relay-5", "xray.service", 3 * HOUR, {
      affects: named(
        host("git.example.org"),
        host("a-rather-long-hostname-for-the-nightly-multi-arch-release-pipeline.build.internal.example.org"),
        host("status.example.org"),
        ...Array.from({ length: 9 }, (_, i) => host(`tenant-${i + 1}.example.org`)),
      ),
      result: "oom-kill",
    }),
    service("service.crash_loop", "batch-1", "worker.service", 9 * DAY, { restarts: 140000, result: "exit-code" }),
    service("service.failed", "app-2", "legacy-importer", 26 * HOUR, { result: "exit status 137", affects: { status: "none", items: [] }, state: "acknowledged", acked_by: "operator", acked_at: ago(25 * HOUR) }, "container"),
    service("service.failed", "host-1", "1000/syncthing.service", 41 * MINUTE, { result: "exit-code" }, "systemd-user"),
    // The same unit of another user: each mark leads to its own incident.
    service("service.failed", "host-1", "1001/syncthing.service", 40 * MINUTE, { result: "exit-code" }, "systemd-user"),
    service("service.failed", "build-1", RUNNER, 14 * MINUTE, {
      result: "",
      owed_open: true,
      notified: "",
      notified_at: undefined,
      open_notified_at: undefined,
      suppressed: "waiting for an enabled rule that routes this event type",
      suppressed_at: ago(13 * MINUTE),
    }),
    open("control.lost", "edge-08", 6 * MINUTE, {
      subject: "Inbound firewall on edge-08",
      subject_kind: "control",
      subject_id: `control:${idOf("edge-08")}/inbound-firewall`,
      affects: named(capability("inbound traffic", "lattice-guard-firewall")),
      advice: "firewall_missing",
    }),
    open("service.down", "edge-01", 16 * MINUTE, {
      title: "sing-box inactive on edge-01",
      subject_kind: "service",
      subject_id: unit("edge-01", "sing-box.service"),
      affects: named(capability("proxy connections", "sing-box")),
    }),
    certificate("edge-06", "old.example.org", 12 * DAY, { advice: "renewal_overdue", days_left: 18 }),
    certificate("edge-09", "mail.example.org", 30 * DAY, { affects: named({ kind: "service", name: "nginx.service", id: unit("edge-09", "nginx.service") }), advice: "renewal_not_scheduled", days_left: 0, severity: "critical", owed_raise: true }),
    certificate("db-1", "db.example.org", 31 * DAY, { advice: "renewal_failed", days_left: -2 }),
    service("service.failed", "db-2", "redis-server.service", 5 * MINUTE, { advice: "disk_full", detail: "redis-server.service on db-2 failed: the disk that holds its data is full." }),
    service("service.failed", "edge-07", "gone.service", 8 * MINUTE, { affects: named(capability("print jobs", "cups")) }),
    signature("ledger.drift", "app-1", "shop/web", 2 * HOUR, { advice: "drifted", result: "listen,image" }, "compose"),
    signature("ledger.drift", "edge-05", "status-page.service", 31 * MINUTE, { advice: "service_gone" }),
    signature("ledger.drift", "relay-6", "realm.service", 50 * MINUTE, { advice: "service_returned" }),
    // relay-4 has a baseline, and nobody signed this service.
    signature("exposure.unexpected", "relay-4", "frps.service", 12 * MINUTE, { advice: "port_unexpected", result: "tcp/0.0.0.0:7000" }),
    service("service.failed", "app-1", "docker.service", 5 * HOUR, { state: "resolved", resolved_at: ago(4 * HOUR), notified: "resolved", notified_at: ago(4 * HOUR), affects: named(capability("containers on this machine", "docker")) }),
  ];
}

/** What hideIncidentSubject on the server leaves for a caller who may not read where an incident comes from. */
function withhold(incident: Incident): Incident {
  const left = { ...incident, affects: UNKNOWN, subject_kind: undefined, subject_id: undefined, advice: undefined, result: undefined, restarts: undefined, days_left: undefined, detail: "" };
  return incident.kind === "service.down" ? left : { ...left, subject: incident.node_name, title: `${incident.kind}: ${incident.node_name}` };
}

function build(): Incident[] {
  switch (ATTENTION) {
    case "none":
      return [];
    case "withheld":
      return kinds().map(withhold);
    case "many":
      return Array.from({ length: 40 }, (_, i) => service(i % 4 === 0 ? "service.crash_loop" : "service.failed", MACHINES[i]!.name, "ssh.service", (i + 1) * 17 * MINUTE, { restarts: i, result: "exit-code" }));
    case "old":
      return [
        open("node.offline", "edge-13", 2 * DAY, { affects: undefined }),
        open("service.down", "edge-01", 16 * MINUTE, { affects: undefined, title: "sing-box inactive on edge-01" }),
        open("agent.stalled", "store-1", 25 * MINUTE, { affects: undefined, state: "acknowledged", acked_by: "operator", acked_at: ago(20 * MINUTE) }),
      ];
    default:
      return kinds();
  }
}

/** Kinds that only a server with signatures opens. */
const SIGNING_KINDS = new Set(["ledger.drift", "exposure.unexpected"]);
let incidents = build().filter((incident) => !OLD_SERVER || !SIGNING_KINDS.has(incident.kind));
const FAIL = PARAMS.get("fail");
/** Reads by question: Home asks twice, for its panel and for its counts. */
const incidentReads = new Map<string, number>();

export function listIncidents(query: IncidentListQuery = {}): IncidentListResponse {
  const question = JSON.stringify(query);
  incidentReads.set(question, (incidentReads.get(question) ?? 0) + 1);
  if (FAIL === "incidents" || (FAIL === "incidents:later" && incidentReads.get(question)! > 1)) throw new ApiError(502, "bad_gateway", "incidents read failed: upstream timed out after 10s");
  const states = query.state?.split(",");
  return {
    incidents: incidents.filter((incident) => (!states || states.includes(incident.state)) && (!query.node_id || incident.node_id === query.node_id)).slice(0, query.limit ?? 500).map((incident) => ({ ...incident })),
    windows: [],
    durable: true,
    now: new Date().toISOString(),
  };
}

export function changeIncident(id: string, change: Partial<Incident>): Incident {
  incidents = incidents.map((incident) => (incident.id === id ? { ...incident, ...change, updated_at: new Date().toISOString() } : incident));
  const changed = incidents.find((incident) => incident.id === id);
  if (!changed) throw new ApiError(404, "not_found", "incident not found");
  return changed;
}

function leftovers(): CleanupItem[] {
  const item = (kind: string, machine: string, id: string, name: string, detail: string, age?: number): CleanupItem => ({
    kind,
    node_id: idOf(machine),
    node_name: machine,
    id,
    name,
    detail,
    since: age === undefined ? undefined : ago(age),
  });
  const rows = [
    item("process", "edge-03", unit("edge-03", "0/python3", "process"), "0/python3", "listens on tcp/0.0.0.0:8000"),
    item("container", "app-2", unit("app-2", "legacy-importer", "container"), "legacy-importer", "registry.example.org/tools/legacy-importer:7, exit status 137", 26 * DAY),
    item("container", "store-1", unit("store-1", "minio-old", "container"), "minio-old", "unknown image, exit status 0", 8 * DAY),
    item("certificate", "edge-06", `cert:${idOf("edge-06")}/lineage/certbot/old-shop.example.org`, "old-shop.example.org", "expired, no use seen", 71 * DAY),
    item(
      "certificate",
      "build-1",
      `cert:${idOf("build-1")}/lineage/acme.sh/wildcard`,
      "*.a-rather-long-hostname-for-the-nightly-multi-arch-release-pipeline.build.internal.example.org",
      "expired, no use seen",
      9 * DAY,
    ),
    item("process", "build-1", unit("build-1", "1000/node", "process"), "1000/node", "listens on tcp/0.0.0.0:3000, tcp/[::]:3000, tcp/0.0.0.0:9229, tcp/10.66.0.12:4000, tcp/10.66.0.12:4001 and 12 more"),
  ];
  if (CLEANUP !== "many") return rows;
  return [...rows, ...MACHINES.flatMap((machine) => [1, 2].map((n) => item("container", machine.name, unit(machine.name, `job-${n}`, "container"), `job-${n}`, `ghcr.io/example/job:${n}, exit status ${n - 1}`, (7 + n) * DAY)))];
}

let cleanupReads = 0;
export function readCleanup(): CleanupReport {
  cleanupReads += 1;
  if (CLEANUP === "missing") throw new ApiError(404, "not_found", "not found");
  if (CLEANUP === "fail" || (CLEANUP === "fail:later" && cleanupReads > 1)) throw new ApiError(502, "bad_gateway", "read clean-up candidates: upstream timed out after 10s");
  return { items: CLEANUP === "empty" ? [] : leftovers() };
}
