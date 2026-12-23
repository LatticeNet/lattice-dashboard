/**
 * Pure model for the service list (design 35, slice S1): the order of the
 * rows, what a port list says and who can reach it, the facts behind a state
 * sentence, which machines report, grouping, the filters and their address
 * keys, and what registering a service sends.
 *
 * Kept free of Vue so `node --test` covers it directly (house *Model.ts
 * pattern). The component only turns these answers into words.
 */
import type { QueryParamCodec } from "@/composables/useQueryParam";
import type { FleetService, ServiceCoverage, ServiceHealth, ServiceReport } from "@/lib/api/sovereignTypes";

/* ------------------------------------------------------------------ */
/* Order                                                               */
/* ------------------------------------------------------------------ */

/** What needs a person first. Stopped is last: a stopped service is a choice someone made. */
export const HEALTH_ORDER: readonly ServiceHealth[] = ["failed", "flapping", "unknown", "running", "stopped"];

export function isServiceHealth(value: unknown): value is ServiceHealth {
  return typeof value === "string" && (HEALTH_ORDER as readonly string[]).includes(value);
}

/** A health the console does not know ranks with "unknown", never with running. */
export function healthRank(health: string): number {
  const rank = HEALTH_ORDER.indexOf(health as ServiceHealth);
  return rank < 0 ? HEALTH_ORDER.indexOf("unknown") : rank;
}

/** The health as one of the five the console has words for. */
export function healthOf(health: string): ServiceHealth {
  return HEALTH_ORDER[healthRank(health)]!;
}

