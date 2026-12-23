/**
 * The service list's query fields (src/lib/query): what a row prints, plus
 * the machine it runs on in the fleet list.
 *
 *   name:nginx -node:edge sort:node
 *   is:public -category:web,proxy
 *
 * Every field reads what the server sent for the row. What it did not send is
 * undefined, so no comparison finds it and `-field:x` keeps it. There is no
 * `host:` and no `cert:`: a row's links lead to other services only, because
 * the server keeps hostnames and certificates out of them.
 *
 * To add a field, add an entry here and its sentence under
 * `fleet.services.query.fields` in both languages.
 *
 * Pure, like the sibling models: no Vue, no i18n.
 */
import type { FleetService } from "@/lib/api/sovereignTypes";
import type { Node } from "@/lib/api/types";
import { compileQuery, type QueryField, type QuerySchema } from "@/lib/query/engine";
import { nodeQueryFields } from "@/lib/query/nodeFields";
import { parseQuery, type QueryNode, type TermNode } from "@/lib/query/syntax";
import { parseBool } from "@/lib/query/values";

import { HEALTH_ORDER, healthOf, isUnmanaged, matchesServiceText, parseListener, serviceState, serviceTexts, serviceUser } from "@/components/services/serviceRosterModel";

/** The categories of the server's catalogue; the list has a word for each. */
export const SERVICE_CATEGORIES = [
  "access",
  "app",
  "containers",
  "database",
  "dns",
  "lattice",
  "monitoring",
  "network",
  "other",
  "proxy",
  "security",
  "system",
  "web",
] as const;
export const SERVICE_RUNS = ["systemd", "user", "compose", "container", "process"] as const;
/** Widest first. */
export const SERVICE_EXPOSURES: readonly FleetService["exposure"][] = ["public", "private", "local", "none", "unknown"];

/** Queries the help offers; each key names the sentence that says what it finds. `fleet`: only where there are several machines. */
export const SERVICE_QUERY_EXAMPLES: readonly { key: string; query: string; fleet?: true }[] = [
  { key: "elsewhere", query: "name:nginx -node:edge sort:node", fleet: true },
  { key: "exposed", query: "is:public -category:web,proxy" },
  { key: "broken", query: "state:failed,flapping sort:-restarts" },
  { key: "containers", query: "port:443,8080 runs:compose,container" },
  { key: "recent", query: "up<1d sort:up" },
  { key: "loose", query: "is:loose -is:declared" },
];

/** What the help's syntax table shows here, in place of the node examples. */
export const SERVICE_QUERY_SAMPLES: Readonly<Record<string, string>> = {
  word: "nginx    :7001",
  contains: "image:postgres",
  exact: "name:=nginx",
  wildcard: "unit:nginx*",
  anyOf: "state:failed,flapping",
  compare: "port>=20000 restarts>100",
  age: "up>30d up<1h",
  flag: "is:public",
  not: "-category:web    NOT runs:process",
  sort: "sort:-up sort:name",
};

const hint = (key: string) => `fleet.services.query.fields.${key}`;

/** Of the shared node fields, the ones that say where a service runs. The others are about the machine itself. */
const MACHINE_FIELDS = ["tag", "group", "region", "provider"] as const;

export interface ServiceQueryOptions {
  /** The fleet list: rows of several machines. Left out on a node's page, where every row is of that node. */
  fleet?: {
    /** The row's node record, when the list of nodes holds it. Left out without such a list, and its fields with it. */
    nodeOf?: (row: FleetService) => Node | undefined;
    /** Left out for a session that may not read groups, and `group:` with it. */
    groupName?: (id: string) => string | undefined;
  };
  /** Whether an open incident is about the row; undefined while that is not known. Left out for a session that may not read incidents. */
  incident?: (row: FleetService) => boolean | undefined;
}

type Field = QueryField<FleetService>;

function machineFields({ nodeOf, groupName }: NonNullable<ServiceQueryOptions["fleet"]>): Field[] {
  if (!nodeOf) return [];
  return nodeQueryFields<FleetService>(nodeOf, { groupName }).filter(({ key }) => (MACHINE_FIELDS as readonly string[]).includes(key) && (key !== "group" || !!groupName));
}

const categoryField: Field = {
  key: "category",
  type: "enum",
  hint: hint("category"),
  values: SERVICE_CATEGORIES,
  get: (row) => row.category,
};

