<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink } from "vue-router";
import { Bell, Blocks, Cpu, Layers, Server, Webhook } from "lucide-vue-next";

import { api, unwrap, type Node } from "@/lib/api";
import { useAsyncData } from "@/composables/useAsyncData";
import { useAuthStore } from "@/stores/auth";
import { shortId } from "@/lib/format";
import { Badge } from "@/components/ui/badge";

const { t } = useI18n();
const auth = useAuthStore();

const canReadNodes = computed(() => auth.can("node:read"));
const canNotify = computed(() => auth.can("notify:admin"));

const consoleRel = useAsyncData(
  (signal) => api.sovereign.consoleRelease({ signal }),
  { immediate: canReadNodes.value, pollInterval: canReadNodes.value ? 60_000 : 0 },
);
const nodesQuery = useAsyncData<Node[]>(
  (signal) => api.nodes.list({ signal }).then((r) => unwrap(r, "nodes")),
  { immediate: canReadNodes.value, pollInterval: canReadNodes.value ? 30_000 : 0 },
);
const channelsQuery = useAsyncData(
  (signal) => (canNotify.value ? api.notify.channels({ signal }) : Promise.resolve([])),
  { immediate: canNotify.value, pollInterval: canNotify.value ? 60_000 : 0 },
);

const fleetAgentStats = computed(() => {
  const list = nodesQuery.data.value ?? [];
  const counts = new Map<string, number>();
  for (const n of list) {
    const v = n.agent_version || "unknown";
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const top = sorted[0];
  return {
    total: list.length,
    topVersion: top?.[0] ?? "-",
    topCount: top?.[1] ?? 0,
    pct: list.length > 0 && top ? Math.round((top[1] / list.length) * 100) : 0,
  };
});
</script>

<template>
  <section class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" :aria-label="$t('platform.bootstrap.title')">
    <!-- 1. Control Plane Kernel & Hot-Swap Console -->
    <RouterLink
      to="/platform/system"
      class="flex flex-col justify-between rounded-lg border border-border bg-card p-3.5 transition-colors hover:border-primary/50"
    >
      <div class="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span class="inline-flex items-center gap-1.5 font-medium text-foreground">
          <Server class="size-3.5 text-primary" aria-hidden="true" />
          {{ $t("platform.bootstrap.kernel") }}
        </span>
        <Badge v-if="consoleRel.data.value?.live_release?.release_id" variant="success" class="font-mono text-[10px]">
          hot-swap {{ shortId(consoleRel.data.value.live_release.release_id, 8) }}
        </Badge>
      </div>
      <div class="mt-2 font-mono text-sm font-semibold text-foreground">
        {{ consoleRel.data.value?.server_version || "v0.3.x" }}
      </div>
      <div class="mt-1 font-mono text-[11px] text-muted-foreground">
        commit {{ shortId(consoleRel.data.value?.server_commit, 8) }}
      </div>
    </RouterLink>

    <!-- 2. Fleet Node-Agent Rollout -->
    <RouterLink
      to="/platform/agent-updates"
      class="flex flex-col justify-between rounded-lg border border-border bg-card p-3.5 transition-colors hover:border-primary/50"
    >
      <div class="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span class="inline-flex items-center gap-1.5 font-medium text-foreground">
          <Cpu class="size-3.5 text-emerald-400" aria-hidden="true" />
          {{ $t("platform.bootstrap.agentFleet") }}
        </span>
        <span class="font-mono tabular">{{ fleetAgentStats.topCount }}/{{ fleetAgentStats.total }}</span>
      </div>
      <div class="mt-2 font-mono text-sm font-semibold text-foreground">
        {{ fleetAgentStats.topVersion }}
      </div>
      <div class="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div class="h-full rounded-full bg-emerald-500" :style="{ width: `${fleetAgentStats.pct}%` }" />
      </div>
    </RouterLink>

    <!-- 3. Signed Microkernel Plugins -->
    <RouterLink
      to="/platform/plugins"
      class="flex flex-col justify-between rounded-lg border border-border bg-card p-3.5 transition-colors hover:border-primary/50"
    >
      <div class="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span class="inline-flex items-center gap-1.5 font-medium text-foreground">
          <Blocks class="size-3.5 text-sky-400" aria-hidden="true" />
          {{ $t("platform.bootstrap.plugins") }}
        </span>
        <Layers class="size-3.5 text-muted-foreground" aria-hidden="true" />
      </div>
      <div class="mt-2 text-sm font-semibold text-foreground">
        {{ $t("platform.bootstrap.pluginsDesc") }}
      </div>
      <div class="mt-1 text-[11px] text-muted-foreground">
        ui-domain + isolated system runtimes
      </div>
    </RouterLink>

    <!-- 4. Out-of-Band Notifications & Inbound Webhooks -->
    <RouterLink
      to="/platform/notifications"
      class="flex flex-col justify-between rounded-lg border border-border bg-card p-3.5 transition-colors hover:border-primary/50"
    >
      <div class="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span class="inline-flex items-center gap-1.5 font-medium text-foreground">
          <Bell class="size-3.5 text-amber-400" aria-hidden="true" />
          {{ $t("platform.bootstrap.alerting") }}
        </span>
        <Webhook class="size-3.5 text-muted-foreground" aria-hidden="true" />
      </div>
      <div class="mt-2 font-mono text-sm font-semibold text-foreground">
        {{ canNotify ? `${(channelsQuery.data.value ?? []).length} channel(s)` : $t("platform.bootstrap.witnessActive") }}
      </div>
      <div class="mt-1 text-[11px] text-muted-foreground">
        {{ $t("platform.bootstrap.alertingSub") }}
      </div>
    </RouterLink>
  </section>
</template>
