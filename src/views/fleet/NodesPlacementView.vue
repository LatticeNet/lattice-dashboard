<script setup lang="ts">
/**
 * Placement lens ("Where could this run" / "算力放置推荐") on `/nodes?placement=1`
 * (design 35, slice S5, section 3).
 *
 * All filter parameters bind to the URL (`min_mem_mb`, `min_cpu_cores`,
 * `min_disk_gb`, `min_traffic_gb`, `arch`, `region`, `reachability`, `window`)
 * and poll `GET /api/placement` every 30s while active.
 *
 * Eligible machines render in exact server rank order with sustained p95 free
 * RAM and CPU leading. Excluded machines fold below with human-readable reasons
 * for all 18 contract codes plus a monospace fallback for future codes.
 * Older servers (404) or sessions without `node:read` (403) degrade cleanly
 * with a one-click return to the standard fleet table.
 */
import { computed, onScopeDispose, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink } from "vue-router";
import { useDocumentVisibility } from "@vueuse/core";
import { ChevronRight, FlaskConical, RefreshCw, Search, Server, ShieldAlert, X } from "lucide-vue-next";

import { api, type PlacementNode, type PlacementReachabilityToken, type PlacementReport, type PlacementWindow } from "@/lib/api";
import { useAsyncData } from "@/composables/useAsyncData";
import { useOwnedRoute } from "@/composables/useOwnedRoute";
import { bindQueryParam } from "@/composables/useQueryParam";
import { fieldText } from "@/lib/formValue";
import { NO_VALUE, formatBytes, formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth";

import EmptyState from "@/components/common/EmptyState.vue";
import ServiceTrialDialog from "@/components/services/page/ServiceTrialDialog.vue";
import { placementCpuQuotaPct, placementMemoryMaxMb } from "@/components/services/serviceTrialModel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";

import { nameParts } from "./nodesTableModel";
import {
  PLACEMENT_ARCHES,
  PLACEMENT_POLL_MS,
  PLACEMENT_REACHABILITY_TOKENS,
  PLACEMENT_WINDOWS,
  activeReachabilityTokens,
  buildPlacementQuery,
  describePlacementCost,
  describePlacementTraffic,
  dominantBasis,
  formatCalendarDay,
  formatCores,
  freeRatioPercent,
  hasActivePlacementFilters,
  isKnownPlacementReason,
  minCpuCoresCodec,
  minDiskGbCodec,
  minMemMbCodec,
  minTrafficGbCodec,
  nodeExclusionReasons,
  normalizeBasis,
  notePlacementError,
  partitionPlacementNodes,
  placementAbsent,
  placementArchCodec,
  placementReachabilityCodec,
  placementRegionCodec,
  placementUnavailableKind,
  placementWindowCodec,
  type PlacementFilterInput,
} from "./placementModel";

const emit = defineEmits<{ exit: [] }>();

const { t, locale } = useI18n();
const auth = useAuthStore();
const owned = useOwnedRoute();
const actorId = computed(() => auth.principal?.actor_id);

/* ----------------------------- URL-bound query ---------------------------- */

const minMemMb = bindQueryParam(owned, "min_mem_mb", minMemMbCodec);
const minCpuCores = bindQueryParam(owned, "min_cpu_cores", minCpuCoresCodec);
const minDiskGb = bindQueryParam(owned, "min_disk_gb", minDiskGbCodec);
const minTrafficGb = bindQueryParam(owned, "min_traffic_gb", minTrafficGbCodec);
const arch = bindQueryParam(owned, "arch", placementArchCodec);
const region = bindQueryParam(owned, "region", placementRegionCodec);
const reachability = bindQueryParam(owned, "reachability", placementReachabilityCodec);
const windowParam = bindQueryParam(owned, "window", placementWindowCodec);

// Local text mirrors for debounced numeric/text inputs so typing never drops a
// character or fires a request per keystroke, while staying synchronized with
// URL back/forward navigation.
const memDraft = ref<string | number>(minMemMb.value);
const cpuDraft = ref<string | number>(minCpuCores.value);
const diskDraft = ref<string | number>(minDiskGb.value);
const trafficDraft = ref<string | number>(minTrafficGb.value);
const regionDraft = ref<string>(region.value);

watch(minMemMb, (v) => {
  if (v !== fieldText(memDraft.value)) memDraft.value = v;
});
watch(minCpuCores, (v) => {
  if (v !== fieldText(cpuDraft.value)) cpuDraft.value = v;
});
watch(minDiskGb, (v) => {
  if (v !== fieldText(diskDraft.value)) diskDraft.value = v;
});
watch(minTrafficGb, (v) => {
  if (v !== fieldText(trafficDraft.value)) trafficDraft.value = v;
});
watch(region, (v) => {
  if (v !== fieldText(regionDraft.value)) regionDraft.value = v;
});

let debounceTimer: ReturnType<typeof setTimeout> | undefined;
function flushDrafts(): void {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = undefined;
  }
  minMemMb.value = fieldText(memDraft.value);
  minCpuCores.value = fieldText(cpuDraft.value);
  diskDraft.value = fieldText(diskDraft.value);
  minDiskGb.value = fieldText(diskDraft.value);
  minTrafficGb.value = fieldText(trafficDraft.value);
  region.value = fieldText(regionDraft.value);
}

