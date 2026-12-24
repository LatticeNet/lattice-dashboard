/**
 * An in-memory stand-in for `@/lib/api`, wired in by vite.harness.config.ts
 * through a resolve alias so the production config and bundle never see it.
 *
 *   LATTICE_HARNESS=status pnpm exec vite --config vite.harness.config.ts
 *   open http://127.0.0.1:5185/dev/status.html        (Overview)
 *   open http://127.0.0.1:5185/dev/status-nodes.html  (Nodes)
 *
 * Everything the real barrel exports is re-exported unchanged; only `api` is
 * replaced, and only the calls Overview and Nodes make are implemented.
 * Anything else throws, loudly, so a new call path is noticed rather than
 * silently fed nothing.
 *
 * The fleet is the production shape (33 nodes, the bracketed group prefixes,
 * five providers) with every status word present at least twice, plus the
 * production facts the ontology exists for: a Mac that used to read offline on
 * one page and degraded on another, a node offline since 2026-08-27, and one
 * that never reported. Each node carries `status`, `status_since` and
 * `status_reason` the way lattice-server sends them, and the legacy `online`
 * and `reachability` fields set to agree with the word.
 *
 * The task fixture below covers every task state the console can print, so the
 * badge colours can be compared side by side, plus the KI-20 shape itself: a
 * fan-out whose target on the offline node has been re-leased three times over
 * six days and carries a `stalled_reason` that ends in a full stop.
 */
import type { AuditEvent, Node, NodeStatus, Principal, TaskCounts, TaskResult, TaskView } from "@/lib/api/index";
import { ApiError } from "@/lib/api/client";
import { buildApprovalsFixture, fakeApprovalsApi } from "./approvalsFixture";

// The Overview's approvals card against a fleet's worth of history: the KPI
// reads counts, the preview reads pending rows, and neither should cost the
// 2.6 MB the whole listing did. `?approvals=none` keeps the old empty fleet.
const approvalsStore =
  new URLSearchParams(window.location.search).get("approvals") === "none" ? [] : buildApprovalsFixture();
const approvalsFake = fakeApprovalsApi(approvalsStore);

export * from "@/lib/api/index";

const NOW = Date.now();
const LATENCY_MS = 60;

function iso(offsetMs: number): string {
  return new Date(NOW + offsetMs).toISOString();
}

function delay<T>(value: T, ms = LATENCY_MS): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms));
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

interface FleetEntry {
  name: string;
  ip: string;
  host: string;
  os: string;
  status: NodeStatus;
  country?: string;
  /** How long ago the state began. */
  sinceMs?: number;
  reason?: string;
  cpu?: number;
}

