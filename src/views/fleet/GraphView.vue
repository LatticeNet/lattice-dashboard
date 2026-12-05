<script setup lang="ts">
import { computed, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { RotateCw } from "lucide-vue-next";
import { api } from "@/lib/api";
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

const summaryQuery = useAsyncData((signal) => api.graph.summary(undefined, { signal }), { pollInterval: 30_000 });
const entitiesQuery = useAsyncData((signal) => api.graph.entities({ limit: 500 }, { signal }), { pollInterval: 30_000 });
const edgesQuery = useAsyncData((signal) => api.graph.edges({ limit: 500 }, { signal }), { pollInterval: 60_000 });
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
const relations = computed(() => Array.from(new Set(allEdges.value.map((e) => e.rel))).sort());

const filteredEntities = computed(() =>
  filterGraphEntities(allEntities.value, {
    kind: selectedKind.value || undefined,
    scope: selectedScope.value || undefined,
    query: searchQuery.value,
  }),
);

const filteredEdges = computed(() =>
  filterGraphEdges(allEdges.value, {
    rel: selectedRel.value || undefined,
    query: searchQuery.value,
  }),
);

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
      <select
        v-if="activeTab === 'edges'"
        v-model="selectedRel"
        class="h-8 rounded-md border bg-background px-2 text-xs"
      >
        <option value="">{{ t("fleet.graph.allRelations") }}</option>
        <option v-for="rel in relations" :key="rel" :value="rel">{{ rel }}</option>
      </select>
    </div>

    <div v-if="activeTab === 'entities'" class="overflow-x-auto rounded-lg border">
      <table class="w-full text-left text-xs">
        <thead class="border-b bg-muted/40 text-muted-foreground">
          <tr>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.id") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.kind") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.name") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.scope") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.source") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.observedAt") }}</th>
          </tr>
        </thead>
        <tbody class="divide-y">
          <tr v-for="item in filteredEntities" :key="`${item.id}:${item.source}`" class="hover:bg-muted/20">
            <td class="px-3 py-2 font-mono">{{ item.id }}</td>
            <td class="px-3 py-2">{{ item.kind }}</td>
            <td class="px-3 py-2">{{ item.name || "-" }}</td>
            <td class="px-3 py-2">{{ item.scope || "-" }}</td>
            <td class="px-3 py-2 font-mono text-muted-foreground">{{ item.source }}</td>
            <td class="px-3 py-2 tabular-nums text-muted-foreground">{{ item.observed_at }}</td>
          </tr>
          <tr v-if="filteredEntities.length === 0">
            <td colspan="6" class="px-3 py-8 text-center text-muted-foreground">{{ t("fleet.graph.emptyEntities") }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-else-if="activeTab === 'edges'" class="overflow-x-auto rounded-lg border">
      <table class="w-full text-left text-xs">
        <thead class="border-b bg-muted/40 text-muted-foreground">
          <tr>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.from") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.rel") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.to") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.attrs") }}</th>
            <th class="px-3 py-2 font-medium">{{ t("fleet.graph.columns.source") }}</th>
          </tr>
        </thead>
        <tbody class="divide-y">
          <tr v-for="ed in filteredEdges" :key="`${ed.from}:${ed.rel}:${ed.to}:${ed.seq ?? 0}:${ed.source}`" class="hover:bg-muted/20">
            <td class="px-3 py-2 font-mono">{{ ed.from }}</td>
            <td class="px-3 py-2 font-medium">{{ ed.rel }}</td>
            <td class="px-3 py-2 font-mono">{{ ed.to }}</td>
            <td class="px-3 py-2 font-mono text-muted-foreground">{{ formatJSONCompact(ed.attrs) || "-" }}</td>
            <td class="px-3 py-2 font-mono text-muted-foreground">{{ ed.source }}</td>
          </tr>
          <tr v-if="filteredEdges.length === 0">
            <td colspan="5" class="px-3 py-8 text-center text-muted-foreground">{{ t("fleet.graph.emptyEdges") }}</td>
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
            <td class="px-3 py-2 font-mono">{{ c.entity }}</td>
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
