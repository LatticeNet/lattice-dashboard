/**
 * A link to a row that a filter hides and that sits on the table's second
 * page, driven through a real memory router. The table stands in as DataTable
 * mirrors its page: a watcher that writes the page into the query the router
 * has confirmed, and one that reads it back. The query field is the real one:
 * its text, the schema and the pause before the address is written.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { computed, effectScope, ref, shallowRef, watch } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";

import { bindQueryParam } from "../../../composables/useQueryParam.ts";
import { useListQuery, useQueryText } from "../../../composables/useListQuery.ts";
import { ownRoute } from "../../../composables/useOwnedRoute.ts";
import type { FleetService, ServiceReport } from "../../../lib/api/sovereignTypes.ts";
import type { Node } from "../../../lib/api/types.ts";
import { pageOfIndex } from "../../common/tableGroupModel.ts";
import { categoryCodec, filterServices, healthFilterCodec, serviceRowCodec, serviceSearchCodec, systemCodec } from "../serviceRosterModel.ts";
import { queryNeeds, queryPending, serviceQuerySchema } from "../serviceQuery.ts";
import { useLinkedRow } from "../useLinkedRow.ts";

const PAGE_SIZE = 100;
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

const row = (n: number, over: Partial<FleetService> = {}) =>
  ({ id: `service:n1/systemd/s${n}.service`, node_id: "n1", name: `s${n}.service`, title: `s${n}.service`, category: "other", health: "running", system: false, ports: [], ...over }) as FleetService;

/** A read beside the services that answers when the test says so. */
function lateRead<T>() {
  return { data: shallowRef<T | undefined>(), error: shallowRef<Error | undefined>() };
}

async function open(query: string, rows: FleetService[], options: { restoreFilter?: boolean; system?: number } = {}) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: "/list", component: { render: () => null } }] });
  await router.push(`/list?${query}`);
  let navigations = 0;
  router.beforeEach((to) => {
    navigations += 1;
    if (options.restoreFilter && to.query.health !== "stopped") return { path: "/list", query: { ...to.query, health: "stopped" }, replace: true };
    return true;
  });
  const route = router.currentRoute;
  const owned = ownRoute(() => route.value, router);
  const report = { data: shallowRef<ServiceReport | undefined>(), lastUpdated: ref<number | undefined>() };
  const nodes = lateRead<Map<string, Node>>();
  const incidents = lateRead<Set<string>>();
  const shown: { id: string; page: number; visible: boolean }[] = [];
  const page = ref(Number(route.value.query.page ?? 1));
  const scope = effectScope();
  const link = scope.run(() => {
    const search = bindQueryParam(owned, "q", serviceSearchCodec);
    const text = useQueryText(search);
    const query = useListQuery(computed(() => report.data.value?.services ?? []), serviceQuerySchema({
        fleet: { nodeOf: (service) => nodes.data.value?.get(service.node_id) },
        incident: (service) => incidents.data.value?.has(service.id),
      }), text);
    const health = bindQueryParam(owned, "health", healthFilterCodec);
    const category = bindQueryParam(owned, "category", categoryCodec);
    const showSystem = bindQueryParam(owned, "system", systemCodec);
    const visible = computed(() => filterServices(query.rows.value, { health: health.value, category: category.value }));

    watch(page, (value) => {
      if (String(value) === (route.value.query.page ?? "1")) return;
      router.replace({ query: { ...route.value.query, page: value === 1 ? undefined : String(value) } }).catch(() => {});
    });
    watch(
      () => route.value.query,
      (now) => (page.value = Number(now.page ?? 1)),
    );
    return useLinkedRow({
      owned,
      id: bindQueryParam(owned, "row", serviceRowCodec),
      report,
      showSystem,
      rows: visible,
      unread: query.stale,
      pending: computed(() => queryPending(queryNeeds(query.active.value.source), { nodes, incidents })),
      clearFilters: () => {
        text.value = "";
        search.value = "";
        health.value = "all";
        category.value = "";
      },
      show: (id) => {
        page.value = pageOfIndex(visible.value.findIndex((service) => service.id === id), PAGE_SIZE);
        shown.push({ id, page: page.value, visible: visible.value.some((service) => service.id === id) });
      },
    });
  })!;
  async function read(services: FleetService[], system = 0): Promise<void> {
    report.lastUpdated.value = (report.lastUpdated.value ?? 0) + 1;
    report.data.value = { services, coverage: [], totals: { services: services.length, running: 0, failed: 0, flapping: 0, stopped: 0, unknown: 0, loose: 0, system } };
    await settle();
  }
  await read(rows, options.system);
  return { route, shown, page, link, read, nodes, incidents, navigations: () => navigations, stop: () => scope.stop() };
}

const ROWS = Array.from({ length: 150 }, (_, i) => row(i));
const FAR = ROWS[120]!.id;