const FLEET: FleetEntry[] = [
  { name: "[team-a]-DOOR-pro-harbor", ip: "203.0.113.11", host: "door-proxy-us", os: "Debian 12", status: "degraded", country: "US", sinceMs: 35 * 60_000, reason: "Reporting, but sing-box has been restarting since 2026-09-02T11:25:00Z (unit activating/auto-restart, 221904 restarts).", cpu: 41 },
  { name: "[Team-B]-DOOR-1", ip: "198.51.100.21", host: "team-b-door-1", os: "Ubuntu 22.04", status: "online", country: "US", sinceMs: 9 * DAY, cpu: 12 },
  { name: "[Team-B]-DOOR-2", ip: "198.51.100.22", host: "team-b-door-2", os: "Ubuntu 22.04", status: "online", country: "US", sinceMs: 9 * DAY, cpu: 18 },
  { name: "[Team-B]-DOOR-3", ip: "198.51.100.23", host: "team-b-door-3", os: "Ubuntu 22.04", status: "online", country: "US", sinceMs: 3 * DAY, cpu: 7 },
  { name: "[Team-B]-DOOR-4", ip: "198.51.100.24", host: "team-b-door-4", os: "Ubuntu 22.04", status: "offline", country: "US", sinceMs: 6 * DAY + 3 * HOUR, reason: "No report since 2026-08-27T08:51:00Z; the control plane stops trusting a node after 1m30s of silence." },
  { name: "[team-a]-mac-air", ip: "203.0.113.90", host: "mac-air.local", os: "macOS 15.6", status: "degraded", country: "CN", sinceMs: 31 * HOUR, reason: "Reporting, but the guard reality snapshot was collected at 2026-08-31T04:12:00Z and is older than 30h0m0s while the agent keeps reporting.", cpu: 96 },
  { name: "gate-hk-metro-mini", ip: "203.0.113.12", host: "hk-metro", os: "Debian 12", status: "online", country: "HK", sinceMs: 14 * DAY, cpu: 22 },
  { name: "gate-jp-light-mini", ip: "203.0.113.13", host: "jp-pulse", os: "Debian 12", status: "online", country: "JP", sinceMs: 14 * DAY, cpu: 9 },
  { name: "queue-vm2-VDS", ip: "203.0.113.14", host: "vm2", os: "Ubuntu 24.04", status: "online", country: "CN", sinceMs: 2 * DAY, cpu: 31 },
  { name: "queue-vm3-VDS", ip: "203.0.113.15", host: "vm3", os: "Ubuntu 24.04", status: "online", country: "CN", sinceMs: 2 * DAY, cpu: 28 },
  { name: "Cache-DSL-VDS", ip: "203.0.113.16", host: "dsl-vds", os: "Debian 12", status: "online", country: "US", sinceMs: 21 * DAY, cpu: 4 },
  { name: "Cache-Fiber-VDS", ip: "203.0.113.17", host: "fiber-vds", os: "Debian 12", status: "online", country: "US", sinceMs: 21 * DAY, cpu: 6 },
  { name: "STORE-DSL-VDS", ip: "203.0.113.18", host: "store-dsl", os: "Debian 12", status: "online", country: "US", sinceMs: 5 * DAY, cpu: 11 },
  { name: "Cache-Fiber-NAT", ip: "203.0.113.19", host: "fiber-nat", os: "Alpine 3.20", status: "online", country: "US", sinceMs: 5 * DAY, cpu: 3 },
  { name: "[Team-B]-Cache-jp-mobile-NAT", ip: "203.0.113.20", host: "C202605271476532", os: "Alpine 3.20", status: "online", country: "JP", sinceMs: 8 * DAY, cpu: 2 },
  { name: "portal-hr-iplc", ip: "203.0.113.21", host: "hr-iplc", os: "Debian 12", status: "online", country: "HR", sinceMs: 30 * DAY, cpu: 15 },
  { name: "DOOR-lb-two", ip: "203.0.113.22", host: "lb-two", os: "Debian 12", status: "online", country: "US", sinceMs: 30 * DAY, cpu: 8 },
  { name: "[Workshop-Data]-tmp", ip: "203.0.113.23", host: "oj-tmp", os: "Ubuntu 22.04", status: "offline", country: "SG", sinceMs: 19 * DAY, reason: "No report since 2026-08-14T02:03:00Z; the control plane stops trusting a node after 1m30s of silence." },
  // The production fleet's widest name cells, so the Nodes table can be
  // checked against the names that used to truncate.
  { name: "[Workshop-Data]-TiDB-1", ip: "203.0.113.24", host: "ip-10-0-12-184.ec2.internal", os: "Ubuntu 22.04", status: "online", country: "SG", sinceMs: 12 * DAY, cpu: 63 },
  { name: "[Workshop-Data]-scripts", ip: "203.0.113.25", host: "ip-10-0-8-182.ec2.internal", os: "Ubuntu 22.04", status: "online", country: "SG", sinceMs: 12 * DAY, cpu: 58 },
  { name: "xenolith-jp", ip: "203.0.113.26", host: "xenolith-jp", os: "Debian 11", status: "online", country: "JP", sinceMs: 40 * DAY, cpu: 19 },
  { name: "[team-a]-Ocr-KIX-arm", ip: "203.0.113.27", host: "kix-arm", os: "Ubuntu 22.04", status: "online", country: "JP", sinceMs: 60 * DAY, cpu: 5 },
  { name: "[Team-B]-Ocr-KIX-arm", ip: "203.0.113.28", host: "team-b-kix", os: "Ubuntu 22.04", status: "disabled", country: "JP", sinceMs: 2 * DAY, reason: "Disabled by an operator at 2026-08-31T10:00:00Z; the agent token is refused until the node is enabled again." },
  { name: "[team-a]-harvest-fsn", ip: "203.0.113.29", host: "fsn1", os: "Debian 12", status: "online", country: "DE", sinceMs: 90 * DAY, cpu: 14 },
  { name: "[team-a]-harvest-hel", ip: "203.0.113.30", host: "hel1", os: "Debian 12", status: "online", country: "FI", sinceMs: 90 * DAY, cpu: 10 },
  { name: "[team-a]-render-la", ip: "203.0.113.31", host: "la-rn", os: "AlmaLinux 9", status: "online", country: "US", sinceMs: 45 * DAY, cpu: 21 },
  { name: "[team-a]-backup-dc6", ip: "203.0.113.32", host: "dc6", os: "Debian 12", status: "online", country: "US", sinceMs: 45 * DAY, cpu: 33 },
  { name: "[team-a]-video-syd", ip: "203.0.113.33", host: "syd", os: "Debian 12", status: "online", country: "AU", sinceMs: 7 * DAY, cpu: 12 },
  { name: "[team-a]-log-sgp", ip: "203.0.113.34", host: "sgp", os: "Debian 12", status: "online", country: "SG", sinceMs: 7 * DAY, cpu: 17 },
  { name: "[team-a]-Depot-UK-London-KVM", ip: "203.0.113.35", host: "vm10001.depot.example.com", os: "Ubuntu 24.04", status: "online", country: "GB", sinceMs: 25 * DAY, cpu: 26 },
  { name: "[team-a]-new-lan-hub", ip: "", host: "", os: "", status: "never_reported", sinceMs: 5 * DAY, reason: "No report has arrived since enrollment at 2026-08-28T09:40:00Z." },
  { name: "[Workshop-Data]-gpu-box", ip: "", host: "", os: "", status: "never_reported", sinceMs: 11 * HOUR, reason: "No report has arrived since enrollment at 2026-09-02T01:00:00Z." },
  { name: "[team-a]-retired-2023", ip: "203.0.113.40", host: "old", os: "Debian 10", status: "disabled", country: "US", sinceMs: 200 * DAY, reason: "Disabled by an operator at 2026-02-14T00:00:00Z; the agent token is refused until the node is enabled again." },
];