/** First and last port of every listener, the high UDP ones too, as the text search has them. */
function portRanges(row: FleetService): { first: number; last: number }[] {
  return [...row.ports, ...(row.udp_high ?? [])].flatMap((raw) => parseListener(raw) ?? []);
}

/** Whether the service manager starts it at boot. Undefined where that question has no yes or no: a static unit, a container. */
function startsAtBoot(row: FleetService): boolean | undefined {
  switch (row.enabled) {
    case "enabled":
    case "enabled-runtime":
      return true;
    case "disabled":
    case "masked":
    case "masked-runtime":
      return false;
    default:
      return undefined;
  }
}

export function serviceQuerySchema(options: ServiceQueryOptions = {}): QuerySchema<FleetService> {
  const { fleet, incident } = options;
  /** One read of a row's ports for all the keystrokes over it. */
  const ranges = new WeakMap<FleetService, ReturnType<typeof portRanges>>();
  const portsOf = (row: FleetService) => {
    let known = ranges.get(row);
    if (!known) ranges.set(row, (known = portRanges(row)));
    return known;
  };
  const seen =
    (get: (row: FleetService) => string | undefined) =>
    (rows: readonly FleetService[]): string[] =>
      rows.flatMap((row) => get(row) || []);

  const machine: Field[] = fleet
    ? [
        {
          key: "node",
          aliases: ["machine"],
          type: "list",
          hint: hint("node"),
          get: (row) => [row.node_name, row.node_id],
          suggest: seen((row) => row.node_name || row.node_id),
          sort: (row) => row.node_name || row.node_id,
        },
      ]
    : [];

  const service: Field[] = [
    { key: "name", aliases: ["title"], type: "list", hint: hint("name"), get: (row) => [row.title, row.name], suggest: seen((row) => row.title || row.name), sort: (row) => row.title || row.name },
    { key: "unit", type: "string", hint: hint("unit"), get: (row) => row.unit, suggest: seen((row) => row.unit) },
    { key: "kind", type: "string", hint: hint("kind"), get: (row) => row.kind, suggest: seen((row) => row.kind) },
    categoryField,
    {
      key: "runs",
      aliases: ["supervisor"],
      type: "enum",
      hint: hint("runs"),
      values: SERVICE_RUNS,
      valueAliases: { "systemd-user": "user" },
      get: (row) => (row.supervisor === "systemd-user" ? "user" : row.supervisor),
    },
    {
      key: "state",
      aliases: ["health", "status"],
      type: "enum",
      hint: hint("state"),
      values: HEALTH_ORDER,
      // The chip says "Restarting"; the server's word is flapping.
      valueAliases: { restarting: "flapping" },
      get: (row) => healthOf(row.health),
    },
    {
      // A pool holds a thousand ports in one range, so its two ends stand for it in a comparison and `match` looks inside.
      key: "port",
      aliases: ["ports"],
      type: "number",
      hint: hint("port"),
      get: (row) => portsOf(row).flatMap((range) => [range.first, range.last]),
      match: (row, value) => portsOf(row).some((range) => range.first <= Number(value) && Number(value) <= range.last),
    },
    { key: "exposure", type: "enum", hint: hint("exposure"), values: SERVICE_EXPOSURES, get: (row) => row.exposure },
    { key: "exe", type: "string", hint: hint("exe"), get: (row) => row.exe, suggest: seen((row) => row.exe) },
    { key: "image", type: "string", hint: hint("image"), get: (row) => row.image, suggest: seen((row) => row.image) },
    { key: "project", type: "string", hint: hint("project"), get: (row) => row.compose_project, suggest: seen((row) => row.compose_project) },
    {
      key: "user",
      aliases: ["uid"],
      type: "list",
      hint: hint("user"),
      get: (row) => {
        const uid = serviceUser(row);
        return uid === "0" ? ["root", uid] : uid;
      },
      // A uid is a whole number: user:0 is root, not every user with a zero.
      match: (row, value) => (/^\d+$/.test(value) ? serviceUser(row) === value : undefined),
      suggest: seen((row) => (serviceUser(row) === "0" ? "root" : serviceUser(row))),
    },
    // The server leaves the count out both when it is zero and when the machine did not count.
    { key: "restarts", type: "number", hint: hint("restarts"), get: (row) => row.restarts || undefined },
    {
      key: "up",
      aliases: ["uptime"],
      type: "time",
      hint: hint("up"),
      get: (row) => serviceState(row).since,
      // Sorted as a length of time, so sort:-up starts with the longest.
      sort: (row) => {
        const since = serviceState(row).since;
        return since ? -Date.parse(since) : undefined;
      },
    },
    { key: "enabled", type: "bool", hint: hint("enabled"), get: startsAtBoot, sort: false },
  ];

  const flag = (key: string, get: Field["get"], aliases?: readonly string[]): Field => ({ key, aliases, type: "bool", flag: true, hint: hint(key), get, sort: false });
  const known = (row: FleetService) => healthOf(row.health) !== "unknown";
  const flags: Field[] = [
    flag("failed", (row) => (known(row) ? healthOf(row.health) === "failed" : undefined)),
    flag("public", (row) => (row.exposure === "unknown" ? undefined : row.exposure === "public")),
    flag("system", (row) => row.system),
    flag("loose", isUnmanaged),
    flag("declared", (row) => row.ownership === "declared", ["registered"]),
    ...(incident ? [flag("incident", incident)] : []),
    flag("stale", (row) => !known(row)),
  ];

  return {
    fields: [...machine, ...service, ...flags, ...(fleet ? machineFields(fleet) : [])],
    text: serviceTexts,
    // A name or a port, as this list always searched: no fuzzy hits, and broken services keep the lead.
    word: (row, word, quoted) => (quoted ? serviceTexts(row).some((text) => text.toLowerCase().includes(word)) : matchesServiceText(row, word)),
    aliases: {},
  };
}

