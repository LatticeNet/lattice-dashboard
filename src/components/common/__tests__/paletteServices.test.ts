import assert from "node:assert/strict";
import { test } from "node:test";

import type { ServiceIndexEntry } from "@/lib/api";

import { rankPaletteEntries, type PaletteEntry } from "../commandPaletteModel.ts";
import { isPortQuery, serviceHits, serviceListTarget } from "../paletteServices.ts";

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

test("the list is asked the same question in its own language", () => {
  const list = [entry("nginx.service", "edge-02", { title: "nginx" }), entry("nginx.service", "edge-03", { title: "nginx", system: true })];
  const target = (query: string) => serviceListTarget(serviceHits(list, query), query);
  assert.deepEqual(target("nginx"), { path: "/services", query: { "services.q": "nginx", "services.system": "1" } });
  assert.equal(target("nginx edge-02").query["services.q"], "nginx node:edge-02");
  assert.equal(serviceListTarget([{ service: list[0]!, score: 100 }], ":443").query["services.system"], undefined);
  assert.equal(target(":443").query["services.q"], ":443");
  assert.equal(target("a:b").query["services.q"], '"a:b"', "a colon would read as a field");
});

test("the services keep their own order among the palette's groups", () => {
  const rows: PaletteEntry[] = [
    { key: "page", group: "page", label: "Nginx settings", payload: 0 },
    { key: "s1", group: "service", label: "zeta", score: 100, payload: 0 },
    { key: "s2", group: "service", label: "nginx", score: 100, payload: 0 },
  ];
  assert.deepEqual(rankPaletteEntries(rows, "nginx").map((row) => row.key), ["s1", "s2", "page"]);
});