const byText = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Broken first, then by what the row is called, then by machine; the id settles ties so a poll never reshuffles. */
export function compareServices(a: FleetService, b: FleetService): number {
  return (
    healthRank(a.health) - healthRank(b.health) ||
    byText.compare(a.title || a.name, b.title || b.name) ||
    byText.compare(a.node_name || a.node_id, b.node_name || b.node_id) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

export function sortServices(rows: readonly FleetService[]): FleetService[] {
  return [...rows].sort(compareServices);
}

export function healthCounts(rows: readonly FleetService[]): Record<ServiceHealth, number> {
  const counts: Record<ServiceHealth, number> = { failed: 0, flapping: 0, unknown: 0, running: 0, stopped: 0 };
  for (const row of rows) counts[healthOf(row.health)] += 1;
  return counts;
}

/* ------------------------------------------------------------------ */
/* Names                                                               */
/* ------------------------------------------------------------------ */

/**
 * The unit, container or process name, when the title does not already say
 * it. A catalogued service is titled "Nezha agent" and runs as
 * "nezha-agent.service"; an unknown one is titled by its own name.
 */
export function realName(service: FleetService): string | undefined {
  const name = service.unit || service.name;
  if (!name || name.toLowerCase() === (service.title ?? "").toLowerCase()) return undefined;
  return name;
}

export const SUPERVISORS = ["systemd", "systemd-user", "compose", "container", "process"] as const;
export type Supervisor = (typeof SUPERVISORS)[number];

/** The supervisor when the console has words for it; a new one is printed as the server sent it. */
export function knownSupervisor(value: string): Supervisor | undefined {
  return (SUPERVISORS as readonly string[]).includes(value) ? (value as Supervisor) : undefined;
}

/**
 * The uid a user unit or a loose process runs as, read from the front of
 * `local_name` ("1000/sync.service", "0/croc"), which the server makes unique
 * on a node that way. Two users can run a unit of the same name, so the user
 * is what tells those rows apart; people are shown it beside the plain name,
 * never the prefixed string. Other supervisors have no user in their name: a
 * Compose service reads "project/service".
 */
export function serviceUser(service: FleetService): string | undefined {
  if (service.supervisor !== "systemd-user" && service.supervisor !== "process") return undefined;
  return /^(\d+)\/./.exec(service.local_name ?? "")?.[1];
}

/** A process that belongs to no unit and no container. Counted, never an error. */
export function isUnmanaged(service: FleetService): boolean {
  return service.supervisor === "process";
}

/* ------------------------------------------------------------------ */
/* Ports                                                               */
/* ------------------------------------------------------------------ */

export interface Listener {
  proto: string;
  /** Without brackets and zone; "*" for every address. */
  host: string;
  first: number;
  last: number;
}

/** One entry of a port list, such as "tcp/127.0.0.1:20000-20999" or "tcp/[::]:22". Mirrors ParseListener on the server. */
export function parseListener(raw: string): Listener | undefined {
  const slash = raw.indexOf("/");
  if (slash < 0) return undefined;
  const proto = raw.slice(0, slash);
  const addr = raw.slice(slash + 1);
  const colon = addr.lastIndexOf(":");
  if (colon < 0) return undefined;
  const host = addr.slice(0, colon).replace(/^\[|\]$/g, "").split("%")[0]!;
  const [low = "", high = low] = addr.slice(colon + 1).split("-");
  if (!/^\d+$/.test(low) || !/^\d+$/.test(high)) return undefined;
  const first = Number(low);
  const last = Number(high);
  if (first < 1 || last < first || last > 65535) return undefined;
  return { proto, host, first, last };
}

/**
 * Who can connect to a listener, judged by the address it is bound to and by
 * nothing else. "any" is every address of the machine; "public" is one
 * address that is neither loopback nor private. Neither says the internet
 * can reach the port: a firewall in front is invisible from here.
 */
export type PortReach = "any" | "public" | "private" | "local";
export const REACH_ORDER: readonly PortReach[] = ["any", "public", "private", "local"];

function ipv4Octets(host: string): number[] | undefined {
  const parts = host.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) return undefined;
  const octets = parts.map(Number);
  return octets.every((octet) => octet <= 255) ? octets : undefined;
}

function reachOfIPv4([a, b]: number[]): PortReach {
  if (a === 127) return "local";
  if (a === 10 || (a === 172 && b! >= 16 && b! <= 31) || (a === 192 && b === 168)) return "private";
  // Link-local, carrier-grade NAT (tailnet addresses too) and multicast.
  if ((a === 169 && b === 254) || (a === 100 && b! >= 64 && b! <= 127) || (a! >= 224 && a! <= 239)) return "private";
  return "public";
}

/**
 * The same classes as exposureOf on the server: loopback is local; private,
 * link-local, multicast and 100.64.0.0/10 are private; everything else,
 * including an address that does not parse, is public, because an unknown
 * address must not pass as safe.
 */
export function reachOfHost(host: string): PortReach {
  const h = host.trim().toLowerCase();
  if (h === "*" || h === "0.0.0.0" || h === "::") return "any";
  const v4 = ipv4Octets(h);
  if (v4) return reachOfIPv4(v4);
  if (!h.includes(":")) return "public";
  if (h === "::1") return "local";
  const mapped = h.startsWith("::ffff:") ? ipv4Octets(h.slice(7)) : undefined;
  if (mapped) return mapped.every((octet) => octet === 0) ? "any" : reachOfIPv4(mapped);
  const head = h.startsWith("::") ? 0 : parseInt(h.split(":")[0] ?? "", 16);
  if (Number.isNaN(head)) return "public";
  // fc00::/7 unique local, fe80::/10 link-local, ff00::/8 multicast.
  if ((head & 0xfe00) === 0xfc00 || (head & 0xffc0) === 0xfe80 || (head & 0xff00) === 0xff00) return "private";
  return "public";
}

export interface PortGroup {
  reach: PortReach;
  /** "443", "53/udp", "53/tcp+udp", "25300-26365". */
  ports: string[];
}

export interface PortSummary {
  /** The first `limit` ports, widest reach first. */
  shown: PortGroup[];
  /** Ports not in `shown`. */
  more: number;
  /** Every port, for the row's full list. */
  all: PortGroup[];
  /** Entries the console could not read; shown as sent, in the full list. */
  unread: string[];
}

interface PortEntry {
  reach: PortReach;
  first: number;
  last: number;
  protos: Set<string>;
}

function portLabel(entry: PortEntry): string {
  const range = entry.first === entry.last ? String(entry.first) : `${entry.first}-${entry.last}`;
  const protos = [...entry.protos].sort();
  return protos.length === 1 && protos[0] === "tcp" ? range : `${range}/${protos.join("+")}`;
}

function groupByReach(entries: readonly PortEntry[]): PortGroup[] {
  const groups: PortGroup[] = [];
  for (const entry of entries) {
    const last = groups[groups.length - 1];
    if (last && last.reach === entry.reach) last.ports.push(portLabel(entry));
    else groups.push({ reach: entry.reach, ports: [portLabel(entry)] });
  }
  return groups;
}

/**
 * A port list for one cell. The same port on several addresses of one reach,
 * or on TCP and UDP, is one entry; a range stays one entry however wide (a
 * proxy pool holds a thousand ports). Widest reach first, because that is the
 * entry worth a look.
 */
export function summarizePorts(ports: readonly string[], limit = 3): PortSummary {
  const byKey = new Map<string, PortEntry>();
  const unread: string[] = [];
  for (const raw of ports) {
    const listener = parseListener(raw);
    if (!listener) {
      unread.push(raw);
      continue;
    }
    const reach = reachOfHost(listener.host);
    const key = `${reach}/${listener.first}-${listener.last}`;
    const entry = byKey.get(key);
    if (entry) entry.protos.add(listener.proto);
    else byKey.set(key, { reach, first: listener.first, last: listener.last, protos: new Set([listener.proto]) });
  }
  const entries = [...byKey.values()].sort(
    (a, b) => REACH_ORDER.indexOf(a.reach) - REACH_ORDER.indexOf(b.reach) || a.first - b.first || a.last - b.last,
  );
  return {
    shown: groupByReach(entries.slice(0, limit)),
    more: Math.max(0, entries.length - limit),
    all: groupByReach(entries),
    unread,
  };
}

/** Whether a port list has more to show than its cell does. */
export function hasPortDetail(service: FleetService, summary: PortSummary): boolean {
  return summary.more > 0 || summary.unread.length > 0 || (service.udp_high?.length ?? 0) > 0 || !!service.truncated;
}

function listensOn(ports: readonly string[] | undefined, port: number): boolean {
  return (ports ?? []).some((raw) => {
    const listener = parseListener(raw);
    return !!listener && listener.first <= port && port <= listener.last;
  });
}

/* ------------------------------------------------------------------ */
/* Filters                                                             */
/* ------------------------------------------------------------------ */

/** The names a search looks at. */
export function serviceTexts(service: FleetService): string[] {
  return [service.name, service.title, service.unit, service.exe, service.image].filter((text): text is string => !!text);
}

/**
 * Find a service by a part of its names or by a port, the way `q` does on
 * the server: ":7001" is only a port, "7001" can be either, and a port inside
 * a range matches the range.
 */
export function matchesServiceText(service: FleetService, text: string): boolean {
  const needle = text.trim().toLowerCase();
  if (!needle) return true;
  const onlyPort = needle.startsWith(":");
  const digits = onlyPort ? needle.slice(1) : needle;
  if (/^\d+$/.test(digits)) {
    const port = Number(digits);
    if (listensOn(service.ports, port) || listensOn(service.udp_high, port)) return true;
  }
  if (onlyPort) return false;
  return serviceTexts(service).some((text) => text.toLowerCase().includes(needle));
}

export type HealthFilter = ServiceHealth | "all";

/** The controls beside the query (serviceQuery.ts): the state chips and the category. Both apply to what the query keeps. */
export interface ServiceFilter {
  health: HealthFilter;
  /** "" for every category. */
  category: string;
}

export const NO_SERVICE_FILTER: ServiceFilter = { health: "all", category: "" };

/** The category, without the state: what the state counts are counted over. */
export function narrowServices(rows: readonly FleetService[], filter: Pick<ServiceFilter, "category">): FleetService[] {
  return filter.category ? rows.filter((row) => row.category === filter.category) : [...rows];
}

export function filterServices(rows: readonly FleetService[], filter: ServiceFilter): FleetService[] {
  const narrowed = narrowServices(rows, filter);
  return filter.health === "all" ? narrowed : narrowed.filter((row) => healthOf(row.health) === filter.health);
}

export function isFiltering(filter: ServiceFilter): boolean {
  return filter.health !== "all" || filter.category !== "";
}

/**
 * Where the system parts stand. The server leaves them out of the list unless
 * asked and always counts them, so a list without them can say so: `hidden`,
 * or asked for and not here yet (`reading`), or not here after the read
 * (`missing`). `none` when the machines have none, `here` when they are in
 * the list.
 */
export type SystemParts = "none" | "here" | "hidden" | "reading" | "missing";

export function systemParts(report: Pick<ServiceReport, "services" | "totals"> | undefined, asked: boolean, reading: boolean): SystemParts {
  if (!report?.totals.system) return "none";
  if (!asked) return "hidden";
  if (report.services.some((service) => service.system)) return "here";
  return reading ? "reading" : "missing";
}

/** The categories present, by name, each with how many services it holds. */
export function categoriesOf(rows: readonly FleetService[]): { category: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.category, (counts.get(row.category) ?? 0) + 1);
  return [...counts].map(([category, count]) => ({ category, count })).sort((a, b) => byText.compare(a.category, b.category));
}

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

