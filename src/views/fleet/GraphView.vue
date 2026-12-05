<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { ArrowRight, RotateCw, Server, Waypoints } from "lucide-vue-next";
import { api, unwrap, type Node } from "@/lib/api";
import { useAuthStore } from "@/stores/auth";
import { useAsyncData } from "@/composables/useAsyncData";
import {
  distinctKinds,
  distinctScopes,
  filterGraphEdges,
  filterGraphEntities,
  formatJSONCompact,
  formatMinorCurrency,
  GRAPH_TABS,
  parseGraphTab,
  summarizeCostsByCurrency,
  totalEntityCount,
  type GraphTab,
} from "./graphModel";

import PageHeader from "@/components/common/PageHeader.vue";
import LayerTabs, { type LayerTab } from "@/components/common/LayerTabs.vue";
import MetricStrip, { type Metric } from "@/components/common/MetricStrip.vue";
import { Button } from "@/components/ui/button";

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canReadCosts = computed(() => auth.can("inventory:read"));

const activeTab = computed<GraphTab>({
  get: () => parseGraphTab(route.query.tab),
  set: (tab) => setTab(tab),
});

const graphLayerTabs = computed<LayerTab<GraphTab>[]>(() =>
  GRAPH_TABS.map((tab) => ({
    value: tab,
    label: t(`fleet.graph.tabs.${tab}`),
    count:
      tab === "entities"
        ? entityTotal.value
        : tab === "edges"
          ? (summaryQuery.data.value?.edge_count ?? allEdges.value.length)
          : tab === "drift"
            ? allDrifts.value.length
            : canReadCosts.value
              ? allCosts.value.length
              : undefined,
    tone: tab === "drift" && allDrifts.value.length > 0 ? "warning" : "default",
  })),
);

const graphMetrics = computed<Metric[]>(() => {
  const costsFormatted = costSummary.value.map((row) => formatMinorCurrency(row.total_minor, row.currency, locale.value));
  return [
    {
      key: "entities",
      label: t("fleet.graph.cards.entities"),
      value: entityTotal.value,
      hint: t("fleet.graph.cards.kindsCount", { n: kinds.value.length }),
    },
    {
      key: "edges",
      label: t("fleet.graph.cards.edges"),
      value: summaryQuery.data.value?.edge_count ?? allEdges.value.length,
      hint: t("fleet.graph.cards.factsFresh", {
        fresh: summaryQuery.data.value?.fresh_facts ?? 0,
        unknown: summaryQuery.data.value?.unknown_facts ?? 0,
      }),
    },
    {
      key: "drift",
      label: t("fleet.graph.cards.drift"),
      value: allDrifts.value.length,
      hint: t("fleet.graph.cards.driftHint"),
      tone: allDrifts.value.length > 0 ? "warning" : "default",
    },
    {
      key: "costs",
      label: t("fleet.graph.cards.costs"),
      value: costsFormatted[0] ?? t("fleet.graph.emptyShort"),
      hint: costsFormatted.length > 1 ? costsFormatted.slice(1).join(" · ") : undefined,
      tone: costsFormatted.length > 0 ? "default" : "muted",
    },
  ];
});
const selectedKind = ref("");
const selectedScope = ref("");
const selectedRel = ref("");
const searchQuery = ref("");
const entitiesLayout = ref<"byNode" | "flat">("byNode");
const edgesLayout = ref<"byNode" | "flat">("byNode");

const nodesQuery = useAsyncData<Node[]>(
  (signal) => api.nodes.list({ signal }).then((r) => unwrap(r, "nodes")),
  { pollInterval: 30_000 },
);
const nodeNameById = computed(() => {
  const m = new Map<string, string>();
  for (const n of nodesQuery.data.value ?? []) {
    m.set(n.id, n.display_name || n.name || n.id);
  }
  return m;
});

function resolveEntityNodeId(item: { id: string; labels?: Record<string, string> }): string | undefined {
  if (item.labels?.node_id) return item.labels.node_id;
  if (item.id.startsWith("node:")) return item.id.slice("node:".length);
  const colon = item.id.indexOf(":");
  if (colon <= 0) return undefined;
  const rest = item.id.slice(colon + 1);
  const slash = rest.indexOf("/");
  if (slash > 0) return rest.slice(0, slash);
  return undefined;
}

