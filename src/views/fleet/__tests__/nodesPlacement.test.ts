/**
 * Component integration tests for the Placement lens (`?placement=1`) on
 * `NodesView.vue` and S5 service usage rendering on `ServiceView.vue` /
 * `ServiceRoster.vue`.
 */
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { createPinia, setActivePinia, type Pinia } from "pinia";

import type { FleetService, Node, PlacementNode, PlacementReport, ServiceItem, ServiceReport } from "@/lib/api";
import type { clearGetCache as ClearGetCache } from "@/lib/api/client";
import type * as PlacementModel from "@/views/fleet/placementModel";
import type * as ServiceRoutes from "@/components/services/serviceRoutes";
import type { useAuthStore as UseAuth } from "@/stores/auth";
import { textOf, viewMounter, type Mounted, type TestNode } from "@/testing/mountView";

const view = await viewMounter();
const { useAuthStore } = await view.load<{ useAuthStore: typeof UseAuth }>("/src/stores/auth.ts");
const { clearGetCache } = await view.load<{ clearGetCache: typeof ClearGetCache }>("/src/lib/api/client.ts");
const { forgetNoPlacement } = await view.load<typeof PlacementModel>("/src/views/fleet/placementModel.ts");
const { forgetServicePages } = await view.load<typeof ServiceRoutes>("/src/components/services/serviceRoutes.ts");

const find = (root: TestNode, is: (node: TestNode) => boolean): TestNode[] => [
  ...(is(root) ? [root] : []),
  ...root.children.flatMap((child) => find(child, is)),
];

const AS_OF = "2026-12-24T09:30:00Z";

const fleetNodes: Node[] = [
  {
    id: "node_idle1",
    name: "compute-eu-1",
    online: true,
    status: "online",
    public_ip: "203.0.113.10",
    host_facts: { os: "linux", arch: "amd64", cpu_cores: 16 },
    metrics: {
      collected_at: AS_OF,
      cpu_percent: 2.5,
      memory_used: 1_239_738_368,
      memory_total: 34_359_738_368,
      disk_used: 10_000_000_000,
      disk_total: 200_000_000_000,
    },
  } as Node,
  {
    id: "node_obs2",
    name: "edge-2",
    online: true,
    status: "online",
    host_facts: { os: "linux", arch: "arm64", cpu_cores: 1 },
  } as Node,
];

const eligibleNode = (over: Partial<PlacementNode> = {}): PlacementNode => ({
  node_id: "node_idle1",
  name: "compute-eu-1",
  excluded: false,
  basis: "sustained_24h",
  arch: "amd64",
  region: "eu-central",
  cpu_cores: 16,
  free_cpu_cores: 15.6,
  mem_total_bytes: 34_359_738_368,
  free_mem_bytes: 33_120_000_000,
  free_disk_bytes: 190_000_000_000,
  reachability: { mode: "direct", public_v4: true, public_v6: true, port_forward: false, wireguard: true },
  traffic: { state: "ok", limit_bytes: 21_990_232_555_520, left_bytes: 21_400_000_000_000, reset_day: 1 },
  cost: { state: "ok", monthly_cents: 2400, currency: "USD", next_renewal: "2027-01-15" },
  ...over,
});

const excludedNode = (over: Partial<PlacementNode> = {}): PlacementNode => ({
  node_id: "node_obs2",
  name: "edge-2",
  excluded: true,
  reason: "observe_level",
  reasons: ["observe_level", "insufficient_memory"],
  basis: "sustained_24h",
  arch: "arm64",
  region: "ap-northeast",
  cpu_cores: 1,
  free_cpu_cores: 0.7,
  mem_total_bytes: 536_870_912,
  free_mem_bytes: 210_000_000,
  free_disk_bytes: 8_500_000_000,
  reachability: { mode: "nat_port_mapped", public_v4: false, public_v6: false, port_forward: true, wireguard: true },
  traffic: { state: "refused", scope: "inventory:read" },
  cost: { state: "refused", scope: "inventory:read" },
  ...over,
});

