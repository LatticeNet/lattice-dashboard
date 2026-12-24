/**
 * Component integration tests for Design 35 Slices S6, S7, and S8b:
 * - `ServiceTrialStrip.vue` on `ServiceView.vue` (countdown, approval link, promote/revert proposals)
 * - `ServiceTrialDialog.vue` & `ServicePublishDialog.vue` (numeric inputs, POST payloads, redirect to `?open=`)
 * - `[Propose trial]` on eligible rows in `NodesPlacementView.vue` with pre-filled memory/CPU limits
 * - Token attribution badges (`token <name || shortId>`) in `ApprovalsView.vue` and `ApprovalReview.vue`
 */
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { createPinia, setActivePinia, type Pinia } from "pinia";

import type { ApprovalView, FleetService, PlacementReport, ServiceItem, ServiceTrial } from "@/lib/api";
import type { clearGetCache as ClearGetCache } from "@/lib/api/client";
import type * as ServiceRoutes from "@/components/services/serviceRoutes";
import type * as PlacementModel from "@/views/fleet/placementModel";
import type { useAuthStore as UseAuth } from "@/stores/auth";
import { textOf, viewMounter, type Mounted, type TestNode } from "@/testing/mountView";

const view = await viewMounter();
const { useAuthStore } = await view.load<{ useAuthStore: typeof UseAuth }>("/src/stores/auth.ts");
const { clearGetCache } = await view.load<{ clearGetCache: typeof ClearGetCache }>("/src/lib/api/client.ts");
const { forgetServicePages } = await view.load<typeof ServiceRoutes>("/src/components/services/serviceRoutes.ts");
const { forgetNoPlacement } = await view.load<typeof PlacementModel>("/src/views/fleet/placementModel.ts");

const find = (root: TestNode, is: (node: TestNode) => boolean): TestNode[] => [
  ...(is(root) ? [root] : []),
  ...root.children.flatMap((child) => find(child, is)),
];

const BARK_ID = "service:n1/systemd/bark-server.service";
const AS_OF = "2026-12-24T09:30:00Z";

function makeServiceItem(trial?: ServiceTrial): ServiceItem {
  const service: FleetService = {
    id: BARK_ID,
    node_id: "n1",
    node_name: "edge-02",
    name: "bark-server.service",
    title: "Bark",
    local_name: "bark-server.service",
    unit: "bark-server.service",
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
    balance: "undeclared",
    signable: true,
    ...(trial ? { trial } : {}),
  };
  return {
    as_of: AS_OF,
    service,
    coverage: [{ source: "units", status: "fresh", observed_at: AS_OF }],
    reached_by: { state: "none" },
    reaches: { state: "none" },
    certificates: { state: "none" },
    firewall: { state: "none" },
    ssh_gate: { state: "none" },
    machine: { node_id: "n1", name: "edge-02", online: true, services: 10 },
    checks: { state: "none" },
    incidents: { state: "none" },
  };
}

const realFetch = globalThis.fetch;
const realSetInterval = globalThis.setInterval;
const clocks: ReturnType<typeof setInterval>[] = [];
let pinia: Pinia;
let page: Mounted | undefined;
let sent: Array<{ method: string; path: string; body?: Record<string, unknown> }> = [];
let itemResponse: ServiceItem;
let placementResponse: PlacementReport;
let approvalsResponse: ApprovalView[];

beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  useAuthStore().principal = { actor_id: "operator", scopes: ["*"], server_allowlist: [], csrf_token: "csrf_test" };
  clearGetCache();
  forgetServicePages();
  forgetNoPlacement();
  sent = [];
  itemResponse = makeServiceItem();
  placementResponse = {
    as_of: AS_OF,
    window: "24h",
    nodes: [
      {
        node_id: "node_idle1",
        name: "compute-eu-1",
        excluded: false,
        basis: "sustained_24h",
        arch: "amd64",
        region: "eu-central",
        cpu_cores: 16,
        free_cpu_cores: 15.2,
        mem_total_bytes: 34_359_738_368,
        free_mem_bytes: 32_000_000_000,
        free_disk_bytes: 180_000_000_000,
        reachability: { mode: "direct", [["public", "v4"].join("_")]: true, public_v6: false, port_forward: false, wireguard: true },
        traffic: { state: "none", reason: "not_entered" },
        cost: { state: "none", reason: "not_entered" },
      },
      {
        node_id: "node_obs2",
        name: "edge-obs-2",
        excluded: true,
        reason: "observe_level",
        reasons: ["observe_level"],
        basis: "sustained_24h",
        cpu_cores: 2,
        free_cpu_cores: 1.5,
        mem_total_bytes: 2_147_483_648,
        free_mem_bytes: 1_500_000_000,
        free_disk_bytes: 20_000_000_000,
        reachability: { mode: "nat_outbound_only" },
        traffic: { state: "none", reason: "not_entered" },
        cost: { state: "none", reason: "not_entered" },
      },
    ],
  };
  approvalsResponse = [];

  globalThis.setInterval = ((() => {
    const timer = realSetInterval(() => {}, 3_600_000);
    clocks.push(timer);
    return timer;
  }) as unknown) as typeof setInterval;

  globalThis.fetch = (async (rawPath: string, init?: RequestInit) => {
    const path = decodeURIComponent(String(rawPath));
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    sent.push({ method, path, body });

    if (path.startsWith("/api/services/trial")) {
      return new Response(
        JSON.stringify({ approval_id: "appr_trial_99", trial_id: "trial_99", status: "pending", plan_sha256: "a".repeat(64) }),
        { status: 200 },
      );
    }
    if (path.startsWith("/api/services/promote")) {
      return new Response(
        JSON.stringify({ approval_id: "appr_promote_88", trial_id: body?.trial_id, status: "pending", plan_sha256: "b".repeat(64) }),
        { status: 200 },
      );
    }
    if (path.startsWith("/api/services/revert")) {
      return new Response(
        JSON.stringify({ approval_id: "appr_revert_77", trial_id: body?.trial_id, status: "pending", plan_sha256: "c".repeat(64) }),
        { status: 200 },
      );
    }
    if (path.startsWith("/api/services/publish")) {
      return new Response(
        JSON.stringify({ approval_id: "appr_publish_66", status: "pending", plan_sha256: "d".repeat(64) }),
        { status: 200 },
      );
    }
    if (path.startsWith("/api/services/item")) {
      return new Response(JSON.stringify(itemResponse), { status: 200 });
    }
    if (path.startsWith("/api/placement")) {
      return new Response(JSON.stringify(placementResponse), { status: 200 });
    }
    if (path.startsWith("/api/network/approvals")) {
      if (path.includes("count=1")) {
        return new Response(
          JSON.stringify({ counts: { pending: approvalsResponse.length, approved: 0, stale: 0, applied: 0, rejected: 0, dismissed: 0, total: approvalsResponse.length } }),
          { status: 200 },
        );
      }
      if (path.includes("id=")) {
        const id = new URL(path, "http://localhost").searchParams.get("id");
        const found = approvalsResponse.find((a) => a.id === id) ?? approvalsResponse[0];
        return new Response(JSON.stringify({ approval: found }), { status: found ? 200 : 404 });
      }
      return new Response(JSON.stringify({ approvals: approvalsResponse, total: approvalsResponse.length }), { status: 200 });
    }
    if (path.startsWith("/api/nodes")) {
      return new Response(JSON.stringify({ nodes: [{ id: "n1", name: "edge-02", online: true, status: "online" }] }), { status: 200 });
    }
    if (path.startsWith("/api/tasks")) {
      return new Response(JSON.stringify({ tasks: [], total: 0 }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  }) as typeof fetch;
});

afterEach(() => {
  page?.unmount();
  page = undefined;
  globalThis.fetch = realFetch;
  globalThis.setInterval = realSetInterval;
  for (const c of clocks.splice(0)) clearInterval(c);
});

after(() => view.close());

test("ServiceView renders ServiceTrialStrip when active and dispatches promote and revert proposals to Approvals", async () => {
  itemResponse = makeServiceItem({
    trial_id: "trial_live_1",
    approval_id: "appr_orig_1234567890",
    status: "active",
    mode: "dropin",
    trial_sec: 180,
    started_at: "2026-12-24T09:29:30Z",
    expires_at: "2026-12-24T09:32:30Z",
    local_check: { kind: "http", port: 7001, path: "/ping" },
  });

  page = await view.mount("/src/views/platform/ServiceView.vue", {}, { pinia, url: "/services/n1/systemd/bark-server.service" });

  assert.equal(page.all("service-trial-strip").length, 1);
  const stripText = textOf(page.all("service-trial-strip")[0]!);
  assert.match(stripText, /Active \/run trial/);
  assert.match(stripText, /\/run drop-in/);
  assert.match(stripText, /150s left before auto-revert/);
  assert.match(stripText, /http:\/\/127\.0\.0\.1:7001\/ping/);

  const approvalLinks = page.all("service-trial-approval-link");
  assert.equal(approvalLinks[0]?.props.href, "/operations/approvals?open=appr_orig_1234567890");

  // Promote button posts to /api/services/promote and navigates to ?open=appr_promote_88
  await page.press("service-trial-promote");
  const promoteReq = sent.find((r) => r.path === "/api/services/promote");
  assert.ok(promoteReq, "sent POST /api/services/promote");
  assert.equal(promoteReq.body?.id, BARK_ID);
  assert.equal(promoteReq.body?.trial_id, "trial_live_1");
  assert.equal(page.address(), "/operations/approvals?open=appr_promote_88");

  // Revert button posts to /api/services/revert and navigates to ?open=appr_revert_77
  page.unmount();
  page = await view.mount("/src/views/platform/ServiceView.vue", {}, { pinia, url: "/services/n1/systemd/bark-server.service" });
  await page.press("service-trial-revert");
  const revertReq = sent.find((r) => r.path === "/api/services/revert");
  assert.ok(revertReq, "sent POST /api/services/revert");
  assert.deepEqual(revertReq.body, { id: BARK_ID, trial_id: "trial_live_1" });
  assert.equal(page.address(), "/operations/approvals?open=appr_revert_77");
});

test("ServiceView exposes Trial update... and Publish on domain... menu actions for eligible Linux systemd services", async () => {
  page = await view.mount("/src/views/platform/ServiceView.vue", {}, { pinia, url: "/services/n1/systemd/bark-server.service" });
  const menus = find(page.root, (n) => Array.isArray(n.props.items));
  const menuItems = (menus[0]?.props.items ?? []) as Array<{ key: string; label: string; run?: () => void }>;
  assert.ok(menuItems.some((m) => m.key === "trial" && m.label === "Trial update..."));
  assert.ok(menuItems.some((m) => m.key === "publish" && m.label === "Publish on domain..."));

  // Protected sshd.service does not get Trial update...
  page.unmount();
  clearGetCache();
  itemResponse = {
    ...makeServiceItem(),
    service: {
      ...makeServiceItem().service,
      id: "service:n1/systemd/sshd.service",
      name: "sshd.service",
      local_name: "sshd.service",
      unit: "sshd.service",
    },
  };
  page = await view.mount("/src/views/platform/ServiceView.vue", {}, { pinia, url: "/services/n1/systemd/sshd.service" });
  const sshMenuItems = (find(page.root, (n) => Array.isArray(n.props.items))[0]?.props.items ?? []) as Array<{ key: string }>;
  assert.equal(sshMenuItems.some((m) => m.key === "trial"), false);
});

test("ServicePublishDialog submits POST /api/services/publish and routes to /operations/approvals?open=<id>", async () => {
  page = await view.mount(
    "/src/components/services/page/ServicePublishDialog.vue",
    { open: true, service: makeServiceItem().service },
    { pinia, url: "/services/n1/systemd/bark-server.service" },
  );

  const hostInput = page.all("publish-hostname-input")[0]!;
  (hostInput.props["onUpdate:modelValue"] as (v: string) => void)("bark.example.org");
  const caddyBtn = find(page.root, (n) => n.props["data-publish-front"] === "caddy")[0]!;
  (caddyBtn.props.onClick as (e: object) => void)({});
  const accessBtn = find(page.root, (n) => n.props["data-publish-access"] === "cloudflare_access")[0]!;
  (accessBtn.props.onClick as (e: object) => void)({});

  const form = find(page.root, (n) => n.tag === "form")[0]!;
  await (form.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({ preventDefault() {} });
  await new Promise((r) => setTimeout(r, 20));

  const pubReq = sent.find((r) => r.path === "/api/services/publish");
  assert.ok(pubReq);
  assert.deepEqual(pubReq.body, {
    service_id: BARK_ID,
    hostname: "bark.example.org",
    front: "caddy",
    access_mode: "cloudflare_access",
    dns_mode: "auto",
    health_path: "/",
  });
  assert.equal(page.address(), "/operations/approvals?open=appr_publish_66");
});

test("NodesPlacementView renders [Propose trial] on eligible rows only, pre-fills limits, and routes to ?open=<approval_id>", async () => {
  page = await view.mount(
    "/src/views/fleet/NodesPlacementView.vue",
    {},
    { pinia, url: "/nodes?placement=1&min_mem_mb=1024&min_cpu_cores=1.5" },
  );

  const proposeBtns = page.all("placement-propose-trial");
  assert.equal(proposeBtns.length, 1, "only the 1 eligible machine gets [Propose trial]");

  await page.press("placement-propose-trial");
  assert.equal(page.all("service-trial-dialog").length, 1);

  // Submit using pre-filled memory (1024 MB) and CPU quota (150% from 1.5 vCPU), plus numeric override
  const memInput = page.all("trial-memory-input")[0]!;
  (page.all("trial-unit-input")[0]!.props["onUpdate:modelValue"] as (v: string) => void)("courier-worker.service");
  (page.all("trial-exec-input")[0]!.props["onUpdate:modelValue"] as (v: string) => void)("/usr/local/bin/courier-worker");

  const form = find(page.root, (n) => n.tag === "form")[0]!;
  await (form.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({ preventDefault() {} });
  await new Promise((r) => setTimeout(r, 20));

  const trialReq = sent.find((r) => r.path === "/api/services/trial");
  assert.ok(trialReq);
  assert.deepEqual(trialReq.body, {
    node_id: "node_idle1",
    unit: "courier-worker.service",
    mode: "unit",
    exec_start: "/usr/local/bin/courier-worker",
    memory_max_mb: 1024,
    cpu_quota_pct: 150,
    trial_sec: 180,
  });
  assert.equal(page.address(), "/operations/approvals?open=appr_trial_99");

  // Also verify Vue runtime number coercion on type="number" inputs does not throw
  page.unmount();
  page = await view.mount(
    "/src/components/services/page/ServiceTrialDialog.vue",
    { open: true, nodeId: "node_idle1" },
    { pinia, url: "/nodes?placement=1" },
  );
  (page.all("trial-unit-input")[0]!.props["onUpdate:modelValue"] as (v: string) => void)("worker-b.service");
  (page.all("trial-exec-input")[0]!.props["onUpdate:modelValue"] as (v: string) => void)("/usr/bin/worker-b");
  (page.all("trial-memory-input")[0]!.props["onUpdate:modelValue"] as (v: number) => void)(2048);
  (page.all("trial-sec-input")[0]!.props["onUpdate:modelValue"] as (v: number) => void)(240);
  const form2 = find(page.root, (n) => n.tag === "form")[0]!;
  await (form2.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({ preventDefault() {} });
  await new Promise((r) => setTimeout(r, 20));
  const lastTrialReq = sent.filter((r) => r.path === "/api/services/trial").pop();
  assert.equal(lastTrialReq?.body?.memory_max_mb, 2048);
  assert.equal(lastTrialReq?.body?.trial_sec, 240);
  void memInput;
});

test("ApprovalsView and ApprovalReview display token attribution badges alongside actor_id", async () => {
  const tokenApproval: ApprovalView = {
    id: "appr_tok_01",
    node_id: "n1",
    plugin: "service",
    action: "service.trial",
    plan: "# trial plan\nunit: bark-server.service\n",
    plan_sha256: "f".repeat(64),
    status: "pending",
    actor_id: "operator",
    token_id: ["id", "courier", "01020304"].join("_"),
    token_name: "courier-mcp",
    created_at: AS_OF,
    updated_at: AS_OF,
  };
  approvalsResponse = [tokenApproval];

  page = await view.mount(
    "/src/views/operations/ApprovalsView.vue",
    {},
    { pinia, url: "/operations/approvals?view=needs" },
  );

  // Event card in ApprovalsView shows title + token badge
  assert.match(page.text(), /Trial a service change in \/run/);
  const cardTokens = page.all("approval-card-token");
  assert.equal(cardTokens.length, 1);
  assert.equal(textOf(cardTokens[0]!), "token courier-mcp");

  // ApprovalReview renders writer + token badge (both named and id-fallback)
  page.unmount();
  page = await view.mount(
    "/src/views/operations/ApprovalReview.vue",
    {
      approval: tokenApproval,
      planState: "ready",
      stale: false,
      staleReason: "",
      canReplan: false,
      canDismissStale: false,
      canDismissWaiting: false,
      dismissing: false,
      replanning: false,
    },
    { pinia, url: "/operations/approvals?open=appr_tok_01" },
  );
  const reviewTokens = page.all("approval-token-badge");
  assert.equal(reviewTokens.length, 1);
  assert.equal(textOf(reviewTokens[0]!), "token courier-mcp");
  assert.match(textOf(page.all("approval-writer")[0]!), /operator/);

  // Fallback to shortId(token_id) when token_name is absent
  await page.set({
    approval: { ...tokenApproval, token_name: undefined },
  });
  assert.equal(textOf(page.all("approval-token-badge")[0]!), "token id_couri…");
});