function resolveEntityNodeName(item: { id: string; labels?: Record<string, string> }): string | undefined {
  if (item.labels?.node_name) return item.labels.node_name;
  const nid = resolveEntityNodeId(item);
  if (!nid) return undefined;
  return nodeNameById.value.get(nid) ?? nid;
}

const summaryQuery = useAsyncData((signal) => api.graph.summary(undefined, { signal }), { pollInterval: 30_000 });
const entitiesQuery = useAsyncData((signal) => api.graph.entities({ limit: 500 }, { signal }), { pollInterval: 30_000 });
// A chosen relation is filtered by the server, so a rare relation is read in
// full rather than only where it falls inside the first 500 edges.
const EDGE_PAGE = 500;
const edgesQuery = useAsyncData(
  (signal) => api.graph.edges({ limit: EDGE_PAGE, rel: selectedRel.value || undefined }, { signal }),
  { pollInterval: 60_000 },
);
watch(selectedRel, () => {
  void edgesQuery.refresh();
});
const driftQuery = useAsyncData((signal) => api.graph.drift(undefined, { signal }), { pollInterval: 30_000 });
const costsQuery = useAsyncData((signal) => api.graph.costs({ limit: 500 }, { signal }), {
  immediate: canReadCosts.value,
  pollInterval: canReadCosts.value ? 60_000 : 0,
});

const allEntities = computed(() => entitiesQuery.data.value?.entities ?? []);
const allEdges = computed(() => edgesQuery.data.value?.edges ?? []);
const allDrifts = computed(() => driftQuery.data.value?.drift ?? []);
const allCosts = computed(() => costsQuery.data.value?.costs ?? []);

const kinds = computed(() => distinctKinds(allEntities.value));
const scopes = computed(() => distinctScopes(allEntities.value));
/**
 * Relation types by how many edges carry them, from the last unfiltered read,
 * so picking one does not collapse the strip (or the select) to that one.
 */
const relationMix = ref<[string, number][]>([]);
const mixSample = ref(0);
watch(
  () => edgesQuery.data.value,
  (data) => {
    if (!data || selectedRel.value) return;
    const counts = new Map<string, number>();
    for (const ed of data.edges ?? []) counts.set(ed.rel, (counts.get(ed.rel) ?? 0) + 1);
    relationMix.value = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    mixSample.value = (data.edges ?? []).length;
  },
  { immediate: true },
);
const relations = computed(() => {
  const names = new Set(relationMix.value.map(([rel]) => rel));
  for (const ed of allEdges.value) names.add(ed.rel);
  return [...names].sort();
});
/** The strip counts a sample when the graph holds more edges than one read returns. */
const mixPartial = computed(() => {
  const total = summaryQuery.data.value?.edge_count ?? 0;
  return total > mixSample.value ? { loaded: mixSample.value, total } : undefined;
});

