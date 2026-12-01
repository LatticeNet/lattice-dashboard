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
import { Button } from "@/components/ui/button";

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canReadCosts = computed(() => auth.can("inventory:read"));

const activeTab = computed<GraphTab>(() => parseGraphTab(route.query.tab));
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
  <div class="space-y-6">
    <PageHeader
      :title="t('fleet.graph.title')"
      :description="t('fleet.graph.description')"
    >
      <template #actions>
        <Button variant="outline" size="sm" :disabled="isRefreshing" @click="refreshAll">
          <RotateCw class="mr-1.5 h-3.5 w-3.5" :class="{ 'animate-spin': isRefreshing }" />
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

    <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div class="rounded-lg border bg-card p-4">
        <div class="text-xs font-medium text-muted-foreground">{{ t("fleet.graph.cards.entities") }}</div>
        <div class="mt-1 text-2xl font-semibold tabular-nums">{{ entityTotal }}</div>
        <div class="mt-1 text-xs text-muted-foreground">
          {{ t("fleet.graph.cards.kindsCount", { n: kinds.length }) }}
        </div>
      </div>
      <div class="rounded-lg border bg-card p-4">
        <div class="text-xs font-medium text-muted-foreground">{{ t("fleet.graph.cards.edges") }}</div>
        <div class="mt-1 text-2xl font-semibold tabular-nums">{{ summaryQuery.data.value?.edge_count ?? allEdges.length }}</div>
        <div class="mt-1 text-xs text-muted-foreground">
          {{ t("fleet.graph.cards.factsFresh", { fresh: summaryQuery.data.value?.fresh_facts ?? 0, unknown: summaryQuery.data.value?.unknown_facts ?? 0 }) }}
        </div>
      </div>
      <div class="rounded-lg border bg-card p-4">
        <div class="text-xs font-medium text-muted-foreground">{{ t("fleet.graph.cards.drift") }}</div>
        <div class="mt-1 text-2xl font-semibold tabular-nums" :class="{ 'text-amber-600 dark:text-amber-400': allDrifts.length > 0 }">
          {{ allDrifts.length }}
        </div>
        <div class="mt-1 text-xs text-muted-foreground">{{ t("fleet.graph.cards.driftHint") }}</div>
      </div>
      <div class="rounded-lg border bg-card p-4">
        <div class="text-xs font-medium text-muted-foreground">{{ t("fleet.graph.cards.costs") }}</div>
        <div class="mt-1 space-y-0.5 text-sm font-semibold tabular-nums">
          <div v-for="row in costSummary" :key="`${row.currency}:${row.basis ?? ''}`">
            {{ formatMinorCurrency(row.total_minor, row.currency, locale) }}
            <span v-if="row.basis" class="text-xs font-normal text-muted-foreground">({{ row.basis }})</span>
          </div>
          <div v-if="costSummary.length === 0" class="text-muted-foreground font-normal">
            {{ t("fleet.graph.emptyShort") }}
          </div>
        </div>
      </div>
    </div>

    <div class="flex flex-wrap items-center justify-between gap-3 border-b pb-2">
      <div class="flex flex-wrap gap-1.5" role="tablist">
        <Button
          v-for="tab in GRAPH_TABS"
          :key="tab"
          size="sm"
          :variant="activeTab === tab ? 'default' : 'ghost'"
          role="tab"
          :aria-selected="activeTab === tab"
          @click="setTab(tab)"
        >
          {{ t(`fleet.graph.tabs.${tab}`) }}
        </Button>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <input
          v-if="activeTab === 'entities' || activeTab === 'edges'"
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
