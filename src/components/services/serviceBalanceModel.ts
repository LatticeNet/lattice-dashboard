/**
 * What an operator signed about a service and how it compares with what runs
 * (design 35, slice S3): the difference in the terms of a sentence, the values
 * a signature covers, what can be done with a row, what a baseline takes in,
 * and how the answers of the server are read.
 *
 * The server compares, decides what can be signed, and says why not. What it
 * would store (`proposed`) and what was signed (`declaration.snapshot`) come
 * from it whole, so the comparisons made here are between two sets of values
 * that are both known: what a signature changes, and what changed while a
 * dialog was open. That no difference was found never means that a field is as
 * signed: the server skips what it cannot compare.
 *
 * Kept free of Vue so `node --test` covers it directly.
 */
import type {
  FleetService,
  PendingWorkload,
  ServiceBaseline,
  ServiceDifference,
  ServiceField,
  ServiceProposal,
  ServiceReason,
  ServiceReport,
  ServiceSignItem,
  ServiceSignResult,
  ServiceSnapshot,
  SigningReport,
  SigningTotals,
} from "@/lib/api/sovereignTypes";

import { OFF_BALANCES, REACH_ORDER, isGone, parseListener, reachOfHost, serviceListParams, serviceUser, summarizePorts, type PortReach } from "@/components/services/serviceRosterModel";

/** The most services one request signs. */
export const MAX_SIGNED = 500;
/** The longest note, in characters. */
export const MAX_NOTE = 500;

/**
 * The report with its signatures, or undefined when the server is from before
 * signing. Everything about signatures on a page hangs on this one answer; such
 * a server's "declared" only means that an old workload record names the
 * service.
 */
export function signingOf(report: ServiceReport | undefined): SigningReport | undefined {
  return report && Array.isArray(report.baselines) && typeof report.totals.declared === "number" ? (report as SigningReport) : undefined;
}

/** The codes of ServiceReason, each of which has a sentence. */
export const REASONS = [
  "node_silent",
  "source_silent",
  "list_cut",
  "listen_cut",
  "field_missing",
  "not_listed_now",
  "no_units_listed",
  "image_by_id",
  "session_ended",
  "starting",
  "not_running",
  "packaged_job",
  "not_found",
  "withheld",
] as const satisfies readonly ServiceReason[];

export function knownReason(code: string | undefined): ServiceReason | undefined {
  return REASONS.find((known) => known === code);
}

/**
 * What tells a service from the others on its machine: the unit, a Compose
 * service with its project, the container or the process. The title of the
 * catalogue does not, and neither does the name of a Compose service. The uid
 * is apart, because people are shown it in words.
 */
export function serviceIdentity(service: FleetService): { name: string; uid?: string } {
  const uid = serviceUser(service);
  const local = uid === undefined ? service.local_name : service.local_name?.slice(uid.length + 1);
  return { name: local || service.unit || service.name || service.title, uid };
}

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

/** The listeners of one socket address, exactly as the machine reported the address. */
export interface ListenLine {
  /** "tcp/10.0.0.4", "udp/[fe80::1%eth0]"; an entry the console cannot read stands here whole. */
  address: string;
  /** "443", "20000-20999". Empty for an entry that was not read. */
  ports: string[];
  reach?: PortReach;
}

/**
 * A listen list with nothing folded: two addresses of one kind stay two lines,
 * because which of them a service listens on is part of what gets signed.
 * Widest reach first.
 */
export function listenLines(list: readonly string[]): ListenLine[] {
  const rank = (line: ListenLine) => (line.reach ? REACH_ORDER.indexOf(line.reach) : -1);
  return [...portSet(list)]
    .map(([address, spans]): ListenLine => {
      const listener = parseListener(`${address}:1`);
      if (!spans.length || !listener) return { address, ports: [] };
      return { address, ports: spans.map(([first, last]) => (first === last ? String(first) : `${first}-${last}`)), reach: reachOfHost(listener.host) };
    })
    .sort((a, b) => rank(a) - rank(b) || a.address.localeCompare(b.address, undefined, { numeric: true }));
}