/** A host's edges show this many until the operator asks for the rest. */
const EDGE_GROUP_PREVIEW = 12;
const expandedEdgeGroups = ref<Set<string>>(new Set());
function toggleEdgeGroup(key: string): void {
  const next = new Set(expandedEdgeGroups.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  expandedEdgeGroups.value = next;
}

const filteredEntities = computed(() =>
  filterGraphEntities(allEntities.value, {
    kind: selectedKind.value || undefined,
    scope: selectedScope.value || undefined,
    query: searchQuery.value,
  }),
);

const groupedByNode = computed(() => {
  const groups = new Map<string, { nodeId?: string; title: string; items: typeof filteredEntities.value }>();
  for (const item of filteredEntities.value) {
    const nid = resolveEntityNodeId(item);
    const key = nid || "__global__";
    const title = nid ? (nodeNameById.value.get(nid) || item.labels?.node_name || nid) : t("fleet.graph.globalEntities");
    const bucket = groups.get(key) ?? { nodeId: nid, title, items: [] };
    bucket.items.push(item);
    groups.set(key, bucket);
  }
  return [...groups.values()].sort((a, b) => {
    if (!a.nodeId !== !b.nodeId) return a.nodeId ? -1 : 1;
    return b.items.length - a.items.length || a.title.localeCompare(b.title);
  });
});

const entityById = computed(() => {
  const m = new Map<string, (typeof allEntities.value)[number]>();
  for (const ent of allEntities.value) {
    m.set(ent.id, ent);
  }
  return m;
});

function resolveGraphRefNodeId(refId: string): string | undefined {
  const ent = entityById.value.get(refId);
  if (ent?.labels?.node_id) return ent.labels.node_id;
  if (refId.startsWith("node:")) return refId.slice("node:".length);
  const colon = refId.indexOf(":");
  if (colon <= 0) return undefined;
  const rest = refId.slice(colon + 1);
  const slash = rest.indexOf("/");
  if (slash > 0) return rest.slice(0, slash);
  return undefined;
}

function formatGraphRefLabel(refId: string): { kind: string; short: string; nodeId?: string } {
  const ent = entityById.value.get(refId);
  const colon = refId.indexOf(":");
  const kind = ent?.kind || (colon > 0 ? refId.slice(0, colon) : "entity");
  const nodeId = resolveGraphRefNodeId(refId);
  if (refId.startsWith("node:") && nodeId) {
    return { kind: "node", short: nodeNameById.value.get(nodeId) || ent?.name || nodeId, nodeId };
  }
  const short = ent?.name || refId.split("/").pop() || refId;
  return { kind, short, nodeId };
}

const filteredEdges = computed(() =>
  filterGraphEdges(allEdges.value, {
    rel: selectedRel.value || undefined,
    query: searchQuery.value,
  }),
);

const groupedEdgesByNode = computed(() => {
  const groups = new Map<string, { nodeId?: string; title: string; items: typeof filteredEdges.value }>();
  for (const ed of filteredEdges.value) {
    const nid = resolveGraphRefNodeId(ed.from) || resolveGraphRefNodeId(ed.to);
    const key = nid || "__global__";
    const title = nid ? (nodeNameById.value.get(nid) || nid) : t("fleet.graph.globalEntities");
    const bucket = groups.get(key) ?? { nodeId: nid, title, items: [] };
    bucket.items.push(ed);
    groups.set(key, bucket);
  }
  return [...groups.values()].sort((a, b) => {
    if (!a.nodeId !== !b.nodeId) return a.nodeId ? -1 : 1;
    return b.items.length - a.items.length || a.title.localeCompare(b.title);
  });
});

const costSummary = computed(() =>
  summaryQuery.data.value?.cost_totals?.length
    ? summaryQuery.data.value.cost_totals
    : summarizeCostsByCurrency(allCosts.value),
);

const isRefreshing = computed(
  () =>
    summaryQuery.refreshing.value ||
    entitiesQuery.refreshing.value ||
    edgesQuery.refreshing.value ||
    driftQuery.refreshing.value ||
    costsQuery.refreshing.value,
);

const entityTotal = computed(() =>
  totalEntityCount(summaryQuery.data.value?.entity_counts, allEntities.value.length),
);

const errorMessage = computed(
  () =>
    summaryQuery.error.value?.message ||
    entitiesQuery.error.value?.message ||
    edgesQuery.error.value?.message ||
    driftQuery.error.value?.message ||
    costsQuery.error.value?.message ||
    "",
);

function setTab(tab: GraphTab): void {
  if (activeTab.value === tab) return;
  router.replace({ query: { ...route.query, tab } }).catch(() => {});
}

async function refreshAll(): Promise<void> {
  const jobs = [
    summaryQuery.refresh(),
    entitiesQuery.refresh(),
    edgesQuery.refresh(),
    driftQuery.refresh(),
  ];
  if (canReadCosts.value) jobs.push(costsQuery.refresh());
  await Promise.all(jobs);
}
</script>

<template>
  <div class="space-y-5 p-4 sm:p-6">
    <PageHeader
      :title="t('fleet.graph.title')"
      :description="t('fleet.graph.description')"
    >
      <template #actions>
        <Button variant="outline" size="sm" :disabled="isRefreshing" @click="refreshAll">
          <RotateCw class="size-4" :class="{ 'animate-spin': isRefreshing }" aria-hidden="true" />
          {{ t("fleet.graph.refresh") }}
        </Button>
      </template>
    </PageHeader>

    <div
      v-if="errorMessage"
      class="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
    >
      {{ errorMessage }}
    </div>

    <MetricStrip :metrics="graphMetrics" :columns="4" />

    <LayerTabs v-model="activeTab" :tabs="graphLayerTabs" :label="t('fleet.graph.title')" />

    <div v-if="activeTab === 'entities' || activeTab === 'edges'" class="flex flex-wrap items-center gap-2">
      <input
        v-model="searchQuery"
        type="search"
        :placeholder="t('fleet.graph.searchPlaceholder')"
        class="h-8 rounded-md border bg-background px-2.5 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
      />
      <select
        v-if="activeTab === 'entities'"
        v-model="selectedKind"
        class="h-8 rounded-md border bg-background px-2 text-xs"
      >
        <option value="">{{ t("fleet.graph.allKinds") }}</option>
        <option v-for="k in kinds" :key="k" :value="k">{{ k }}</option>
      </select>
      <select
        v-if="activeTab === 'entities' && scopes.length > 0"
        v-model="selectedScope"
        class="h-8 rounded-md border bg-background px-2 text-xs"
      >
        <option value="">{{ t("fleet.graph.allScopes") }}</option>
        <option v-for="sc in scopes" :key="sc" :value="sc">{{ sc }}</option>
      </select>
      <div v-if="activeTab === 'entities'" class="ms-auto inline-flex rounded-md border border-border bg-muted/30 p-0.5 text-xs">
        <button
          type="button"
          :class="entitiesLayout === 'byNode' ? 'rounded bg-background px-2.5 py-1 font-medium text-foreground shadow-xs' : 'px-2.5 py-1 text-muted-foreground'"
          @click="entitiesLayout = 'byNode'"
        >
          {{ t("fleet.graph.groupByNode") }}
        </button>
        <button
          type="button"
          :class="entitiesLayout === 'flat' ? 'rounded bg-background px-2.5 py-1 font-medium text-foreground shadow-xs' : 'px-2.5 py-1 text-muted-foreground'"
          @click="entitiesLayout = 'flat'"
        >
          {{ t("fleet.graph.flatTable") }}
        </button>
      </div>
      <select
        v-if="activeTab === 'edges'"
        v-model="selectedRel"
        class="h-8 rounded-md border bg-background px-2 text-xs"
      >
        <option value="">{{ t("fleet.graph.allRelations") }}</option>
        <option v-for="rel in relations" :key="rel" :value="rel">{{ rel }}</option>
      </select>
      <div v-if="activeTab === 'edges'" class="ms-auto inline-flex rounded-md border border-border bg-muted/30 p-0.5 text-xs">
        <button
          type="button"
          :class="edgesLayout === 'byNode' ? 'rounded bg-background px-2.5 py-1 font-medium text-foreground shadow-xs' : 'px-2.5 py-1 text-muted-foreground'"
          @click="edgesLayout = 'byNode'"
        >
          {{ t("fleet.graph.groupByNode") }}
        </button>
        <button
          type="button"
          :class="edgesLayout === 'flat' ? 'rounded bg-background px-2.5 py-1 font-medium text-foreground shadow-xs' : 'px-2.5 py-1 text-muted-foreground'"
          @click="edgesLayout = 'flat'"
        >
          {{ t("fleet.graph.flatTable") }}
        </button>
      </div>
    </div>

    <!-- By-Node Attribution View -->
    <div v-if="activeTab === 'entities' && entitiesLayout === 'byNode'" class="space-y-3">
      <div
        v-for="grp in groupedByNode"
        :key="grp.nodeId || '__global__'"
        class="rounded-lg border border-border bg-card p-3.5"
      >
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2.5">
          <div class="flex items-center gap-2 text-sm font-medium">
            <Server class="size-4 text-primary" aria-hidden="true" />
            <RouterLink
              v-if="grp.nodeId"
              :to="{ name: 'node-detail', params: { id: grp.nodeId } }"
              class="hover:text-primary hover:underline"
            >
              {{ grp.title }}
            </RouterLink>
            <span v-else>{{ grp.title }}</span>
            <span v-if="grp.nodeId" class="font-mono text-xs text-muted-foreground">{{ grp.nodeId }}</span>
          </div>
          <span class="rounded bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground tabular">
            {{ grp.items.length }} entities
          </span>
        </div>
        <div class="mt-2.5 flex flex-wrap gap-1.5 text-xs">
          <span
            v-for="item in grp.items"
            :key="`${item.id}:${item.source}`"
            class="inline-flex items-center gap-1.5 rounded-md border border-border/80 bg-muted/20 px-2 py-1"
            :title="`${item.id} (${item.source})`"
          >
            <span class="rounded bg-primary/10 px-1 py-0.5 font-mono text-[10px] text-primary">{{ item.kind }}</span>
            <span class="font-medium text-foreground">{{ item.name || item.id.split("/").pop() || item.id }}</span>
          </span>
        </div>
      </div>
      <div v-if="groupedByNode.length === 0" class="rounded-lg border py-8 text-center text-xs text-muted-foreground">
        {{ t("fleet.graph.emptyEntities") }}
      </div>
    </div>

    <div v-else-if="activeTab === 'entities'" class="overflow-x-auto rounded-lg border">
      <table class="w-full text-left text-xs">
        <thead class="border-b bg-muted/40 text-muted-foreground">
          <tr>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.id") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.kind") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.name") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.hostNode") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.source") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.observedAt") }}</th>
          </tr>
        </thead>
        <tbody class="divide-y">
          <tr v-for="item in filteredEntities" :key="`${item.id}:${item.source}`" class="hover:bg-muted/20">
            <td class="px-3 py-2 font-mono">{{ item.id }}</td>
            <td class="px-3 py-2">{{ item.kind }}</td>
            <td class="px-3 py-2">{{ item.name || "-" }}</td>
            <td class="px-3 py-2">
              <RouterLink
                v-if="resolveEntityNodeId(item)"
                :to="{ name: 'node-detail', params: { id: resolveEntityNodeId(item)! } }"
                class="font-medium text-primary hover:underline"
              >
                {{ resolveEntityNodeName(item) }}
              </RouterLink>
              <span v-else class="text-muted-foreground">-</span>
            </td>
            <td class="px-3 py-2 font-mono text-muted-foreground">{{ item.source }}</td>
            <td class="px-3 py-2 tabular-nums text-muted-foreground">{{ item.observed_at }}</td>
          </tr>
          <tr v-if="filteredEntities.length === 0">
            <td colspan="6" class="px-3 py-8 text-center text-muted-foreground">{{ t("fleet.graph.emptyEntities") }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-else-if="activeTab === 'edges' && edgesLayout === 'byNode'" class="space-y-3">
      <div v-if="relationMix.length" class="flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs" :aria-label="t('fleet.graph.relationMix')">
        <span class="me-1 text-muted-foreground">
          {{ t("fleet.graph.relationMix") }}<template v-if="mixPartial"> · {{ t("fleet.graph.relationMixSample", mixPartial) }}</template>
        </span>
        <button
          v-for="[rel, count] in relationMix"
          :key="rel"
          type="button"
          :aria-pressed="selectedRel === rel"
          :class="selectedRel === rel ? 'inline-flex items-center gap-1 rounded-md border border-primary/50 bg-primary/10 px-2 py-0.5 font-mono text-foreground' : 'inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 font-mono text-muted-foreground hover:text-foreground'"
          @click="selectedRel = selectedRel === rel ? '' : rel"
        >
          {{ rel }}
          <span class="tabular text-[10px] opacity-75">{{ count }}</span>
        </button>
      </div>
      <div
        v-for="grp in groupedEdgesByNode"
        :key="grp.nodeId || '__global__'"
        class="rounded-lg border border-border bg-card p-3.5"
      >
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2.5">
          <div class="flex items-center gap-2 text-sm font-medium">
            <Waypoints class="size-4 text-primary" aria-hidden="true" />
            <RouterLink
              v-if="grp.nodeId"
              :to="{ name: 'node-detail', params: { id: grp.nodeId } }"
              class="hover:text-primary hover:underline"
            >
              {{ grp.title }}
            </RouterLink>
            <span v-else>{{ grp.title }}</span>
            <span v-if="grp.nodeId" class="font-mono text-xs text-muted-foreground">{{ grp.nodeId }}</span>
          </div>
          <span class="rounded bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground tabular">
            {{ t("fleet.graph.edgeCount", { n: grp.items.length }) }}
          </span>
        </div>
        <div class="mt-2.5 grid grid-cols-1 gap-1.5 text-xs md:grid-cols-2">
          <div
            v-for="ed in expandedEdgeGroups.has(grp.nodeId || '__global__') ? grp.items : grp.items.slice(0, EDGE_GROUP_PREVIEW)"
            :key="`${ed.from}:${ed.rel}:${ed.to}:${ed.seq ?? 0}:${ed.source}`"
            class="flex flex-col gap-1 rounded-md border border-border/70 bg-muted/15 px-2.5 py-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-2"
            :title="`${ed.from} -[${ed.rel}]-> ${ed.to}`"
          >
            <div class="flex min-w-0 flex-wrap items-center gap-1.5 sm:flex-nowrap">
              <span class="shrink-0 rounded bg-primary/10 px-1 py-0.5 font-mono text-[10px] text-primary">
                {{ formatGraphRefLabel(ed.from).kind }}
              </span>
              <span class="truncate font-medium text-foreground">{{ formatGraphRefLabel(ed.from).short }}</span>
              <ArrowRight class="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span class="shrink-0 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                {{ ed.rel }}
              </span>
              <ArrowRight class="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span class="shrink-0 rounded bg-primary/10 px-1 py-0.5 font-mono text-[10px] text-primary">
                {{ formatGraphRefLabel(ed.to).kind }}
              </span>
              <span class="truncate font-medium text-foreground">{{ formatGraphRefLabel(ed.to).short }}</span>
            </div>
            <span class="shrink-0 font-mono text-[10px] text-muted-foreground">{{ ed.source }}</span>
          </div>
        </div>
        <button
          v-if="grp.items.length > EDGE_GROUP_PREVIEW"
          type="button"
          class="mt-2 rounded-sm text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
          :aria-expanded="expandedEdgeGroups.has(grp.nodeId || '__global__')"
          @click="toggleEdgeGroup(grp.nodeId || '__global__')"
        >
          {{ expandedEdgeGroups.has(grp.nodeId || '__global__') ? t("fleet.graph.showFewer") : t("fleet.graph.showMore", { n: grp.items.length - EDGE_GROUP_PREVIEW }) }}
        </button>
      </div>
      <div v-if="groupedEdgesByNode.length === 0" class="rounded-lg border py-8 text-center text-xs text-muted-foreground" data-empty-edges>
        {{ t("fleet.graph.emptyEdges") }}
      </div>
    </div>

    <div v-else-if="activeTab === 'edges'" class="overflow-x-auto rounded-lg border">
      <table class="w-full text-left text-xs">
        <thead class="border-b bg-muted/40 text-muted-foreground">
          <tr>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.from") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.rel") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.to") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.hostNode") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.attrs") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.source") }}</th>
          </tr>
        </thead>
        <tbody class="divide-y">
          <tr v-for="ed in filteredEdges" :key="`${ed.from}:${ed.rel}:${ed.to}:${ed.seq ?? 0}:${ed.source}`" class="hover:bg-muted/20">
            <td class="px-3 py-2">
              <div class="flex items-center gap-1.5">
                <span class="rounded bg-primary/10 px-1 py-0.5 font-mono text-[10px] text-primary">{{ formatGraphRefLabel(ed.from).kind }}</span>
                <span class="font-medium">{{ formatGraphRefLabel(ed.from).short }}</span>
              </div>
              <div class="font-mono text-[11px] text-muted-foreground">{{ ed.from }}</div>
            </td>
            <td class="px-3 py-2">
              <span class="rounded border border-border bg-muted/30 px-1.5 py-0.5 font-mono text-[11px] font-medium">{{ ed.rel }}</span>
            </td>
            <td class="px-3 py-2">
              <div class="flex items-center gap-1.5">
                <span class="rounded bg-primary/10 px-1 py-0.5 font-mono text-[10px] text-primary">{{ formatGraphRefLabel(ed.to).kind }}</span>
                <span class="font-medium">{{ formatGraphRefLabel(ed.to).short }}</span>
              </div>
              <div class="font-mono text-[11px] text-muted-foreground">{{ ed.to }}</div>
            </td>
            <td class="px-3 py-2">
              <RouterLink
                v-if="resolveGraphRefNodeId(ed.from) || resolveGraphRefNodeId(ed.to)"
                :to="{ name: 'node-detail', params: { id: (resolveGraphRefNodeId(ed.from) || resolveGraphRefNodeId(ed.to))! } }"
                class="font-medium text-primary hover:underline"
              >
                {{ nodeNameById.get((resolveGraphRefNodeId(ed.from) || resolveGraphRefNodeId(ed.to))!) || resolveGraphRefNodeId(ed.from) || resolveGraphRefNodeId(ed.to) }}
              </RouterLink>
              <span v-else class="text-muted-foreground">-</span>
            </td>
            <td class="px-3 py-2 font-mono text-muted-foreground">{{ formatJSONCompact(ed.attrs) || "-" }}</td>
            <td class="px-3 py-2 font-mono text-muted-foreground">{{ ed.source }}</td>
          </tr>
          <tr v-if="filteredEdges.length === 0">
            <td colspan="6" class="px-3 py-8 text-center text-muted-foreground">{{ t("fleet.graph.emptyEdges") }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-else-if="activeTab === 'drift'" class="overflow-x-auto rounded-lg border">
      <table class="w-full text-left text-xs">
        <thead class="border-b bg-muted/40 text-muted-foreground">
          <tr>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.entity") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.key") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.reason") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.declared") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.observed") }}</th>
          </tr>
        </thead>
        <tbody class="divide-y">
          <tr v-for="d in allDrifts" :key="`${d.entity}:${d.key}:${d.reason}`" class="hover:bg-muted/20">
            <td class="px-3 py-2 font-mono">{{ d.entity }}</td>
            <td class="px-3 py-2 font-mono">{{ d.key }}</td>
            <td class="px-3 py-2 font-medium">{{ d.reason }}</td>
            <td class="px-3 py-2 font-mono text-muted-foreground">{{ formatJSONCompact(d.declared_value) || "-" }}</td>
            <td class="px-3 py-2 font-mono text-muted-foreground">{{ formatJSONCompact(d.observed_value) || "-" }}</td>
          </tr>
          <tr v-if="allDrifts.length === 0">
            <td colspan="5" class="px-3 py-8 text-center text-muted-foreground">{{ t("fleet.graph.emptyDrift") }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-else class="overflow-x-auto rounded-lg border">
      <table class="w-full text-left text-xs">
        <thead class="border-b bg-muted/40 text-muted-foreground">
          <tr>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.entity") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.period") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.amount") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.basis") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.source") }}</th>
          </tr>
        </thead>
        <tbody class="divide-y">
          <tr v-for="c in allCosts" :key="`${c.entity}:${c.period}:${c.currency}:${c.basis}:${c.source}`" class="hover:bg-muted/20">
            <td class="px-3 py-2">
              <RouterLink
                v-if="c.entity.startsWith('node:')"
                :to="{ name: 'node-detail', params: { id: c.entity.slice(5) } }"
                class="font-medium text-primary hover:underline"
              >
                {{ nodeNameById.get(c.entity.slice(5)) || c.entity }}
              </RouterLink>
              <span v-else class="font-mono">{{ c.entity }}</span>
            </td>
            <td class="px-3 py-2 tabular-nums">{{ c.period }}</td>
            <td class="px-3 py-2 font-medium tabular-nums">{{ formatMinorCurrency(c.amount_minor, c.currency, locale) }}</td>
            <td class="px-3 py-2">{{ c.basis }}</td>
            <td class="px-3 py-2 font-mono text-muted-foreground">{{ c.source }}</td>
          </tr>
          <tr v-if="allCosts.length === 0">
            <td colspan="5" class="px-3 py-8 text-center text-muted-foreground">{{ t("fleet.graph.emptyCosts") }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
