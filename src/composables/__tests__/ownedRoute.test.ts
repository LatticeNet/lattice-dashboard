/**
 * A page that is leaving must not write the next page's address.
 *
 * AppLayout keys the routed view by path, so the leaving page is still
 * mounted, with its pre-flush watchers live, when the router already points
 * at the next page. These tests drive a real memory router through that
 * moment: the page binds on its own path, the router moves to a target that
 * carries the same query key, the scheduler runs, and the target's query
 * must be exactly what the navigation asked for.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { nextTick, ref, watch } from "vue";
import { createMemoryHistory, createRouter, type Router } from "vue-router";

import { nodeStatusFilterCodec, type NodeStatusFilter } from "../../views/fleet/nodesTableModel.ts";
import { bindLayer } from "../useLayer.ts";
import { bindQueryParam } from "../useQueryParam.ts";
import { bindRouteOpen } from "../useRouteOpen.ts";
import { ownRoute } from "../useOwnedRoute.ts";

async function routerAt(location: string): Promise<Router> {
  const page = { render: () => null };
  const router = createRouter({
    history: createMemoryHistory(),
    routes: ["/nodes", "/tasks", "/evidence", "/approvals", "/plugins/:id"].map((path) => ({ path, component: page })),
  });
  await router.push(location);
  return router;
}

function owned(router: Router) {
  return ownRoute(() => router.currentRoute.value, router);
}

/** Let the navigation land and every watcher and queued write run. */
async function settle(router: Router): Promise<void> {
  await nextTick();
  await router.isReady();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await nextTick();
}

test("control: a two-way status mirror rewrites the page it is leaving to", async () => {
  // The shape Nodes had: a ref seeded from the address, a watcher writing it
  // back, a watcher reading it in. This is the bug the owned route removes.
  const router = await routerAt("/nodes?status=offline");
  const route = router.currentRoute;
  const filter = ref<NodeStatusFilter>(nodeStatusFilterCodec.parse(route.value.query.status ?? undefined));
  watch(filter, (value) => {
    const query = { ...route.value.query };
    const want = nodeStatusFilterCodec.format(value);
    if ((query.status ?? undefined) === want) return;
    if (want) query.status = want;
    else delete query.status;
    router.replace({ query }).catch(() => {});
  });
  watch(
    () => route.value.query.status,
    (raw) => {
      filter.value = nodeStatusFilterCodec.parse(raw ?? undefined);
    },
  );

  await router.push("/tasks?status=queued");
  await settle(router);
  assert.equal(route.value.path, "/tasks");
  assert.deepEqual(route.value.query, {}, "the unguarded mirror deleted the target's status");
});

test("Nodes: leaving with ?status= on the target leaves the target untouched", async () => {
  const router = await routerAt("/nodes?status=offline");
  const status = bindQueryParam(owned(router), "status", nodeStatusFilterCodec);
  assert.equal(status.value, "offline");

  await router.push("/tasks?status=queued");
  await settle(router);
  assert.equal(router.currentRoute.value.fullPath, "/tasks?status=queued");
  // The leaving page keeps showing its own filter rather than flipping to "all".
  assert.equal(status.value, "offline");

  // A late write from the leaving page (a Select closing as it unmounts) goes nowhere.
  status.value = "all";
  await settle(router);
  assert.equal(router.currentRoute.value.fullPath, "/tasks?status=queued");
});

test("Nodes: the operator's change writes the status back, and all is the bare URL", async () => {
  const router = await routerAt("/nodes?status=offline&q=edge");
  const status = bindQueryParam(owned(router), "status", nodeStatusFilterCodec);

  status.value = "degraded";
  await settle(router);
  assert.deepEqual(router.currentRoute.value.query, { status: "degraded", q: "edge" });
  assert.equal(status.value, "degraded");

  status.value = "all";
  await settle(router);
  assert.deepEqual(router.currentRoute.value.query, { q: "edge" });

  // Back lands on the filter the address held, with no second copy to resync.
  await router.replace("/nodes?status=never_reported");
  await settle(router);
  assert.equal(status.value, "never_reported");
  await router.replace("/nodes?status=bogus");
  await settle(router);
  assert.equal(status.value, "all");
});

test("layers: an old ?tab= link is rewritten on the page's own route only", async () => {
  const router = await routerAt("/evidence?tab=explore&q=1");
  const layer = bindLayer(owned(router), () => ["overview", "explore"] as const, () => "overview");
  await settle(router);
  assert.equal(router.currentRoute.value.path, "/evidence");
  assert.deepEqual(router.currentRoute.value.query, { view: "explore", q: "1" });
  assert.equal(layer.value, "explore");

  // A plugin page uses ?tab= for its own tabs; the leaving page must not canonicalise it.
  await router.push("/plugins/sub-store?tab=settings");
  await settle(router);
  assert.equal(router.currentRoute.value.fullPath, "/plugins/sub-store?tab=settings");
  assert.equal(layer.value, "explore");

  layer.value = "overview";
  await settle(router);
  assert.equal(router.currentRoute.value.fullPath, "/plugins/sub-store?tab=settings");
});

