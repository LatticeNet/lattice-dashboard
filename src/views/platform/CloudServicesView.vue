<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink } from "vue-router";
import { CheckCircle2, Cloud, Code2, Cpu, Database, Download, Globe, Layers, Plus, Server, Trash2 } from "lucide-vue-next";

import {
  api,
  unwrap,
  type CloudOverviewResponse,
  type DiscoveredWorkloadCandidate,
  type ManagedDatabase,
  type Node,
  type PublishedRoute,
  type SpendSummaryResponse,
  type WorkloadUnit,
} from "@/lib/api";
import { useAsyncData } from "@/composables/useAsyncData";
import { useLayer } from "@/composables/useLayer";
import { useProof } from "@/composables/useProof";
import { useAuthStore } from "@/stores/auth";
import { formatBytes, formatMoney } from "@/lib/format";
import { toast } from "@/lib/toast";

import PageHeader from "@/components/common/PageHeader.vue";
import ProofLine from "@/components/common/ProofLine.vue";
import LayerTabs, { type LayerTab } from "@/components/common/LayerTabs.vue";
import MetricStrip, { type Metric } from "@/components/common/MetricStrip.vue";
import ConfirmDialog from "@/components/common/ConfirmDialog.vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const { t } = useI18n();
const auth = useAuthStore();

const isConfined = computed(() => {
  const list = auth.principal?.server_allowlist ?? [];
  return list.length > 0 && !list.includes("*");
});
const canReadNodes = computed(() => auth.can("node:read"));
const canReadOverview = computed(() => canReadNodes.value && !isConfined.value);
const canReadSpend = computed(() => auth.can("inventory:read") && !isConfined.value);
const canWrite = computed(() => auth.can("workload:admin") && !isConfined.value);

const CLOUD_LAYERS = ["workloads", "discover", "databases", "routes", "sdk"] as const;
type CloudLayer = (typeof CLOUD_LAYERS)[number];
const layer = useLayer<CloudLayer>(
  () => CLOUD_LAYERS,
  () => "workloads",
);

const overview = useAsyncData<CloudOverviewResponse>(
  (signal) => api.cloud.overview({ signal }),
  { immediate: canReadOverview.value, pollInterval: canReadOverview.value ? 15_000 : 0 },
);
const workloads = useAsyncData<WorkloadUnit[]>(
  (signal) => api.cloud.workloads.list({ signal }).then((r) => unwrap(r, "workloads")),
  { pollInterval: 15_000 },
);
const discovered = useAsyncData<DiscoveredWorkloadCandidate[]>(
  (signal) => api.cloud.discover({ signal }),
  { immediate: canReadOverview.value, pollInterval: canReadOverview.value ? 30_000 : 0 },
);
const databases = useAsyncData<ManagedDatabase[]>(
  (signal) => api.cloud.databases.list({ signal }).then((r) => unwrap(r, "databases")),
  { pollInterval: 15_000 },
);
const routes = useAsyncData<PublishedRoute[]>(
  (signal) => api.cloud.routes.list({ signal }).then((r) => unwrap(r, "routes")),
  { pollInterval: 15_000 },
);
const nodes = useAsyncData<Node[]>(
  (signal) => api.nodes.list({ signal }).then((r) => unwrap(r, "nodes")),
  { immediate: canReadNodes.value, pollInterval: canReadNodes.value ? 30_000 : 0 },
);
const spend = useAsyncData<SpendSummaryResponse>(
  (signal) => api.sovereign.spendSummary({ signal }),
  { immediate: canReadSpend.value, pollInterval: canReadSpend.value ? 60_000 : 0 },
);

const proof = useProof(() => [
  ...(canReadOverview.value ? [overview] : []),
  workloads,
  databases,
  routes,
]);

const unadoptedCount = computed(
  () => (discovered.data.value ?? []).filter((c) => !c.already_adopted).length,
);

