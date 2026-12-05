<script setup lang="ts">
/**
 * NodeDeployedServicesCard: reverse affinity view on `/nodes/:id`.
 * Lists declarative Cloud Services (WorkloadUnits, ManagedDatabases, and
 * PublishedRoutes targeting those workloads or this node) scheduled onto or
 * affiliated with this compute substrate node, linking each straight back to
 * its L2 Cloud Services tab.
 */
import { computed } from "vue";
import { RouterLink } from "vue-router";
import { useI18n } from "vue-i18n";
import { Cloud, Cpu, Database, Globe } from "lucide-vue-next";

import {
  api,
  ApiError,
  unwrap,
  type ManagedDatabase,
  type Node,
  type PublishedRoute,
  type WorkloadUnit,
} from "@/lib/api";
import { useAsyncData } from "@/composables/useAsyncData";
import { useAuthStore } from "@/stores/auth";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const props = defineProps<{
  node: Node;
}>();

const { t } = useI18n();
const auth = useAuthStore();

const isConfined = computed(() => {
  const list = auth.principal?.server_allowlist ?? [];
  return list.length > 0 && !list.includes("*");
});
const canReadCloud = computed(
  () => !isConfined.value && (auth.can("workload:read") || auth.can("workload:admin") || auth.can("node:read")),
);

function soften<T>(load: (signal: AbortSignal) => Promise<T>) {
  return async (signal: AbortSignal): Promise<T | undefined> => {
    try {
      return await load(signal);
    } catch (err) {
      if (err instanceof ApiError && err.isForbidden) return undefined;
      return undefined;
    }
  };
}

const workloads = useAsyncData<WorkloadUnit[] | undefined>(
  soften((signal) => api.cloud.workloads.list({ signal }).then((r) => unwrap(r, "workloads"))),
  { immediate: canReadCloud.value, pollInterval: canReadCloud.value ? 30_000 : 0 },
);
const databases = useAsyncData<ManagedDatabase[] | undefined>(
  soften((signal) => api.cloud.databases.list({ signal }).then((r) => unwrap(r, "databases"))),
  { immediate: canReadCloud.value, pollInterval: canReadCloud.value ? 30_000 : 0 },
);
const routes = useAsyncData<PublishedRoute[] | undefined>(
  soften((signal) => api.cloud.routes.list({ signal }).then((r) => unwrap(r, "routes"))),
  { immediate: canReadCloud.value, pollInterval: canReadCloud.value ? 30_000 : 0 },
);

const nodeWorkloads = computed(() =>
  (workloads.data.value ?? []).filter((w) => w.placement?.node_id === props.node.id),
);
const nodeDatabases = computed(() =>
  (databases.data.value ?? []).filter((db) => db.node_id === props.node.id),
);
const nodeRoutes = computed(() => {
  const workloadIds = new Set(nodeWorkloads.value.map((w) => w.id));
  const workloadSlugs = new Set(nodeWorkloads.value.map((w) => w.slug).filter(Boolean));
  return (routes.data.value ?? []).filter(
    (rt) =>
      rt.placement?.node_id === props.node.id ||
      workloadIds.has(rt.origin_ref) ||
      workloadSlugs.has(rt.origin_ref),
  );
});

const totalCount = computed(
  () => nodeWorkloads.value.length + nodeDatabases.value.length + nodeRoutes.value.length,
);
</script>

<template>
  <Card v-if="canReadCloud" id="node-services" class="scroll-mt-20" data-testid="node-deployed-services">
    <CardHeader>
      <CardTitle class="flex items-center gap-2">
        <Cloud class="size-4 text-muted-foreground" aria-hidden="true" />
        {{ t("fleet.nodes.detail.services.title") }}
        <Badge variant="secondary" class="font-mono tabular">{{ totalCount }}</Badge>
      </CardTitle>
      <CardDescription>{{ t("fleet.nodes.detail.services.description") }}</CardDescription>
    </CardHeader>

    <CardContent class="space-y-4 text-sm">
      <div v-if="totalCount === 0" class="flex flex-wrap items-center justify-between gap-3 rounded-md border border-dashed border-border px-3.5 py-3 text-xs text-muted-foreground">
        <span>{{ t("fleet.nodes.detail.services.empty") }}</span>
        <RouterLink
          to="/platform/cloud"
          class="font-medium text-primary underline-offset-4 hover:underline"
        >
          {{ t("fleet.nodes.detail.services.openCloud") }}
        </RouterLink>
      </div>

      <template v-else>
        <div v-if="nodeWorkloads.length" class="space-y-2">
          <h4 class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Cpu class="size-3.5" aria-hidden="true" />
            {{ t("platform.cloud.tabs.workloads") }}
          </h4>
          <ul class="divide-y divide-border rounded-md border border-border">
            <li v-for="w in nodeWorkloads" :key="w.id" class="flex items-center justify-between gap-3 px-3 py-2 text-xs">
              <div class="min-w-0">
                <RouterLink
                  :to="{ path: '/platform/cloud', query: { view: 'workloads' } }"
                  class="font-medium text-foreground hover:underline"
                >
                  {{ w.name }}
                </RouterLink>
                <p class="truncate font-mono text-[11px] text-muted-foreground">{{ w.image || w.artifact_url }}</p>
              </div>
              <Badge variant="outline" class="font-mono">{{ w.listen_port ? `wg0:${w.listen_port}` : w.kind }}</Badge>
            </li>
          </ul>
        </div>

        <div v-if="nodeDatabases.length" class="space-y-2">
          <h4 class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Database class="size-3.5" aria-hidden="true" />
            {{ t("platform.cloud.tabs.databases") }}
          </h4>
          <ul class="divide-y divide-border rounded-md border border-border">
            <li v-for="db in nodeDatabases" :key="db.id" class="flex items-center justify-between gap-3 px-3 py-2 text-xs">
              <div class="min-w-0">
                <RouterLink
                  :to="{ path: '/platform/cloud', query: { view: 'databases' } }"
                  class="font-medium text-foreground hover:underline"
                >
                  {{ db.name }}
                </RouterLink>
                <p class="truncate font-mono text-[11px] text-muted-foreground">r2://{{ db.backup_bucket }}/{{ db.backup_prefix }}</p>
              </div>
              <Badge variant="outline" class="font-mono">{{ db.engine }}</Badge>
            </li>
          </ul>
        </div>

        <div v-if="nodeRoutes.length" class="space-y-2">
          <h4 class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Globe class="size-3.5" aria-hidden="true" />
            {{ t("platform.cloud.tabs.routes") }}
          </h4>
          <ul class="divide-y divide-border rounded-md border border-border">
            <li v-for="rt in nodeRoutes" :key="rt.id" class="flex items-center justify-between gap-3 px-3 py-2 text-xs">
              <RouterLink
                :to="{ path: '/platform/cloud', query: { view: 'routes' } }"
                class="min-w-0 truncate font-mono font-medium text-primary hover:underline"
              >
                https://{{ rt.hostname }}{{ rt.path_prefix || "/" }}
              </RouterLink>
              <Badge variant="outline" class="font-mono">{{ rt.ingress_mode }}</Badge>
            </li>
          </ul>
        </div>
      </template>
    </CardContent>
  </Card>
</template>
