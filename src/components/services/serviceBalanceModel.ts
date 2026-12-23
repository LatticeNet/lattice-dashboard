/**
 * What an operator signed about a service and how it compares with what runs
 * (design 35, slice S3): the difference in the terms of a sentence, the values
 * a signature covers, what can be done with a row, what a baseline takes in,
 * and how the answers of the server are read.
 *
 * The server compares and decides; this file only says what it found. The one
 * comparison made here is between two sets of values the operator was shown,
 * when they changed while a dialog was open.
 *
 * Kept free of Vue so `node --test` covers it directly.
 */
import type {
  FleetService,
  ServiceBaseline,
  ServiceDifference,
  ServiceField,
  ServiceReport,
  ServiceSignItem,
  ServiceSignResult,
  ServiceSnapshot,
  ServiceTotals,
} from "@/lib/api/sovereignTypes";
import type { Incident } from "@/lib/api/types";

import { OFF_BALANCES, isGone, parseListener, serviceListParams, summarizePorts, type PortGroup, type PortReach } from "@/components/services/serviceRosterModel";

/** The most services one request signs. */
export const MAX_SIGNED = 500;
/** The longest note, in characters. */
export const MAX_NOTE = 500;

/* ------------------------------------------------------------------ */
/* Port lists                                                          */
/* ------------------------------------------------------------------ */

type Span = [first: number, last: number];

/** Port runs by where they are bound ("tcp/127.0.0.1"), so neither order nor the way ranges are cut matters. Mirrors portsOf on the server. */
function portSet(list: readonly string[]): Map<string, Span[]> {
  const out = new Map<string, Span[]>();
  for (const raw of list) {
    const listener = parseListener(raw);
    // Not a listener: kept as an address without ports, so a list that has it differs from one without.
    const at = listener ? raw.slice(0, raw.lastIndexOf(":")) : raw;
    const spans = out.get(at) ?? [];
    if (listener) spans.push([listener.first, listener.last]);
    out.set(at, spans);
  }
  for (const [at, spans] of out) out.set(at, joined(spans));
  return out;
}

function joined(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const [first, last] of [...spans].sort((a, b) => a[0] - b[0])) {
    const before = out[out.length - 1];
    if (before && first <= before[1] + 1) before[1] = Math.max(before[1], last);
    else out.push([first, last]);
  }
  return out;
}

function without(spans: readonly Span[], taken: readonly Span[]): Span[] {
  const out: Span[] = [];
  for (const [start, last] of spans) {
    let first = start;
    for (const [from, to] of taken) {
      if (to < first || from > last) continue;
      if (from > first) out.push([first, from - 1]);
      first = to + 1;
    }
    if (first <= last) out.push([first, last]);
  }
  return out;
}

/** What is in `list` and not in `other`, written as the agents write it. */
export function portsMinus(list: readonly string[], other: readonly string[]): string[] {
  const taken = portSet(other);
  const out: string[] = [];
  for (const [at, spans] of portSet(list)) {
    if (!spans.length && !taken.has(at)) out.push(at);
    for (const [first, last] of without(spans, taken.get(at) ?? [])) out.push(`${at}:${first === last ? first : `${first}-${last}`}`);
  }
  return out;
}

interface PortAt {
  reach: PortReach;
  port: string;
}

function portsAt(list: readonly string[]): PortAt[] {
  return summarizePorts(list, Infinity).all.flatMap((group) => group.ports.map((port) => ({ reach: group.reach, port })));
}

/* ------------------------------------------------------------------ */
/* What differs                                                        */
/* ------------------------------------------------------------------ */

/**
 * One thing that differs, as the list says it. A port that was signed on
 * another address is told apart from a new one: a database that moves from
 * loopback to every address has not opened a new port, and it is worse.
 */
export type ServiceChange =
  | { kind: "portNew" | "portClosed" | "portAddress"; port: string }
  | { kind: "portMoved"; port: string; from: PortReach; to: PortReach }
  | { kind: "portAlso" | "portLeft"; port: string; reach: PortReach }
  | { kind: "portsUnknown" }
  | { kind: "value"; field: string; from: string; to: string };

