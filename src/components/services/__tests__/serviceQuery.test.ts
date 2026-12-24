import assert from "node:assert/strict";
import { test } from "node:test";

import type { FleetService } from "../../../lib/api/sovereignTypes.ts";
import type { Node } from "../../../lib/api/types.ts";
import { applyQuery, compileQuery, describeFields, type QuerySchema } from "../../../lib/query/engine.ts";
import enFleet from "../../../i18n/locales/en/fleet.ts";
import enFrame from "../../../i18n/locales/en/frame.ts";
import zhFleet from "../../../i18n/locales/zh-CN/fleet.ts";
import zhFrame from "../../../i18n/locales/zh-CN/frame.ts";
import { SERVICE_CATEGORIES, SERVICE_QUERY_EXAMPLES, SERVICE_QUERY_SAMPLES, plainTextQuery, queryNeeds, queryPending, serviceQuerySchema } from "../serviceQuery.ts";
import { filterServices, healthCounts, matchesServiceText, narrowServices, sortServices } from "../serviceRosterModel.ts";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(NOW - ms).toISOString();

/** A row by the short name the assertions use, which is its id. */
function svc(id: string, over: Partial<FleetService> = {}): FleetService {
  return {
    id,
    node_id: "node_001",
    node_name: "edge-01",
    name: `${id}.service`,
    title: `${id}.service`,
    unit: `${id}.service`,
    kind: "",
    category: "other",
    system: false,
    supervisor: "systemd",
    health: "running",
    ports: [],
    exposure: "none",
    ownership: "observed",
    balance: "undeclared",
    observed_at: ago(40_000),
    links: [],
    ...over,
  };
}

const APP = { node_id: "node_002", node_name: "app-2" };
const GHOST = { node_id: "node_099", node_name: "db-1" };

const nginx = svc("nginx", { title: "nginx", kind: "nginx", category: "web", exe: "nginx", enabled: "enabled", ports: ["tcp/0.0.0.0:80", "tcp/[::]:443"], exposure: "public", since: ago(30 * 24 * HOUR), ownership: "declared", balance: "drifted", drift: [{ field: "listen", declared: ["tcp/0.0.0.0:80"], observed: ["tcp/0.0.0.0:80", "tcp/[::]:443"] }] });
const pool = svc("pool", { exe: "relayd", enabled: "disabled", ports: ["tcp/127.0.0.1:25300-26365"], exposure: "local", udp_high: ["udp/0.0.0.0:51820"], since: ago(2 * HOUR), restarts: 3 });
const loop = svc("loop", { health: "flapping", restarts: 140_000, enabled: "static" });
const postgres = svc("postgres", { ...APP, name: "shop-db-1", unit: undefined, title: "PostgreSQL", kind: "postgres", category: "database", supervisor: "compose", compose_project: "shop", image: "postgres:16", ports: ["tcp/10.0.0.4:5432"], exposure: "private", since: ago(HOUR / 2) });
const importer = svc("importer", { ...APP, name: "importer", unit: undefined, title: "importer", supervisor: "container", image: "registry.example.org:5000/importer:7", health: "failed", since: ago(HOUR) });
const sync = svc("sync", { ...APP, supervisor: "systemd-user", local_name: "1000/sync.service" });
const croc = svc("croc", { ...APP, name: "croc", unit: undefined, title: "croc", supervisor: "process", local_name: "0/croc", exe: "croc", ports: ["tcp/0.0.0.0:9009"], exposure: "public" });
const quiet = svc("quiet", { ...GHOST, health: "unknown", exposure: "unknown" });
const cron = svc("cron", { title: "Job scheduler", kind: "cron", category: "system", system: true });
const ROWS = [nginx, pool, loop, postgres, importer, sync, croc, quiet, cron];

