/**
 * The fields of the list query (src/lib/query) for names.
 *
 *   end:nowhere zone:example.org
 *   machine:edge -is:proxied access:not_known
 *
 * A name with several ways has the values of all of them, so `end:service`
 * finds one that also ends somewhere else, and `-end:service` leaves it out.
 *
 * To add a field, add an entry here and its sentence under
 * `names.query.fields` in both languages. Pure: no Vue, no i18n.
 */
import type { QueryField, QuerySchema } from "@/lib/query/engine";
import type { QueryParamCodec } from "@/composables/useQueryParam";

import { ACCESS_STATES, isKnown } from "../servicePageModel";
import { NAME_CLASSES, classRank, nameTexts, type NameClass, type NameEntry } from "./namesModel";
import { NAMES_PARAMS } from "./namesRoutes";

type Field = QueryField<NameEntry>;

/** The server's words, the ones to look at first in front. */
export const NAME_ENDS = ["nowhere", "not_known", "service", "machine", "outside"] as const;
const END_WORDS: Readonly<Record<string, string>> = { unknown: "not_known", "not-known": "not_known", "not known": "not_known", elsewhere: "outside", 没有去处: "nowhere", 未知: "not_known", 服务: "service", 机器: "machine", 别处: "outside" };

export const NAME_QUERY_EXAMPLES: readonly { key: string; query: string }[] = [
  { key: "nowhere", query: "end:nowhere" },
  { key: "address", query: "reason:address_unknown" },
  { key: "machine", query: "machine:edge -end:service" },
  { key: "zone", query: "zone:example.org is:proxied sort:name" },
  { key: "access", query: "end:service access:none,not_known" },
];

/** What the help's syntax table shows here. A line with an empty sample is left out: no field here is a number or a time. */
export const NAME_QUERY_SAMPLES: Readonly<Record<string, string>> = {
  word: "push    203.0.113.10",
  contains: "zone:example",
  exact: "name:=push.example.org",
  wildcard: "name:push.*",
  anyOf: "end:nowhere,not_known",
  compare: "",
  age: "",
  flag: "is:proxied",
  not: "-type:cname    NOT end:service",
  sort: "sort:zone sort:name",
};

const hint = (key: string) => `names.query.fields.${key}`;
const labels = (entry: NameEntry, kind: string): string[] => entry.ways.flatMap((way) => way.path.flatMap((hop) => (hop.kind === kind ? [hop.label ?? "", hop.id ?? ""] : []))).filter(Boolean);
const shown = (entry: NameEntry, kind: string): string[] => entry.ways.flatMap((way) => way.path.flatMap((hop) => (hop.kind === kind ? (hop.label ?? hop.id ?? []) : [])));
/** A word of a later server is not known, as the filter counts it. */
const knownOr = (words: readonly string[], word: string): string => (isKnown(words, word) ? word : "not_known");
const each = (get: (entry: NameEntry) => readonly string[]) => (entries: readonly NameEntry[]) => [...new Set(entries.flatMap(get))];

const fields: readonly Field[] = [
  { key: "name", aliases: ["host"], type: "string", hint: hint("name"), get: (entry) => entry.name, suggest: each((entry) => [entry.name]) },
  { key: "end", aliases: ["leads"], type: "enum", hint: hint("end"), values: NAME_ENDS, valueAliases: END_WORDS, get: (entry) => entry.ways.map((way) => knownOr(NAME_ENDS, way.end)), sort: (entry) => classRank(entry.ends[0]!) },
  { key: "reason", type: "list", hint: hint("reason"), get: (entry) => entry.ways.flatMap((way) => way.reason ?? []), suggest: each((entry) => entry.ways.flatMap((way) => way.reason ?? [])), sort: false },
  { key: "zone", type: "string", hint: hint("zone"), get: (entry) => entry.zone, suggest: each((entry) => [entry.zone]) },
  { key: "machine", aliases: ["node"], type: "list", hint: hint("machine"), get: (entry) => labels(entry, "machine"), suggest: each((entry) => shown(entry, "machine")), sort: (entry) => shown(entry, "machine")[0] },
  { key: "service", type: "list", hint: hint("service"), get: (entry) => labels(entry, "service"), suggest: each((entry) => shown(entry, "service")), sort: (entry) => shown(entry, "service").pop() },
  { key: "tunnel", type: "list", hint: hint("tunnel"), get: (entry) => labels(entry, "tunnel"), suggest: each((entry) => shown(entry, "tunnel")), sort: false },
  { key: "type", aliases: ["record"], type: "enum", hint: hint("type"), values: ["A", "AAAA", "CNAME"], get: (entry) => entry.ways.map((way) => way.type), sort: false },
  { key: "content", aliases: ["address", "target"], type: "list", hint: hint("content"), get: (entry) => entry.ways.map((way) => way.content), sort: false },
  { key: "access", type: "enum", hint: hint("access"), values: ACCESS_STATES, valueAliases: { unknown: "not_known" }, get: (entry) => entry.ways.map((way) => knownOr(ACCESS_STATES, way.access.state)), sort: false },
  { key: "proxied", type: "bool", flag: true, hint: hint("proxied"), get: (entry) => entry.ways.some((way) => way.proxied), sort: false },
  { key: "wildcard", type: "bool", flag: true, hint: hint("wildcard"), get: (entry) => entry.ways.some((way) => !!way.path[0]?.wildcard) || entry.name.startsWith("*."), sort: false },
];

/** Whether a plain word finds a name. The palette asks the same, so both find the same names. */
export function isNameFoundBy(texts: readonly string[], word: string): boolean {
  return texts.some((text) => text.toLowerCase().includes(word));
}

/** The texts of a name are read once for all the keystrokes over it. */
const read = new WeakMap<NameEntry, string[]>();
export function textsOf(entry: NameEntry): string[] {
  let texts = read.get(entry);
  if (!texts) read.set(entry, (texts = nameTexts(entry)));
  return texts;
}

export const NAMES_SCHEMA: QuerySchema<NameEntry> = {
  fields,
  text: textsOf,
  // A part of a name or an address, never a fuzzy hit, so what leads nowhere keeps the lead.
  word: (entry, word) => isNameFoundBy(textsOf(entry), word),
  aliases: {},
};

/* ------------------------------ the address ------------------------------ */

const firstText = (raw: unknown): string => String((Array.isArray(raw) ? raw[0] : raw) ?? "");
/** Another choice of names starts on its first page. */
const alongside: QueryParamCodec<string>["alongside"] = (query) => delete query[NAMES_PARAMS.page];

export const nameSearchCodec: QueryParamCodec<string> = { parse: firstText, format: (value) => (value.trim() ? value : undefined), alongside };
export const nameRowCodec: QueryParamCodec<string> = { parse: (raw) => firstText(raw).trim().toLowerCase(), format: (value) => value || undefined };
export const nameClassCodec: QueryParamCodec<NameClass | "all"> = {
  parse: (raw) => (NAME_CLASSES.includes(firstText(raw) as NameClass) ? (firstText(raw) as NameClass) : "all"),
  format: (value) => (value === "all" ? undefined : value),
  alongside,
};