/** The first `limit` port entries of a list, address by address, and how many are left out. */
export function firstListeners(list: readonly string[], limit: number): { lines: ListenLine[]; more: number } {
  const lines: ListenLine[] = [];
  let left = limit;
  let more = 0;
  for (const line of listenLines(list)) {
    const size = Math.max(1, line.ports.length);
    if (left > 0) lines.push({ ...line, ports: line.ports.slice(0, left) });
    more += Math.max(0, size - left);
    left = Math.max(0, left - size);
  }
  return { lines, more };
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

/** What the row itself says of these values, for a service that is neither signed nor can be. What gets signed is `proposed`. */
export function snapshotOf(service: FleetService): ServiceSnapshot {
  const { supervisor, origin, enabled, exe, image } = service;
  return { supervisor, origin, enabled, exe, image, listen: service.truncated ? null : service.ports };
}

/** The compared fields besides the ports, in the order a dialog lists them. */
export const VALUE_FIELDS = ["image", "exe", "enabled", "origin", "supervisor"] as const satisfies readonly ServiceField[];

/** Whether the signature on the row was replaced or removed since the row was read. The revision tells, also when one was removed and made anew. */
export function signatureMoved({ proposed }: FleetService, next: ServiceProposal): boolean {
  return next.replaces?.revision !== proposed?.replaces?.revision || next.replaces?.state !== proposed?.replaces?.state;
}

/** Whether signing the row as it is replaces values that were signed before. */
export function acceptsChange(service: FleetService): boolean {
  return service.declaration?.state === "declared" && !!service.proposed && signatureChanges(service, service.proposed).length > 0;
}

/** What storing `next` changes of what the row says was signed. Empty when that signature is no longer the one that is replaced. */
export function signatureChanges(service: FleetService, next: ServiceProposal): ServiceDifference[] {
  const signed = service.declaration?.snapshot;
  return signed && !signatureMoved(service, next) ? differencesOf(signed, next) : [];
}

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

/** Two port lists side by side: what only one of them has, and how many entries both have. */
export function portColumns(from: readonly string[], to: readonly string[]): { from: ListenLine[]; to: ListenLine[]; same: number } {
  const lost = portsMinus(from, to);
  const common = listenLines(portsMinus(from, lost));
  return { from: listenLines(lost), to: listenLines(portsMinus(to, from)), same: common.reduce((count, line) => count + Math.max(1, line.ports.length), 0) };
}

/* ------------------------------------------------------------------ */
/* What can be done                                                    */
/* ------------------------------------------------------------------ */

/** What the review dialog is opened for. "view" shows the values and changes nothing. */
export type LedgerAction = "sign" | "accept" | "signAgain" | "retire" | "view";

/** Why a row is not offered for signing: it runs as it was signed, its machine no longer has it, or the server's reason (ServiceReason). */
export type SignBlock = "signed" | "gone" | (string & {});

export function signBlock(service: FleetService): SignBlock | undefined {
  if (isGone(service)) return "gone";
  if (!service.signable || !service.proposed || !service.observed_hash) return service.signable_reason || "not_found";
  // All that differs is a port in one report, which no signature stores: accepting it would change nothing.
  if (service.balance === "drifted" && service.proposed.seen_once?.length && !acceptsChange(service)) return "starting";
  return service.balance === "ok" && service.declaration?.state === "declared" ? "signed" : undefined;
}

/**
 * The row with what the server answered it would sign now, so a 409 is judged
 * as a freshly opened row is (signBlock). Only for an answer that replaces the
 * same signature. When the values went back to the signed ones, nothing is left
 * to accept; when only a port in one report differs, accepting it would store
 * nothing.
 */
export function withProposal(service: FleetService, proposed: ServiceProposal, observed_hash: string): FleetService {
  const after: FleetService = { ...service, signable: true, signable_reason: undefined, proposed, observed_hash };
  if (service.declaration?.state !== "declared" || (service.balance !== "drifted" && service.balance !== "ok")) return after;
  return { ...after, balance: proposed.seen_once?.length || signatureChanges(service, proposed).length ? "drifted" : "ok" };
}

/** The signature that fits the row: a first one, one over a change, or one that takes back a retirement. */
export function signAction(service: FleetService): Extract<LedgerAction, "sign" | "accept" | "signAgain"> {
  if (!service.declaration) return "sign";
  return service.balance === "drifted" ? "accept" : "signAgain";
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
  // A signed service whose line already says why nothing is known needs no second reason.
  const explained = block === "signed" || block === "gone" || service.balance === "unknown";
  if (!service.declaration || !block || !explained) actions.push({ action: signAction(service), blocked: block });
  if (service.declaration && block && block !== "gone") actions.push({ action: "view" });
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

/** The refusals beside the reasons a service cannot be signed (REASONS). */
export const REFUSALS = ["forbidden", "repeated", "changed", "not_declared"] as const;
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
  /** What to send when the operator signs the new values shown with the failure. Only for a service that changed and can be signed as it is now. */
  retry?: ServiceSignItem;
  /** Why the new values cannot be signed either. */
  block?: SignBlock;
  /** Somebody signed, retired or removed it meanwhile: the decision has to be made again from fresh data. */
  moved?: true;
}

/** Splits an answer. An item the server did not answer for counts as failed: it must never pass as signed. */
export function sortResults(rows: readonly FleetService[], results: readonly ServiceSignResult[]): { signed: FleetService[]; failed: FailedSignature[] } {
  const byId = new Map(results.map((result) => [result.id, result] as const));
  const signed: FleetService[] = [];
  const failed: FailedSignature[] = [];
  for (const row of rows) {
    const result = byId.get(row.id) ?? { id: row.id, status: 0 };
    if (isSigned(result)) {
      signed.push(row);
      continue;
    }
    const { proposed, observed_hash } = result;
    if (result.error !== "changed" || !proposed || !observed_hash) {
      failed.push({ row, result });
      continue;
    }
    if (signatureMoved(row, proposed)) {
      failed.push({ row, result, moved: true });
      continue;
    }
    const block = signBlock(withProposal(row, proposed, observed_hash));
    failed.push(block ? { row, result, block } : { row, result, retry: { id: row.id, observed_hash } });
  }
  return { signed, failed };
}

/* ------------------------------------------------------------------ */
/* Old workload records                                                */
/* ------------------------------------------------------------------ */

export interface WaitingRecord {
  record: PendingWorkload;
  /** The server's word for a record, why its service cannot be signed, or "system_part": the list was read without it. */
  reason: string;
  /** Its service cannot be signed, so taking the record off the list is what is left. False for one that only waits a few minutes or for the system parts. */
  removable: boolean;
}

/**
 * The old records nobody decided on: the services that can be signed now, once
 * each, and the records that have to wait, with the reason.
 */
export function oldRecords(report: Pick<ServiceReport, "services" | "pending">): { ready: FleetService[]; waiting: WaitingRecord[] } {
  const rows = report.pending?.length ? new Map(report.services.map((row) => [row.id, row] as const)) : undefined;
  const ready = new Set<FleetService>();
  const waiting: WaitingRecord[] = [];
  for (const record of report.pending ?? []) {
    if (record.reason !== "needs_signature") {
      waiting.push({ record, reason: record.reason, removable: true });
      continue;
    }
    const row = rows?.get(record.service_id ?? "");
    const block = row && signBlock(row);
    if (row && !block) ready.add(row);
    else if (block !== "signed") waiting.push({ record, reason: block ?? "system_part", removable: !!block && block !== "starting" });
  }
  return { ready: [...ready], waiting };
}

/* ------------------------------------------------------------------ */
/* Baseline                                                            */
/* ------------------------------------------------------------------ */

export interface OpenService {
  row: FleetService;
  /** Where it listens beyond this machine, widest reach first. */
  listen: ListenLine[];
}

/** Open now, and nothing that the baseline can be said to cover. */
export interface UnconfirmedService extends OpenService {
  /** "seenOnce": only the latest report has it, so it is not stored. "unknown": the server does not say, as for a packaged job. */
  why: "seenOnce" | "unknown";
}

export interface BaselinePlan {
  baseline: ServiceBaseline;
  /** Every row of the machine by its id, for the names of what the server lists. */
  rows: ReadonlyMap<string, FleetService>;
  /** The services that get signed. */
  covered: FleetService[];
  byRuns: { supervisor: string; count: number }[];
  /** Signed already and running differently: the baseline accepts these changes. */
  accepts: FleetService[];
  /** What the baseline stores of ports beyond this machine, parts of the system too. Never one that is left out. */
  open: OpenService[];
  /** The other listeners beyond this machine, of services that are not left out. */
  unconfirmed: UnconfirmedService[];
  /** Services that do not run now and stay as they were signed. One that was never signed is left out by name. */
  resting: number;
}

/** A service that runs and is past its start: only then does the server take it into a baseline. */
function isUp(service: FleetService): boolean {
  return service.health === "running" && service.active !== "activating";
}

/** The ports a baseline stores for the row. Undefined when the server does not say: it proposes nothing for a job, and ports kept from the last signature are not what is open. */
const storedPorts = (row: FleetService): readonly string[] | undefined => (row.proposed?.carried_over?.includes("listen") ? undefined : (row.proposed?.listen ?? undefined));
const beyondMachine = (ports: readonly string[]): ListenLine[] => listenLines(ports).filter((line) => line.reach !== "local");

/** What the server takes into a baseline without signing it: where the system parts and the packaged jobs listen. A part that starts at boot and does not run is no news yet. */
const isWatchedOnly = (row: FleetService): boolean => (row.system && !!row.signable && (isUp(row) || row.enabled !== "enabled")) || row.signable_reason === "packaged_job";
const isCovered = (row: FleetService): boolean => !row.system && !!row.signable && isUp(row);

/** What signing the baseline of one node means, from a report read with the system parts. */
export function baselinePlan(report: Pick<ServiceReport, "services" | "baselines">, nodeId: string): BaselinePlan | undefined {
  const baseline = report.baselines?.find((entry) => entry.node_id === nodeId);
  if (!baseline) return undefined;
  const own = report.services.filter((row) => row.node_id === nodeId);
  const covered = own.filter(isCovered);
  const leftOut = new Set(baseline.left_out?.map((entry) => entry.id));
  const counts = new Map<string, number>();
  for (const row of covered) counts.set(row.supervisor, (counts.get(row.supervisor) ?? 0) + 1);
  const reach = (entry: OpenService) => REACH_ORDER.indexOf(entry.listen[0]?.reach ?? "any");
  const listening = <T extends OpenService>(entries: T[]): T[] =>
    entries
      .filter((entry) => entry.listen.length > 0)
      .sort((a, b) => Number(a.row.system) - Number(b.row.system) || reach(a) - reach(b) || serviceIdentity(a.row).name.localeCompare(serviceIdentity(b.row).name));
  const taken = [...covered, ...own.filter(isWatchedOnly)];
  return {
    baseline,
    rows: new Map(own.map((row) => [row.id, row])),
    covered,
    byRuns: [...counts].map(([supervisor, count]) => ({ supervisor, count })).sort((a, b) => b.count - a.count),
    accepts: covered.filter(acceptsChange),
    open: listening(taken.map((row) => ({ row, listen: beyondMachine(storedPorts(row) ?? []) }))),
    unconfirmed: listening(taken.map((row) => ({ row, listen: beyondMachine(portsMinus(row.ports, storedPorts(row) ?? [])), why: storedPorts(row) ? ("seenOnce" as const) : ("unknown" as const) }))),
    resting: own.filter((row) => !row.system && row.signable && !isUp(row) && !leftOut.has(row.id)).length,
  };
}

/** What a baseline would do with each row, in a form two plans can be compared by. */
function treatment(plan: BaselinePlan): Map<string, string> {
  const leftOut = new Map((plan.baseline.left_out ?? []).map((entry) => [entry.id, entry.reason]));
  const out = new Map<string, string>();
  for (const [id, row] of plan.rows) {
    const reason = leftOut.get(id);
    if (reason) out.set(id, `out ${reason}`);
    else if (isCovered(row)) out.set(id, `sign ${row.observed_hash}`);
    else if (isWatchedOnly(row)) {
      const ports = storedPorts(row) ?? row.ports;
      if (beyondMachine(ports).length) out.set(id, `watch ${ports.join()}`);
    }
  }
  return out;
}

/** What is new, gone or different between two plans of one node. */
export function planChanges(before: BaselinePlan, after: BaselinePlan): FleetService[] {
  const [was, is] = [treatment(before), treatment(after)];
  return [...new Set([...is.keys(), ...was.keys()])].filter((id) => was.get(id) !== is.get(id)).flatMap((id) => after.rows.get(id) ?? before.rows.get(id) ?? []);
}

/* ------------------------------------------------------------------ */
/* Counts                                                              */
/* ------------------------------------------------------------------ */

/** The ports in an exposure incident's `result`: "tcp/0.0.0.0:8080, udp/[::]:53 and 3 more". */
export function unexpectedPorts(result: string): { ports: PortAt[]; more: number } {
  const cut = / and (\d+) more$/.exec(result);
  const list = (cut ? result.slice(0, cut.index) : result).split(", ").filter(Boolean);
  return { ports: portsAt(list), more: cut ? Number(cut[1]) : 0 };
}

export type HomeCount = "drifted" | "gone" | "returned" | "unexpected";

/** The counts of Home's card with where each one leads. `unexpected` is left out while the incidents it comes from are not read. */
export function homeCounts(totals: SigningTotals, unexpected: number | undefined, stateKey: string): { key: HomeCount; count: number; query: Record<string, string> }[] {
  const params = serviceListParams(stateKey);
  const counts: { key: HomeCount; count: number; query: Record<string, string> }[] = OFF_BALANCES.map((key) => ({ key, count: totals[key], query: { [params.balance]: key } }));
  // A part of the system can open a port too, and the list leaves those out unless asked.
  if (unexpected !== undefined) counts.push({ key: "unexpected", count: unexpected, query: { [params.q]: "is:unexpected", [params.system]: "1" } });
  return counts;
}