function scheduleFlush(): void {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(flushDrafts, 220);
}

onScopeDispose(() => {
  if (debounceTimer) clearTimeout(debounceTimer);
});

function toggleReachability(token: PlacementReachabilityToken): void {
  reachability.value = reachability.value.includes(token)
    ? reachability.value.filter((entry) => entry !== token)
    : [...reachability.value, token];
}

const activeFilters = computed<PlacementFilterInput>(() => ({
  minMemMb: minMemMb.value,
  minCpuCores: minCpuCores.value,
  minDiskGb: minDiskGb.value,
  minTrafficGb: minTrafficGb.value,
  arch: arch.value,
  region: region.value,
  reachability: reachability.value,
  window: windowParam.value,
}));

const apiQuery = computed(() => buildPlacementQuery(activeFilters.value));
const hasFilters = computed(() => hasActivePlacementFilters(activeFilters.value));

function clearFilters(): void {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = undefined;
  }
  memDraft.value = "";
  cpuDraft.value = "";
  diskDraft.value = "";
  trafficDraft.value = "";
  regionDraft.value = "";
  minMemMb.value = "";
  minCpuCores.value = "";
  minDiskGb.value = "";
  minTrafficGb.value = "";
  arch.value = "all";
  region.value = "";
  reachability.value = [];
}

/* ----------------------------- 30s live poll ------------------------------ */

const unavailable = computed(() => placementUnavailableKind(actorId.value));
let forceFresh = false;

const placementQuery = useAsyncData<PlacementReport>(
  async (signal) => {
    const fresh = forceFresh;
    forceFresh = false;
    try {
      return await api.placement.list(apiQuery.value, { signal, fresh });
    } catch (error) {
      notePlacementError(error, actorId.value);
      throw error;
    }
  },
  { immediate: !placementAbsent(actorId.value), pollInterval: 0 },
);

const visibility = useDocumentVisibility();
let pollTimer: ReturnType<typeof setInterval> | undefined;
function armPoll(): void {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (visibility.value === "hidden" || placementAbsent(actorId.value)) return;
    void placementQuery.refresh();
  }, PLACEMENT_POLL_MS);
}
armPoll();
onScopeDispose(() => {
  if (pollTimer) clearInterval(pollTimer);
});

watch(visibility, (v, old) => {
  if (v === "visible" && old === "hidden" && !placementAbsent(actorId.value)) {
    void placementQuery.refresh();
  }
});

watch(
  () => JSON.stringify(apiQuery.value),
  () => {
    if (placementAbsent(actorId.value)) return;
    armPoll();
    void placementQuery.refresh();
  },
);

watch(unavailable, (curr, prev) => {
  if (prev && !curr) {
    armPoll();
    void placementQuery.refresh();
  }
});

function refreshNow(): Promise<void> {
  if (placementAbsent(actorId.value)) return Promise.resolve();
  forceFresh = true;
  armPoll();
  return placementQuery.refresh();
}

defineExpose({
  query: placementQuery,
  unavailable,
  refresh: refreshNow,
});

/* -------------------------- Partition & formatting ------------------------ */

const groups = computed(() => partitionPlacementNodes(placementQuery.data.value));
const eligible = computed(() => groups.value.eligible);
const excluded = computed(() => groups.value.excluded);
const reportWindow = computed<PlacementWindow>(() =>
  placementQuery.data.value?.window === "7d" ? "7d" : placementQuery.data.value?.window === "24h" ? "24h" : windowParam.value,
);
const sectionBasis = computed(() => dominantBasis(eligible.value, reportWindow.value));
const asOfText = computed(() => {
  const iso = placementQuery.data.value?.as_of;
  return iso ? formatRelativeTime(iso) : "";
});

const KNOWN_MODES = new Set(["direct", "nat_port_mapped", "nat_outbound_only", "cgnat_cellular"]);
function fallbackReachabilityMode(mode: string | undefined): string {
  if (mode && KNOWN_MODES.has(mode)) {
    return t(`fleet.nodes.placement.reachability.${mode}`);
  }
  return NO_VALUE;
}

// Excluded machines start collapsed when eligible machines exist, and auto-open
// when zero machines are eligible so the operator immediately sees why.
const excludedUserToggled = ref<boolean | null>(null);
const excludedOpen = computed({
  get: () => {
    if (excludedUserToggled.value !== null) return excludedUserToggled.value;
    return eligible.value.length === 0 && excluded.value.length > 0;
  },
  set: (value: boolean) => {
    excludedUserToggled.value = value;
  },
});