test("layers: switching layers pushes on the page's own path", async () => {
  const router = await routerAt("/evidence");
  const layer = bindLayer(owned(router), () => ["overview", "explore"] as const, () => "overview");
  layer.value = "explore";
  await settle(router);
  assert.equal(router.currentRoute.value.fullPath, "/evidence?view=explore");
  router.back();
  await settle(router);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(router.currentRoute.value.fullPath, "/evidence");
});

test("sheets: the leaving page neither shows nor clears the next page's ?open=", async () => {
  const router = await routerAt("/tasks?open=task_1");
  const sheet = bindRouteOpen(owned(router));
  assert.equal(sheet.openId.value, "task_1");

  await router.push("/approvals?open=appr_9");
  await settle(router);
  assert.equal(sheet.openId.value, "task_1", "the leaving sheet does not flip to the target's object");

  // The dialog closing as the page unmounts must not clear the target's sheet.
  sheet.close();
  await settle(router);
  assert.equal(router.currentRoute.value.fullPath, "/approvals?open=appr_9");
});

test("sheets: closing on the page's own route clears only ?open=", async () => {
  const router = await routerAt("/tasks?open=task_1&view=history");
  const sheet = bindRouteOpen(owned(router));
  sheet.close();
  await settle(router);
  assert.deepEqual(router.currentRoute.value.query, { view: "history" });
  assert.equal(sheet.openId.value, null);
});

test("sheets: one sheet opens and another closes in the same navigation; a swap keeps where focus goes back", async () => {
  const router = await routerAt("/nodes?view=topology&peek=node_1");
  const page = owned(router);
  const path = bindRouteOpen(page, "path");
  const peek = bindRouteOpen(page, "peek");
  assert.equal(peek.openId.value, "node_1");
  // An opener as the graph passes it: an element that stays in the page.
  const edge = { isConnected: true, closest: () => null } as unknown as HTMLElement;
  path.open("sh~jp", edge, { peek: undefined });
  await settle(router);
  assert.deepEqual(router.currentRoute.value.query, { view: "topology", path: "sh~jp" });
  assert.equal(peek.openId.value, null);
  // Another check on the same pair, chosen inside the sheet: the sheet shows it, and Escape still lands on the edge.
  path.swap("sh~@mon_ping");
  await settle(router);
  assert.equal(path.openId.value, "sh~@mon_ping");
  assert.equal(path.returnFocus(), edge);
  path.close();
  await settle(router);
  assert.deepEqual(router.currentRoute.value.query, { view: "topology" });
});

const plainCodec = {
  parse: (raw: unknown) => (typeof raw === "string" ? raw : ""),
  format: (value: string) => value || undefined,
};

test("control: two writes in one tick on the live query lose the first", async () => {
  const router = await routerAt("/nodes");
  const route = router.currentRoute;
  router.replace({ query: { ...route.value.query, status: "offline" } }).catch(() => {});
  router.replace({ query: { ...route.value.query, group: "region" } }).catch(() => {});
  await settle(router);
  assert.deepEqual(route.value.query, { group: "region" }, "the second write built on the stale query");
});

test("two bindings writing different keys in one tick both land", async () => {
  const router = await routerAt("/nodes?q=edge");
  const page = owned(router);
  const status = bindQueryParam(page, "status", plainCodec);
  const group = bindQueryParam(page, "group", plainCodec);

  status.value = "offline";
  group.value = "region";
  // Reads answer with what was asked for before the router confirms it.
  assert.equal(status.value, "offline");
  assert.equal(group.value, "region");

  await settle(router);
  assert.deepEqual(router.currentRoute.value.query, { q: "edge", status: "offline", group: "region" });
  assert.equal(status.value, "offline");
  assert.equal(group.value, "region");

  // Clearing one and setting another in the same tick keeps the rest.
  status.value = "";
  group.value = "role";
  await settle(router);
  assert.deepEqual(router.currentRoute.value.query, { q: "edge", group: "role" });
});

test("a write the router drops stops being the base", async () => {
  const router = await routerAt("/nodes?status=offline");
  const page = owned(router);
  // The same query again: the router reports it as a duplicate and does nothing.
  page.replace({ status: "offline" });
  await settle(router);
  // A later change in the address (Back, a link) is read, not the dropped request.
  await router.replace("/nodes?status=degraded");
  await settle(router);
  assert.deepEqual(page.query(), { status: "degraded" });
});

test("a page is unsettled from its write until the router confirms or drops it", async () => {
  const router = await routerAt("/nodes?status=offline");
  const page = owned(router);
  assert.equal(page.settled(), true);
  page.replace({});
  assert.equal(page.settled(), false);
  await settle(router);
  assert.equal(page.settled(), true);
  assert.deepEqual(router.currentRoute.value.query, {});

  page.replace({ status: "online" });
  await router.push("/tasks"); // cancels it
  await settle(router);
  assert.equal(page.settled(), true);
});
