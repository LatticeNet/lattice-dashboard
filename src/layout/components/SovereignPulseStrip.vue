<script setup lang="ts">
/**
 * SovereignPulseStrip: compact telemetry pills embedded in the global header on
 * wide displays (xl+). Gives the operator continuous situational awareness —
 * substrate capacity, live aggregate throughput, monthly spend, and pending
 * approvals — without leaving the current page. Each pill drills directly to
 * the owning surface.
 */
import { computed } from "vue";
import { RouterLink } from "vue-router";
import { useI18n } from "vue-i18n";
import { ArrowDownUp, Coins, Cpu, ShieldCheck } from "lucide-vue-next";

import { api, unwrap, type ApprovalCounts, type Node, type SpendSummaryResponse } from "@/lib/api";
import { useAsyncData } from "@/composables/useAsyncData";
import { useAuthStore } from "@/stores/auth";
import { formatBytes, formatBytesPerSec } from "@/lib/format";
import { cn } from "@/lib/utils";
import { formatSpendEntries, summarizeSubstrateCapacity } from "@/layout/pulseModel";

const auth = useAuthStore();
const { t } = useI18n();

const isConfined = computed(() => {
  const list = auth.principal?.server_allowlist ?? [];
  return list.length > 0 && !list.includes("*");
});
const canNodes = computed(() => auth.can("node:read"));
const canSpend = computed(() => auth.can("inventory:read") && !isConfined.value);
const canApprovals = computed(() =>
  auth.canAny(["approval:read", "network:plan", "netpolicy:admin", "node:admin", "dns:admin", "proxy:read", "tunnel:admin"]),
);

const soft = <T>(load: (signal: AbortSignal) => Promise<T>) => async (signal: AbortSignal): Promise<T | undefined> => {
  try {
    return await load(signal);
  } catch {
    return undefined;
  }
};

const nodesQuery = useAsyncData<Node[] | undefined>(
  soft((signal) => (canNodes.value ? api.nodes.list({ signal }).then((r) => unwrap(r, "nodes")) : Promise.resolve(undefined))),
  { immediate: canNodes.value, pollInterval: canNodes.value ? 15_000 : 0 },
);

const spendQuery = useAsyncData<SpendSummaryResponse | undefined>(
  soft((signal) => (canSpend.value ? api.sovereign.spendSummary({ signal }) : Promise.resolve(undefined))),
  { immediate: canSpend.value, pollInterval: canSpend.value ? 60_000 : 0 },
);

const approvalsQuery = useAsyncData<ApprovalCounts | undefined>(
  soft((signal) => (canApprovals.value ? api.approvals.counts(undefined, { signal }) : Promise.resolve(undefined))),
  { immediate: canApprovals.value, pollInterval: canApprovals.value ? 15_000 : 0 },
);

const capacity = computed(() => (nodesQuery.data.value ? summarizeSubstrateCapacity(nodesQuery.data.value) : undefined));
const spendList = computed(() => formatSpendEntries(spendQuery.data.value?.monthly_cents_by_currency));
const pendingApprovals = computed(() => approvalsQuery.data.value?.pending);

const pillBase =
  "inline-flex h-7 items-center gap-1.5 rounded border border-border/80 bg-card/70 px-2 font-mono text-[11px] leading-none tabular text-muted-foreground outline-none transition-colors hover:border-border hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";
</script>

<template>
  <div
    v-if="capacity || spendList.length || pendingApprovals !== undefined"
    class="hidden items-center gap-1.5 xl:flex"
    role="region"
    :aria-label="t('shell.pulse.label')"
    data-testid="sovereign-pulse-strip"
  >
    <RouterLink
      v-if="capacity"
      to="/nodes"
      :class="pillBase"
      :title="t('shell.pulse.substrateHint', { online: capacity.onlineNodes + capacity.degradedNodes, total: capacity.totalNodes, cores: capacity.totalCpuCores, mem: formatBytes(capacity.totalMemBytes) })"
    >
      <span
        :class="cn('size-1.5 shrink-0 rounded-full', capacity.offlineNodes > 0 ? 'bg-warning' : 'bg-success')"
        aria-hidden="true"
      />
      <span class="font-medium text-foreground">{{ capacity.onlineNodes + capacity.degradedNodes }}/{{ capacity.totalNodes }}</span>
      <span class="hidden 2xl:inline">· {{ capacity.totalCpuCores }}c · {{ formatBytes(capacity.totalMemBytes, 0) }}</span>
    </RouterLink>

    <RouterLink
      v-if="capacity"
      to="/monitoring"
      :class="cn(pillBase, 'hidden 2xl:inline-flex')"
      :title="t('shell.pulse.bandwidthHint', { tx: formatBytesPerSec(capacity.txBytesPerSec), rx: formatBytesPerSec(capacity.rxBytesPerSec) })"
    >
      <ArrowDownUp class="size-3 shrink-0 text-primary/80" aria-hidden="true" />
      <span class="text-foreground">↑{{ formatBytesPerSec(capacity.txBytesPerSec) }}</span>
      <span>↓{{ formatBytesPerSec(capacity.rxBytesPerSec) }}</span>
    </RouterLink>

    <RouterLink
      v-if="spendList.length"
      to="/inventory"
      :class="pillBase"
      :title="`${t('shell.pulse.spendLabel')}: ${spendList.join(' + ')}`"
    >
      <Coins class="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span class="text-foreground">{{ spendList[0] }}</span>
      <span v-if="spendList.length > 1" class="hidden 2xl:inline">· {{ spendList.slice(1).join(" · ") }}</span>
    </RouterLink>

    <RouterLink
      v-if="pendingApprovals !== undefined && pendingApprovals > 0"
      to="/approvals"
      :class="cn(pillBase, 'border-warning/40 bg-warning/10 text-warning-text hover:bg-warning/15 hover:text-warning-text')"
      :title="t('shell.pulse.approvalsWaiting', { n: pendingApprovals })"
    >
      <ShieldCheck class="size-3 shrink-0" aria-hidden="true" />
      <span class="font-semibold">{{ pendingApprovals }}</span>
      <span>{{ t("shell.pulse.pendingShort") }}</span>
    </RouterLink>
  </div>
</template>