const tabs = computed<LayerTab<CloudLayer>[]>(() => [
  { value: "workloads", label: t("platform.cloud.tabs.workloads"), count: workloads.data.value?.length ?? 0 },
  {
    value: "discover",
    label: t("platform.cloud.tabs.discover"),
    count: unadoptedCount.value,
    tone: unadoptedCount.value > 0 ? "warning" : "default",
  },
  { value: "databases", label: t("platform.cloud.tabs.databases"), count: databases.data.value?.length ?? 0 },
  { value: "routes", label: t("platform.cloud.tabs.routes"), count: routes.data.value?.length ?? 0 },
  { value: "sdk", label: t("platform.cloud.tabs.sdk") },
]);

const ribbonMetrics = computed<Metric[]>(() => {
  const c = overview.data.value?.compute;
  const s = overview.data.value?.services;
  const spendMap = spend.data.value?.monthly_cents_by_currency ?? {};
  const spendEntries = Object.entries(spendMap)
    .filter(([, cents]) => cents > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([cur, cents]) => formatMoney(cents, cur));
  const primarySpend = spendEntries[0] ?? t("common.misc.none");
  const secondarySpend =
    spendEntries.length > 1 ? spendEntries.slice(1).join(" · ") : t("platform.cloud.metrics.monthlySpendSub");

  return [
    {
      key: "compute",
      label: t("platform.cloud.metrics.computePool"),
      value: c ? `${c.online_nodes}/${c.total_nodes}` : canReadOverview.value ? "0/0" : t("common.misc.none"),
      hint: c ? `${c.total_cpu_cores} vCPU · ${formatBytes(c.total_mem_bytes)}` : undefined,
      to: canReadNodes.value ? "/nodes" : undefined,
    },
    {
      key: "workloads",
      label: t("platform.cloud.metrics.workloads"),
      value: s?.workloads ?? workloads.data.value?.length ?? 0,
      hint: t("platform.cloud.metrics.workloadsSub"),
    },
    {
      key: "databases",
      label: t("platform.cloud.metrics.databases"),
      value: s?.databases ?? databases.data.value?.length ?? 0,
      hint: t("platform.cloud.metrics.databasesSub"),
    },
    {
      key: "spend",
      label: t("platform.cloud.metrics.monthlySpend"),
      value: primarySpend,
      hint: secondarySpend,
      to: canReadSpend.value ? "/inventory" : undefined,
    },
  ];
});

const nodeLabelMap = computed(() => {
  const map = new Map<string, string>();
  for (const n of nodes.data.value ?? []) {
    map.set(n.id, n.display_name || n.name || n.id);
  }
  return map;
});

function nodeName(id: string | undefined): string {
  if (!id) return t("common.misc.none");
  return nodeLabelMap.value.get(id) ?? id;
}

function formatRoutePath(prefix: string | undefined): string {
  if (!prefix) return "/";
  return prefix.startsWith("/") ? prefix : `/${prefix}`;
}

const creating = ref(false);
const adoptingKey = ref<string | null>(null);
const workloadForm = reactive({
  name: "",
  kind: "native_worker",
  target_ref: "",
  node_id: "",
  listen_port: 8080,
});
const dbForm = reactive({
  name: "",
  engine: "sqlite_litestream",
  node_id: "",
  backup_bucket: "lattice-db-backups",
});
const routeForm = reactive({
  hostname: "",
  origin_ref: "",
  ingress_mode: "unified_edge",
});

const deleteOpen = ref(false);
const deleting = ref(false);
const deleteTarget = ref<{ kind: CloudLayer; id: string; label: string; typed?: string } | null>(null);

function promptDelete(kind: CloudLayer, id: string, label: string, requireTyped = false) {
  deleteTarget.value = { kind, id, label, typed: requireTyped ? label : undefined };
  deleteOpen.value = true;
}