export type StateTone = "destructive" | "warning" | "muted" | "success";

/** Why a unit failed, when systemd's own word for it has a plain reading. */
export const FAILURE_RESULTS = ["signal", "timeout", "core-dump", "oom-kill", "start-limit-hit", "watchdog", "resources", "protocol"] as const;
export type FailureResult = (typeof FAILURE_RESULTS)[number];

export type FailureReason =
  | { kind: "exitCode"; code: number }
  | { kind: "result"; result: FailureResult }
  /** A result the console has no words for, printed as the machine said it. */
  | { kind: "raw"; text: string };

export interface ServiceState {
  health: ServiceHealth;
  tone: StateTone;
  /** When it last started, for a running service. */
  since?: string;
  /** Failed only. */
  reason?: FailureReason;
  /** Flapping only; already rounded by the agent, so it is "about" this many. */
  restarts?: number;
  /** A service of several containers: how many run, of how many exist. */
  replicas?: { running: number; total: number };
  /** Unknown only: when it was last seen. */
  lastSeen?: string;
}

function validTime(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const ms = Date.parse(value);
  return Number.isNaN(ms) || new Date(ms).getUTCFullYear() <= 1 ? undefined : value;
}

function failureReason(service: FleetService): FailureReason | undefined {
  const result = (service.result ?? "").trim();
  if (service.exit_code) return { kind: "exitCode", code: service.exit_code };
  if (!result || result === "success" || result === "exit-code") return undefined;
  if ((FAILURE_RESULTS as readonly string[]).includes(result)) return { kind: "result", result: result as FailureResult };
  return { kind: "raw", text: result };
}