/** The fields in the order they are told: what someone else could reach first. */
const FIELD_ORDER: readonly ServiceField[] = ["listen", "image", "exe", "enabled", "origin", "supervisor"];

const PORT_ORDER: readonly ServiceChange["kind"][] = ["portNew", "portMoved", "portAlso", "portAddress", "portLeft", "portClosed"];

function portChanges(declared: readonly string[], observed: readonly string[]): ServiceChange[] {
  const before = portsAt(declared);
  const after = portsAt(observed);
  const lost = portsAt(portsMinus(declared, observed));
  const gained = portsAt(portsMinus(observed, declared));
  const has = (list: readonly PortAt[], port: string, reach?: PortReach) => list.some((entry) => entry.port === port && (!reach || entry.reach === reach));
  const changes: ServiceChange[] = [];
  const told = new Set<PortAt>();
  for (const { port, reach } of gained) {
    const from = lost.find((entry) => entry.port === port && !told.has(entry));
    if (from) told.add(from);
    if (from && from.reach !== reach) changes.push({ kind: "portMoved", port, from: from.reach, to: reach });
    else if (from || has(before, port, reach)) changes.push({ kind: "portAddress", port });
    else if (has(before, port)) changes.push({ kind: "portAlso", port, reach });
    else changes.push({ kind: "portNew", port });
  }
  for (const entry of lost) {
    if (told.has(entry)) continue;
    const { port, reach } = entry;
    if (has(after, port, reach)) changes.push({ kind: "portAddress", port });
    else changes.push(has(after, port) ? { kind: "portLeft", port, reach } : { kind: "portClosed", port });
  }
  const seen = new Set<string>();
  return changes
    .filter((change) => !seen.has(JSON.stringify(change)) && seen.add(JSON.stringify(change)))
    .sort((a, b) => PORT_ORDER.indexOf(a.kind) - PORT_ORDER.indexOf(b.kind));
}

const listOf = (value: ServiceDifference["declared"]): string[] | null => (Array.isArray(value) ? value : null);
const textOf = (value: ServiceDifference["declared"]): string => (typeof value === "string" ? value : "");

/** Everything that differs, the first being the one a line has room for. */
export function changesOf(differences: readonly ServiceDifference[]): ServiceChange[] {
  const rank = (field: string) => (FIELD_ORDER as readonly string[]).indexOf(field) + 1 || FIELD_ORDER.length + 1;
  return [...differences]
    .sort((a, b) => rank(a.field) - rank(b.field))
    .flatMap((difference): ServiceChange[] => {
      if (difference.field !== "listen") return [{ kind: "value", field: difference.field, ...shortPair(difference.field, textOf(difference.declared), textOf(difference.observed)) }];
      const [declared, observed] = [listOf(difference.declared), listOf(difference.observed)];
      return declared && observed ? portChanges(declared, observed) : [{ kind: "portsUnknown" }];
    });
}

/** Two image names longer than this together leave no room for the second one in a row. */
const PAIR_ROOM = 48;

/**
 * An image without its registry and path, and a digest cut to twelve
 * characters, as long as the two still differ. Of two long names that are the
 * same, only the tags are left, because the tag is what is different.
 */
function shortPair(field: string, from: string, to: string): { from: string; to: string } {
  if (field !== "image") return { from, to };
  const short = (image: string) => image.slice(image.lastIndexOf("/") + 1).replace(/(sha256:[0-9a-f]{12})[0-9a-f]+/, "$1");
  const [a, b] = [short(from), short(to)];
  if (a === b) return { from, to };
  const name = a.slice(0, a.indexOf(":") + 1);
  return name && a.length + b.length > PAIR_ROOM && b.startsWith(name) ? { from: a.slice(name.length), to: b.slice(name.length) } : { from: a, to: b };
}

/* ------------------------------------------------------------------ */
/* Values                                                              */
/* ------------------------------------------------------------------ */

/** What a signature on the row would cover now: the values its `observed_hash` names. */
export function snapshotOf(service: FleetService): ServiceSnapshot {
  const { supervisor, origin, enabled, exe, image } = service;
  return { supervisor, origin, enabled, exe, image, listen: service.truncated ? null : service.ports };
}