function reasonFor(e: FleetEntry): string {
  if (e.reason) return e.reason;
  return `Reporting; last report at ${iso(-3000).replace(/\.\d{3}Z$/, "Z")}.`;
}

function toNode(e: FleetEntry, index: number): Node {
  const id = `node_${String(index + 1).padStart(3, "0")}`;
  const reporting = e.status === "online" || e.status === "degraded";
  const lastSeen =
    e.status === "never_reported" ? "0001-01-01T00:00:00Z" : e.status === "offline" ? iso(-(e.sinceMs ?? HOUR)) : iso(-3000);
  const reachability = e.status === "never_reported" ? "never" : reporting || e.status === "disabled" ? "online" : "offline";
  const memTotal = 8 * 1024 ** 3;
  const diskTotal = 80 * 1024 ** 3;
  return {
    id,
    name: e.name,
    tags: e.name.includes("hub") ? ["hub"] : [],
    role: "",
    public_ip: e.ip || undefined,
    agent_version: e.status === "never_reported" ? "" : "0.3.8",
    online: reporting || e.status === "disabled",
    reachability,
    status: e.status,
    status_since: e.sinceMs === undefined ? undefined : iso(-e.sinceMs),
    status_reason: reasonFor(e),
    disabled: e.status === "disabled" || undefined,
    last_seen: lastSeen,
    metrics:
      e.status === "never_reported"
        ? undefined
        : {
            cpu_percent: e.cpu ?? 10,
            memory_used: Math.round(memTotal * ((e.cpu ?? 10) / 100 + 0.2)),
            memory_total: memTotal,
            disk_used: Math.round(diskTotal * 0.4),
            disk_total: diskTotal,
            net_rx_speed: reporting ? 120_000 * ((e.cpu ?? 10) + 1) : 0,
            net_tx_speed: reporting ? 90_000 * ((e.cpu ?? 10) + 1) : 0,
            net_rx_bytes: 4_000_000_000_000,
            net_tx_bytes: 2_500_000_000_000,
            uptime_seconds: 86_400 * 12,
          },
    host_facts: e.host ? { hostname: e.host, os: e.os, arch: e.name.includes("arm") ? "arm64" : "amd64" } : undefined,
    geo: e.country ? { country: e.country, source: "auto" } : undefined,
    agent_runtime: reporting ? { allow_exec: true, allow_root_exec: false, no_exec: false, allow_terminal: true, ssh_alerts: true, singbox_discover: true, reported_at: iso(-3000) } : null,
  } as Node;
}