async function confirmDelete() {
  const target = deleteTarget.value;
  if (!target) return;
  deleting.value = true;
  try {
    if (target.kind === "workloads") {
      await api.cloud.workloads.remove(target.id);
      await workloads.refresh();
    } else if (target.kind === "databases") {
      await api.cloud.databases.remove(target.id);
      await databases.refresh();
    } else {
      await api.cloud.routes.remove(target.id);
      await routes.refresh();
    }
    if (canReadOverview.value) await overview.refresh();
    deleteOpen.value = false;
    deleteTarget.value = null;
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
  } finally {
    deleting.value = false;
  }
}

async function refreshAll() {
  const tasks: Promise<unknown>[] = [workloads.refresh(), databases.refresh(), routes.refresh()];
  if (canReadOverview.value) tasks.push(overview.refresh(), discovered.refresh());
  await Promise.all(tasks);
}

async function adoptCandidate(cand: DiscoveredWorkloadCandidate) {
  if (!canWrite.value) return;
  adoptingKey.value = cand.entity_id;
  try {
    await api.cloud.adopt({
      node_id: cand.node_id,
      service_unit_name: cand.service_name,
      kind: cand.suggested_kind,
      listen_port: cand.listen_port || undefined,
    });
    toast.success(t("platform.cloud.discover.adoptedToast", { name: cand.service_name }));
    await Promise.all([workloads.refresh(), discovered.refresh()]);
    if (canReadOverview.value) await overview.refresh();
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
  } finally {
    adoptingKey.value = null;
  }
}

async function submitWorkload() {
  if (!workloadForm.name.trim() || !workloadForm.target_ref.trim()) return;
  creating.value = true;
  try {
    const refVal = workloadForm.target_ref.trim();
    const isContainer = workloadForm.kind === "docker_compose";
    const isSystemd = workloadForm.kind === "systemd";
    await api.cloud.workloads.upsert({
      name: workloadForm.name.trim(),
      kind: workloadForm.kind,
      image: isContainer ? refVal : undefined,
      service_unit_name: isSystemd ? refVal : undefined,
      artifact_url: !isContainer && !isSystemd ? refVal : undefined,
      inspect_endpoint:
        workloadForm.kind === "native_worker"
          ? `http://127.0.0.1:${Number(workloadForm.listen_port) || 8080}/__lattice/v1/inspect`
          : undefined,
      digest_sha256: "sha256:declarative",
      listen_port: Number(workloadForm.listen_port) || 8080,
      enabled: true,
      placement: {
        mode: workloadForm.node_id ? "pinned" : "group_affinity",
        node_id: workloadForm.node_id.trim() || undefined,
      },
    });
    workloadForm.name = "";
    workloadForm.target_ref = "";
    await workloads.refresh();
    if (canReadOverview.value) await overview.refresh();
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
  } finally {
    creating.value = false;
  }
}

async function submitDatabase() {
  if (!dbForm.name.trim() || !dbForm.node_id.trim()) return;
  creating.value = true;
  try {
    await api.cloud.databases.upsert({
      name: dbForm.name.trim(),
      engine: dbForm.engine,
      node_id: dbForm.node_id.trim(),
      data_dir: `/var/lib/lattice-db/${dbForm.name.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-")}`,
      backup_bucket: dbForm.backup_bucket.trim() || "lattice-db-backups",
      backup_prefix: "v3",
      backup_interval_minutes: 60,
    });
    dbForm.name = "";
    await databases.refresh();
    if (canReadOverview.value) await overview.refresh();
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
  } finally {
    creating.value = false;
  }
}

async function submitRoute() {
  if (!routeForm.hostname.trim() || !routeForm.origin_ref.trim()) return;
  creating.value = true;
  try {
    await api.cloud.routes.upsert({
      name: routeForm.hostname.trim(),
      hostname: routeForm.hostname.trim(),
      origin_kind: "workload",
      origin_ref: routeForm.origin_ref.trim(),
      ingress_mode: routeForm.ingress_mode,
      auto_reconcile_dns: true,
      auto_tls: true,
      enabled: true,
      placement: { mode: "group_affinity" },
    });
    routeForm.hostname = "";
    routeForm.origin_ref = "";
    await routes.refresh();
    if (canReadOverview.value) await overview.refresh();
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
  } finally {
    creating.value = false;
  }
}
</script>