test("a filtered link to a row on the second page removes the filter for good, turns the page and settles", async () => {
  const list = await open(`row=${FAR}&health=stopped&q=nothing&category=dns`, ROWS);
  assert.deepEqual(list.shown, [{ id: FAR, page: 2, visible: true }]);
  assert.deepEqual({ ...list.route.value.query }, { row: FAR, page: "2" });
  assert.equal(list.page.value, 2);

  // Nothing is left that writes the address, and later polls do not show it again.
  const after = list.navigations();
  assert.ok(after <= 4, `${after} navigations`);
  await list.read(ROWS);
  await list.read([...ROWS]);
  assert.equal(list.navigations(), after);
  assert.equal(list.shown.length, 1);
  list.stop();
});

test("a link reaches its row through any query: one that hides it, one that sorts, one that does not read", async () => {
  for (const [q, left] of [
    ["name:=s7.service", undefined],
    ["-is:loose -name:s120", undefined],
    // It hides nothing, so it stays, and the row is found where the sort put it.
    ["sort:-name", "sort:-name"],
    ["stauts:failed", undefined],
    ["(name:s1", undefined],
  ] as const) {
    const list = await open(`row=${FAR}&q=${encodeURIComponent(q)}`, ROWS);
    assert.deepEqual(list.shown.map((entry) => [entry.id, entry.visible]), [[FAR, true]], q);
    assert.equal(list.route.value.query.q, left, q);
    assert.equal(list.route.value.query.row, FAR, q);
    list.stop();
  }
});

test("a link waits for the read its query depends on, then keeps the query or clears it", async () => {
  const edge = new Map([["n1", { id: "n1", name: "n1", tags: ["edge"] } as Node]]);
  const lab = new Map([["n1", { id: "n1", name: "n1", tags: ["lab"] } as Node]]);
  const cases: [q: string, late: "nodes" | "incidents", answer: unknown, stays: boolean][] = [
    ["is:incident", "incidents", new Set([FAR]), true],
    ["is:incident", "incidents", new Set(), false],
    ["-is:incident", "incidents", new Set([FAR]), false],
    ["-is:incident", "incidents", new Set(), true],
    ["tag:edge", "nodes", edge, true],
    ["tag:edge", "nodes", lab, false],
    ["-tag:edge", "nodes", edge, false],
    ["-tag:edge", "nodes", lab, true],
    // A failed read leaves the value unknown: nothing has it, and a negation keeps the row.
    ["is:incident", "incidents", new Error("502"), false],
    ["-is:incident", "incidents", new Error("502"), true],
    ["tag:edge", "nodes", new Error("502"), false],
  ];
  for (const [q, late, answer, stays] of cases) {
    const name = `${q}, ${answer instanceof Error ? "failed" : stays ? "keeps it" : "hides it"}`;
    const list = await open(`row=${FAR}&q=${encodeURIComponent(q)}`, ROWS);
    assert.deepEqual([list.shown.length, list.route.value.query.q], [0, q], `${name}: nothing is decided before the answer`);
    if (answer instanceof Error) list[late].error.value = answer;
    else (list[late].data as { value: unknown }).value = answer;
    await settle();
    assert.deepEqual(list.shown.map((entry) => [entry.id, entry.visible]), [[FAR, true]], name);
    assert.equal(list.route.value.query.q, stays ? q : undefined, name);
    list.stop();
  }
  // A query that needs neither does not wait.
  const plain = await open(`row=${FAR}&q=s120`, ROWS);
  assert.equal(plain.shown.length, 1);
  plain.stop();
});

test("an old page number in the address does not bring the filter back", async () => {
  const list = await open(`row=${FAR}&health=stopped&page=3`, ROWS);
  assert.deepEqual({ ...list.route.value.query }, { row: FAR, page: "2" });
  assert.deepEqual(list.shown.map((entry) => entry.page), [2]);
  list.stop();
});

test("a filter that something keeps putting back ends the link instead of looping", async () => {
  const list = await open(`row=${FAR}&health=stopped`, ROWS, { restoreFilter: true });
  const after = list.navigations();
  assert.ok(after <= 6, `${after} navigations`);
  await list.read([...ROWS]);
  assert.equal(list.navigations(), after);
  assert.deepEqual(list.shown, []);
  list.stop();
});

test("a hidden system part waits for the read that has it; a certificate gets its own note", async () => {
  const cron = row(500, { system: true });
  const list = await open(`row=${cron.id}&health=stopped`, ROWS, { system: 1 });
  assert.deepEqual([list.route.value.query.system, list.shown.length, list.link.note.value], ["1", 0, null]);
  await list.read([...ROWS, cron], 1);
  assert.deepEqual(list.shown, [{ id: cron.id, page: 2, visible: true }]);
  assert.deepEqual({ ...list.route.value.query }, { row: cron.id, system: "1", page: "2" });
  list.stop();

  // Not even among the system parts: they are turned off again.
  const gone = await open("row=service:n1/systemd/gone.service", ROWS, { system: 1 });
  await gone.read([...ROWS, cron], 1);
  assert.deepEqual([gone.link.note.value, gone.route.value.query.system], ["missing", undefined]);
  gone.stop();

  const certificate = await open("row=cert:n1/lineage/certbot/shop.example", ROWS);
  assert.equal(certificate.link.note.value, "certificate");
  certificate.stop();
});