/** The facts a state sentence is written from. */
export function serviceState(service: FleetService): ServiceState {
  const health = healthOf(service.health);
  const total = service.replicas ?? 0;
  const replicas = total > 1 ? { running: Math.min(service.count ?? 0, total), total } : undefined;
  switch (health) {
    case "failed":
      return { health, tone: "destructive", reason: failureReason(service), replicas };
    case "flapping":
      return { health, tone: "warning", restarts: service.restarts || undefined, reason: failureReason(service), replicas };
    case "unknown":
      return { health, tone: "muted", lastSeen: validTime(service.observed_at) };
    case "stopped":
      return { health, tone: "muted", replicas };
    default:
      // Running with a replica down still answers, so it stays in the running rows and says how many are up.
      return { health, tone: replicas && replicas.running < replicas.total ? "warning" : "success", since: validTime(service.since), replicas };
  }
}

/* ------------------------------------------------------------------ */
/* Which machines report                                               */
/* ------------------------------------------------------------------ */

/** The first agent that reports services. An older one sends neither source, so its machine reads "never". */
export const SERVICE_AGENT_FLOOR = "0.3.13";

export type CoverageGap =
  | { kind: "never" }
  | { kind: "stale"; source: ServiceCoverage["source"]; observedAt?: string }
  | { kind: "partial"; source: ServiceCoverage["source"] }
  /** By its own setting: neither a gap nor a report. */
  | { kind: "withheld" };

export interface MachineCoverage {
  nodeId: string;
  nodeName: string;
  gaps: CoverageGap[];
}

export interface CoverageSummary {
  /** Machines that say what they run. One that withholds it is in `withheld` and in no count. */
  machines: number;
  /** Machines whose every source answered recently. A list cut short still counts: the machine reports. */
  reporting: number;
  /** Machines that never reported or stopped reporting. */
  silent: MachineCoverage[];
  /** Machines that report a list too long to send whole. */
  cut: MachineCoverage[];
  /** Machines that do not report their services by their own setting. */
  withheld: MachineCoverage[];
  /** The oldest report among the machines that report. */
  oldest?: string;
  /** False when any machine is in `silent` or `cut`: the list below is not the whole fleet. */
  complete: boolean;
}