const NODES = new Map<string, Node>([
  ["node_001", { id: "node_001", name: "edge-01", role: "relay", tags: ["edge", "eu"], group_ids: ["g1"], geo: { country: "DE", region: "Hesse", city: "Frankfurt", provider: "Example Cloud", asn: 64500 } } as Node],
  ["node_002", { id: "node_002", name: "app-2", tags: ["lab"], group_ids: [] } as unknown as Node],
]);
const FLEET = serviceQuerySchema({
  fleet: { nodeOf: (row) => NODES.get(row.node_id), groupName: (id) => ({ g1: "front doors" })[id] },
  incident: (row) => row === loop,
  unexpected: (row) => row === croc,
  names: (row) => (row === nginx ? ["push.example.org", "bark.example.org"] : row === pool ? [] : undefined),
});
const NODE_PAGE = serviceQuerySchema({ incident: () => false, names: () => undefined });

function find(query: string, schema: QuerySchema<FleetService> = FLEET, rows: readonly FleetService[] = ROWS): string[] {
  const compiled = compileQuery(query, schema);
  assert.ok(compiled.ok, `${query}: ${compiled.ok ? "" : compiled.error.code}`);
  return applyQuery(rows, compiled.query, NOW).map((row) => row.id);
}
const errorOf = (query: string, schema: QuerySchema<FleetService> = FLEET) => {
  const compiled = compileQuery(query, schema);
  return compiled.ok ? undefined : compiled.error;
};
const but = (...left: string[]) => ROWS.map((row) => row.id).filter((id) => !left.includes(id));

/* ------------------------------ fields ------------------------------- */

test("every field finds the rows whose printed facts say so", () => {
  const cases: [string, string[]][] = [
    ["any:app", ["postgres", "importer", "sync", "croc"]],
    ["node:app", ["postgres", "importer", "sync", "croc"]],
    ["node:=node_001", ["nginx", "pool", "loop", "cron"]],
    ["name:postgresql", ["postgres"]],
    ["name:shop-db", ["postgres"]],
    ["unit:ng*", ["nginx"]],
    ["kind:postgres", ["postgres"]],
    ["category:web,database", ["nginx", "postgres"]],
    ["runs:systemd", ["nginx", "pool", "loop", "quiet", "cron"]],
    ["runs:user", ["sync"]],
    ["runs:compose OR runs:container", ["postgres", "importer"]],
    ["runs:process", ["croc"]],
    ["state:restarting", ["loop"]],
    ["port:5432", ["postgres"]],
    ["balance:changed", ["nginx"]],
    ["drift:ports", ["nginx"]],
    ["exposure:private,local", ["pool", "postgres"]],
    ["exe:relayd", ["pool"]],
    ["image:postgres", ["postgres"]],
    ["project:shop", ["postgres"]],
    ["user:1000", ["sync"]],
    ["user:root", ["croc"]],
    ["restarts>100", ["loop"]],
    ["up>7d", ["nginx"]],
    ["up<1h", ["postgres"]],
    ["enabled:yes", ["nginx"]],
    ["enabled:no", ["pool"]],
    ["is:failed", ["importer"]],
    ["is:public", ["nginx", "croc"]],
    ["is:system", ["cron"]],
    ["is:loose", ["croc"]],
    ["is:declared", ["nginx"]],
    ["is:incident", ["loop"]],
    ["is:drifted", ["nginx"]],
    ["is:gone", []],
    ["is:unexpected", ["croc"]],
    ["is:stale", ["quiet"]],
    ["host:push.example.org", ["nginx"]],
    ["tag:edge", ["nginx", "pool", "loop", "cron"]],
    ['group:"front doors"', ["nginx", "pool", "loop", "cron"]],
    ["region:frankfurt", ["nginx", "pool", "loop", "cron"]],
    ["provider:example", ["nginx", "pool", "loop", "cron"]],
  ];
  for (const [query, ids] of cases) assert.deepEqual(find(query), ids, query);
  // Nothing in the schema is without a case above, so a new field needs one.
  const tried = new Set(cases.flatMap(([query]) => [...query.matchAll(/(is:\w+)|(\w+)[:<>]/g)].map((match) => match[1] ?? match[2])));
  assert.deepEqual(FLEET.fields.map((field) => (field.flag ? `is:${field.key}` : field.key)).filter((name) => !tried.has(name)), []);
});