/** What was signed, worked out from what runs and what differs: the server sends the difference and not the signed values. */
export function signedSnapshot(service: FleetService): ServiceSnapshot {
  const signed = snapshotOf(service);
  for (const { field, declared } of service.drift ?? []) {
    if (field === "listen") signed.listen = listOf(declared);
    else if (VALUE_FIELDS.some((known) => known === field)) signed[field as Exclude<ServiceField, "listen">] = textOf(declared);
  }
  return signed;
}

/** The compared fields besides the ports, in the order a dialog lists them. */
export const VALUE_FIELDS = ["image", "exe", "enabled", "origin", "supervisor"] as const satisfies readonly ServiceField[];

/** Where two sets of values differ. */
export function differencesOf(from: ServiceSnapshot, to: ServiceSnapshot): ServiceDifference[] {
  const out: ServiceDifference[] = [];
  const same = !from.listen || !to.listen ? from.listen === to.listen : portsMinus(from.listen, to.listen).length + portsMinus(to.listen, from.listen).length === 0;
  if (!same) out.push({ field: "listen", declared: from.listen, observed: to.listen });
  for (const field of VALUE_FIELDS) {
    if ((from[field] ?? "") !== (to[field] ?? "")) out.push({ field, declared: from[field] ?? "", observed: to[field] ?? "" });
  }
  return out;
}

export interface PortColumn {
  /** Ports on this side only. */
  own: PortGroup[];
  /** Entries on this side only that are not listeners the console can read. */
  unread: string[];
}

/** Two port lists side by side: what only one of them has, and how many entries both have. */
export function portColumns(from: readonly string[], to: readonly string[]): { from: PortColumn; to: PortColumn; same: number } {
  const lost = portsMinus(from, to);
  const side = (ports: readonly string[]): PortColumn => {
    const { all, unread } = summarizePorts(ports, Infinity);
    return { own: all, unread };
  };
  return { from: side(lost), to: side(portsMinus(to, from)), same: portsAt(portsMinus(from, lost)).length };
}

/* ------------------------------------------------------------------ */
/* What can be done                                                    */
/* ------------------------------------------------------------------ */

/** What the review dialog is opened for. "view" shows the values and changes nothing. */
export type LedgerAction = "sign" | "accept" | "signAgain" | "retire" | "view";

/** Why a row cannot be signed: it runs as it was signed, its machine no longer has it, or the machine said nothing current about it. */
export type SignBlock = "signed" | "gone" | "unreported";

export function signBlock(service: FleetService): SignBlock | undefined {
  if (isGone(service)) return "gone";
  if (!service.observed_hash) return "unreported";
  return service.balance === "ok" && service.declaration?.state === "declared" ? "signed" : undefined;
}

/** The signature that fits the row: a first one, one over a change, or one that takes back a retirement. */
export function signAction(service: FleetService): Extract<LedgerAction, "sign" | "accept" | "signAgain"> {
  if (!service.declaration) return "sign";
  return service.balance === "drifted" ? "accept" : "signAgain";
}

/**
 * Why nobody can say whether a signed service still runs as signed. "idle": the
 * machine's current list does not have it, which is how a packaged unit that
 * something else starts looks between two runs.
 */
export type UnknownReason = "unreported" | "cut" | "idle" | "values";

export function unknownReason(service: FleetService, now: number): UnknownReason | undefined {
  if (service.balance !== "unknown") return undefined;
  if (service.truncated) return "cut";
  if (service.observed_hash) return "values";
  return Date.parse(service.expires_at ?? "") > now ? "idle" : "unreported";
}

export interface RowAction {
  action: LedgerAction | "undeclare";
  /** Offered and out of reach. */
  blocked?: SignBlock;
}

/** The row's menu for an operator who may sign, only what applies to it. */
export function rowActions(service: FleetService): RowAction[] {
  const actions: RowAction[] = [];
  const block = signBlock(service);
  if (!service.declaration || !block) actions.push({ action: signAction(service), blocked: block });
  else if (block !== "gone") actions.push({ action: "view" });
  if (service.declaration?.state === "declared") actions.push({ action: "retire" });
  if (service.declaration) actions.push({ action: "undeclare" });
  return actions;
}

