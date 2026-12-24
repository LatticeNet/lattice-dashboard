/**
 * Pure model for the page of one service (design 35, slice S4): what each
 * section may say, the path from outside to the service as steps on one line,
 * the ports with what the firewall does with them, and which sections are
 * there at all.
 *
 * One rule runs through it: nothing here turns a missing answer into a fact. A
 * section the server left out, a state the console does not know and an empty
 * list without "none" all read as not known. A code without a sentence is
 * handed on as it is.
 *
 * Kept free of Vue so `node --test` covers it directly. The words are in
 * useServicePageWords.
 */
import type {
  FleetService,
  ServiceCertificate,
  ServiceCoverage,
  ServiceFirewall,
  ServiceFirewallListener,
  ServiceFirewallRule,
  ServiceForward,
  ServiceHop,
  ServiceItem,
  ServicePath,
  ServiceReachedBy,
  ServiceSection,
  ServiceUsage,
} from "@/lib/api";
import { formatBytes, formatBytesPerSec } from "@/lib/format";

import { REASONS } from "./serviceBalanceModel";
import { REACH_ORDER, isGone, parseListener, reachOfHost, type PortReach } from "./serviceRosterModel";

/* ------------------------------------------------------------------ */
/* Sections                                                            */
/* ------------------------------------------------------------------ */

export type SectionView = { state: "ok" } | { state: "none"; reason?: string } | { state: "not_known"; reason?: string; /** A state the console does not know, beside its reason. */ code?: string } | { state: "refused"; scope?: string };

/** What a section may claim. `filled` says whether an "ok" brought anything: an empty list without "none" proves nothing. */
export function sectionView(section: ServiceSection | undefined, filled = true): SectionView {
  switch (section?.state) {
    case "ok":
      return filled ? { state: "ok" } : { state: "not_known" };
    case "none":
      return { state: "none", reason: section.reason };
    case "refused":
      return { state: "refused", scope: section.scope };
    case "not_known":
      return { state: "not_known", reason: section.reason };
    default:
      return { state: "not_known", reason: section?.reason, code: section?.state };
  }
}

/** What Lattice cannot see, for the two sections that always say so. */
const ALWAYS_HIDDEN = { reached: ["clients", "other_fronts"], reaches: ["outgoing"], firewall: ["provider_firewall"] } as const;
export const NOT_VISIBLE = ["clients", "other_fronts", "outgoing", "provider_firewall", "list_cut", "more_paths", "vpn_lines", "more_listeners", "other_tables"] as const;

/** The codes behind a "Not visible" line. A section that names none still has the ones that are always true of it. */
export function notVisible(kind: keyof typeof ALWAYS_HIDDEN, section: ServiceSection | undefined): string[] {
  return section?.not_visible?.length ? section.not_visible : [...ALWAYS_HIDDEN[kind]];
}

/* ------------------------------------------------------------------ */
/* Codes with words                                                    */
/* ------------------------------------------------------------------ */

export const SOURCES = ["seen", "configured", "cloudflare", "stated"] as const;

/** The reasons of a step, an end or a section, besides the ones a service list has (REASONS). */
export const PAGE_REASONS = [
  "dns_not_read",
  "no_rule",
  "address_unknown",
  "host_elsewhere",
  "tunnel_missing",
  "tunnel_down",
  "tunnel_no_rule",
  "nobody_listens",
  "address_released",
  "permission",
  "part_failed",
  "part_cut",
  "part_old",
  "tunnel_file",
  "connector_unknown",
  "address_shared",
  "name_private",
  "loop",
  "forbidden",
  "not_visible",
  "no_use_seen",
  "confined",
  "not_entered",
  "no_renewal_period",
  "firewall_not_reported",
  "gate_ports_unknown",
  "rules_do_not_compile",
  "container",
  "tunnel_answers",
  "tunnel_proxy",
  "address_private",
  "unix_socket",
  "port_shared",
  "name_parent",
  "delegated",
  "zone_not_served",
  "no_record",
  "never",
  "worker_app",
  "chain_proxied",
  "app_unclear",
  "wildcard_name",
  "dns_elsewhere",
  "off",
  "unfollowed",
  "rule_by_wildcard",
  "rule_unnamed",
  "front_not_listening",
  "too_many_ways",
] as const;