const nodes: Node[] = FLEET.map(toNode);

/**
 * One task per state, so the Tasks page and the node page's queue can be read
 * against each other. Node ids follow FLEET's order: 002/003 are online,
 * 005 is the node offline since 2026-08-27, 031 never reported.
 */
const tasks: TaskView[] = [
  // KI-20: leased at fan-out level, stalled on the offline node. The reason is
  // a finished sentence, which is what used to collide with the comma before
  // "attempt 3 of 3".
  {
    id: "tsk_stalled_fanout",
    targets: ["node_002", "node_005"],
    interpreter: "sh",
    status: "leased",
    script_size_bytes: 412,
    timeout_sec: 300,
    created_at: iso(-(6 * DAY + 3 * HOUR)),
    started_at: iso(-(6 * DAY + 3 * HOUR)),
    target_states: {
      node_002: { status: "leased", attempts: 1, max_attempts: 3, lease_age_seconds: 41 * 60 },
      node_005: {
        status: "stalled",
        attempts: 3,
        max_attempts: 3,
        lease_age_seconds: 6 * 86400 + 3 * 3600,
        stalled_reason:
          "The store stopped re-leasing after 3 attempts (last lease expired 2026-08-27T08:51:00Z).",
      },
    },
  },
  // Single target, running now.
  {
    id: "tsk_running",
    targets: ["node_003"],
    interpreter: "bash",
    status: "leased",
    script_size_bytes: 96,
    created_at: iso(-42 * 60_000),
    started_at: iso(-41 * 60_000),
    attempts: 1,
    max_attempts: 3,
    lease_age_seconds: 41 * 60,
  },
  // Waiting for an agent that is not there to take it.
  {
    id: "tsk_queued",
    targets: ["node_031"],
    interpreter: "sh",
    status: "queued",
    script_size_bytes: 64,
    created_at: iso(-11 * HOUR),
  },
  { id: "tsk_failed", targets: ["node_004"], interpreter: "sh", status: "failed", script_size_bytes: 210, created_at: iso(-2 * HOUR), finished_at: iso(-2 * HOUR + 4000) },
  { id: "tsk_finished", targets: ["node_007"], interpreter: "sh", status: "finished", script_size_bytes: 88, created_at: iso(-3 * HOUR), finished_at: iso(-3 * HOUR + 2200) },
  { id: "tsk_cancelled", targets: ["node_009"], interpreter: "sh", status: "cancelled", script_size_bytes: 120, created_at: iso(-5 * HOUR) },
  { id: "tsk_expired", targets: ["node_018"], interpreter: "sh", status: "expired", script_size_bytes: 150, created_at: iso(-4 * DAY) },
  // Stalled at the task level too, so the sidebar count and the Tasks filter
  // both have something to find.
  {
    id: "tsk_stalled_single",
    targets: ["node_005"],
    interpreter: "sh",
    status: "stalled",
    script_size_bytes: 300,
    created_at: iso(-(6 * DAY)),
    attempts: 3,
    max_attempts: 3,
    stalled_reason: "Superseded by v0.3.9-alpha.5.",
  },
];

