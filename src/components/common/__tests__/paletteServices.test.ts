import assert from "node:assert/strict";
import { test } from "node:test";

import { serviceQuerySchema } from "@/components/services/serviceQuery";
import { signedNames } from "@/components/services/serviceRosterModel";
import type { FleetService, ServiceIndexEntry } from "@/lib/api";
import { compileQuery } from "@/lib/query/engine";

import { rankPaletteEntries, type PaletteEntry } from "../commandPaletteModel.ts";
import { isPortQuery, serviceHits, serviceListOf } from "../paletteServices.ts";

const entry = (name: string, node: string, over: Partial<ServiceIndexEntry> = {}): ServiceIndexEntry => ({ id: `service:${node}/systemd/${name}`, node_id: node, node_name: node, title: name, name, ports: [], health: "running", system: false, ...over });
const ids = (list: ServiceIndexEntry[], query: string) => serviceHits(list, query).map(({ service }) => `${service.node_id} ${service.name}`);

test(":7001 is a port and nothing else, also inside a range", () => {
  const list = [
    entry("bark-server.service", "edge-02", { ports: ["tcp/127.0.0.1:7001"] }),
    entry("pool.service", "relay-02", { ports: ["tcp/0.0.0.0:7000-7100"] }),
    entry("job-7001.service", "app-1"),
    entry("near.service", "app-2", { ports: ["tcp/[2001:db8::7001]:70"] }),
  ];
  assert.deepEqual(ids(list, ":7001"), ["edge-02 bark-server.service", "relay-02 pool.service"]);
  assert.deepEqual(ids(list, "7001"), ["edge-02 bark-server.service", "relay-02 pool.service", "app-1 job-7001.service"]);
  assert.deepEqual(ids(list, ":70010"), []);
  assert.deepEqual([":7001", " :22 ", "7001", ":", ":70010x", "nginx"].map(isPortQuery), [true, true, false, false, false, false]);
});

test("of several, what is broken comes first, then by machine, and system parts last", () => {
  const nginx = (node: string, over: Partial<ServiceIndexEntry> = {}) => entry("nginx.service", node, { title: "nginx", ...over });
  const list = [nginx("edge-10"), nginx("edge-02"), nginx("relay-02", { health: "failed" }), nginx("app-1", { system: true, health: "failed" }), nginx("edge-03", { health: "stopped" })];
  assert.deepEqual(ids(list, "nginx"), ["relay-02 nginx.service", "edge-02 nginx.service", "edge-03 nginx.service", "edge-10 nginx.service", "app-1 nginx.service"]);
});

test("the name an operator gave a service finds it, and stands first when it is what matched", () => {
  const nginx = entry("nginx.service", "edge-02", { title: "nginx", signed_name: "Front page" });
  const labels = (query: string) => serviceHits([nginx, entry("front.service", "app-1"), entry("web.service", "front-1")], query).map((hit) => hit.label);
  assert.deepEqual(labels("front"), ["front.service", "Front page", "web.service"], "as good as a title, and before a machine's name");
  assert.deepEqual(labels("front page"), ["Front page"]);
  assert.deepEqual(labels("page edge-02"), ["Front page"]);
  assert.deepEqual(labels("nginx"), ["nginx"], "the title when that is what matched");
  assert.deepEqual(labels("edge-02"), ["nginx"]);
});

test("a title answers before a unit, and a unit before a machine or a hostname", () => {
  const list = [
    entry("web.service", "bark", { names: ["push.example.org"] }),
    entry("bark-server.service", "edge-02", { title: "Push relay" }),
    entry("notify.service", "app-1", { title: "Bark" }),
  ];
  assert.deepEqual(ids(list, "bark"), ["app-1 notify.service", "edge-02 bark-server.service", "bark web.service"]);
  assert.deepEqual(ids(list, "push.example.org"), ["bark web.service"]);
  assert.deepEqual(ids(list, "bark edge-02"), ["edge-02 bark-server.service"], "every word has to be answered");
  assert.deepEqual(ids(list, "  "), []);
});

test("a service is found and told apart by its whole name on its machine", () => {
  const list = [
    entry("shop-web-1", "app-1", { id: "service:app-1/compose/shop/web", title: "web" }),
    entry("blog-web-1", "app-1", { id: "service:app-1/compose/blog/web", title: "web" }),
    entry("syncthing.service", "app-2", { id: "service:app-2/systemd-user/1000/syncthing.service", title: "Syncthing" }),
  ];
  assert.deepEqual(ids(list, "shop/web"), ["app-1 shop-web-1"]);
  assert.deepEqual(ids(list, "1000/syncthing.service"), ["app-2 syncthing.service"]);
});