const defaultReport = (): PlacementReport => ({
  as_of: AS_OF,
  window: "24h",
  nodes: [
    eligibleNode(),
    eligibleNode({
      node_id: "node_fresh3",
      name: "worker-sg-3",
      basis: "instant",
      arch: "arm64",
      region: "ap-southeast",
      cpu_cores: 4,
      free_cpu_cores: 3.4,
      mem_total_bytes: 8_589_934_592,
      free_mem_bytes: 7_200_000_000,
      free_disk_bytes: 60_000_000_000,
      traffic: { state: "none", reason: "not_entered" },
      cost: { state: "none", reason: "not_entered" },
    }),
    excludedNode(),
    excludedNode({
      node_id: "node_future4",
      name: "legacy-bsd-4",
      reason: "future_custom_gate",
      reasons: ["future_custom_gate"],
    }),
  ],
});

type Answer = [status: number, body: unknown];
const realFetch = globalThis.fetch;
const realSetInterval = globalThis.setInterval;
const clocks: ReturnType<typeof setInterval>[] = [];
let intervalSpecs: Array<{ fn: () => void; ms: number }> = [];
let pinia: Pinia;
let page: Mounted | undefined;
let sent: string[] = [];
let placementAnswer: Answer;
let serviceItemAnswer: Answer;
let serviceListAnswer: Answer;

beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  useAuthStore().principal = { actor_id: "me", scopes: ["*"], server_allowlist: [], csrf_token: "" };
  clearGetCache();
  forgetNoPlacement();
  forgetServicePages();
  sent = [];
  intervalSpecs = [];
  placementAnswer = [200, defaultReport()];
  serviceItemAnswer = [404, "not used"];
  serviceListAnswer = [200, { services: [], coverage: [], totals: { services: 0, running: 0, failed: 0, flapping: 0, stopped: 0, unknown: 0, loose: 0, system: 0 } }];

  globalThis.setInterval = (((fn: () => void, ms?: number) => {
    const timer = realSetInterval(() => {}, 3_600_000);
    clocks.push(timer);
    intervalSpecs.push({ fn, ms: Number(ms ?? 0) });
    return timer;
  }) as unknown) as typeof setInterval;

  globalThis.fetch = (async (rawPath: string, init?: RequestInit) => {
    const path = String(rawPath);
    sent.push(`${init?.method ?? "GET"} ${decodeURIComponent(path)}`);
    if (path.startsWith("/api/placement")) {
      const [status, body] = placementAnswer;
      return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    }
    if (path.startsWith("/api/nodes/duplicates")) {
      return new Response(JSON.stringify({ groups: [] }), { status: 200 });
    }
    if (path.startsWith("/api/groups")) {
      return new Response(JSON.stringify({ groups: [] }), { status: 200 });
    }
    if (path.startsWith("/api/nodes")) {
      return new Response(JSON.stringify({ nodes: fleetNodes }), { status: 200 });
    }
    if (path.startsWith("/api/services/item")) {
      const [status, body] = serviceItemAnswer;
      return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    }
    if (path.startsWith("/api/services")) {
      const [status, body] = serviceListAnswer;
      return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    }
    return new Response(JSON.stringify({ items: [] }), { status: 200 });
  }) as typeof fetch;
});

afterEach(() => {
  try {
    const current = page;
    page = undefined;
    current?.unmount();
  } finally {
    globalThis.fetch = realFetch;
    globalThis.setInterval = realSetInterval;
    for (const c of clocks.splice(0)) clearInterval(c);
  }
});

after(() => view.close());