<template>
  <div class="space-y-6 px-4 py-6 sm:px-6">
    <PageHeader :title="$t('platform.cloud.title')">
      <template #description>
        <p class="text-sm text-muted-foreground">{{ $t("platform.cloud.description") }}</p>
        <ProofLine v-bind="proof" @retry="refreshAll" />
      </template>
      <template v-if="canReadNodes" #actions>
        <RouterLink
          to="/nodes"
          class="inline-flex h-8 items-center gap-1.5 rounded border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent"
        >
          <Server class="size-3.5 text-muted-foreground" aria-hidden="true" />
          {{ $t("platform.cloud.openSubstrate") }}
        </RouterLink>
      </template>
    </PageHeader>

    <MetricStrip :metrics="ribbonMetrics" />

    <LayerTabs v-model="layer" :tabs="tabs" :label="$t('platform.cloud.tabsLabel')" />

    <section v-if="layer === 'workloads'" class="space-y-4">
      <form
        v-if="canWrite"
        class="grid gap-3 rounded-md border border-border bg-card p-4 sm:grid-cols-6"
        @submit.prevent="submitWorkload"
      >
        <Input
          v-model="workloadForm.name"
          :aria-label="$t('platform.cloud.workloads.namePlaceholder')"
          :placeholder="$t('platform.cloud.workloads.namePlaceholder')"
        />
        <select
          v-model="workloadForm.kind"
          :aria-label="$t('platform.cloud.workloads.kindLabel')"
          class="h-9 rounded border border-input bg-background px-2.5 text-xs text-foreground"
        >
          <option value="native_worker">{{ $t("platform.cloud.workloads.kinds.native_worker") }}</option>
          <option value="native_pages">{{ $t("platform.cloud.workloads.kinds.native_pages") }}</option>
          <option value="systemd">{{ $t("platform.cloud.workloads.kinds.systemd") }}</option>
          <option value="docker_compose">{{ $t("platform.cloud.workloads.kinds.docker_compose") }}</option>
          <option value="custom_driver">{{ $t("platform.cloud.workloads.kinds.custom_driver") }}</option>
        </select>
        <Input
          v-model="workloadForm.target_ref"
          :aria-label="$t('platform.cloud.workloads.targetPlaceholder')"
          :placeholder="$t('platform.cloud.workloads.targetPlaceholder')"
          class="sm:col-span-2"
        />
        <select
          v-if="canReadNodes"
          v-model="workloadForm.node_id"
          :aria-label="$t('platform.cloud.columns.substrateNode')"
          class="h-9 rounded border border-input bg-background px-2.5 text-xs text-foreground"
        >
          <option value="">{{ $t("platform.cloud.workloads.autoPlace") }}</option>
          <option v-for="n in nodes.data.value ?? []" :key="n.id" :value="n.id">
            {{ n.display_name || n.name || n.id }}
          </option>
        </select>
        <Input
          v-else
          v-model="workloadForm.node_id"
          :aria-label="$t('common.nodePicker.idPlaceholder')"
          :placeholder="$t('common.nodePicker.idPlaceholder')"
        />
        <Button type="submit" size="sm" :disabled="creating" class="h-9 gap-1.5">
          <Plus class="size-3.5" aria-hidden="true" />
          {{ $t("platform.cloud.workloads.deploy") }}
        </Button>
      </form>

      <div class="overflow-x-auto rounded-md border border-border bg-card">
        <table class="w-full text-left text-xs">
          <thead class="border-b border-border bg-muted/40 text-muted-foreground">
            <tr>
              <th class="px-3 py-2.5 font-medium">{{ $t("platform.cloud.columns.service") }}</th>
              <th class="px-3 py-2.5 font-medium">{{ $t("platform.cloud.workloads.kindLabel") }}</th>
              <th class="px-3 py-2.5 font-medium">{{ $t("platform.cloud.columns.artifact") }}</th>
              <th class="px-3 py-2.5 font-medium">{{ $t("platform.cloud.columns.substrateNode") }}</th>
              <th class="px-3 py-2.5 font-medium">{{ $t("platform.cloud.columns.port") }}</th>
              <th class="px-3 py-2.5 font-medium text-right">{{ $t("platform.cloud.columns.actions") }}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-border">
            <tr v-if="(workloads.data.value?.length ?? 0) === 0">
              <td colspan="6" class="px-3 py-8 text-center text-muted-foreground">
                {{ $t("platform.cloud.workloads.empty") }}
              </td>
            </tr>
            <tr v-for="w in workloads.data.value ?? []" :key="w.id" class="hover:bg-muted/30">
              <td class="px-3 py-2.5">
                <div class="flex flex-wrap items-center gap-2 font-medium text-foreground">
                  <Cpu class="size-3.5 text-primary" aria-hidden="true" />
                  <span>{{ w.name }}</span>
                  <span v-if="w.origin === 'adopted'" class="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-400">
                    adopted
                  </span>
                </div>
              </td>
              <td class="px-3 py-2.5">
                <span class="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">{{ w.kind }}</span>
              </td>
              <td class="px-3 py-2.5 font-mono text-[11px] text-muted-foreground">
                {{ w.service_unit_name || w.image || w.artifact_url || w.slug }}
              </td>
              <td class="px-3 py-2.5">
                <RouterLink
                  v-if="w.placement?.node_id && canReadNodes"
                  :to="`/nodes/${encodeURIComponent(w.placement.node_id)}`"
                  class="font-mono text-xs text-primary hover:underline"
                >
                  {{ nodeName(w.placement.node_id) }}
                </RouterLink>
                <span v-else class="font-mono text-muted-foreground">{{ w.placement?.node_id || w.placement?.mode }}</span>
              </td>
              <td class="px-3 py-2.5 font-mono text-[11px] tabular-nums">
                {{ w.listen_port ? `:${w.listen_port}` : $t("common.misc.none") }}
              </td>
              <td class="px-3 py-2.5 text-right">
                <Button
                  v-if="canWrite"
                  variant="ghost"
                  size="icon"
                  class="size-7 text-muted-foreground hover:text-destructive"
                  :aria-label="$t('common.actions.delete')"
                  @click="promptDelete('workloads', w.id, w.name, false)"
                >
                  <Trash2 class="size-3.5" aria-hidden="true" />
                </Button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- Non-disruptive Live Fleet Service Adoption -->
    <section v-else-if="layer === 'discover'" class="space-y-4">
      <div class="rounded-lg border border-primary/25 bg-primary/5 p-3.5 text-xs text-muted-foreground">
        <p class="font-medium text-foreground">{{ $t("platform.cloud.discover.bannerTitle") }}</p>
        <p class="mt-0.5">{{ $t("platform.cloud.discover.bannerDesc") }}</p>
      </div>

      <div class="overflow-x-auto rounded-md border border-border bg-card">
        <table class="w-full text-left text-xs">
          <thead class="border-b border-border bg-muted/40 text-muted-foreground">
            <tr>
              <th class="px-3 py-2.5 font-medium">{{ $t("platform.cloud.columns.substrateNode") }}</th>
              <th class="px-3 py-2.5 font-medium">{{ $t("platform.cloud.columns.service") }}</th>
              <th class="px-3 py-2.5 font-medium">{{ $t("platform.cloud.workloads.kindLabel") }}</th>
              <th class="px-3 py-2.5 font-medium text-right">{{ $t("platform.cloud.columns.actions") }}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-border">
            <tr v-if="(discovered.data.value?.length ?? 0) === 0">
              <td colspan="4" class="px-3 py-8 text-center text-muted-foreground">
                {{ $t("platform.cloud.discover.empty") }}
              </td>
            </tr>
            <tr v-for="cand in discovered.data.value ?? []" :key="cand.entity_id" class="hover:bg-muted/30">
              <td class="px-3 py-2.5">
                <RouterLink :to="`/nodes/${encodeURIComponent(cand.node_id)}`" class="font-medium text-primary hover:underline">
                  {{ cand.node_name }}
                </RouterLink>
              </td>
              <td class="px-3 py-2.5 font-mono text-foreground">{{ cand.service_name }}</td>
              <td class="px-3 py-2.5 font-mono text-muted-foreground">{{ cand.suggested_kind }}</td>
              <td class="px-3 py-2.5 text-right">
                <span v-if="cand.already_adopted" class="inline-flex items-center gap-1 text-emerald-400">
                  <CheckCircle2 class="size-3.5" aria-hidden="true" />
                  {{ $t("platform.cloud.discover.adopted") }}
                </span>
                <Button
                  v-else-if="canWrite"
                  size="sm"
                  variant="outline"
                  class="h-7 text-xs"
                  :disabled="adoptingKey === cand.entity_id"
                  @click="adoptCandidate(cand)"
                >
                  <Download class="size-3" aria-hidden="true" />
                  {{ $t("platform.cloud.discover.adoptBtn") }}
                </Button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- Native LWP v1 Workload Protocol & Plugin UI SDK Spec -->
    <section v-else-if="layer === 'sdk'" class="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div class="space-y-3 rounded-lg border border-border bg-card p-4">
        <div class="flex items-center gap-2 text-sm font-semibold">
          <Code2 class="size-4 text-primary" aria-hidden="true" />
          {{ $t("platform.cloud.sdk.nativeTitle") }}
        </div>
        <p class="text-xs text-muted-foreground">{{ $t("platform.cloud.sdk.nativeDesc") }}</p>
        <pre class="overflow-x-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-[11px] leading-relaxed">import "github.com/LatticeNet/lattice-sdk/workload"