/**
 * Codes that say something else where a record is followed to an address than
 * about a machine's list of services: there it is an address that a machine
 * does not tell or that its interfaces do not show, or a record that does not
 * read.
 */
export const RECORD_REASONS = ["withheld", "node_silent", "field_missing", "not_visible"] as const;

/**
 * Codes that say something else on a machine of a service's page that a name of
 * its web server is not known to reach: the record can lead to this machine.
 */
export const ARRIVAL_REASONS = ["address_unknown", "unfollowed"] as const;

/** The kinds of step the page draws in their own way. Another one keeps its label, with the kind said beside it. */
export const HOP_KINDS = ["name", "machine", "service", "tunnel", "outside", "hidden", "forward", "end"] as const;
export const PATH_ENDS = ["machine", "outside", "nowhere", "not_known"] as const;
export const ACCESS_STATES = ["app", "bypass", "paths", "none", "no_effect", "not_known"] as const;

export function isKnown<T extends string>(codes: readonly T[], code: string | undefined): code is T {
  return (codes as readonly string[]).includes(code ?? "");
}

/** Which list of sentences has the reason; undefined for a code that is printed as it is. */
export function reasonGroup(code: string): "page" | "service" | undefined {
  if (isKnown(PAGE_REASONS, code)) return "page";
  return isKnown(REASONS, code) ? "service" : undefined;
}

/* ------------------------------------------------------------------ */
/* Age                                                                 */
/* ------------------------------------------------------------------ */

const MINUTE = 60_000;
/** After how long a relation is old. An agent repeats its report every minute, and Cloudflare is read every fifteen. */
const OLD_AFTER: Readonly<Record<string, number>> = { cloudflare: 45 * MINUTE };
const OLD_REPORT = 10 * MINUTE;

export interface Source {
  how: string;
  at?: string;
  within_s?: number;
}

/** Whether the age of a relation is said without being asked for. `at` is the time of the report, also for a handshake that it only knows to be from the hours before. */
export function isOld(source: Source, now: number): boolean {
  const at = Date.parse(source.at ?? "");
  return !Number.isNaN(at) && now - at > (OLD_AFTER[source.how] ?? OLD_REPORT);
}

/* ------------------------------------------------------------------ */
/* Keys                                                                */
/* ------------------------------------------------------------------ */

/**
 * The entries with a key that says what each is and not where it stands, so a
 * refresh that puts one before it leaves its element, its focus and its
 * unfolded age alone. Only entries that are alike in all of it are counted.
 */
export function keyed<T>(entries: readonly T[], identity: (entry: T) => readonly unknown[]): { key: string; entry: T }[] {
  const seen = new Map<string, number>();
  return entries.map((entry) => {
    const key = JSON.stringify(identity(entry).map((part) => part ?? ""));
    const before = seen.get(key) ?? 0;
    seen.set(key, before + 1);
    return { key: before ? `${key}#${before}` : key, entry };
  });
}

/* ------------------------------------------------------------------ */
/* The path                                                            */
/* ------------------------------------------------------------------ */

export interface PathStep {
  key: string;
  kind: string;
  /** The entity's id, for a link. */
  id?: string;
  /** Empty for a machine this account may not read. */
  label: string;
  /** ":443", or the address as the server sent it. */
  at?: string;
  /** This page's own service, where every path that gets there ends. */
  self: boolean;
  /** How the step into this one is known. */
  source?: Source;
  /** Nobody saw the step into this one; the code of the reason, "" without one. */
  gap?: string;
  /** The reason is about a record and the address it leads to, and not about the services of a machine (RECORD_REASONS). */
  ofRecord?: boolean;
  /** `gap` is why a name is not known to reach this machine of a service's page (ARRIVAL_REASONS). */
  arrival?: boolean;
  /** VPN lines from a machine. */
  lines?: number;
  record?: string;
  proxied?: boolean;
  wildcard?: string;
  access?: ServiceHop["access"];
  /** Of an end: the machine that had the address last. Of one outside, that machine was removed from Lattice and may still run. */
  was?: { label: string; until?: string };
  /** Not a place but where the path stops: the code of the end, with the reason in `gap`. */
  end?: string;
}

