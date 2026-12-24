/**
 * The service list's query fields (src/lib/query): what a row prints, plus
 * the machine it runs on in the fleet list.
 *
 *   name:nginx -node:edge sort:node
 *   is:public -category:web,proxy
 *
 * Every field reads what the server sent for the row. What it did not send is
 * undefined, so no comparison finds it and `-field:x` keeps it. A row has no
 * hostnames of its own: `host:` reads them from the index of the palette, which
 * the list asks for when a query needs it. There is no `cert:`.
 *
 * To add a field, add an entry here and its sentence under
 * `fleet.services.query.fields` in both languages.
 *
 * Pure, like the sibling models: no Vue, no i18n.
 */
import type { FleetService, ServiceBalance } from "@/lib/api/sovereignTypes";
import type { Node } from "@/lib/api/types";
import { compileQuery, type QueryField, type QuerySchema } from "@/lib/query/engine";
import { nodeQueryFields } from "@/lib/query/nodeFields";
import { parseQuery, type QueryNode, type TermNode } from "@/lib/query/syntax";
import { parseBool } from "@/lib/query/values";

import { HEALTH_ORDER, hasState, healthOf, isFoundBy, isGone, isUnmanaged, knownSupervisor, matchesServiceText, parseListener, serviceState, serviceTexts, serviceUser } from "@/components/services/serviceRosterModel";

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

/** The server's words, the ones that ask for a decision first. */
export const SERVICE_BALANCES: readonly ServiceBalance[] = ["drifted", "gone", "returned", "undeclared", "ok", "unknown"];
/** The words the list prints, in both languages, for the server's. */
const BALANCE_WORDS: Readonly<Record<string, ServiceBalance>> = {
  signed: "ok",
  changed: "drifted",
  missing: "gone",
  back: "returned",
  "back-again": "returned",
  "back again": "returned",
  unsigned: "undeclared",
  "not-signed": "undeclared",
  "not signed": "undeclared",
  "not-known": "unknown",
  "not known": "unknown",
  已登记: "ok",
  有变化: "drifted",
  不见了: "gone",
  又出现了: "returned",
  未登记: "undeclared",
  未知: "unknown",
};
/** The fields a difference can be in. The server says "listen" for the ports. */
export const SERVICE_DRIFTS = ["ports", "image", "exe", "enabled", "origin", "supervisor"] as const;

/** Queries the help offers; each key names the sentence that says what it finds. `fleet`: only where there are several machines. `signing`: only for a server that keeps signatures, or only for one that does not. `names`: only where `host:` is a field. */
export const SERVICE_QUERY_EXAMPLES: readonly { key: string; query: string; fleet?: true; signing?: boolean; names?: true }[] = [
  { key: "elsewhere", query: "name:nginx -node:edge sort:node", fleet: true },
  { key: "exposed", query: "is:public -category:web,proxy" },
  { key: "broken", query: "state:failed,flapping sort:-restarts" },
  { key: "containers", query: "port:443,8080 runs:compose,container" },
  { key: "recent", query: "up<1d sort:up" },
  { key: "loose", query: "is:loose -is:declared", signing: true },
  { key: "looseRegistered", query: "is:loose -is:declared", signing: false },
  { key: "off", query: "balance:changed,missing,back sort:balance", signing: true },
  { key: "opened", query: "drift:ports is:public", signing: true },
  { key: "host", query: "host:example.org sort:name", names: true },
];

/** What the help's syntax table shows here, in place of the node examples. */
export const SERVICE_QUERY_SAMPLES: Readonly<Record<string, string>> = {
  word: "nginx    :7001",
  contains: "image:postgres",
  exact: "name:=nginx",
  wildcard: "unit:nginx*",
  anyOf: "state:failed,flapping",
  compare: "port>=20000 restarts>100",
  age: "up>1h up<30d",
  flag: "is:public",
  not: "-category:web    NOT runs:process",
  sort: "sort:-up sort:name",
};

const hint = (key: string) => `fleet.services.query.fields.${key}`;

/** Of the shared node fields, the ones that say where a service runs. The others are about the machine itself. */
const MACHINE_FIELDS = ["tag", "group", "region", "provider"] as const;