test("NodesView switches to ?placement=1, forwards URL filters, polls every 30s, and renders eligible + excluded machines", async () => {
  page = await view.mount(
    "/src/views/fleet/NodesView.vue",
    {},
    {
      pinia,
      url: "/nodes?placement=1&min_mem_mb=1024&min_cpu_cores=2&arch=amd64&reachability=public_v4,wireguard&window=7d",
    },
  );

  const placementCalls = sent.filter((line) => line.startsWith("GET /api/placement"));
  assert.equal(placementCalls.length, 1);
  assert.match(placementCalls[0]!, /min_mem_mb=1024/);
  assert.match(placementCalls[0]!, /min_cpu_cores=2/);
  assert.match(placementCalls[0]!, /arch=amd64/);
  assert.match(placementCalls[0]!, /reachability=public_v4,wireguard/);
  assert.match(placementCalls[0]!, /window=7d/);

  // 30s poll registered for placement
  const polls30s = intervalSpecs.filter((s) => s.ms === 30_000);
  assert.ok(polls30s.length >= 1, "registers 30s poll");

  // Eligible rows render in server rank order with links to /nodes/<id>
  const eligibleRows = page.all("placement-eligible-row");
  assert.equal(eligibleRows.length, 2);
  assert.deepEqual(
    eligibleRows.map((r) => r.props["data-node-id"]),
    ["node_idle1", "node_fresh3"],
  );
  const links = find(eligibleRows[0]!, (n) => n.props["data-testid"] === "placement-node-link");
  assert.equal(links[0]?.props.href, "/nodes/node_idle1");

  const row1Text = textOf(eligibleRows[0]!);
  assert.match(row1Text, /compute-eu-1/);
  assert.match(row1Text, /30\.8 GiB/);
  assert.match(row1Text, /15\.6 vCPU/);
  assert.match(row1Text, /USD 24\.00/);
  assert.match(row1Text, /Public IPv4/);
  assert.match(row1Text, /WireGuard/);

  // Second eligible row falls back to instant basis and shows "not entered"
  const row2Text = textOf(eligibleRows[1]!);
  assert.match(row2Text, /worker-sg-3/);
  assert.match(row2Text, /instant/);
  assert.match(row2Text, /not entered/);

  // Excluded machines start collapsed while eligible machines exist, then expand on click
  assert.equal(page.all("placement-excluded-list").length, 0);
  assert.match(textOf(page.all("placement-excluded-toggle")[0]!), /Excluded machines \(2\)/);
  await page.press("placement-excluded-toggle");
  const excludedRows = page.all("placement-excluded-row");
  assert.equal(excludedRows.length, 2);
  assert.match(textOf(excludedRows[0]!), /Observe-only agent does not accept workloads/);
  assert.match(textOf(excludedRows[0]!), /observe_level/);
  assert.match(textOf(excludedRows[0]!), /\+insufficient_memory/);
  // Unknown future reason code renders cleanly with monospace code fallback
  assert.match(textOf(excludedRows[1]!), /future_custom_gate/);

  // Toggling a reachability chip updates the URL and re-queries GET /api/placement
  clearGetCache();
  const directBtn = find(page.root, (n) => n.props["data-reachability"] === "direct")[0]!;
  (directBtn.props.onClick as (e: object) => void)({});
  await new Promise((r) => setTimeout(r, 25));
  assert.match(decodeURIComponent(page.address()), /reachability=public_v4,direct,wireguard/);
  assert.equal(sent.filter((line) => line.startsWith("GET /api/placement")).length, 2);
});

test("older server returning 404 or forbidden 403 degrades cleanly and returns to the fleet table without breaking /nodes", async () => {
  placementAnswer = [404, "404 page not found\n"];
  page = await view.mount("/src/views/fleet/NodesView.vue", {}, { pinia, url: "/nodes?placement=1" });

  assert.equal(page.all("placement-unavailable").length, 1);
  assert.match(page.text(), /Placement ranking is not on this server yet/);

  await page.pressLabel("Back to fleet list");
  assert.equal(page.address(), "/nodes");
  assert.equal(page.all("placement-view").length, 0);
  assert.match(page.text(), /compute-eu-1/, "standard fleet table still renders");

  // Chinese locale + 403 forbidden check
  page.unmount();
  forgetNoPlacement();
  clearGetCache();
  placementAnswer = [403, { error: { code: "capability_denied", message: "forbidden" } }];
  page = await view.mount("/src/views/fleet/NodesView.vue", {}, { pinia, locale: "zh-CN", url: "/nodes?placement=1" });
  assert.equal(page.all("placement-forbidden").length, 1);
  assert.match(page.text(), /无权查看算力放置推荐/);
});