export interface DrawnPath {
  key: string;
  /** For a screen reader: the name, or what the path starts with. */
  title: string;
  steps: PathStep[];
  doubt: string[];
}

function portText(hop: Pick<ServiceHop, "listen" | "port">): string | undefined {
  if (hop.listen) return /^\d+(-\d+)?$/.test(hop.listen) ? `:${hop.listen}` : hop.listen;
  return hop.port ? `:${hop.port}` : undefined;
}

/** What an id says when the server sent no label: the part after the node. */
function nameInId(id: string | undefined): string {
  return id ? id.slice(id.indexOf("/") + 1) : "";
}

export const hopIdentity = (hop: ServiceHop) => [hop.kind, hop.id ?? hop.label, hop.listen ?? hop.port];

function stepOf(hop: ServiceHop, key: string, index: number, service: Pick<FleetService, "id" | "title" | "name"> | undefined): PathStep {
  const self = !!service && hop.kind === "service" && hop.id === service.id;
  const step: PathStep = {
    key,
    kind: hop.kind,
    id: hop.id,
    label: hop.kind === "hidden" ? "" : self ? service!.title || service!.name : hop.label || nameInId(hop.id) || (hop.kind === "tunnel" ? "" : hop.kind),
    at: portText(hop),
    self,
    record: hop.record,
    proxied: hop.proxied,
    wildcard: hop.wildcard,
    access: hop.access,
  };
  if (index > 0 && hop.how) step.source = { how: hop.how, at: hop.at, within_s: hop.within_s };
  // A first step has nothing before it. Any later one without a source is a gap, also when the server gave no reason.
  else if (index > 0) {
    // Of a machine this account may not read the server sends nothing else, and that is the reason.
    step.gap = hop.reason ?? (hop.kind === "hidden" ? "forbidden" : "");
    step.ofRecord = hop.kind === "machine";
    step.arrival = !!service && hop.kind === "machine";
  }
  return step;
}

/** `service` is the one whose page it is; a name in the list of all names has none. */
export function drawPath(path: ServicePath, key: string, service?: FleetService): DrawnPath {
  const steps = keyed(path.hops, hopIdentity).map(({ entry, key: own }, at) => stepOf(entry, own, at, service));
  if (path.end !== "service") steps.push({ key: "end", kind: "end", label: "", self: false, end: path.end, gap: path.reason ?? "", ofRecord: stopsAtRecord(path.hops) });
  const title = path.name || steps.find((step) => step.label)?.label || "";
  return { key: `path:${key}`, title, steps, doubt: path.doubt ?? [] };
}

/** The path stops before any machine, so its reason is about the records. */
export const stopsAtRecord = (hops: readonly ServiceHop[]): boolean => !hops.some((hop) => hop.kind === "machine" || hop.kind === "hidden");

/** An outside port the way the list prints one: tcp goes without saying. */
function outsidePort(forward: ServiceForward): string {
  const { host = "", external_port: port, protocol } = forward;
  const suffix = protocol === "tcp" ? "" : `/${protocol === "both" ? "tcp+udp" : protocol}`;
  return `${host.includes(":") ? `[${host}]` : host}:${port}${suffix}`;
}

/**
 * Every way to the service that Lattice knows of, drawn the same: the names,
 * then the ports a provider forwards, then the machines with VPN lines to it.
 * A name that does not get here comes after the ones that do.
 */
