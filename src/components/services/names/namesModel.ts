/**
 * Pure model for the list of names (design 35 S4, part 4): one entry for a
 * name with all of its ways, what comes first, and what the state of the
 * import lets the list claim.
 *
 * Nothing here turns a missing answer into a fact: an end the console does not
 * know is not known, and a part of the import that is not whole is told, since
 * a name that is missing then proves nothing.
 *
 * Kept free of Vue so `node --test` covers it directly.
 */
import type { NameAccess, NameRow, NamesImport, NamesImportPart, ServiceHop } from "@/lib/api";

import { PATH_ENDS, drawPath, hopIdentity, isKnown, keyed, ownDoubts, stopsAtRecord, type DrawnPath } from "../servicePageModel";

/* ------------------------------------------------------------------ */
/* Where names end                                                     */
/* ------------------------------------------------------------------ */

/** The ends a list tells apart, the ones to look at first in front. An address that was not found is apart from a host elsewhere: it can be of a machine that went away, or of one that does not tell its addresses. */
export const NAME_CLASSES = ["nowhere", "address", "not_known", "service", "machine", "outside"] as const;
export type NameClass = (typeof NAME_CLASSES)[number];

export function classOf(way: Pick<NameRow, "end" | "reason">): NameClass {
  if (way.end === "service") return "service";
  if (way.end === "outside" && way.reason === "address_unknown") return "address";
  return isKnown(PATH_ENDS, way.end) ? way.end : "not_known";
}
export const classRank = (end: NameClass): number => NAME_CLASSES.indexOf(end);

export interface NameEntry {
  name: string;
  zone: string;
  /** In the order of the server: by type, content and path. */
  ways: NameRow[];
  /** Each class its ways end in, once, the first one to look at in front. */
  ends: NameClass[];
  /** Cloudflare answers for it, or for a name that it leads to. */
  proxied: boolean;
}

/** One entry for a name, whatever number of records, rules and targets it has. The first to look at come first, each class in the order of the server. */
export function nameEntries(rows: readonly NameRow[]): NameEntry[] {
  const byName = new Map<string, NameRow[]>();
  for (const row of rows) {
    const ways = byName.get(row.name);
    if (ways) ways.push(row);
    else byName.set(row.name, [row]);
  }
  const entries = [...byName].map(([name, ways]): NameEntry => ({
    name,
    zone: ways[0]!.zone,
    ways,
    ends: [...new Set(ways.map(classOf))].sort((a, b) => classRank(a) - classRank(b)),
    proxied: ways.some((way) => !!way.doubt?.includes("proxied")),
  }));
  return entries.sort((a, b) => classRank(a.ends[0]!) - classRank(b.ends[0]!));
}

/** How many names have a way of each class. A name with several counts in each of them, as the filter keeps it. */
export function classCounts(entries: readonly NameEntry[]): Record<NameClass, number> {
  const counts = Object.fromEntries(NAME_CLASSES.map((end) => [end, 0])) as Record<NameClass, number>;
  for (const entry of entries) for (const end of entry.ends) counts[end] += 1;
  return counts;
}

/* ------------------------------------------------------------------ */
/* One name                                                            */
/* ------------------------------------------------------------------ */

const lastOf = (hops: readonly ServiceHop[], kind: string): ServiceHop | undefined => hops.filter((hop) => hop.kind === kind).pop();

/** Why ways of a name do not end at a service. */
export interface Cause {
  key: string;
  reason?: string;
  /** The reason is about a record and its address (RECORD_REASONS). */
  ofRecord: boolean;
  was?: NameRow["was"];
}

/**
 * What an end is about when the name has other ends: requests by their path,
 * all requests but some, records by their type, records by what they say, or
 * only "some" when nothing the server sends tells the ways apart.
 */
export interface Scope {
  kind: "paths" | "except" | "types" | "records" | "some";
  what: string[];
  /** How many records, for the plural. */
  n: number;
}
export const SCOPES = ["paths", "except", "types", "records", "some"] as const satisfies readonly Scope["kind"][];

export interface Destination {
  key: string;
  end: string;
  class: NameClass;
  /** For "nowhere" and "not known" of a name that also ends otherwise. */
  scope?: Scope;
  /** Each reason once; none for a service. */
  causes: Cause[];
  service?: { id: string; label: string };
  machine?: { id: string; label: string };
  /** A host or an address outside. */
  outside?: string;
  /** What makes this end less sure, besides the proxy: a front that is stopped, an address that a machine may have without telling. */
  doubts: string[];
}

/** "Nowhere" and "not known" are no places: a name has each of them once, with every reason. */
const PLACELESS: readonly string[] = ["nowhere", "not_known"];