const results: TaskResult[] = [
  { task_id: "tsk_failed", node_id: "node_004", exit_code: 1, error: "sing-box: exit status 1", stdout: "", stderr: "FATAL: config parse error at line 12\n", started_at: iso(-2 * HOUR), finished_at: iso(-2 * HOUR + 4000) },
  { task_id: "tsk_finished", node_id: "node_007", exit_code: 0, stdout: "ok\n", started_at: iso(-3 * HOUR), finished_at: iso(-3 * HOUR + 2200) },
];

const principal: Principal = {
  actor_id: "cdcd",
  username: "cdcd",
  scopes: ["node:read", "node:admin", "approval:read", "task:read", "audit:read", "terminal:open", "group:read"],
  server_allowlist: [],
  csrf_token: "harness",
  totp_enabled: true,
};

const unimplemented = new Proxy(
  {},
  {
    get(_target, prop) {
      return () => Promise.reject(new Error(`fake api: ${String(prop)} is not implemented in the status harness`));
    },
  },
);

const PARAMS = new URLSearchParams(window.location.search);

/**
 * GET /api/tasks/counts, shaped like production on 2026-09-30 (1,771 tasks,
 * 1 stalled; the 24-hour figures are invented). `?counts=` picks the other
 * answers home has to say something true about: `missing` (a server before
 * the read, 404), `fail` (502), `slow` (never answers: reading), `quiet`
 * (nothing queued, nothing failed).
 */
function taskCounts(): Promise<TaskCounts> {
  const mode = PARAMS.get("counts");
  const generated_at = new Date().toISOString();
  if (mode === "missing") return delay(undefined).then(() => { throw new ApiError(404, "not_found", "404 page not found"); });
  if (mode === "fail") return delay(undefined).then(() => { throw new ApiError(502, "bad_gateway", "tasks store busy: scan exceeded 10 s"); });
  if (mode === "slow") return new Promise(() => {});
  if (mode === "quiet") return delay({ queued: 0, running: 0, stalled: 0, failed_24h: 0, finished_24h: 12, total: 1771, generated_at });
  return delay({ queued: 2, running: 1, stalled: 1, failed_24h: 5, finished_24h: 31, total: 1771, generated_at });
}

/**
 * GET /api/audit on a log past the server's 200,000-event scan cap, as
 * production is. `?audit=complete` answers a narrow query that finished its
 * scan; `?audit=legacy` answers like a server that sends neither field.
 * Actions and ids are invented; the node flips are the production pattern.
 */
function auditQuery(params?: { limit?: number; offset?: number }): Promise<unknown> {
  const mode = PARAMS.get("audit") ?? "capped";
  const limit = params?.limit ?? 50;
  const offset = params?.offset ?? 0;
  const actions = ["node.offline", "node.online", "task.create", "approval.apply", "network.apply", "node.offline"];
  const total = mode === "complete" ? 412 : 50_000;
  const events: AuditEvent[] = Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, i) => {
    const n = offset + i;
    const node = nodes[n % nodes.length]!;
    return {
      id: `aud_${(n + 1).toString(16).padStart(10, "0")}`,
      at: new Date(NOW - n * 4 * 60_000).toISOString(),
      actor_id: n % 3 === 0 ? "cdcd" : "system",
      node_id: node.id,
      action: actions[n % actions.length]!,
      decision: n % 17 === 0 ? "deny" : "allow",
      correlation_id: n % 5 === 0 ? `corr_${n}` : undefined,
    };
  });
  const base = { events, total, limit, offset };
  if (mode === "legacy") return delay(base);
  return delay({ ...base, scanned: mode === "complete" ? 412 : 200_000, complete: mode === "complete" });
}