ins := workload.NewInspector(workload.Options{
    Slug:         "lichenfolio-api",
    BuildVersion: "1.2.0",
    Upstreams: map[string]workload.UpstreamProbe{
        "db_main": checkPostgres,
    },
})
http.ListenAndServe("127.0.0.1:8080", ins.Wrap(mux))
// Auto-serves loopback GET /__lattice/v1/inspect (lwp.v1)</pre>
      </div>

      <div class="space-y-3 rounded-lg border border-border bg-card p-4">
        <div class="flex items-center gap-2 text-sm font-semibold">
          <Layers class="size-4 text-sky-400" aria-hidden="true" />
          {{ $t("platform.cloud.sdk.protocolTitle") }}
        </div>
        <p class="text-xs text-muted-foreground">{{ $t("platform.cloud.sdk.protocolDesc") }}</p>
        <pre class="overflow-x-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-[11px] leading-relaxed">{
  "protocol_version": "lwp.v1",
  "workload_slug": "custom-distributed-svc",
  "state": "ready",
  "p95_latency_ms": 4.2,
  "upstreams": { "wg0:10.66.0.4:5432": "healthy" },
  "ui_driver": "latticenet.custom-workload-ui"
}</pre>
      </div>
    </section>

    <section v-else-if="layer === 'databases'" class="space-y-4">
      <form
        v-if="canWrite"
        class="grid gap-3 rounded-md border border-border bg-card p-4 sm:grid-cols-5"
        @submit.prevent="submitDatabase"
      >
        <Input
          v-model="dbForm.name"
          :aria-label="$t('platform.cloud.databases.namePlaceholder')"
          :placeholder="$t('platform.cloud.databases.namePlaceholder')"
        />
        <select
          v-model="dbForm.engine"
          :aria-label="$t('platform.cloud.columns.engine')"
          class="h-9 rounded border border-input bg-background px-2.5 text-xs text-foreground"
        >
          <option value="sqlite_litestream">{{ $t("platform.cloud.databases.engines.sqlite") }}</option>
          <option value="postgres_single">{{ $t("platform.cloud.databases.engines.postgres") }}</option>
        </select>
        <select
          v-if="canReadNodes"
          v-model="dbForm.node_id"
          :aria-label="$t('platform.cloud.databases.pickNode')"
          class="h-9 rounded border border-input bg-background px-2.5 text-xs text-foreground"
        >
          <option value="">{{ $t("platform.cloud.databases.pickNode") }}</option>
          <option
            v-for="n in (nodes.data.value ?? []).filter((node) => !node.host_facts?.flash_storage)"
            :key="n.id"
            :value="n.id"
          >
            {{ n.display_name || n.name || n.id }}
          </option>
        </select>
        <Input
          v-else
          v-model="dbForm.node_id"
          :aria-label="$t('common.nodePicker.idPlaceholder')"
          :placeholder="$t('common.nodePicker.idPlaceholder')"
        />
        <Input
          v-model="dbForm.backup_bucket"
          :aria-label="$t('platform.cloud.databases.bucketPlaceholder')"
          :placeholder="$t('platform.cloud.databases.bucketPlaceholder')"
        />
        <Button type="submit" size="sm" :disabled="creating" class="h-9 gap-1.5">
          <Database class="size-3.5" aria-hidden="true" />
          {{ $t("platform.cloud.databases.provision") }}
        </Button>
      </form>

      <div class="overflow-x-auto rounded-md border border-border bg-card">
        <table class="w-full text-left text-xs">
          <thead class="border-b border-border bg-muted/40 text-muted-foreground">
            <tr>
              <th class="px-3 py-2.5 font-medium">{{ $t("platform.cloud.columns.database") }}</th>
              <th class="px-3 py-2.5 font-medium">{{ $t("platform.cloud.columns.engine") }}</th>
              <th class="px-3 py-2.5 font-medium">{{ $t("platform.cloud.columns.substrateNode") }}</th>
              <th class="px-3 py-2.5 font-medium">{{ $t("platform.cloud.columns.backupTarget") }}</th>
              <th class="px-3 py-2.5 font-medium text-right">{{ $t("platform.cloud.columns.actions") }}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-border">
            <tr v-if="(databases.data.value?.length ?? 0) === 0">
              <td colspan="5" class="px-3 py-8 text-center text-muted-foreground">
                {{ $t("platform.cloud.databases.empty") }}
              </td>
            </tr>
            <tr v-for="db in databases.data.value ?? []" :key="db.id" class="hover:bg-muted/30">
              <td class="px-3 py-2.5 font-medium text-foreground">
                {{ db.name }}
                <span class="ml-1 font-mono text-[11px] text-muted-foreground">({{ db.status }})</span>
              </td>
              <td class="px-3 py-2.5 font-mono text-[11px]">{{ db.engine }}</td>
              <td class="px-3 py-2.5">
                <RouterLink
                  v-if="canReadNodes"
                  :to="`/nodes/${encodeURIComponent(db.node_id)}`"
                  class="font-mono text-xs text-primary hover:underline"
                >
                  {{ nodeName(db.node_id) }}
                </RouterLink>
                <span v-else class="font-mono text-xs text-muted-foreground">{{ db.node_id }}</span>
              </td>
              <td class="px-3 py-2.5 font-mono text-[11px] text-muted-foreground">
                r2://{{ db.backup_bucket }}/{{ db.backup_prefix }}
              </td>
              <td class="px-3 py-2.5 text-right">
                <Button
                  v-if="canWrite"
                  variant="ghost"
                  size="icon"
                  class="size-7 text-muted-foreground hover:text-destructive"
                  :aria-label="$t('common.actions.delete')"
                  @click="promptDelete('databases', db.id, db.name, true)"
                >
                  <Trash2 class="size-3.5" aria-hidden="true" />
                </Button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-else class="space-y-4">
      <form
        v-if="canWrite"
        class="grid gap-3 rounded-md border border-border bg-card p-4 sm:grid-cols-4"
        @submit.prevent="submitRoute"
      >
        <Input
          v-model="routeForm.hostname"
          :aria-label="$t('platform.cloud.routes.hostPlaceholder')"
          :placeholder="$t('platform.cloud.routes.hostPlaceholder')"
        />
        <Input
          v-model="routeForm.origin_ref"
          :aria-label="$t('platform.cloud.routes.originPlaceholder')"
          :placeholder="$t('platform.cloud.routes.originPlaceholder')"
        />
        <select
          v-model="routeForm.ingress_mode"
          :aria-label="$t('platform.cloud.columns.ingressMode')"
          class="h-9 rounded border border-input bg-background px-2.5 text-xs text-foreground"
        >
          <option value="unified_edge">{{ $t("platform.cloud.routes.modes.unifiedEdge") }}</option>
          <option value="direct">{{ $t("platform.cloud.routes.modes.direct") }}</option>
        </select>
        <Button type="submit" size="sm" :disabled="creating" class="h-9 gap-1.5">
          <Globe class="size-3.5" aria-hidden="true" />
          {{ $t("platform.cloud.routes.publish") }}
        </Button>
      </form>

      <div class="overflow-x-auto rounded-md border border-border bg-card">
        <table class="w-full text-left text-xs">
          <thead class="border-b border-border bg-muted/40 text-muted-foreground">
            <tr>
              <th class="px-3 py-2.5 font-medium">{{ $t("platform.cloud.columns.hostname") }}</th>
              <th class="px-3 py-2.5 font-medium">{{ $t("platform.cloud.columns.upstream") }}</th>
              <th class="px-3 py-2.5 font-medium">{{ $t("platform.cloud.columns.ingressMode") }}</th>
              <th class="px-3 py-2.5 font-medium text-right">{{ $t("platform.cloud.columns.actions") }}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-border">
            <tr v-if="(routes.data.value?.length ?? 0) === 0">
              <td colspan="4" class="px-3 py-8 text-center text-muted-foreground">
                {{ $t("platform.cloud.routes.empty") }}
              </td>
            </tr>
            <tr v-for="rt in routes.data.value ?? []" :key="rt.id" class="hover:bg-muted/30">
              <td class="px-3 py-2.5 font-mono text-xs font-medium text-foreground">
                <Cloud class="mr-1.5 inline size-3.5 text-primary" aria-hidden="true" />
                https://{{ rt.hostname }}{{ formatRoutePath(rt.path_prefix) }}
              </td>
              <td class="px-3 py-2.5 font-mono text-[11px] text-muted-foreground">{{ rt.origin_ref }}</td>
              <td class="px-3 py-2.5 font-mono text-[11px]">{{ rt.ingress_mode }}</td>
              <td class="px-3 py-2.5 text-right">
                <Button
                  v-if="canWrite"
                  variant="ghost"
                  size="icon"
                  class="size-7 text-muted-foreground hover:text-destructive"
                  :aria-label="$t('common.actions.delete')"
                  @click="promptDelete('routes', rt.id, rt.hostname, true)"
                >
                  <Trash2 class="size-3.5" aria-hidden="true" />
                </Button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <ConfirmDialog
      v-model:open="deleteOpen"
      :title="$t('platform.cloud.deleteConfirm.title')"
      :description="$t('platform.cloud.deleteConfirm.description', { name: deleteTarget?.label ?? '' })"
      :confirm-label="$t('common.actions.delete')"
      :typed-confirm="deleteTarget?.typed"
      :pending="deleting"
      @confirm="confirmDelete"
    />
  </div>
</template>