const recordOf = (way: NameRow): string => `${way.type} ${way.content}`;
const distinct = (ways: readonly NameRow[], of: (way: NameRow) => string): string[] => [...new Set(ways.map(of))];
/** Only the rule without a path, which is the last one and takes what the others leave. */
const isRest = (paths: readonly string[]): boolean => paths.length === 1 && paths[0] === "";
const apart = (some: readonly string[], others: readonly string[]): boolean => !some.some((one) => others.includes(one));

function scopeOf(mine: readonly NameRow[], others: readonly NameRow[]): Scope {
  const n = distinct(mine, recordOf).length;
  const paths = distinct(mine, (way) => way.url_path ?? "");
  const otherPaths = distinct(others, (way) => way.url_path ?? "");
  // Rules by path belong to one record. They are tried in their order, which the
  // answer does not have, and their expressions can overlap. So a path is named
  // only when every rule by path is on one side and the rest on the other.
  if (distinct([...mine, ...others], recordOf).length === 1 && apart(paths, otherPaths)) {
    if (isRest(otherPaths)) return { kind: "paths", what: paths, n };
    if (isRest(paths)) return { kind: "except", what: otherPaths, n };
  }
  const types = distinct(mine, (way) => way.type);
  if (apart(types, distinct(others, (way) => way.type))) return { kind: "types", what: types, n };
  const records = distinct(mine, recordOf);
  if (mine.every((way) => way.content) && apart(records, distinct(others, recordOf))) return { kind: "records", what: records, n };
  return { kind: "some", what: [], n };
}

/** Where a name ends, each place once, the first to look at in front. */
export function destinations(entry: Pick<NameEntry, "ways">): Destination[] {
  const found = new Map<string, Destination>();
  for (const way of entry.ways) {
    const service = way.end === "service" ? lastOf(way.path, "service") : undefined;
    const machine = lastOf(way.path, "machine");
    const outside = way.end === "outside" ? (lastOf(way.path, "outside")?.label ?? way.content) : undefined;
    const cause: Cause = { key: JSON.stringify([way.reason ?? "", stopsAtRecord(way.path), way.was?.node_id ?? ""]), reason: way.reason, ofRecord: stopsAtRecord(way.path), was: way.was };
    const key = PLACELESS.includes(way.end) ? way.end : JSON.stringify([way.end, way.service_id ?? "", way.end === "service" ? "" : (machine?.id ?? ""), outside ?? "", cause.key]);
    const doubts = ownDoubts({ doubt: way.doubt ?? [] });
    const before = found.get(key);
    if (before) {
      before.doubts = [...new Set([...before.doubts, ...doubts])];
      if (before.causes.length && !before.causes.some((known) => known.key === cause.key)) before.causes.push(cause);
      continue;
    }
    found.set(key, {
      key,
      end: way.end,
      class: classOf(way),
      causes: way.end === "service" ? [] : [cause],
      service: way.service_id ? { id: way.service_id, label: service?.label || way.service_id.slice(way.service_id.indexOf("/") + 1) } : undefined,
      machine: machine?.id ? { id: machine.id, label: machine.label || machine.id } : undefined,
      outside,
      doubts,
    });
  }
  for (const place of found.values()) {
    const others = entry.ways.filter((way) => way.end !== place.end);
    if (PLACELESS.includes(place.end) && others.length) place.scope = scopeOf(entry.ways.filter((way) => way.end === place.end), others);
  }
  return [...found.values()].sort((a, b) => classRank(a.class) - classRank(b.class));
}

/** How its records stand to the proxy. One that is not proxied can lead to one that is. */
export function proxyOf(entry: Pick<NameEntry, "ways" | "proxied">): "proxied" | "viaProxied" | "record" {
  if (entry.ways.some((way) => way.proxied)) return "proxied";
  return entry.proxied ? "viaProxied" : "record";
}

/** What Access does with the name, each answer once. Its records can differ in it, since only a proxied one passes Cloudflare. */
export function accessesOf(entry: Pick<NameEntry, "ways">): NameAccess[] {
  return [...new Map(entry.ways.map(({ access }) => [JSON.stringify([access.state, access.reason, access.app]), access] as const)).values()];
}

export interface DrawnWay extends DrawnPath {
  row: NameRow;
  /** Of the rule without a path: the rules of the same record that take these paths first. */
  except: string[];
  /** Of a rule by path: another one of the same record can come first and take some of its requests. */
  preceded: boolean;
  /** The same requests also end otherwise, and nothing tells which of them. */
  shared: boolean;
}