/** What one press on the row's line opens: the decision it asks for, or only the values for a session that may not sign. */
export function mainAction(service: FleetService, maySign: boolean): LedgerAction {
  if (!maySign) return "view";
  if (isGone(service)) return "retire";
  return signBlock(service) ? "view" : signAction(service);
}

/* ------------------------------------------------------------------ */
/* Selecting and signing several                                       */
/* ------------------------------------------------------------------ */

export function signItems(rows: readonly FleetService[]): ServiceSignItem[] {
  return rows.flatMap((row) => (row.observed_hash && !signBlock(row) ? [{ id: row.id, observed_hash: row.observed_hash }] : []));
}

/** The selection without the rows that left the list or can no longer be signed. The same set when nothing changed. */
export function keptSelection(selected: ReadonlySet<string>, rows: readonly FleetService[]): ReadonlySet<string> {
  if (!selected.size) return selected;
  const kept = new Set(rows.filter((row) => selected.has(row.id) && !signBlock(row)).map((row) => row.id));
  return kept.size === selected.size ? selected : kept;
}

/** The refusal codes the console has words for. */
export const REFUSALS = ["forbidden", "not_found", "repeated", "changed", "no_current_evidence", "list_cut", "packaged_job", "not_declared"] as const;
export type Refusal = (typeof REFUSALS)[number];

export function knownRefusal(code: string | undefined): Refusal | undefined {
  return REFUSALS.find((known) => known === code);
}

export const isSigned = (result: ServiceSignResult): boolean => result.status === 200;

/** The results in the body of a refused request: the call fails when no item was signed, and the body still answers for each. */
export function resultsInError(error: unknown): ServiceSignResult[] | undefined {
  const results = (error as { body?: { results?: unknown } } | undefined)?.body?.results;
  return Array.isArray(results) && results.length > 0 ? (results as ServiceSignResult[]) : undefined;
}

export interface FailedSignature {
  row: FleetService;
  result: ServiceSignResult;
  /** What to send when the operator signs the new values shown with the failure. Only for a service that changed. */
  retry?: ServiceSignItem;
}

/** Splits an answer. An item the server did not answer for counts as failed: it must never pass as signed. */
export function sortResults(rows: readonly FleetService[], results: readonly ServiceSignResult[]): { signed: FleetService[]; failed: FailedSignature[] } {
  const byId = new Map(results.map((result) => [result.id, result] as const));
  const signed: FleetService[] = [];
  const failed: FailedSignature[] = [];
  for (const row of rows) {
    const result = byId.get(row.id) ?? { id: row.id, status: 0 };
    if (isSigned(result)) signed.push(row);
    else failed.push({ row, result, retry: result.error === "changed" && result.observed_hash && result.observed ? { id: row.id, observed_hash: result.observed_hash } : undefined });
  }
  return { signed, failed };
}

/* ------------------------------------------------------------------ */
/* Baseline                                                            */
/* ------------------------------------------------------------------ */

export interface OpenService {
  id: string;
  name: string;
  system: boolean;
  /** Ports beyond this machine, widest reach first. */
  ports: PortGroup[];
}

export interface BaselinePlan {
  baseline: ServiceBaseline;
  /** Services the signature covers, by how they run. Empty when the rows do not add up to the server's own count. */
  byRuns: { supervisor: string; count: number }[];
  /** Signed already and running differently: the baseline accepts these changes. */
  accepts: FleetService[];
  /** Listening beyond this machine, parts of the system too. */
  open: OpenService[];
  /** Services that do not run now, which the baseline leaves out. */
  resting: number;
  /** What was shown, to say what changed when the server refuses it. */
  shown: ReadonlyMap<string, { name: string; hash: string }>;
}

const REACH_BEYOND: readonly PortReach[] = ["any", "public", "private"];

/** A service that runs and is past its start: only then does the server take it into a baseline. */
function isUp(service: FleetService): boolean {
  return service.health === "running" && service.active !== "activating";
}