const GAP_RANK: Record<CoverageGap["kind"], number> = { never: 0, stale: 1, partial: 2, withheld: 3 };

/**
 * One line per machine from the per-source rows. A machine that never sent
 * its units is "never" whatever else it sent: an agent older than v0.3.13
 * sends neither source. Containers are a second source that only exists
 * where Docker runs, so it can go stale by itself.
 */
export function summarizeCoverage(rows: readonly ServiceCoverage[]): CoverageSummary {
  const byNode = new Map<string, MachineCoverage>();
  const fresh: string[] = [];
  for (const row of rows) {
    let machine = byNode.get(row.node_id);
    if (!machine) {
      machine = { nodeId: row.node_id, nodeName: row.node_name || row.node_id, gaps: [] };
      byNode.set(row.node_id, machine);
    }
    if (row.status === "withheld") machine.gaps.push({ kind: "withheld" });
    else if (row.status === "never") {
      if (row.source === "units") machine.gaps.push({ kind: "never" });
    } else if (row.status === "stale") machine.gaps.push({ kind: "stale", source: row.source, observedAt: validTime(row.observed_at) });
    else {
      if (row.status === "partial") machine.gaps.push({ kind: "partial", source: row.source });
      const at = validTime(row.observed_at);
      if (at) fresh.push(at);
    }
  }
  const silent: MachineCoverage[] = [];
  const cut: MachineCoverage[] = [];
  const withheld: MachineCoverage[] = [];
  for (const machine of byNode.values()) {
    machine.gaps.sort((a, b) => GAP_RANK[a.kind] - GAP_RANK[b.kind]);
    if (machine.gaps.some((gap) => gap.kind === "withheld")) withheld.push({ ...machine, gaps: [{ kind: "withheld" }] });
    else if (machine.gaps.some((gap) => gap.kind !== "partial")) silent.push(machine);
    else if (machine.gaps.length) cut.push(machine);
  }
  const byWorstThenName = (a: MachineCoverage, b: MachineCoverage) =>
    GAP_RANK[a.gaps[0]!.kind] - GAP_RANK[b.gaps[0]!.kind] || byText.compare(a.nodeName, b.nodeName);
  silent.sort(byWorstThenName);
  cut.sort(byWorstThenName);
  withheld.sort(byWorstThenName);
  const machines = byNode.size - withheld.length;
  return {
    machines,
    reporting: machines - silent.length,
    silent,
    cut,
    withheld,
    oldest: fresh.length ? fresh.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b)) : undefined,
    complete: silent.length === 0 && cut.length === 0,
  };
}

/* ------------------------------------------------------------------ */
/* Grouping                                                            */
/* ------------------------------------------------------------------ */

export const SERVICE_GROUP_BYS = ["none", "kind", "machine"] as const;
export type ServiceGroupBy = (typeof SERVICE_GROUP_BYS)[number];

/** The group of services the catalogue does not know and only one machine runs. */
export const OTHER_GROUP = "other";

/**
 * Group keys for "which machines run this". A catalogued kind is one group
 * (Nezha agent, 30 machines). A service the catalogue does not know groups
 * by its own name when more than one machine runs it; the rest share one
 * group, so sixty one-off units do not become sixty headings.
 */
export function kindGroupKeys(rows: readonly FleetService[]): Map<string, string> {
  const nameOf = (row: FleetService) => `name:${(row.title || row.name).toLowerCase()}`;
  const machines = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.kind) continue;
    const key = nameOf(row);
    machines.set(key, (machines.get(key) ?? new Set<string>()).add(row.node_id));
  }
  const keys = new Map<string, string>();
  for (const row of rows) {
    if (row.kind) keys.set(row.id, `kind:${row.kind}`);
    else keys.set(row.id, (machines.get(nameOf(row))?.size ?? 0) > 1 ? nameOf(row) : OTHER_GROUP);
  }
  return keys;
}

export interface ServiceGroupSummary {
  services: number;
  machines: number;
  failed: number;
  flapping: number;
  unknown: number;
}

export function serviceGroupSummary(rows: readonly FleetService[]): ServiceGroupSummary {
  const counts = healthCounts(rows);
  return {
    services: rows.length,
    machines: new Set(rows.map((row) => row.node_id)).size,
    failed: counts.failed,
    flapping: counts.flapping,
    unknown: counts.unknown,
  };
}