/** Every way of a name as the path of a service's page draws one, with Access on its first step. */
export function drawnWays(entry: Pick<NameEntry, "ways">): DrawnWay[] {
  return keyed(entry.ways, (way) => [way.type, way.content, way.url_path, way.end, ...way.path.map(hopIdentity)]).map(({ key, entry: row }) => {
    const [first, ...rest] = row.path;
    const drawn = drawPath({ name: row.name, end: row.end, reason: row.reason, doubt: row.doubt, hops: first ? [{ ...first, access: row.access }, ...rest] : [] }, key);
    const end = drawn.steps[drawn.steps.length - 1];
    if (row.was && end?.kind === "end") end.was = row.was;
    const same = entry.ways.filter((way) => recordOf(way) === recordOf(row));
    const paths = distinct(same, (way) => way.url_path ?? "").filter(Boolean);
    const except = row.url_path ? [] : paths;
    const preceded = !!row.url_path && paths.length > 1;
    const shared = same.some((way) => (way.url_path ?? "") === (row.url_path ?? "") && way.end !== row.end);
    return { ...drawn, row, except, preceded, shared };
  });
}

/** What a search without a field reads: the name, what its records say, and every step by its label. */
export function nameTexts(entry: Pick<NameEntry, "name" | "ways">): string[] {
  return [...new Set([entry.name, ...entry.ways.flatMap((way) => [way.content, ...way.path.map((hop) => hop.label ?? "")])])].filter(Boolean);
}

/** The one service that every way of a name ends at. */
export function onlyService(entry: Pick<NameEntry, "ways">): string | undefined {
  const [first] = entry.ways;
  return first?.service_id && entry.ways.every((way) => way.end === "service" && way.service_id === first.service_id) ? first.service_id : undefined;
}

/* ------------------------------------------------------------------ */
/* The import                                                          */
/* ------------------------------------------------------------------ */

export const IMPORT_STATES = ["off", "refused", "never", "ok", "partial", "failed"] as const;
export const OFF_CODES = ["not_configured", "token_file_missing", "token_file_empty"] as const;
export const REFUSED_CODES = ["token_file_mode", "token_file_owner", "token_file_unreadable", "token_file_invalid"] as const;
export const IMPORT_PARTS = ["zones", "records", "tunnels", "tunnel_rules", "tunnel_connectors", "access"] as const;
export const PART_PROBLEMS = ["denied", "failed", "cut", "never", "old"] as const;

/** Without a token that can be used nothing is read, and asking for it is refused. */
export const isImportStopped = (state: Pick<NamesImport, "status">): boolean => state.status === "off" || state.status === "refused";
/** A read is running or due at once: the server names the next one only when it is not. */
export const isImportBusy = (state: NamesImport): boolean => state.running || (!isImportStopped(state) && !state.next_at);

/** What is wrong with a part, undefined for one that is whole and current. */
export const problemOf = (part: NamesImportPart): string | undefined => (part.status !== "ok" ? part.status : part.old ? "old" : undefined);

export interface ImportNote {
  key: string;
  part: string;
  problem: string;
  zones: string[];
  tunnels: string[];
  /** The oldest content among the parts of the note; left out when one of them holds nothing. */
  readAt?: string;
  triedAt?: string;
  old: boolean;
  code?: number;
  message?: string;
}

/** Nothing is wrong with any part but its age: one sentence says it of all of them. The oldest content, or undefined. */
export function allOld(state: Pick<NamesImport, "parts">): string | undefined {
  const parts = state.parts ?? [];
  if (parts.length < 2 || !parts.every((part) => problemOf(part) === "old" && part.read_at)) return undefined;
  return parts.map((part) => part.read_at!).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
}

/** The parts that are not whole. Those that say the same, such as the rules of forty tunnels one token may not read, are one note. */
export function importNotes(state: Pick<NamesImport, "parts">): ImportNote[] {
  const notes = new Map<string, ImportNote>();
  for (const part of state.parts ?? []) {
    const problem = problemOf(part);
    if (!problem) continue;
    const key = JSON.stringify([part.part, problem, part.code ?? 0, part.message ?? "", !!part.read_at, !!part.old]);
    const note = notes.get(key) ?? { key, part: part.part, problem, zones: [], tunnels: [], readAt: part.read_at, triedAt: part.tried_at, old: !!part.old, code: part.code, message: part.message };
    note.zones = [...new Set([...note.zones, ...(part.zones ?? [])])];
    if (part.tunnel) note.tunnels.push(part.tunnel.label || part.tunnel.id);
    if (part.read_at && note.readAt && Date.parse(part.read_at) < Date.parse(note.readAt)) note.readAt = part.read_at;
    notes.set(key, note);
  }
  return [...notes.values()];
}

/** How many zones the token can read, or at least; undefined while the list of zones was never read. */
export function zoneCount(state: Pick<NamesImport, "parts">): { n: number; atLeast: boolean } | undefined {
  const zones = state.parts?.find((part) => part.part === "zones");
  return zones?.read_at && zones.count !== undefined ? { n: zones.count, atLeast: zones.status === "cut" } : undefined;
}