function nodeLink(nodeId: string): string {
  return `/nodes/${encodeURIComponent(nodeId)}`;
}

function reasonText(code: string): { known: boolean; label: string; code: string } {
  if (isKnownPlacementReason(code)) {
    return { known: true, label: t(`fleet.nodes.placement.reasons.${code}`), code };
  }
  return { known: false, label: `${t("fleet.nodes.placement.cell.unknownCode")} ${code}`, code };
}

function reachabilityLabel(token: PlacementReachabilityToken): string {
  return t(`fleet.nodes.placement.reachability.${token}`);
}

function nodeSubline(node: PlacementNode): string {
  return [node.arch, node.region].filter(Boolean).join(" · ");
}

function rowShowsInstantBadge(node: PlacementNode): boolean {
  return normalizeBasis(node.basis) === "instant" && sectionBasis.value !== "instant";
}

function setWindow(next: PlacementWindow): void {
  windowParam.value = next;
}

/* ------------------------ Propose trial from row -------------------------- */

const mayProposeTrial = computed(() => auth.can("service:write"));
const trialTarget = ref<PlacementNode | null>(null);
const trialDialogOpen = ref(false);
let trialOpener: HTMLElement | null = null;

const prefillMemoryMb = computed(() => placementMemoryMaxMb(memDraft.value || minMemMb.value));
const prefillCpuQuotaPct = computed(() => placementCpuQuotaPct(cpuDraft.value || minCpuCores.value));