/**
 * What signing the baseline of one node means, from a report read with the
 * system parts. The server's count includes no packaged one-shot unit, and the
 * report does not say which those are, so the split is left out when it would
 * not add up.
 */
export function baselinePlan(report: Pick<ServiceReport, "services" | "baselines">, nodeId: string): BaselinePlan | undefined {
  const baseline = report.baselines.find((entry) => entry.node_id === nodeId);
  if (!baseline) return undefined;
  const known = report.services.filter((row) => row.node_id === nodeId && row.observed_hash);
  const covered = known.filter((row) => !row.system && isUp(row));
  const counts = new Map<string, number>();
  for (const row of covered) counts.set(row.supervisor, (counts.get(row.supervisor) ?? 0) + 1);
  const open = known
    .filter((row) => row.system || isUp(row))
    .map((row): OpenService => ({ id: row.id, name: row.title || row.name, system: row.system, ports: summarizePorts(row.ports, Infinity).all.filter((group) => REACH_BEYOND.includes(group.reach)) }))
    .filter((service) => service.ports.length > 0)
    .sort((a, b) => Number(a.system) - Number(b.system) || REACH_BEYOND.indexOf(a.ports[0]!.reach) - REACH_BEYOND.indexOf(b.ports[0]!.reach) || a.name.localeCompare(b.name));
  return {
    baseline,
    byRuns: covered.length === baseline.services ? [...counts].map(([supervisor, count]) => ({ supervisor, count })).sort((a, b) => b.count - a.count) : [],
    accepts: covered.filter((row) => row.balance === "drifted" || row.balance === "returned"),
    open,
    resting: known.filter((row) => !row.system && !isUp(row)).length,
    shown: new Map([...covered, ...known.filter((row) => row.system)].map((row) => [row.id, { name: row.title || row.name, hash: row.observed_hash! }])),
  };
}

/** The names of what is new, gone or different between two plans of one node. */
export function planChanges(before: BaselinePlan, after: BaselinePlan): string[] {
  const names: string[] = [];
  for (const [id, { name, hash }] of after.shown) if (before.shown.get(id)?.hash !== hash) names.push(name);
  for (const [id, { name }] of before.shown) if (!after.shown.has(id)) names.push(name);
  return names;
}

/* ------------------------------------------------------------------ */
/* Counts                                                              */
/* ------------------------------------------------------------------ */

/** "38 of 520 signed". A retired service is in neither number. */
export function signedShare(totals: ServiceTotals): { signed: number; of: number } {
  return { signed: totals.declared, of: totals.declared + totals.undeclared };
}

/** The ports in an exposure incident's `result`: "tcp/0.0.0.0:8080, udp/[::]:53 and 3 more". */
export function unexpectedPorts(result: string): { ports: PortAt[]; more: number } {
  const cut = / and (\d+) more$/.exec(result);
  const list = (cut ? result.slice(0, cut.index) : result).split(", ").filter(Boolean);
  return { ports: portsAt(list), more: cut ? Number(cut[1]) : 0 };
}

export type HomeCount = "drifted" | "gone" | "returned" | "unexpected";

/** The counts of Home's card with where each one leads. `unexpected` is left out while the incidents it comes from are not read. */
export function homeCounts(totals: ServiceTotals, incidents: readonly Pick<Incident, "kind" | "state">[] | undefined, stateKey: string): { key: HomeCount; count: number; query: Record<string, string> }[] {
  const params = serviceListParams(stateKey);
  const counts: { key: HomeCount; count: number; query: Record<string, string> }[] = OFF_BALANCES.map((key) => ({ key, count: totals[key], query: { [params.balance]: key } }));
  if (incidents) {
    const count = incidents.filter((incident) => incident.kind === "exposure.unexpected" && (incident.state === "open" || incident.state === "acknowledged")).length;
    // A part of the system can open a port too, and the list leaves those out unless asked.
    counts.push({ key: "unexpected", count, query: { [params.q]: "is:unexpected", [params.system]: "1" } });
  }
  return counts;
}