/** Rows of the list, with what the palette's index has not: a program, an image and high UDP ports. */
const FLEET: FleetService[] = Array.from({ length: 60 }, (_, at): FleetService => {
  const node = `${at % 3 ? "edge" : "relay"}-${String((at % 12) + 1).padStart(2, "0")}`;
  const name = ["nginx.service", "relay-agent.service", "worker-01.service", "web"][at % 4]!;
  const compose = name === "web";
  return {
    id: `service:node_${node}/${compose ? "compose/shop-" + at : "systemd"}/${name}`,
    node_id: `node_${node}`, node_name: node, title: name.replace(".service", ""), name,
    supervisor: compose ? "compose" : "systemd", category: "app", health: "running", exposure: "public", ownership: "observed", provides: [], links: [], signable: false,
    system: at % 5 === 0, exe: at % 2 ? "relay" : "nginx-01", image: compose ? "registry.example.org/relay:7001" : undefined,
    declaration: at % 6 === 1 ? { name: `Front page ${at}`, state: "declared", version: 1, signed_by: "me", signed_at: "2026-12-24T09:00:00Z" } : undefined,
    ports: [at % 7 ? `tcp/0.0.0.0:${7000 + at}` : "tcp/0.0.0.0:7000-7100"], udp_high: ["udp/0.0.0.0:7001"],
  } as FleetService;
});
/** Records that wait for a signature name a service too, unless it is signed. The first one counts, as on the server. */
const PENDING = FLEET.filter((_, at) => at % 3 === 1).flatMap(({ id, node_id }) => ["Front door", "Other"].map((name) => ({ record_id: `${id}${name}`, node_id, name, service_id: id, reason: "needs_signature" as const })));
const INDEX = FLEET.map(({ id, node_id, node_name, title, name, ports, health, system, declaration }, at): ServiceIndexEntry => ({ id, node_id, node_name, title, name, ports, health, system, signed_name: declaration?.name ?? (at % 3 === 1 ? "Front door" : undefined) }));

test("the list shows exactly the services that the palette counted", () => {
  const schema = serviceQuerySchema({ fleet: { signedName: signedNames({ pending: PENDING }) } });
  let led = 0;
  for (const query of ["relay", "01", "7001", ":7001", "70", "relay 01", "nginx edge", "web", "shop-1", "shop-1/web", "e", "node_edge-02", "service", "ＲＥＬＡＹ", "nginx :7001", 'a"b', "-01", "re*", "or", "front", "front page", "front door", "other", "front edge"]) {
    const hits = serviceHits(INDEX, query);
    const list = serviceListOf(hits, query);
    assert.equal(!!list, hits.length > 8, query);
    if (!list) continue;
    led += 1;
    const compiled = compileQuery(list.to.query["services.q"]!, schema);
    assert.ok(compiled.ok, query);
    const system = list.to.query["services.system"] === "1";
    const rows = FLEET.filter((row) => (system || !row.system) && compiled.query.test(row, 0));
    assert.deepEqual(rows.map((row) => row.id).sort(), hits.map(({ service }) => service.id).sort(), query);
    assert.equal(list.count, rows.length, query);
  }
  assert.ok(led >= 10, `${led} of the queries led to the list`);
});

test("the way to the list is there only for more than the palette shows, and counts what the list has", () => {
  const many = (count: number, over: Partial<ServiceIndexEntry> = {}) => Array.from({ length: count }, (_, at) => entry("web.service", `app-${at}`, over));
  const list = (services: ServiceIndexEntry[], query: string) => serviceListOf(serviceHits(services, query), query);
  assert.equal(list(many(8), "web"), undefined);
  assert.deepEqual(list(many(9), "web app"), { count: 9, to: { path: "/services", query: { "services.q": "any:web any:app" } } });
  assert.deepEqual(list(many(9, { system: true }), "a:b"), undefined);
  assert.equal(list(many(9, { ports: ["tcp/0.0.0.0:443"], system: true }), ":443")?.to.query["services.q"], 'any:":443"');
  // The list has no hostnames, so it is not offered for what only those found.
  assert.equal(list(many(12, { names: ["push.example.org"] }), "push.example"), undefined);
});

test("the services keep their own order among the palette's groups", () => {
  const rows: PaletteEntry[] = [
    { key: "page", group: "page", label: "Nginx settings", payload: 0 },
    { key: "s1", group: "service", label: "zeta", score: 100, payload: 0 },
    { key: "s2", group: "service", label: "nginx", score: 100, payload: 0 },
  ];
  assert.deepEqual(rankPaletteEntries(rows, "nginx").map((row) => row.key), ["s1", "s2", "page"]);
});