test("ServiceView and ServiceRoster show observed anon+swap memory, CPU %, and non-zero I/O only when service.usage is present", async () => {
  const BARK = "service:node_idle1/systemd/bark-server.service";
  const baseService: FleetService = {
    id: BARK,
    node_id: "node_idle1",
    node_name: "compute-eu-1",
    name: "bark-server.service",
    title: "Bark",
    local_name: "bark-server.service",
    kind: "bark",
    category: "app",
    system: false,
    supervisor: "systemd",
    health: "running",
    ports: ["tcp/127.0.0.1:7001"],
    exposure: "local",
    ownership: "observed",
    observed_at: AS_OF,
    links: [],
  };

  const makeItem = (usage?: FleetService["usage"]): ServiceItem => ({
    as_of: AS_OF,
    service: { ...baseService, ...(usage ? { usage } : {}) },
    coverage: [{ source: "units", status: "fresh", observed_at: AS_OF }],
    reached_by: { state: "none" },
    reaches: { state: "none" },
    certificates: { state: "none" },
    firewall: { state: "none" },
    ssh_gate: { state: "none" },
    machine: {
      node_id: "node_idle1",
      name: "compute-eu-1",
      online: true,
      services: 12,
      cost: { state: "ok", monthly_cents: 2400, currency: "USD", next_renewal: "2027-01-15", how: "stated" },
    },
    checks: { state: "none" },
    incidents: { state: "none" },
  });

  // 1. Without service.usage (pre-S5 server): nothing extra shown
  serviceItemAnswer = [200, makeItem()];
  page = await view.mount("/src/views/platform/ServiceView.vue", {}, { pinia, url: "/services/node_idle1/systemd/bark-server.service" });
  assert.equal(page.all("service-usage").length, 0);

  // 2. With service.usage including non-zero I/O
  page.unmount();
  clearGetCache();
  serviceItemAnswer = [
    200,
    makeItem({ cpu_percent: 0.42, mem_bytes: 28_311_552, io_bps: 2048, at: "2026-12-24T09:29:00Z" }),
  ];
  page = await view.mount("/src/views/platform/ServiceView.vue", {}, { pinia, url: "/services/node_idle1/systemd/bark-server.service" });
  assert.equal(page.all("service-usage").length, 1);
  const usageText = textOf(page.all("service-usage")[0]!);
  assert.match(usageText, /27\.0 MiB memory \(anon \+ swap\)/);
  assert.match(usageText, /0\.4% CPU/);
  assert.match(usageText, /2\.0 KiB\/s I\/O/);

  // 3. ServiceRoster shows compact usage line only on rows that carry usage
  page.unmount();
  clearGetCache();
  const withUsage: FleetService = {
    ...baseService,
    usage: { cpu_percent: 3.2, mem_bytes: 52_428_800, io_bps: 0, at: AS_OF },
  };
  const withoutUsage: FleetService = {
    ...baseService,
    id: "service:node_idle1/systemd/nginx.service",
    name: "nginx.service",
    title: "nginx",
    local_name: "nginx.service",
  };
  serviceListAnswer = [
    200,
    {
      services: [withUsage, withoutUsage],
      coverage: [{ node_id: "node_idle1", node_name: "compute-eu-1", source: "units", status: "fresh", observed_at: AS_OF, services: 2 }],
      totals: { services: 2, running: 2, failed: 0, flapping: 0, stopped: 0, unknown: 0, loose: 0, system: 0 },
    } satisfies ServiceReport,
  ];
  page = await view.mount("/src/components/services/ServiceRoster.vue", {}, { pinia, url: "/services" });
  const rosterUsages = page.all("service-row-usage");
  assert.equal(rosterUsages.length, 1);
  assert.equal(textOf(rosterUsages[0]!), "50.0 MiB · 3.2% CPU");
});