test("a port matches inside its range, and compares by the ends of the range", () => {
  assert.deepEqual(find("port:25999"), ["pool"]);
  assert.deepEqual(find("port:26366"), []);
  assert.deepEqual(find("port:51820"), ["pool"], "the high UDP ports count, as they do for :51820");
  assert.deepEqual(find("port:443,5432"), ["nginx", "postgres"]);
  assert.deepEqual(find("port>=26365 -port:51820"), []);
  assert.deepEqual(find("port>20000"), ["pool"]);
  assert.deepEqual(find("port<100"), ["nginx"]);
  const range = [{ ...pool, udp_high: undefined }];
  assert.deepEqual([find("port>26000", FLEET, range).length, find("port>26365", FLEET, range).length], [1, 0]);
  assert.deepEqual([find("port<25301", FLEET, range).length, find("port<25300", FLEET, range).length], [1, 0]);
  assert.equal(errorOf("port:https")?.code, "badNumber");
  assert.deepEqual([find("port:25999.5"), find("port:=25999.5"), find("port:443.5,443")], [[], [], ["nginx"]], "no port has a fraction");
  assert.deepEqual(find("port>0 sort:port"), ["nginx", "postgres", "croc", "pool"]);
});

test("a withheld service has no state to find: neither without a recent report nor in any other", () => {
  const rows = [svc("withheld", { health: "unknown", balance: "unknown", balance_reason: "withheld", ownership: "declared" }), svc("quiet", { health: "unknown", balance: "unknown", balance_reason: "node_silent", ownership: "declared" })];
  for (const query of ["state:unknown", "is:stale"]) assert.deepEqual(find(query, FLEET, rows), ["quiet"], query);
  assert.deepEqual(find("balance:unknown", FLEET, rows), ["withheld", "quiet"]);
});

test("balance and drift take the server's words and the ones on screen, in both languages", () => {
  const rows = [
    svc("ok", { balance: "ok", ownership: "declared" }),
    svc("port", { balance: "drifted", ownership: "declared", drift: [{ field: "listen", declared: [], observed: ["tcp/0.0.0.0:80"] }, { field: "image", declared: "a:1", observed: "a:2" }] }),
    svc("gone", { balance: "gone", ownership: "declared", health: "stopped" }),
    svc("back", { balance: "returned", ownership: "retired" }),
    svc("new", { balance: "undeclared" }),
    svc("quiet", { balance: "unknown", ownership: "declared", health: "unknown" }),
  ];
  const words: Record<string, string[]> = {
    ok: ["ok", "signed", "已登记"],
    port: ["drifted", "changed", "有变化"],
    gone: ["gone", "missing", "不见了"],
    back: ["returned", "back", "back-again", '"back again"', "又出现了"],
    new: ["undeclared", "unsigned", "not-signed", "未登记"],
    quiet: ["unknown", "not-known", "未知"],
  };
  for (const [id, list] of Object.entries(words)) for (const word of list) assert.deepEqual(find(`balance:${word}`, FLEET, rows), [id], word);
  for (const word of ["ports", "listen", "image", "exe,ports"]) assert.deepEqual(find(`drift:${word}`, FLEET, rows), ["port"], word);
  assert.deepEqual(find("drift:enabled", FLEET, rows), []);
  assert.deepEqual(find("is:signed", FLEET, rows), ["ok", "port", "gone", "quiet"], "a signature stays one whatever happened since");
  assert.deepEqual(find("is:missing", FLEET, rows), ["gone"]);
  assert.deepEqual(find("balance:changed,missing,back sort:balance", FLEET, rows), ["port", "gone", "back"]);
  // A service that is gone has no live state: neither stopped, nor failed or not, nor without a recent report.
  for (const query of ["state:stopped", "failed:no", "is:stale"]) assert.equal(find(query, FLEET, rows).includes("gone"), false, query);
});