export function drawnPaths(reached: ServiceReachedBy | undefined, service: FleetService): DrawnPath[] {
  if (reached?.state !== "ok") return [];
  const own = (source: Source, port?: number): PathStep => ({ key: "self", kind: "service", id: service.id, label: service.title || service.name, at: port ? `:${port}` : undefined, self: true, source });
  const forwards = keyed(reached.forwards ?? [], (forward) => [outsidePort(forward), forward.port]).map(({ entry: forward, key }): DrawnPath => {
    const outside = outsidePort(forward);
    return { key: `forward:${key}`, title: outside, doubt: [], steps: [{ key: "0", kind: "forward", label: outside, self: false }, own({ how: forward.how, at: forward.at }, forward.port)] };
  });
  const machines = keyed(reached.machines ?? [], (machine) => (machine.kind === "hidden" ? ["hidden"] : [machine.kind, machine.id])).map(({ entry: machine, key }): DrawnPath => {
    if (machine.kind === "hidden") return { key: `machine:${key}`, title: "", doubt: [], steps: [{ key: "0", kind: "hidden", label: "", self: false }, { ...own({ how: "" }), source: undefined, gap: "forbidden" }] };
    return {
      key: `machine:${key}`,
      title: machine.label || machine.id,
      doubt: [],
      steps: [{ key: "0", kind: "machine", id: machine.id, label: machine.label || machine.id, self: false, lines: machine.lines }, own({ how: machine.how, at: machine.at })],
    };
  });
  const paths = keyed(reached.paths ?? [], (path) => [path.name, path.end, ...path.hops.map(hopIdentity)]).map(({ entry: path, key }) => ({ here: path.end === "service", drawn: drawPath(path, key, service) }));
  return [...paths.filter((path) => path.here), ...paths.filter((path) => !path.here)].map((path) => path.drawn).concat(forwards, machines);
}

/** Next to each other more stations than this leave none of them room for a name. A path with more stands below each other at any width. */
export const STATIONS_ACROSS = 6;

/** More paths than this fold to a count. */
export const PATHS_SHOWN = 3;

/** How many stations the widest of the paths has. All of them are laid out over that many columns. */
export function columnsOf(paths: readonly DrawnPath[]): number {
  return paths.reduce((widest, path) => Math.max(widest, path.steps.length), 1);
}

/**
 * Where each step starts and how many columns its line runs over. A path that
 * gets to the service ends in the last column whatever its length, so the
 * service stands in one place under every path.
 */
export function placeSteps(steps: readonly PathStep[], columns: number): { at: number; span: number }[] {
  const starts = steps.map((step, index) => (index > 0 && index === steps.length - 1 && step.self ? columns : index + 1));
  return starts.map((at, index) => ({ at, span: Math.max(1, (starts[index + 1] ?? columns + 1) - at) }));
}

/** Doubts with a sentence. What a proxy may do is the same for every name, so it is said once under all paths; any other doubt stands under its own. */
export const DOUBTS = ["proxied", "front_not_running", "tunnel_not_proxied", "address_withheld"] as const;
const DOUBT_OF_ALL = "proxied";
export const isAnyProxied = (paths: readonly DrawnPath[]): boolean => paths.some((path) => path.doubt.includes(DOUBT_OF_ALL));
export const ownDoubts = (path: Pick<DrawnPath, "doubt">): string[] => path.doubt.filter((doubt) => doubt !== DOUBT_OF_ALL);

/** Whether a front that Lattice reads leads here. */
export function hasFront(reached: ServiceReachedBy | undefined, service: Pick<FleetService, "id">): boolean {
  return (reached?.paths ?? []).some((path) => path.hops.some((hop) => hop.kind === "service" && hop.id !== service.id));
}

/* ------------------------------------------------------------------ */
/* Ports and the firewall                                              */
/* ------------------------------------------------------------------ */