/** Coordinates by country for the map (city-level, invented per node). */
const GEO: Record<string, [number, number, string, string]> = {
  US: [34.05, -118.24, "California", "Los Angeles"], JP: [35.68, 139.69, "Tokyo", "Tokyo"], HK: [22.32, 114.17, "Hong Kong", "Hong Kong"],
  SG: [1.35, 103.82, "Singapore", "Singapore"], DE: [50.11, 8.68, "Hesse", "Frankfurt"], GB: [51.5, -0.12, "England", "London"],
  CN: [31.23, 121.47, "Shanghai", "Shanghai"], AU: [-33.87, 151.2, "NSW", "Sydney"], FI: [60.17, 24.94, "Uusimaa", "Helsinki"],
};

function geoNodes() {
  return {
    nodes: nodes.map((node, index) => {
      const country = (node as { geo?: { country?: string } }).geo?.country;
      const place = country ? GEO[country] : undefined;
      return {
        ...node,
        geo: place ? { ...(node as { geo?: object }).geo, lat: place[0] + (index % 3) * 0.6, lon: place[1] + (index % 4) * 0.6, region: place[2], city: place[3] } : (node as { geo?: object }).geo,
      };
    }),
  };
}

/** Three groups, as production has; membership invented. */
function groupsList() {
  const ids = nodes.map((node) => node.id);
  const rollup = (members: string[]) => ({ total: members.length, online: members.filter((id) => nodes.find((node) => node.id === id)?.status === "online").length });
  const group = (id: string, name: string, color: string, members: string[]) => ({ id, name, slug: id, color, members, resolved_members: members, rollup: rollup(members), order: 0 });
  const hubs = ids.slice(0, 12);
  const exits = ids.slice(12, 20);
  const home = ids.slice(20, 23);
  return {
    groups: [group("grp_hubs", "Relay hubs", "blue", hubs), group("grp_exits", "US exits", "green", exits), group("grp_home", "Home", "amber", home)],
    ungrouped: { resolved_members: ids.slice(23), rollup: rollup(ids.slice(23)) },
  };
}

export const api = {
  // A server from before GET /api/services: the map says so.
  services: { list: () => delay(undefined).then(() => { throw new ApiError(404, "not_found", "404 page not found"); }) },
  auth: {
    me: () => delay(principal),
  },
  nodes: {
    list: () => delay({ nodes: nodes.map((n) => ({ ...n })) }),
    geo: () => delay(geoNodes()),
    duplicates: () => delay({ groups: [] }),
  },
  approvals: {
    list: (params?: Record<string, unknown>) => approvalsFake.list(params),
    counts: (params?: Record<string, unknown>) => approvalsFake.counts(params),
    get: (id: string) => approvalsFake.get(id),
  },
  tasks: {
    list: () => delay({ tasks: tasks.map((t) => ({ ...t })) }),
    counts: () => taskCounts(),
    // Tasks reads one server page; the fake pages the same rows.
    query: (params?: { limit?: number; offset?: number }) => {
      const limit = params?.limit ?? 50;
      const offset = params?.offset ?? 0;
      return delay({ tasks: tasks.slice(offset, offset + limit).map((t) => ({ ...t })), total: tasks.length, limit, offset });
    },
    listForNode: (nodeId: string) =>
      delay({ tasks: tasks.filter((t) => t.targets.includes(nodeId)).map((t) => ({ ...t })) }),
    results: (query?: { node_id?: string }) =>
      delay({
        results: results
          .filter((r) => !query?.node_id || r.node_id === query.node_id)
          .map((r) => ({ ...r })),
      }),
  },
  audit: {
    query: (params?: { limit?: number; offset?: number }) => auditQuery(params),
    verify: () => delay({ enabled: true, ok: true, count: 200_000 }),
  },
  agentUpdates: {
    list: () => delay({ policies: [] }),
  },
  groups: {
    list: () => delay(groupsList()),
    preview: () => delay({ count: 0, members: [] }),
  },
  // Read-only extras the node page pulls on mount. Empty is a legitimate
  // answer for each; the page renders its own empty states for them.
  ddns: {
    list: () => delay([]),
  },
  capabilities: {
    list: () => delay({ capabilities: [] }),
  },
  // The app header resolves plugin page titles; this fleet has none.
  plugins: {
    contributions: () => delay([]),
  },
} as unknown as typeof import("@/lib/api/index").api;

void unimplemented;