test("a server from before signing has no field about signatures, and declared means registered", () => {
  const old = serviceQuerySchema({ signing: false, fleet: { nodeOf: () => undefined }, unexpected: () => true });
  for (const query of ["balance:ok", "drift:ports"]) assert.equal(errorOf(query, old)?.code, "unknownField", query);
  for (const query of ["is:drifted", "is:gone", "is:unexpected", "is:signed"]) assert.equal(errorOf(query, old)?.code, "unknownFlag", query);
  assert.deepEqual(find("is:registered", old), ["nginx"]);
  assert.equal(describeFields(old, ROWS).find((field) => field.key === "declared")?.hint, "fleet.services.query.fields.registered");
  for (const example of SERVICE_QUERY_EXAMPLES) if (!example.signing && !example.names) assert.equal(errorOf(example.query, old), undefined, example.query);
});

test("a uid is matched whole: user:0 is root and not every user with a zero", () => {
  assert.deepEqual(find("user:0"), ["croc"]);
  assert.deepEqual(find("user:100"), []);
  assert.deepEqual(find("user:10*"), ["sync"]);
});

test("host: finds a service by a name that ends at it, and is no field without the names", () => {
  assert.deepEqual(find("host:push"), ["nginx"]);
  assert.deepEqual(find("host:=bark.example.org"), ["nginx"]);
  assert.deepEqual(find("hostname:*.example.org"), ["nginx"]);
  assert.equal(find("-host:push").length, ROWS.length - 1, "what is not known is kept");
  assert.equal(errorOf("host:push", serviceQuerySchema({}))?.code, "unknownField");
  assert.equal(queryNeeds("is:public -host:push").host, true);
  assert.equal(queryNeeds("sort:host").host, true);
  assert.equal(queryNeeds("name:host").host, false);
  const out = { data: { value: undefined }, error: { value: undefined } };
  assert.equal(queryPending(queryNeeds("host:push"), { names: out }), true);
  assert.equal(queryPending(queryNeeds("nginx"), { names: out }), false);
});

/* ------------------------------ unknown ------------------------------ */

test("a value that is not known matches no comparison, and a negation keeps its row", () => {
  // The two sides of each comparison together miss the rows without a value.
  assert.deepEqual(find("up<1d"), ["pool", "postgres"]);
  assert.deepEqual(find("up>=1d"), ["nginx"]);
  assert.deepEqual(find("-up<1d"), but("pool", "postgres"));
  assert.deepEqual(find("-restarts>100"), but("loop"));
  assert.deepEqual(find("restarts<1"), [], "no count is not a count of zero");
  assert.deepEqual(find("-port:80"), but("nginx"));
  assert.deepEqual(find("-tag:edge"), ["postgres", "importer", "sync", "croc", "quiet"], "a machine without a record stays");
  // Yes and no both need evidence: a row last seen hours ago is neither.
  for (const flag of ["public", "failed"]) {
    assert.equal(find(`${flag}:yes`).includes("quiet") || find(`${flag}:no`).includes("quiet"), false, flag);
    assert.equal(find(`-is:${flag}`).includes("quiet"), true, flag);
  }
  // A static unit is started by others: neither yes nor no.
  assert.deepEqual(find("-enabled:yes -enabled:no"), but("nginx", "pool"));
  // A failed one-shot unit has a start time and is not up.
  assert.equal(find("up>1s").includes("importer"), false);
});

test("an incident is not denied before the incidents are read", () => {
  const unread = serviceQuerySchema({ incident: () => undefined });
  assert.deepEqual(find("is:incident", unread), []);
  assert.deepEqual(find("incident:no", unread), []);
  assert.equal(find("-is:incident", unread).length, ROWS.length);
});

test("a service whose supervisor the agent did not name is neither loose nor managed", () => {
  const rows = [svc("old", { supervisor: "" }), svc("new", { supervisor: "launchd" }), croc, nginx];
  assert.deepEqual(find("is:loose", FLEET, rows), ["croc"]);
  assert.deepEqual(find("loose:no", FLEET, rows), ["nginx"]);
  assert.deepEqual(find("-is:loose", FLEET, rows), ["old", "new", "nginx"]);
});