/* ------------------------------------------------------------------ */
/* What a query needs that the list may not have                       */
/* ------------------------------------------------------------------ */

export interface QueryNeeds {
  /** It asks for system parts, which the server sends only when told to. */
  system: boolean;
  /** It reads a field of the node record (tag, group, region, provider). */
  machine: boolean;
}

const MACHINE_NAMES: ReadonlySet<string> = new Set(machineFields({ nodeOf: () => undefined, groupName: () => undefined }).flatMap((field) => [field.key, ...(field.aliases ?? [])]));
const SYSTEM_CATEGORY: QuerySchema<FleetService> = { fields: [categoryField], text: () => [] };

function asksForSystem(term: TermNode, negated: boolean, source: string): boolean {
  if (term.field === "is") return !negated && term.values.some((value) => value.text.toLowerCase() === "system");
  if (term.field === "system") return term.values.some((value) => parseBool(value.text) === !negated);
  if (term.field !== "category" || negated) return false;
  const compiled = compileQuery(source.slice(term.start, term.end), SYSTEM_CATEGORY);
  return compiled.ok && compiled.query.test({ category: "system" } as FleetService, 0);
}

export function queryNeeds(source: string): QueryNeeds {
  const needs: QueryNeeds = { system: false, machine: false };
  const parsed = parseQuery(source);
  if (!parsed.ok) return needs;
  const walk = (node: QueryNode, negated: boolean): void => {
    if (node.kind === "and" || node.kind === "or") node.items.forEach((item) => walk(item, negated));
    else if (node.kind === "not") walk(node.item, !negated);
    else if (node.kind === "term") {
      needs.machine ||= MACHINE_NAMES.has(node.field);
      needs.system ||= asksForSystem(node, negated, source);
    }
  };
  if (parsed.tree) walk(parsed.tree, false);
  needs.machine ||= parsed.sorts.some((sort) => MACHINE_NAMES.has(sort.field));
  return needs;
}

/* ------------------------------------------------------------------ */
/* Links from before the query language                                */
/* ------------------------------------------------------------------ */

/**
 * The query for an address whose text was written when the search took plain
 * text: `postgres:16` was a piece of an image name and reads as an unknown
 * field now. Text that does not read as a query and did find rows the old way
 * is put in quotes; anything else, a typo in a new query above all, stays as
 * it is with its error. Undefined when nothing changes.
 */
export function plainTextQuery(text: string, rows: readonly FleetService[], schema: QuerySchema<FleetService>): string | undefined {
  if (compileQuery(text, schema).ok || !rows.some((row) => matchesServiceText(row, text))) return undefined;
  return `"${text.trim().replace(/[\\"]/g, "\\$&")}"`;
}