export interface PortRow {
  key: string;
  /** "tcp/0.0.0.0", as the machine reported it. An entry that cannot be read stands here whole. */
  address: string;
  ports: string[];
  reach?: PortReach;
  /** What the server says the firewall does with them. Left out when it said nothing about these ports. */
  firewall?: Pick<ServiceFirewallListener, "applies" | "reason"> & { rules: ServiceFirewallRule[] };
}

/** The ports of a service, one row for each address with one answer, so forty ports behind one rule are one row. Widest reach first. */
export function portRows(service: Pick<FleetService, "ports">, firewall: ServiceFirewall | undefined): PortRow[] {
  const answers = new Map((firewall?.state === "ok" ? (firewall.listeners ?? []) : []).map((entry) => [entry.listen, entry] as const));
  const rows = new Map<string, PortRow & { first: number }>();
  for (const raw of new Set([...service.ports, ...answers.keys()])) {
    const listener = parseListener(raw);
    const address = listener ? raw.slice(0, raw.lastIndexOf(":")) : raw;
    const port = listener ? raw.slice(raw.lastIndexOf(":") + 1) : undefined;
    const answer = answers.get(raw);
    const key = JSON.stringify([address, answer?.applies, answer?.reason, answer?.rules]);
    let row = rows.get(key);
    if (!row) {
      row = { key, address, ports: [], reach: listener && reachOfHost(listener.host), firewall: answer && { applies: answer.applies, reason: answer.reason, rules: answer.rules ?? [] }, first: listener?.first ?? 0 };
      rows.set(key, row);
    }
    if (port) row.ports.push(port);
  }
  const rank = (row: PortRow) => (row.reach ? REACH_ORDER.indexOf(row.reach) : -1);
  return [...rows.values()]
    .sort((a, b) => rank(a) - rank(b) || a.address.localeCompare(b.address, undefined, { numeric: true }) || a.first - b.first)
    .map(({ first: _first, ...row }) => ({ ...row, ports: row.ports.sort((a, b) => parseInt(a, 10) - parseInt(b, 10)) }));
}

export type PortVerdict =
  | "loopback"
  | "container"
  | "noRuleDrop"
  | "noRuleAccept"
  | "noRuleUnknown"
  /** The rules are listed and say it themselves. */
  | "rules"
  /** Said once for the machine, not for each port. */
  | "notManaged"
  | "notApplied"
  | "notKnown"
  | "notSaid";
export const PORT_VERDICTS = ["loopback", "container", "noRuleDrop", "noRuleAccept", "noRuleUnknown", "notApplied", "notKnown", "notSaid"] as const satisfies readonly PortVerdict[];

/** The verdicts that tell what the machine does. Until it confirmed the rules, they are said of the rules only (servicePage.ports.plan). */
export const PLANNED_VERDICTS = ["noRuleDrop", "noRuleAccept", "noRuleUnknown"] as const satisfies readonly PortVerdict[];

/** What the page may say about a row. `reason` and `applies` are codes that have no sentence of their own. */
export function portVerdict(row: PortRow, firewall: Pick<ServiceFirewall, "default" | "managed">): { verdict: PortVerdict; reason?: string; applies?: string } {
  const answer = row.firewall;
  if (!answer) return { verdict: firewall.managed === false ? "notManaged" : "notSaid" };
  if (isKnown(["loopback", "container"] as const, answer.reason)) return { verdict: answer.reason };
  if (answer.reason === "not_managed") return { verdict: "notManaged" };
  if (answer.applies === "yes") {
    // The rules are Lattice's. Whether they are this machine's as well only the server can say.
    if (firewall.managed !== true) return { verdict: firewall.managed === false ? "notManaged" : "notKnown" };
    if (answer.rules.length) return { verdict: "rules" };
    return { verdict: firewall.default === "drop" ? "noRuleDrop" : firewall.default === "accept" ? "noRuleAccept" : "noRuleUnknown" };
  }
  if (answer.applies === "no") return { verdict: "notApplied", reason: answer.reason };
  return { verdict: "notKnown", reason: answer.reason, ...(answer.applies !== "not_known" && { applies: answer.applies }) };
}