test("a setting for this run only does not say what happens at boot", () => {
  const rows = ["enabled", "enabled-runtime", "disabled", "masked", "masked-runtime"].map((enabled) => svc(enabled, { enabled }));
  assert.deepEqual(find("enabled:yes", FLEET, rows), ["enabled"]);
  assert.deepEqual(find("enabled:no", FLEET, rows), ["disabled", "masked"]);
  assert.deepEqual(find("-enabled:yes -enabled:no", FLEET, rows), ["enabled-runtime", "masked-runtime"]);
});

/* ------------------------------ offered ------------------------------ */

test("only fields with evidence are offered: no node field on a node's page, no certificate anywhere, and no host without names", () => {
  for (const field of ["node:edge", "machine:edge", "tag:edge", "group:x", "region:de", "provider:x"]) assert.equal(errorOf(field, NODE_PAGE)?.code, "unknownField", field);
  assert.equal(errorOf("cert:shop.example.org")?.code, "unknownField");
  assert.equal(errorOf("host:shop.example.org", serviceQuerySchema({ fleet: { nodeOf: () => undefined } }))?.code, "unknownField");
  // A session that may not read incidents, groups or the node list is told so instead of getting an empty list.
  assert.equal(errorOf("is:incident", serviceQuerySchema())?.code, "unknownFlag");
  assert.equal(errorOf("group:x", serviceQuerySchema({ fleet: { nodeOf: () => undefined } }))?.code, "unknownField");
  assert.equal(errorOf("tag:x", serviceQuerySchema({ fleet: {} }))?.code, "unknownField");
  assert.equal(errorOf("node:x", serviceQuerySchema({ fleet: {} })), undefined);
});

test("a mistake is named, with what was meant", () => {
  assert.deepEqual([errorOf("stte:failed")?.code, errorOf("stte:failed")?.params?.suggestion], ["unknownField", "state"]);
  assert.equal(errorOf("state:broken")?.code, "unknownValue");
  assert.equal(errorOf("is:broken")?.code, "unknownFlag");
  assert.equal(errorOf("up:3d")?.code, "needsCompare");
});

test("every field, example and sample has its words in both languages and reads as a query", () => {
  const at = (locale: object, key: string) => key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], locale);
  for (const locale of [{ ...enFrame, ...enFleet }, { ...zhFrame, ...zhFleet }]) {
    for (const field of describeFields(FLEET, ROWS)) assert.equal(typeof at(locale, field.hint ?? ""), "string", field.key);
    for (const example of SERVICE_QUERY_EXAMPLES) assert.equal(typeof at(locale, `fleet.services.query.examples.${example.key}`), "string", example.key);
    for (const category of SERVICE_CATEGORIES) assert.equal(typeof at(locale, `fleet.services.category.names.${category}`), "string", category);
    for (const key of Object.keys(SERVICE_QUERY_SAMPLES)) assert.equal(typeof at(locale, `common.listQuery.help.syntax.${key}`), "string", key);
    assert.deepEqual(Object.keys(at(locale, "fleet.services.category.names") as object).sort(), [...SERVICE_CATEGORIES].sort());
  }
  for (const example of SERVICE_QUERY_EXAMPLES) {
    assert.equal(errorOf(example.query), undefined, example.query);
    assert.equal(errorOf(example.query, NODE_PAGE) !== undefined, example.fleet === true, example.query);
  }
  // It compiles even when no service can meet it, so one is asked.
  assert.deepEqual(find(SERVICE_QUERY_SAMPLES.age!), ["pool"]);
  for (const sample of Object.values(SERVICE_QUERY_SAMPLES).flatMap((text) => text.split("    "))) assert.equal(errorOf(sample, NODE_PAGE), undefined, sample);
});

/* ----------------------------- bare words ---------------------------- */

test("a bare word and :7001 find what the plain text search found, in the list's own order", () => {
  const rows = sortServices(ROWS);
  for (const text of ["nginx", "SHOP", "postgres", "service", "croc", "443", ":443", ":25999", "25999", ":5000", "5000", ":", ":44", "ngx", "mac"]) {
    assert.deepEqual(find(text, FLEET, rows), rows.filter((row) => matchesServiceText(row, text)).map((row) => row.id), text);
  }
  assert.deepEqual(find(":5000"), [], "a registry's port in an image name is not a port of the service");
  assert.equal(find("service", FLEET, rows)[0], "loop", "a broken service leads although others match as well");
});

