<script setup lang="ts">
/**
 * Home's card for a server that keeps no signatures yet: the counts of its
 * workload, database and route records, as they always stood here.
 *
 * yagni: delete with signingOf once no server from before signing is served by
 * this console.
 */
import { RouterLink } from "vue-router";
import { Cloud, Cpu, Database, Globe } from "lucide-vue-next";

import { api, type CloudOverviewResponse } from "@/lib/api";
import { useAsyncData } from "@/composables/useAsyncData";

defineProps<{
  /** Projected spend a month, already formatted. */
  spend?: string;
}>();

const overview = useAsyncData<CloudOverviewResponse>((signal) => api.cloud.overview({ signal }), { pollInterval: 30_000 });
</script>

<template>
  <RouterLink
    to="/platform/cloud"
    class="surface-interactive flex flex-col justify-between gap-3 rounded-lg border border-border bg-card p-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
  >
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div class="min-w-0 space-y-0.5">
        <p class="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-primary">
          <Cloud class="size-3.5 shrink-0" aria-hidden="true" />
          {{ $t("overview.perspectives.servicesTag") }}
        </p>
        <h2 class="text-base font-semibold text-foreground">{{ $t("overview.perspectives.recordsTitle") }}</h2>
      </div>
      <span v-if="spend" class="shrink-0 whitespace-nowrap rounded border border-border bg-muted/40 px-2 py-0.5 font-mono text-xs tabular text-foreground">
        {{ $t("fleet.inventory.spend.perMonth", { amount: spend }) }}
      </span>
    </div>
    <div class="grid grid-cols-3 gap-3 border-t border-border/70 pt-3 font-mono text-xs tabular">
      <div>
        <p class="flex items-center gap-1 font-sans text-[11px] text-muted-foreground">
          <Cpu class="size-3" aria-hidden="true" />
          {{ $t("platform.cloud.tabs.workloads") }}
        </p>
        <p class="mt-0.5 text-sm font-semibold text-foreground">{{ overview.data.value?.services.workloads ?? 0 }}</p>
      </div>
      <div>
        <p class="flex items-center gap-1 font-sans text-[11px] text-muted-foreground">
          <Database class="size-3" aria-hidden="true" />
          {{ $t("platform.cloud.tabs.databases") }}
        </p>
        <p class="mt-0.5 text-sm font-semibold text-foreground">{{ overview.data.value?.services.databases ?? 0 }}</p>
      </div>
      <div>
        <p class="flex items-center gap-1 font-sans text-[11px] text-muted-foreground">
          <Globe class="size-3" aria-hidden="true" />
          {{ $t("platform.cloud.tabs.routes") }}
        </p>
        <p class="mt-0.5 text-sm font-semibold text-foreground">{{ overview.data.value?.services.published_routes ?? 0 }}</p>
      </div>
    </div>
  </RouterLink>
</template>