function openProposeTrial(node: PlacementNode, event?: Event): void {
  if (node.excluded || !mayProposeTrial.value) return;
  flushDrafts();
  trialOpener =
    (event?.currentTarget instanceof HTMLElement ? event.currentTarget : null) ??
    (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  trialTarget.value = node;
  trialDialogOpen.value = true;
}

function returnTrialFocus(): HTMLElement | null {
  return trialOpener?.isConnected ? trialOpener : null;
}
</script>

<template>
  <div class="space-y-4" data-testid="placement-view">
    <!-- Filter bar: compact workload requirement inputs + reachability + window -->
    <section
      :aria-label="t('fleet.nodes.placement.filters.label')"
      class="space-y-2.5 rounded-md border border-border bg-card p-3"
      data-testid="placement-filters"
    >
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        <label class="space-y-1">
          <span class="block text-[11px] font-medium text-muted-foreground">{{ t("fleet.nodes.placement.filters.minMemMb") }}</span>
          <Input
            v-model="memDraft"
            type="number"
            min="0"
            step="128"
            inputmode="numeric"
            class="h-8 px-2.5 font-mono text-xs tabular"
            :placeholder="t('fleet.nodes.placement.filters.minMemPlaceholder')"
            data-testid="placement-min-mem"
            @input="scheduleFlush"
            @change="flushDrafts"
          />
        </label>

        <label class="space-y-1">
          <span class="block text-[11px] font-medium text-muted-foreground">{{ t("fleet.nodes.placement.filters.minCpuCores") }}</span>
          <Input
            v-model="cpuDraft"
            type="number"
            min="0"
            step="0.5"
            inputmode="decimal"
            class="h-8 px-2.5 font-mono text-xs tabular"
            :placeholder="t('fleet.nodes.placement.filters.minCpuPlaceholder')"
            data-testid="placement-min-cpu"
            @input="scheduleFlush"
            @change="flushDrafts"
          />
        </label>

        <label class="space-y-1">
          <span class="block text-[11px] font-medium text-muted-foreground">{{ t("fleet.nodes.placement.filters.minDiskGb") }}</span>
          <Input
            v-model="diskDraft"
            type="number"
            min="0"
            step="5"
            inputmode="decimal"
            class="h-8 px-2.5 font-mono text-xs tabular"
            :placeholder="t('fleet.nodes.placement.filters.minDiskPlaceholder')"
            data-testid="placement-min-disk"
            @input="scheduleFlush"
            @change="flushDrafts"
          />
        </label>

        <label class="space-y-1">
          <span class="block text-[11px] font-medium text-muted-foreground">{{ t("fleet.nodes.placement.filters.minTrafficGb") }}</span>
          <Input
            v-model="trafficDraft"
            type="number"
            min="0"
            step="50"
            inputmode="decimal"
            class="h-8 px-2.5 font-mono text-xs tabular"
            :placeholder="t('fleet.nodes.placement.filters.minTrafficPlaceholder')"
            data-testid="placement-min-traffic"
            @input="scheduleFlush"
            @change="flushDrafts"
          />
        </label>

        <div class="space-y-1">
          <span class="block text-[11px] font-medium text-muted-foreground">{{ t("fleet.nodes.placement.filters.arch") }}</span>
          <Select v-model="arch">
            <SelectTrigger class="h-8 w-full text-xs" :aria-label="t('fleet.nodes.placement.filters.arch')" data-testid="placement-arch">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="option in PLACEMENT_ARCHES" :key="option" :value="option">
                {{ option === "all" ? t("fleet.nodes.placement.filters.archAll") : option }}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <label class="space-y-1">
          <span class="block text-[11px] font-medium text-muted-foreground">{{ t("fleet.nodes.placement.filters.region") }}</span>
          <Input
            v-model="regionDraft"
            type="text"
            class="h-8 px-2.5 text-xs"
            :placeholder="t('fleet.nodes.placement.filters.regionPlaceholder')"
            data-testid="placement-region"
            @input="scheduleFlush"
            @change="flushDrafts"
          />
        </label>

        <div class="col-span-2 space-y-1 sm:col-span-2 lg:col-span-1">
          <span class="block text-[11px] font-medium text-muted-foreground">{{ t("fleet.nodes.placement.filters.window") }}</span>
          <div
            class="inline-flex h-8 w-full items-center rounded-md border border-input bg-background p-0.5"
            role="group"
            :aria-label="t('fleet.nodes.placement.filters.window')"
            data-testid="placement-window"
          >
            <button
              v-for="w in PLACEMENT_WINDOWS"
              :key="w"
              type="button"
              :class="
                cn(
                  'inline-flex flex-1 items-center justify-center rounded px-2 py-1 font-mono text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11',
                  windowParam === w ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground',
                )
              "
              :aria-pressed="windowParam === w"
              :data-window="w"
              @click="setWindow(w)"
            >
              {{ t(w === "7d" ? "fleet.nodes.placement.filters.window7d" : "fleet.nodes.placement.filters.window24h") }}
            </button>
          </div>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-1.5 pt-0.5">
        <span class="me-1 text-xs font-medium text-muted-foreground">{{ t("fleet.nodes.placement.filters.reachability") }}</span>
        <button
          v-for="token in PLACEMENT_REACHABILITY_TOKENS"
          :key="token"
          type="button"
          :class="
            cn(
              'inline-flex items-center rounded-sm border px-2 py-0.5 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11',
              reachability.includes(token)
                ? 'border-primary bg-primary/10 text-foreground'
                : 'border-border text-muted-foreground hover:bg-muted/40 hover:text-foreground',
            )
          "
          :aria-pressed="reachability.includes(token)"
          :data-reachability="token"
          @click="toggleReachability(token)"
        >
          {{ reachabilityLabel(token) }}
        </button>

        <Button
          v-if="hasFilters"
          variant="ghost"
          size="sm"
          type="button"
          class="ms-auto h-7 px-2 text-xs"
          data-testid="placement-clear-filters"
          @click="clearFilters"
        >
          <X class="size-3.5" aria-hidden="true" />
          {{ t("fleet.nodes.placement.filters.clear") }}
        </Button>
      </div>
    </section>

    <!-- Older server (404) or forbidden (403) graceful fallback -->
    <EmptyState
      v-if="unavailable === 'missing'"
      :icon="Server"
      :title="t('fleet.nodes.placement.empty.routeMissingTitle')"
      :description="t('fleet.nodes.placement.empty.routeMissingDescription')"
      data-testid="placement-unavailable"
    >
      <Button variant="outline" size="sm" type="button" @click="emit('exit')">
        {{ t("fleet.nodes.mode.backToFleet") }}
      </Button>
    </EmptyState>

    <EmptyState
      v-else-if="unavailable === 'forbidden'"
      :icon="ShieldAlert"
      :title="t('fleet.nodes.placement.empty.forbiddenTitle')"
      :description="t('fleet.nodes.placement.empty.forbiddenDescription')"
      data-testid="placement-forbidden"
    >
      <Button variant="outline" size="sm" type="button" @click="emit('exit')">
        {{ t("fleet.nodes.mode.backToFleet") }}
      </Button>
    </EmptyState>

    <!-- Initial loading skeleton -->
    <div
      v-else-if="placementQuery.loading.value && !placementQuery.data.value"
      class="space-y-2 rounded-md border border-border bg-card p-4"
      role="status"
      :aria-label="t('common.proof.reading')"
      data-testid="placement-loading"
    >
      <Skeleton class="h-5 w-48" />
      <Skeleton class="h-10 w-full" />
      <Skeleton class="h-10 w-full" />
      <Skeleton class="h-10 w-full" />
    </div>

    <!-- Transient error before any data arrived -->
    <EmptyState
      v-else-if="!placementQuery.data.value && placementQuery.error.value"
      :icon="RefreshCw"
      :title="t('fleet.nodes.placement.title')"
      :description="placementQuery.error.value.message"
      data-testid="placement-error"
    >
      <Button variant="outline" size="sm" type="button" @click="refreshNow">
        {{ t("common.actions.retry") }}
      </Button>
    </EmptyState>

    <!-- Loaded placement report -->
    <template v-else-if="placementQuery.data.value">
      <!-- Stale / refresh error banner when an update fails after initial load -->
      <div
        v-if="placementQuery.error.value"
        role="alert"
        class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground"
        data-testid="placement-refresh-error"
      >
        <span>
          {{ placementQuery.error.value.message }}
          <span v-if="asOfText" class="text-muted-foreground"> · {{ t("fleet.nodes.card.staleReading", { time: asOfText }) }}</span>
        </span>
        <Button variant="outline" size="sm" type="button" class="h-7 px-2 text-xs" @click="refreshNow">
          {{ t("common.actions.retry") }}
        </Button>
      </div>

      <!-- Empty fleet -->
      <EmptyState
        v-if="eligible.length === 0 && excluded.length === 0"
        :icon="Server"
        :title="t('fleet.nodes.placement.empty.noNodesTitle')"
        :description="t('fleet.nodes.placement.empty.noNodesDescription')"
        data-testid="placement-empty-fleet"
      />

      <template v-else>
        <!-- Eligible machines section (lead) -->
        <section
          data-lead
          class="space-y-2"
          :aria-label="t('fleet.nodes.placement.eligibleHeading', { n: eligible.length })"
          data-testid="placement-eligible-section"
        >
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h2 class="text-sm font-semibold text-foreground">
              {{ t("fleet.nodes.placement.eligibleHeading", { n: eligible.length }) }}
            </h2>
            <span v-if="eligible.length > 0" class="text-xs text-muted-foreground" data-testid="placement-basis-note">
              {{ t(`fleet.nodes.placement.basis.${sectionBasis}`) }}<template v-if="asOfText"> · {{ asOfText }}</template>
            </span>
          </div>

          <EmptyState
            v-if="eligible.length === 0"
            :icon="Search"
            :title="t('fleet.nodes.placement.empty.noEligibleTitle')"
            :description="hasFilters ? t('fleet.nodes.placement.empty.noEligibleFiltered') : t('fleet.nodes.placement.empty.noEligibleBare')"
            data-testid="placement-no-eligible"
          >
            <Button v-if="hasFilters" variant="outline" size="sm" type="button" @click="clearFilters">
              <X class="size-3.5" aria-hidden="true" />
              {{ t("fleet.nodes.placement.filters.clear") }}
            </Button>
          </EmptyState>

          <!-- Desktop / wide tablet ranked table (lg+) -->
          <div v-else class="hidden overflow-x-auto rounded-md border border-border bg-card lg:block">
            <table class="w-full text-left text-xs" data-testid="placement-eligible-table">
              <thead class="border-b border-border bg-muted/40 text-muted-foreground">
                <tr>
                  <th class="w-10 px-3 py-2.5 font-mono font-medium">{{ t("fleet.nodes.placement.columns.rank") }}</th>
                  <th class="px-3 py-2.5 font-medium">{{ t("fleet.nodes.placement.columns.node") }}</th>
                  <th class="whitespace-nowrap px-3 py-2.5 text-right font-medium">{{ t("fleet.nodes.placement.columns.freeRam") }}</th>
                  <th class="whitespace-nowrap px-3 py-2.5 text-right font-medium">{{ t("fleet.nodes.placement.columns.freeCpu") }}</th>
                  <th class="whitespace-nowrap px-3 py-2.5 text-right font-medium">{{ t("fleet.nodes.placement.columns.freeDisk") }}</th>
                  <th class="whitespace-nowrap px-3 py-2.5 text-right font-medium">{{ t("fleet.nodes.placement.columns.traffic") }}</th>
                  <th class="whitespace-nowrap px-3 py-2.5 font-medium">{{ t("fleet.nodes.placement.columns.reachability") }}</th>
                  <th class="whitespace-nowrap px-3 py-2.5 text-right font-medium">{{ t("fleet.nodes.placement.columns.cost") }}</th>
                  <th v-if="mayProposeTrial" class="whitespace-nowrap px-3 py-2.5 text-right font-medium">
                    <span class="sr-only">{{ t("fleet.nodes.placement.columns.action") }}</span>
                  </th>
                </tr>
              </thead>
              <tbody class="divide-y divide-border">
                <tr
                  v-for="(node, idx) in eligible"
                  :key="node.node_id"
                  class="align-top transition-colors hover:bg-muted/30"
                  :data-node-id="node.node_id"
                  data-testid="placement-eligible-row"
                >
                  <td class="px-3 py-2.5 font-mono tabular text-muted-foreground">{{ idx + 1 }}</td>
                  <td class="px-3 py-2.5">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <RouterLink
                        :to="nodeLink(node.node_id)"
                        class="inline-flex min-w-0 font-medium text-foreground underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
                        :title="node.name || node.node_id"
                        data-testid="placement-node-link"
                      >
                        <span class="truncate">{{ nameParts(node.name || node.node_id)[0] }}</span><span class="shrink-0">{{ nameParts(node.name || node.node_id)[1] }}</span>
                      </RouterLink>
                      <span
                        v-if="rowShowsInstantBadge(node)"
                        class="whitespace-nowrap rounded-sm border border-border bg-muted px-1.5 py-px font-mono text-[10px] text-muted-foreground"
                        :title="t('fleet.nodes.placement.basis.instant')"
                        data-testid="placement-instant-badge"
                      >
                        {{ t("fleet.nodes.placement.basis.badgeInstant") }}
                      </span>
                    </div>
                    <p v-if="nodeSubline(node)" class="mt-0.5 font-mono text-[11px] text-muted-foreground">{{ nodeSubline(node) }}</p>
                  </td>

                  <!-- Sustained free RAM + discrete headroom bar -->
                  <td class="whitespace-nowrap px-3 py-2.5 text-right">
                    <div class="font-mono text-sm font-semibold tabular text-foreground">
                      {{ formatBytes(node.free_mem_bytes) }}
                    </div>
                    <div class="mt-0.5 flex items-center justify-end gap-1.5 font-mono text-[11px] tabular text-muted-foreground">
                      <span v-if="node.mem_total_bytes > 0">{{ t("fleet.nodes.placement.cell.ofTotal", { total: formatBytes(node.mem_total_bytes) }) }}</span>
                      <span
                        v-if="freeRatioPercent(node.free_mem_bytes, node.mem_total_bytes) !== undefined"
                        class="inline-block h-1.5 w-10 shrink-0 overflow-hidden rounded-sm bg-muted"
                        aria-hidden="true"
                      >
                        <span
                          class="block h-full bg-primary/75"
                          :style="{ width: `${freeRatioPercent(node.free_mem_bytes, node.mem_total_bytes)}%` }"
                        />
                      </span>
                    </div>
                  </td>

                  <!-- Sustained free CPU -->
                  <td class="whitespace-nowrap px-3 py-2.5 text-right">
                    <div class="font-mono text-sm font-semibold tabular text-foreground">
                      {{ t("fleet.nodes.placement.cell.coresFree", { free: formatCores(node.free_cpu_cores) }) }}
                    </div>
                    <div v-if="node.cpu_cores > 0" class="mt-0.5 font-mono text-[11px] tabular text-muted-foreground">
                      {{ t("fleet.nodes.placement.cell.ofTotal", { total: `${formatCores(node.cpu_cores)} vCPU` }) }}
                    </div>
                  </td>

                  <!-- Free disk -->
                  <td class="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular">
                    <div class="text-foreground">{{ formatBytes(node.free_disk_bytes) }}</div>
                    <div v-if="node.disk_total_bytes && node.disk_total_bytes > 0" class="mt-0.5 text-[11px] text-muted-foreground">
                      {{ t("fleet.nodes.placement.cell.ofTotal", { total: formatBytes(node.disk_total_bytes) }) }}
                    </div>
                  </td>

                  <!-- Monthly traffic remaining -->
                  <td class="whitespace-nowrap px-3 py-2.5 text-right">
                    <template v-for="tr in [describePlacementTraffic(node.traffic)]" :key="node.node_id">
                      <template v-if="tr.kind === 'ok'">
                        <div class="font-mono tabular text-foreground">{{ tr.leftText }}</div>
                        <div class="mt-0.5 font-mono text-[11px] tabular text-muted-foreground">
                          <span v-if="tr.limitText">{{ t("fleet.nodes.placement.cell.trafficOf", { limit: tr.limitText }) }}</span>
                          <span v-if="tr.resetDay"> · {{ t("fleet.nodes.placement.cell.resetDay", { day: tr.resetDay }) }}</span>
                        </div>
                      </template>
                      <span v-else-if="tr.kind === 'not_entered'" class="text-muted-foreground">
                        {{ t("fleet.nodes.placement.cell.notEntered") }}
                      </span>
                      <span v-else-if="tr.kind === 'refused'" class="text-muted-foreground">
                        {{ tr.scope ? t("fleet.nodes.placement.cell.refused", { scope: tr.scope }) : t("fleet.nodes.placement.cell.refusedBare") }}
                      </span>
                      <span v-else class="font-mono text-muted-foreground">{{ tr.reason || NO_VALUE }}</span>
                    </template>
                  </td>

                  <!-- Reachability badges -->
                  <td class="px-3 py-2.5">
                    <div class="flex flex-wrap gap-1">
                      <span
                        v-for="badge in activeReachabilityTokens(node.reachability)"
                        :key="badge"
                        class="whitespace-nowrap rounded-sm border border-border bg-muted/40 px-1.5 py-px text-[11px] text-foreground"
                      >
                        {{ reachabilityLabel(badge) }}
                      </span>
                      <span
                        v-if="activeReachabilityTokens(node.reachability).length === 0"
                        class="whitespace-nowrap text-[11px] text-muted-foreground"
                      >
                        {{ fallbackReachabilityMode(node.reachability?.mode) }}
                      </span>
                    </div>
                  </td>

                  <!-- Cost & next renewal -->
                  <td class="whitespace-nowrap px-3 py-2.5 text-right">
                    <template v-for="co in [describePlacementCost(node.cost)]" :key="node.node_id">
                      <template v-if="co.kind === 'ok'">
                        <div class="font-mono tabular text-foreground">{{ co.monthlyText }}</div>
                        <div v-if="formatCalendarDay(co.nextRenewal, locale)" class="mt-0.5 text-[11px] text-muted-foreground">
                          {{ t("fleet.nodes.placement.cell.renews", { date: formatCalendarDay(co.nextRenewal, locale) }) }}
                        </div>
                      </template>
                      <span v-else-if="co.kind === 'free'" class="text-muted-foreground">{{ t("fleet.nodes.placement.cell.freeCost") }}</span>
                      <span v-else-if="co.kind === 'one_time'" class="text-muted-foreground">{{ t("fleet.nodes.placement.cell.oneTime") }}</span>
                      <span v-else-if="co.kind === 'not_entered'" class="text-muted-foreground">{{ t("fleet.nodes.placement.cell.notEntered") }}</span>
                      <span v-else-if="co.kind === 'refused'" class="text-muted-foreground">
                        {{ co.scope ? t("fleet.nodes.placement.cell.refused", { scope: co.scope }) : t("fleet.nodes.placement.cell.refusedBare") }}
                      </span>
                      <span v-else class="font-mono text-muted-foreground">{{ co.reason || NO_VALUE }}</span>
                    </template>
                  </td>

                  <td v-if="mayProposeTrial" class="whitespace-nowrap px-3 py-2.5 text-right">
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      class="h-7 px-2.5 text-xs"
                      data-testid="placement-propose-trial"
                      @click="(event: MouseEvent) => openProposeTrial(node, event)"
                    >
                      <FlaskConical class="size-3.5" aria-hidden="true" />
                      {{ t("fleet.nodes.placement.actions.proposeTrial") }}
                    </Button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- Tablet & phone stacked ranked list (<lg) -->
          <ol v-if="eligible.length > 0" class="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:hidden" data-testid="placement-eligible-cards">
            <li
              v-for="(node, idx) in eligible"
              :key="node.node_id"
              class="space-y-2 rounded-md border border-border bg-card p-3 text-xs"
            >
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5">
                    <span class="font-mono text-muted-foreground">#{{ idx + 1 }}</span>
                    <RouterLink
                      :to="nodeLink(node.node_id)"
                      class="truncate font-medium text-foreground underline decoration-border underline-offset-4"
                    >
                      {{ node.name || node.node_id }}
                    </RouterLink>
                    <span
                      v-if="rowShowsInstantBadge(node)"
                      class="shrink-0 rounded-sm border border-border bg-muted px-1 py-px font-mono text-[10px] text-muted-foreground"
                    >
                      {{ t("fleet.nodes.placement.basis.badgeInstant") }}
                    </span>
                  </div>
                  <p v-if="nodeSubline(node)" class="mt-0.5 font-mono text-[11px] text-muted-foreground">{{ nodeSubline(node) }}</p>
                </div>
                <template v-for="co in [describePlacementCost(node.cost)]" :key="node.node_id">
                  <div v-if="co.kind === 'ok'" class="shrink-0 text-right font-mono tabular">
                    <div class="text-foreground">{{ co.monthlyText }}</div>
                    <div v-if="formatCalendarDay(co.nextRenewal, locale)" class="text-[10px] font-sans text-muted-foreground">
                      {{ formatCalendarDay(co.nextRenewal, locale) }}
                    </div>
                  </div>
                  <span v-else-if="co.kind === 'free'" class="shrink-0 text-muted-foreground">{{ t("fleet.nodes.placement.cell.freeCost") }}</span>
                  <span v-else-if="co.kind === 'one_time'" class="shrink-0 text-muted-foreground">{{ t("fleet.nodes.placement.cell.oneTime") }}</span>
                  <span v-else-if="co.kind === 'not_entered'" class="shrink-0 text-muted-foreground">{{ t("fleet.nodes.placement.cell.notEntered") }}</span>
                  <span v-else-if="co.kind === 'refused'" class="shrink-0 text-muted-foreground">{{ t("fleet.nodes.placement.cell.refusedBare") }}</span>
                  <span v-else class="shrink-0 font-mono text-muted-foreground">{{ co.reason || NO_VALUE }}</span>
                </template>
              </div>

              <div class="grid grid-cols-3 gap-2 rounded-sm bg-muted/30 px-2.5 py-1.5 font-mono tabular">
                <div>
                  <div class="font-sans text-[10px] text-muted-foreground">{{ t("fleet.nodes.metric.memory") }}</div>
                  <div class="font-semibold text-foreground">{{ formatBytes(node.free_mem_bytes) }}</div>
                </div>
                <div>
                  <div class="font-sans text-[10px] text-muted-foreground">{{ t("fleet.nodes.metric.cpu") }}</div>
                  <div class="font-semibold text-foreground">{{ formatCores(node.free_cpu_cores) }}c</div>
                </div>
                <div>
                  <div class="font-sans text-[10px] text-muted-foreground">{{ t("fleet.nodes.metric.disk") }}</div>
                  <div class="text-foreground">{{ formatBytes(node.free_disk_bytes) }}</div>
                </div>
              </div>

              <div class="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-muted-foreground">
                <div class="flex flex-wrap gap-1">
                  <span
                    v-for="badge in activeReachabilityTokens(node.reachability)"
                    :key="badge"
                    class="rounded-sm border border-border px-1.5 py-px text-foreground"
                  >
                    {{ reachabilityLabel(badge) }}
                  </span>
                </div>
                <template v-for="tr in [describePlacementTraffic(node.traffic)]" :key="node.node_id">
                  <span v-if="tr.kind === 'ok'" class="font-mono tabular text-foreground">{{ tr.leftText }}</span>
                  <span v-else-if="tr.kind === 'not_entered'">{{ t("fleet.nodes.placement.cell.notEntered") }}</span>
                  <span v-else-if="tr.kind === 'refused'">{{ t("fleet.nodes.placement.cell.refusedBare") }}</span>
                  <span v-else class="font-mono">{{ tr.reason || NO_VALUE }}</span>
                </template>
              </div>

              <div v-if="mayProposeTrial" class="flex justify-end pt-1">
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  class="h-7 px-2.5 text-xs"
                  data-testid="placement-card-propose-trial"
                  @click="(event: MouseEvent) => openProposeTrial(node, event)"
                >
                  <FlaskConical class="size-3.5" aria-hidden="true" />
                  {{ t("fleet.nodes.placement.actions.proposeTrial") }}
                </Button>
              </div>
            </li>
          </ol>
        </section>

        <!-- Excluded machines collapsible section -->
        <section
          v-if="excluded.length > 0"
          class="rounded-md border border-border bg-card"
          data-testid="placement-excluded-section"
        >
          <button
            type="button"
            class="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs font-medium text-muted-foreground outline-none transition-colors hover:bg-muted/30 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11"
            :aria-expanded="excludedOpen"
            data-testid="placement-excluded-toggle"
            @click="excludedOpen = !excludedOpen"
          >
            <span class="flex items-center gap-1.5">
              <ChevronRight :class="cn('size-4 shrink-0 transition-transform', excludedOpen && 'rotate-90')" aria-hidden="true" />
              <span>{{ t("fleet.nodes.placement.excludedHeading", { n: excluded.length }) }}</span>
            </span>
          </button>

          <div v-if="excludedOpen" class="border-t border-border divide-y divide-border" data-testid="placement-excluded-list">
            <div
              v-for="node in excluded"
              :key="node.node_id"
              class="flex flex-col gap-1.5 px-3 py-2.5 text-xs sm:flex-row sm:items-baseline sm:justify-between sm:gap-4"
              :data-node-id="node.node_id"
              data-testid="placement-excluded-row"
            >
              <div class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <RouterLink
                  :to="nodeLink(node.node_id)"
                  class="font-medium text-foreground underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {{ node.name || node.node_id }}
                </RouterLink>
                <span v-if="nodeSubline(node)" class="font-mono text-[11px] text-muted-foreground">{{ nodeSubline(node) }}</span>
                <span v-if="node.mem_total_bytes > 0" class="font-mono text-[11px] tabular text-muted-foreground">
                  {{ formatBytes(node.free_mem_bytes) }} · {{ formatCores(node.free_cpu_cores) }}c
                </span>
              </div>

              <template v-for="reasons in [nodeExclusionReasons(node)]" :key="node.node_id">
                <div class="flex flex-wrap items-baseline gap-1.5 sm:justify-end">
                  <template v-for="primary in [reasonText(reasons.primary)]" :key="primary.code">
                    <span v-if="primary.known" class="text-muted-foreground">{{ primary.label }}</span>
                    <code class="rounded-sm bg-muted px-1.5 py-px font-mono text-[11px] text-foreground">{{ primary.code }}</code>
                  </template>
                  <template v-for="extraCode in reasons.extra" :key="extraCode">
                    <span
                      class="rounded-sm border border-border px-1.5 py-px font-mono text-[11px] text-muted-foreground"
                      :title="reasonText(extraCode).label"
                    >
                      +{{ extraCode }}
                    </span>
                  </template>
                </div>
              </template>
            </div>
          </div>
        </section>
      </template>
    </template>

    <ServiceTrialDialog
      v-model:open="trialDialogOpen"
      :node-id="trialTarget?.node_id ?? ''"
      :node-name="trialTarget?.name"
      initial-mode="unit"
      :initial-memory-max-mb="prefillMemoryMb"
      :initial-cpu-quota-pct="prefillCpuQuotaPct"
      :return-focus="returnTrialFocus"
    />
  </div>
</template>