test("plain text that is a mistake as a query is quoted when it finds rows, and nothing else is", () => {
  // Two words were one piece of text; now both must be there, which holds for every row the piece was in.
  for (const text of ["job scheduler", "nginx.service"]) for (const row of ROWS) if (matchesServiceText(row, text)) assert.ok(find(text).includes(row.id), text);
  // Text that is a mistake as a query and found rows as text is quoted.
  for (const [text, quoted] of [["postgres:16", '"postgres:16"'], [" postgres:16 ", '"postgres:16"']] as const) {
    assert.equal(plainTextQuery(text, ROWS, FLEET), quoted);
    assert.deepEqual(find(quoted), ROWS.filter((row) => matchesServiceText(row, text)).map((row) => row.id));
  }
  // A typo in a new query found nothing as text: it keeps its error. A query that reads is left alone.
  for (const text of ["stte:failed", "(nginx", "nginx", "name:nginx", ""]) assert.equal(plainTextQuery(text, ROWS, FLEET), undefined, text);
});

/* ----------------------------- combining ----------------------------- */

test("the chips and the category apply to what the query keeps, and the counts count that", () => {
  const compiled = compileQuery("node:app -is:loose", FLEET);
  assert.ok(compiled.ok);
  const kept = applyQuery(sortServices(ROWS), compiled.query, NOW);
  assert.deepEqual(healthCounts(narrowServices(kept, { category: "" })), { failed: 1, flapping: 0, unknown: 0, running: 2, stopped: 0 });
  assert.deepEqual(healthCounts(narrowServices(kept, { category: "database" })), { failed: 0, flapping: 0, unknown: 0, running: 1, stopped: 0 });
  assert.deepEqual(filterServices(kept, { health: "failed", category: "" }).map((row) => row.id), ["importer"]);
});

test("sorting: broken first by state, the longest running first by -up, rows without a value last", () => {
  assert.deepEqual(find("sort:state").slice(0, 3), ["importer", "loop", "quiet"]);
  assert.deepEqual(find("sort:-up").slice(0, 3), ["nginx", "pool", "postgres"]);
  assert.deepEqual(find("sort:up").slice(0, 3), ["postgres", "pool", "nginx"]);
  assert.equal(find("sort:node")[0], "postgres");
});

/* -------------------------------- needs ------------------------------- */

test("a query that asks for system parts is told apart from one that leaves them out", () => {
  for (const query of ["is:system", "IS:System", "is:failed,system", "nginx OR is:system", "system:yes", "-system:no", "category:system", "category:sys*", "category:web,system", "NOT (-is:system)"]) {
    assert.equal(queryNeeds(query).system, true, query);
  }
  for (const query of ["", "cron", "-is:system", "system:no", "-category:system", "category:web", "is:failed", "is:system OR", '"is:system"']) {
    assert.equal(queryNeeds(query).system, false, query);
  }
});

test("a query over the machines is known by any of the field names, also in a sort", () => {
  for (const query of ["tag:edge", "-role:lab", "nginx (group:a OR b)", "city:berlin", "isp:x", "sort:region"]) assert.equal(queryNeeds(query).machine, true, query);
  for (const query of ["node:edge", "name:tag", "nginx sort:node"]) assert.equal(queryNeeds(query).machine, false, query);
});

test("the reads a query depends on: nodes, group names, incidents", () => {
  const needs = (query: string) => {
    const { machine, group, incident } = queryNeeds(query);
    return [machine && "nodes", group && "groups", incident && "incidents"].filter(Boolean).join(" ");
  };
  for (const query of ["tag:edge", "-tag:edge", "sort:region"]) assert.equal(needs(query), "nodes", query);
  for (const query of ["group:a", "-groups:a", "nginx sort:-group"]) assert.equal(needs(query), "nodes groups", query);
  for (const query of ["is:incident", "-is:incident", "IS:failed,Incident", "incident:no", "is:unexpected", "unexpected:no"]) assert.equal(needs(query), "incidents", query);
  for (const query of ["", "incident", "is:failed", "node:edge sort:node"]) assert.equal(needs(query), "", query);
});