/* ------------------------------------------------------------------ */
/* Which sections are there                                            */
/* ------------------------------------------------------------------ */

const isSshd = (service: Pick<FleetService, "kind">) => service.kind === "sshd";

/** The gate is worth a line when it has this port, when the service is SSH, or when the server could not say. */
export function showsGate(item: Pick<ServiceItem, "service" | "ssh_gate">): boolean {
  return isSshd(item.service) || sectionView(item.ssh_gate, !!item.ssh_gate?.ports?.length).state !== "none";
}

function listensBeyond(service: Pick<FleetService, "ports">): boolean {
  return service.ports.some((raw) => {
    const listener = parseListener(raw);
    return listener?.proto === "tcp" && reachOfHost(listener.host) !== "local";
  });
}

/** Known to have none, no TCP port beyond the machine and nothing in front: a certificate would have no place here. */
export function showsCertificates(item: Pick<ServiceItem, "service" | "certificates" | "reached_by">): boolean {
  return sectionView(item.certificates).state !== "none" || listensBeyond(item.service) || hasFront(item.reached_by, item.service);
}

/** Something about the signature asks for a decision, so it is told before anything else. */
export function asksDecision(service: Pick<FleetService, "balance">): boolean {
  return service.balance === "drifted" || service.balance === "returned" || isGone(service);
}

/* ------------------------------------------------------------------ */
/* Certificates                                                        */
/* ------------------------------------------------------------------ */

const DAY = 24 * 60 * MINUTE;
/** Renewal runs in the last thirty days, so one that has two weeks left has missed several. */
const EXPIRES_SOON_DAYS = 14;

/** Whole days until it expires, or since it did, and how loud that is. */
export function certificateLeft(certificate: Pick<ServiceCertificate, "not_after">, now: number): { days: number; expired: boolean; tone: "destructive" | "warning" | "default" } | undefined {
  const end = Date.parse(certificate.not_after ?? "");
  if (Number.isNaN(end)) return undefined;
  const expired = end <= now;
  const days = Math.floor(Math.abs(end - now) / DAY);
  return { days, expired, tone: expired ? "destructive" : days < EXPIRES_SOON_DAYS ? "warning" : "default" };
}

/* ------------------------------------------------------------------ */
/* Coverage                                                            */
/* ------------------------------------------------------------------ */

/** The page's coverage as rows of the list's, which name their machine. */
export function coverageRows(item: ServiceItem): ServiceCoverage[] {
  const { node_id, node_name } = item.service;
  return (item.coverage ?? []).map((entry) => ({ ...entry, node_id, node_name, services: 0 }));
}

/* ------------------------------------------------------------------ */
/* Observed cgroup v2 usage (Design 35 S5)                             */
/* ------------------------------------------------------------------ */

export interface FormattedServiceUsage {
  memText: string;
  cpuPercentText: string;
  ioRateText?: string;
  at: string;
}

/**
 * Formats an S5 service's 5-minute resource sample (`anon + swap` memory, CPU %,
 * and optional non-zero I/O rate). Returns undefined when `usage` is absent so
 * pre-S5 servers and loose processes render nothing extra.
 */
export function formatServiceUsage(usage: ServiceUsage | undefined): FormattedServiceUsage | undefined {
  if (!usage || typeof usage.mem_bytes !== "number" || typeof usage.cpu_percent !== "number") return undefined;
  const cpu = Math.max(0, usage.cpu_percent);
  const cpuPercentText = cpu >= 10 || cpu === 0 ? cpu.toFixed(0) : cpu.toFixed(1);
  const ioRateText = usage.io_bps && usage.io_bps > 0 ? formatBytesPerSec(usage.io_bps) : undefined;
  return {
    memText: formatBytes(Math.max(0, usage.mem_bytes)),
    cpuPercentText,
    ioRateText,
    at: usage.at,
  };
}