export interface ServiceQueryOptions {
  /** False for a server from before signing: the fields about signatures are left out, and `declared` means registered. */
  signing?: boolean;
  /** The fleet list: rows of several machines. Left out on a node's page, where every row is of that node. */
  fleet?: {
    /** The row's node record, when the list of nodes holds it. Left out without such a list, and its fields with it. */
    nodeOf?: (row: FleetService) => Node | undefined;
    /** Left out for a session that may not read groups, and `group:` with it. */
    groupName?: (id: string) => string | undefined;
    /** What an operator called the service (signedNames). */
    signedName?: (row: FleetService) => string | undefined;
  };
  /** The names that lead to the row; undefined while that is not known. Left out, and `host:` with it, for a session that may not read them and on a server that does not have them. */
  names?: (row: FleetService) => readonly string[] | undefined;
  /** Whether an open incident says that the row listens on a port nobody signed; as `incident`. */
  unexpected?: (row: FleetService) => boolean | undefined;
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

/**
 * Whether the service manager starts it at boot. Undefined where that question
 * has no yes or no: a static unit, a container, and a unit enabled or masked
 * for this run only, whose setting is gone after the boot.
 */
function startsAtBoot(row: FleetService): boolean | undefined {
  switch (row.enabled) {
    case "enabled":
      return true;
    case "disabled":
    case "masked":
      return false;
    default:
      return undefined;
  }
}

const signatureFields: readonly Field[] = [
  { key: "balance", aliases: ["signature"], type: "enum", hint: hint("balance"), values: SERVICE_BALANCES, valueAliases: BALANCE_WORDS, get: (row) => row.balance },
  {
    key: "drift",
    aliases: ["change"],
    type: "enum",
    hint: hint("drift"),
    values: SERVICE_DRIFTS,
    valueAliases: { listen: "ports", port: "ports", program: "exe", boot: "enabled" },
    get: (row) => row.drift?.map(({ field }) => (field === "listen" ? "ports" : field)),
  },
];

export function serviceQuerySchema(options: ServiceQueryOptions = {}): QuerySchema<FleetService> {
  const { fleet, incident, names, unexpected, signing = true } = options;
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
        // The command palette leads here with it, so both have to find the same services.
        { key: "any", type: "string", hint: hint("any"), get: () => undefined, match: (row, value) => isFoundBy(row, value, fleet.signedName?.(row)), sort: false },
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
      // One that is gone, or that its machine withholds, has no live state, whatever the server fills in.
      get: (row) => (hasState(row) ? healthOf(row.health) : undefined),
    },
    ...(signing ? signatureFields : []),
    {
      // A pool holds a thousand ports in one range, so its two ends stand for it in a comparison and `match` looks inside.
      key: "port",
      aliases: ["ports"],
      type: "number",
      hint: hint("port"),
      get: (row) => portsOf(row).flatMap((range) => [range.first, range.last]),
      match: (row, value) => {
        const port = Number(value);
        return Number.isInteger(port) && portsOf(row).some((range) => range.first <= port && port <= range.last);
      },
    },
    ...(names ? [{ key: "host", aliases: ["hostname"], type: "list", hint: hint("host"), get: names, suggest: (rows) => rows.flatMap((row) => names(row) ?? []) } satisfies Field] : []),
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
  const known = (row: FleetService) => hasState(row) && healthOf(row.health) !== "unknown";
  const flags: Field[] = [
    flag("failed", (row) => (known(row) ? healthOf(row.health) === "failed" : undefined)),
    flag("public", (row) => (row.exposure === "unknown" ? undefined : row.exposure === "public")),
    flag("system", (row) => row.system),
    // An older agent does not say what runs the service, which is no evidence that something does.
    flag("loose", (row) => (knownSupervisor(row.supervisor) ? isUnmanaged(row) : undefined)),
    ...(signing
      ? [
          flag("declared", (row) => row.ownership === "declared", ["signed", "registered"]),
          flag("drifted", (row) => row.balance === "drifted", ["changed"]),
          flag("gone", isGone, ["missing"]),
          ...(unexpected ? [flag("unexpected", unexpected)] : []),
        ]
      : [{ ...flag("declared", (row) => row.ownership === "declared", ["registered"]), hint: hint("registered") }]),
    ...(incident ? [flag("incident", incident)] : []),
    flag("stale", (row) => hasState(row) && !known(row)),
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
  /** It reads group names. */
  group: boolean;
  /** It asks whether an incident is open. */
  incident: boolean;
  /** It reads the names that lead to a service. */
  host: boolean;
}

const namesOf = (fields: readonly Field[]): ReadonlySet<string> => new Set(fields.flatMap((field) => [field.key, ...(field.aliases ?? [])]));
const ALL_MACHINE_FIELDS = machineFields({ nodeOf: () => undefined, groupName: () => undefined });
const MACHINE_NAMES = namesOf(ALL_MACHINE_FIELDS);
const GROUP_NAMES = namesOf(ALL_MACHINE_FIELDS.filter((field) => field.key === "group"));
const SYSTEM_CATEGORY: QuerySchema<FleetService> = { fields: [categoryField], text: () => [] };

const namesFlag = (term: TermNode, flag: string) => term.field === "is" && term.values.some((value) => value.text.toLowerCase() === flag);

function asksForSystem(term: TermNode, negated: boolean, source: string): boolean {
  if (term.field === "is") return !negated && namesFlag(term, "system");
  if (term.field === "system") return term.values.some((value) => parseBool(value.text) === !negated);
  if (term.field !== "category" || negated) return false;
  const compiled = compileQuery(source.slice(term.start, term.end), SYSTEM_CATEGORY);
  return compiled.ok && compiled.query.test({ category: "system" } as FleetService, 0);
}

export function queryNeeds(source: string): QueryNeeds {
  const needs: QueryNeeds = { system: false, machine: false, group: false, incident: false, host: false };
  const parsed = parseQuery(source);
  if (!parsed.ok) return needs;
  const readsField = (name: string): void => {
    needs.machine ||= MACHINE_NAMES.has(name);
    needs.group ||= GROUP_NAMES.has(name);
    needs.host ||= name === "host" || name === "hostname";
  };
  const walk = (node: QueryNode, negated: boolean): void => {
    if (node.kind === "and" || node.kind === "or") node.items.forEach((item) => walk(item, negated));
    else if (node.kind === "not") walk(node.item, !negated);
    else if (node.kind === "term") {
      readsField(node.field);
      for (const flag of ["incident", "unexpected"]) needs.incident ||= node.field === flag || namesFlag(node, flag);
      needs.system ||= asksForSystem(node, negated, source);
    }
  };
  if (parsed.tree) walk(parsed.tree, false);
  for (const sort of parsed.sorts) readsField(sort.field);
  return needs;
}

/** A read beside the services, as useAsyncData holds it. */
interface SideRead {
  data: { value: unknown };
  error: { value: unknown };
}

/**
 * Whether the rows a query keeps can still change because a read it depends on
 * has not answered. A read that failed has answered: its values stay unknown.
 * A read the session does not make is left out.
 */
export function queryPending(needs: QueryNeeds, reads: { nodes?: SideRead; groups?: SideRead; incidents?: SideRead; names?: SideRead }): boolean {
  const out = (read: SideRead | undefined) => !!read && read.data.value === undefined && !read.error.value;
  return (needs.machine && out(reads.nodes)) || (needs.group && out(reads.groups)) || (needs.incident && out(reads.incidents)) || (needs.host && out(reads.names));
}

/* ------------------------------------------------------------------ */
/* Links from before the query language                                */
/* ------------------------------------------------------------------ */

/**
 * Quotes for a text that is a mistake as a query and finds rows as plain text:
 * `postgres:16` is a piece of an image name and reads as an unknown field.
 * Anything else, a typo in a query above all, stays as it is with its error.
 * Undefined when nothing changes.
 *
 * It does not restore every address from before the query language. A text
 * that reads as a query is one: `-agent` leaves agents out, and `node:22` is
 * the machine and not the image. No page ever wrote such an address itself.
 */
export function plainTextQuery(text: string, rows: readonly FleetService[], schema: QuerySchema<FleetService>): string | undefined {
  if (compileQuery(text, schema).ok || !rows.some((row) => matchesServiceText(row, text))) return undefined;
  return `"${text.trim().replace(/[\\"]/g, "\\$&")}"`;
}