test("a query waits for a read until it answers or fails, and never for one the session does not make", () => {
  const out = { data: { value: undefined }, error: { value: undefined } };
  const answered = { data: { value: [] }, error: { value: undefined } };
  const failed = { data: { value: undefined }, error: { value: new Error("502") } };
  assert.equal(queryPending(queryNeeds("tag:edge"), { nodes: out }), true);
  assert.equal(queryPending(queryNeeds("tag:edge"), { nodes: answered, groups: out, incidents: out }), false);
  assert.equal(queryPending(queryNeeds("group:a"), { nodes: answered, groups: out }), true);
  assert.equal(queryPending(queryNeeds("group:a"), { nodes: answered, groups: failed }), false);
  assert.equal(queryPending(queryNeeds("-is:incident"), { incidents: out }), true);
  assert.equal(queryPending(queryNeeds("is:incident"), { incidents: failed }), false);
  assert.equal(queryPending(queryNeeds("is:incident tag:edge"), {}), false);
  assert.equal(queryPending(queryNeeds("nginx"), { nodes: out, groups: out, incidents: out }), false);
});

/* -------------------------------- speed ------------------------------- */

const middle = (times: number[]) => [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)]!;

test("a keystroke over 1,200 rows stays inside a frame", (t) => {
  const rows = sortServices(
    Array.from({ length: 1200 }, (_, i) => {
      const like = ROWS[i % ROWS.length]!;
      const ports = i % 10 ? like.ports : Array.from({ length: 40 }, (_, n) => `tcp/127.0.0.1:${20000 + n * 10}-${20005 + n * 10}`);
      return { ...like, id: `${like.id}-${i}`, name: `${like.name}-${i}`, title: `${like.title}-${i}`, ports };
    }),
  );
  const typed = "nginx -node:app port>=443 (is:public OR image:postgres) :443 sort:-up";
  assert.ok(find(typed, FLEET, rows).length > 100, "the whole query keeps rows");
  const times: number[] = [];
  for (let round = 0; round < 5; round += 1) {
    for (let end = 1; end <= typed.length; end += 1) {
      const start = performance.now();
      const compiled = compileQuery(typed.slice(0, end), FLEET);
      if (compiled.ok) {
        const kept = narrowServices(applyQuery(rows, compiled.query, NOW), { category: "" });
        healthCounts(kept);
        filterServices(kept, { health: "all", category: "" });
      }
      times.push(performance.now() - start);
    }
  }
  const median = middle(times);
  t.diagnostic(`1,200 rows: median ${median.toFixed(2)} ms, max ${Math.max(...times).toFixed(2)} ms per keystroke`);
  // Well under 1 ms is usual. The median of many runs and a whole frame leave room for a busy runner.
  assert.ok(median < 16, `median ${median.toFixed(1)} ms`);
});

test("sorting 1,200 rows that all match", (t) => {
  const rows = Array.from({ length: 1200 }, (_, i) => svc(`s${i}`, { node_id: `node_${i % 44}`, node_name: `edge-${(i * 7) % 44}`, since: ago(((i * 7919) % 1200) * 60_000) }));
  for (const query of ["sort:node", "sort:-up", "is:stale OR runs:systemd sort:node"]) {
    const compiled = compileQuery(query, FLEET);
    assert.ok(compiled.ok, query);
    const times: number[] = [];
    for (let round = 0; round < 15; round += 1) {
      const start = performance.now();
      const kept = applyQuery(rows, compiled.query, NOW);
      times.push(performance.now() - start);
      assert.equal(kept.length, rows.length, query);
    }
    const median = middle(times);
    t.diagnostic(`${query}: median ${median.toFixed(2)} ms, max ${Math.max(...times).toFixed(2)} ms`);
    // A few ms on a desk machine; the bound is for a slow runner and catches a sort that is no longer n log n.
    assert.ok(median < 60, `${query}: median ${median.toFixed(1)} ms`);
  }
});