/* ------------------------------------------------------------------ */
/* Address keys                                                        */
/* ------------------------------------------------------------------ */

/**
 * The list's keys in the route query, under the table's state key the way
 * DataTable names its own (`services.sort`), so the list can sit on a page
 * that owns bare `q` or `status`.
 */
export function serviceListParams(stateKey: string) {
  const prefix = stateKey ? `${stateKey}.` : "";
  return { q: `${prefix}q`, health: `${prefix}health`, category: `${prefix}category`, system: `${prefix}system`, group: `${prefix}group`, row: `${prefix}row` } as const;
}

function firstString(raw: unknown): string {
  const value = Array.isArray(raw) ? raw.find((entry) => typeof entry === "string") : raw;
  return typeof value === "string" ? value : "";
}

export const serviceSearchCodec: QueryParamCodec<string> = {
  parse: (raw) => firstString(raw),
  format: (value) => (value.trim() ? value : undefined),
};

export const healthFilterCodec: QueryParamCodec<HealthFilter> = {
  parse: (raw) => {
    const value = firstString(raw);
    return isServiceHealth(value) ? value : "all";
  },
  format: (value) => (value === "all" ? undefined : value),
};

export const categoryCodec: QueryParamCodec<string> = {
  parse: (raw) => firstString(raw).trim(),
  format: (value) => value.trim() || undefined,
};

/** `system=1`, as the API spells it. */
export const systemCodec: QueryParamCodec<boolean> = {
  parse: (raw) => firstString(raw) === "1",
  format: (value) => (value ? "1" : undefined),
};

export const groupByCodec: QueryParamCodec<ServiceGroupBy> = {
  parse: (raw) => {
    const value = firstString(raw);
    return (SERVICE_GROUP_BYS as readonly string[]).includes(value) ? (value as ServiceGroupBy) : "none";
  },
  format: (value) => (value === "none" ? undefined : value),
};

/** The row a link leads to, by its id. */
export const serviceRowCodec: QueryParamCodec<string> = {
  parse: (raw) => firstString(raw).trim(),
  format: (value) => value.trim() || undefined,
};

/* ------------------------------------------------------------------ */
/* A row opened by link                                                */
/* ------------------------------------------------------------------ */

/**
 * What to do next to show the row a link names. `wait`: the list has not been
 * read, or not since the system parts were asked for. `showSystem` and
 * `clearFilters` open what may hide it. `mark`: it is in the list now.
 * `missing`: every part of the list was looked at.
 */
export type RevealStep = "wait" | "showSystem" | "clearFilters" | "mark" | "missing";

export function revealStep(
  id: string,
  list: {
    report: Pick<ServiceReport, "services" | "totals"> | undefined;
    /** The report was read with the system switch as it stands now. */
    current: boolean;
    showSystem: boolean;
    /** The query and the filters keep the row on screen. */
    keeps: (row: FleetService) => boolean;
  },
): RevealStep {
  if (!list.report || !list.current) return "wait";
  const row = list.report.services.find((service) => service.id === id);
  if (!row) return id.startsWith("service:") && !list.showSystem && list.report.totals.system > 0 ? "showSystem" : "missing";
  if (row.system && !list.showSystem) return "showSystem";
  return list.keeps(row) ? "mark" : "clearFilters";
}

/* ------------------------------------------------------------------ */
/* Registering                                                         */
/* ------------------------------------------------------------------ */

export interface RegisterRequest {
  node_id: string;
  service_unit_name: string;
  kind: string;
}

/**
 * What POST /api/cloud/adopt takes for a row, or undefined when the row
 * cannot be registered: it already has a record, it is a system part, or the
 * server did not send the name it binds a record by. That name is never
 * guessed from the unit or the container: a wrong guess stores a record the
 * service does not match, and the row would offer to register again.
 *
 * The kind follows suggestedWorkloadKind on the server.
 */
export function registerRequest(service: FleetService): RegisterRequest | undefined {
  if (service.ownership !== "observed" || service.system || !service.local_name) return undefined;
  const kind =
    service.supervisor === "compose" || service.supervisor === "container"
      ? "docker_compose"
      : service.kind === "nginx" || service.kind === "caddy"
        ? "native_pages"
        : "systemd";
  return { node_id: service.node_id, service_unit_name: service.local_name, kind };
}
