<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { Activity, Cloud, Cpu, HardDrive, Network, Shield } from "lucide-vue-next";

import {
  api,
  unwrap,
  type GroupPolicyView,
  type GroupView,
  type MonitorView,
  type Node,
  type WorkloadUnit,
} from "@/lib/api";
import { useAsyncData } from "@/composables/useAsyncData";
import { useAuthStore } from "@/stores/auth";
import { formatBytes, formatBytesPerSec } from "@/lib/format";
import { groupColor } from "@/lib/groupColors";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

const props = defineProps<{
  groups: readonly GroupView[];
  nodes: readonly Node[];
}>();

const emit = defineEmits<{ select: [groupId: string] }>();
const { t } = useI18n();
const auth = useAuthStore();

const canMonitors = computed(() => auth.can("monitor:read"));
const canPolicy = computed(() => auth.can("policy:read"));
const canCloud = computed(() => auth.can("workload:read") || auth.can("node:read"));

const monitorsQuery = useAsyncData<MonitorView[]>(
  (signal) => api.monitors.list({ signal }).then((r) => unwrap(r, "monitors")),
  { immediate: canMonitors.value, pollInterval: 30_000 },
);
const policiesQuery = useAsyncData<GroupPolicyView[]>(
  (signal) => api.groupPolicy.list({ signal }).then((r) => r.policies ?? []),
  { immediate: canPolicy.value, pollInterval: 30_000 },
);
const workloadsQuery = useAsyncData<WorkloadUnit[]>(
  (signal) => api.cloud.workloads.list({ signal }).then((r) => unwrap(r, "workloads")),
  { immediate: canCloud.value, pollInterval: 30_000 },
);

const nodeById = computed(() => {
  const m = new Map<string, Node>();
  for (const n of props.nodes) m.set(n.id, n);
  return m;
});

const groupProfiles = computed(() =>
  props.groups.map((g) => {
    let cores = 0;
    let memTotal = 0;
    let diskTotal = 0;
    let netRate = 0;
    for (const id of g.resolved_members) {
      const n = nodeById.value.get(id);
      if (!n) continue;
      cores += n.host_facts?.cpu_cores ?? 0;
      memTotal += n.metrics?.memory_total ?? n.host_facts?.memory_total ?? 0;
      diskTotal += n.metrics?.disk_total ?? 0;
      netRate += (n.metrics?.net_rx_speed ?? 0) + (n.metrics?.net_tx_speed ?? 0);
    }

    const monitors = (monitorsQuery.data.value ?? []).filter(
      (m) =>
        (m as unknown as { source_groups?: string[]; target_groups?: string[] }).source_groups?.includes(g.id) ||
        (m as unknown as { source_groups?: string[]; target_groups?: string[] }).target_groups?.includes(g.id),
    ).length;

    const policies = (policiesQuery.data.value ?? []).filter(
      (p) =>
        (p as unknown as { scope_group_id?: string }).scope_group_id === g.id ||
        p.target_node_ids?.some((nid) => g.resolved_members.includes(nid)),
    ).length;

    const workloads = (workloadsQuery.data.value ?? []).filter(
      (w) => w.placement?.group_id === g.id || (w.placement?.node_id && g.resolved_members.includes(w.placement.node_id)),
    ).length;

    const pct = g.rollup.total > 0 ? Math.round((g.rollup.online / g.rollup.total) * 100) : 100;
    return {
      group: g,
      cores,
      memTotal,
      diskTotal,
      netRate,
      monitors,
      policies,
      workloads,
      pct,
    };
  }),
);
</script>

<template>
  <section v-if="groupProfiles.length > 0" class="space-y-3" :aria-label="$t('fleet.groups.architecture.title')">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h2 class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {{ $t("fleet.groups.architecture.title") }}
      </h2>
      <span class="text-xs text-muted-foreground">{{ $t("fleet.groups.architecture.subtitle") }}</span>
    </div>

    <div class="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      <button
        v-for="item in groupProfiles"
        :key="item.group.id"
        type="button"
        class="group flex flex-col justify-between rounded-lg border border-border bg-card p-3.5 text-left transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        @click="emit('select', item.group.id)"
      >
        <div class="space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <span class="flex min-w-0 items-center gap-2 font-medium text-foreground">
              <span :class="cn('size-2.5 shrink-0 rounded-[3px]', groupColor(item.group.color).dot)" aria-hidden="true" />
              <span class="truncate">{{ item.group.name }}</span>
            </span>
            <span class="shrink-0 font-mono text-xs tabular text-muted-foreground">
              {{ item.group.rollup.online }}/{{ item.group.rollup.total }} ({{ item.pct }}%)
            </span>
          </div>

          <!-- Availability Progress Bar -->
          <div class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              :class="cn('h-full rounded-full transition-all', item.pct === 100 ? 'bg-success' : item.pct >= 70 ? 'bg-warning' : 'bg-destructive')"
              :style="{ width: `${item.pct}%` }"
            />
          </div>

          <!-- Aggregate Compute & Bandwidth -->
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground tabular">
            <span class="inline-flex items-center gap-1">
              <Cpu class="size-3" aria-hidden="true" />
              {{ item.cores }} vCPU
            </span>
            <span v-if="item.memTotal > 0">RAM {{ formatBytes(item.memTotal) }}</span>
            <span v-if="item.diskTotal > 0" class="inline-flex items-center gap-1">
              <HardDrive class="size-3" aria-hidden="true" />
              {{ formatBytes(item.diskTotal) }}
            </span>
            <span v-if="item.netRate > 0" class="ms-auto text-primary">
              {{ formatBytesPerSec(item.netRate) }}
            </span>
          </div>
        </div>

        <!-- Bound Policy, Monitor, and Cloud Workload Contracts -->
        <div class="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2.5 text-[11px]">
          <Badge variant="outline" class="gap-1 font-normal">
            <Shield class="size-3 text-primary" aria-hidden="true" />
            {{ $t("fleet.groups.architecture.policies", { n: item.policies }) }}
          </Badge>
          <Badge variant="outline" class="gap-1 font-normal">
            <Activity class="size-3 text-success" aria-hidden="true" />
            {{ $t("fleet.groups.architecture.monitors", { n: item.monitors }) }}
          </Badge>
          <Badge variant="outline" class="gap-1 font-normal">
            <Cloud class="size-3 text-muted-foreground" aria-hidden="true" />
            {{ $t("fleet.groups.architecture.workloads", { n: item.workloads }) }}
          </Badge>
          <Badge v-if="item.group.selector" variant="secondary" class="ms-auto gap-1 text-[10px]">
            <Network class="size-2.5" aria-hidden="true" />
            {{ $t("fleet.groups.architecture.dynamicSelector") }}
          </Badge>
        </div>
      </button>
    </div>
  </section>
</template>
