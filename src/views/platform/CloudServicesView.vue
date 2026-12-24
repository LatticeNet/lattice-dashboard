<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink } from "vue-router";
import { Cloud, Code2, Cpu, Database, Globe, Layers, Plus, Server, Trash2 } from "lucide-vue-next";

import {
  api,
  unwrap,
  type CloudOverviewResponse,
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
import { formatBytes, formatCount, formatMoney } from "@/lib/format";
import { toast } from "@/lib/toast";

import PageHeader from "@/components/common/PageHeader.vue";
import ProofLine from "@/components/common/ProofLine.vue";
import LayerTabs, { type LayerTab } from "@/components/common/LayerTabs.vue";
import MetricStrip, { type Metric } from "@/components/common/MetricStrip.vue";
import ConfirmDialog from "@/components/common/ConfirmDialog.vue";
import ServiceCleanup from "@/components/services/ServiceCleanup.vue";
import ServiceRoster from "@/components/services/ServiceRoster.vue";
import NamesRoster from "@/components/services/names/NamesRoster.vue";
import { nameEntries } from "@/components/services/names/namesModel";
import { useNamesReport } from "@/components/services/names/useNamesReport";
import { signingOf } from "@/components/services/serviceBalanceModel";
import { listedCount, serviceListParams } from "@/components/services/serviceRosterModel";
import { useServiceReport } from "@/components/services/useServiceReport";
import { useSigningWords } from "@/components/services/useSigningWords";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const { t } = useI18n();
const words = useSigningWords();
const auth = useAuthStore();

const isConfined = computed(() => {
  const list = auth.principal?.server_allowlist ?? [];
  return list.length > 0 && !list.includes("*");
});
const canReadNodes = computed(() => auth.can("node:read"));
const canReadOverview = computed(() => canReadNodes.value && !isConfined.value);
const canReadSpend = computed(() => auth.can("inventory:read") && !isConfined.value);
const canWrite = computed(() => auth.can("workload:admin") && !isConfined.value);

// "services" replaced the "discover" layer and is the default, so an old
// ?view=discover link, naming a layer that no longer exists, lands on it.
const CLOUD_LAYERS = ["services", "names", "workloads", "databases", "routes", "sdk"] as const;
type CloudLayer = (typeof CLOUD_LAYERS)[number];
// Names are there for an account that may read them on a server that has them.
// The first answer decides it, and a failure is no answer: the tab is there and
// says so. Until then a link to them waits on their layer, and the row of layers
// does not offer them.
const names = useNamesReport((): boolean => layer.value === "names");
const layer = useLayer<CloudLayer>(
  () => (names.may.value ? CLOUD_LAYERS : CLOUD_LAYERS.filter((entry) => entry !== "names")),
  () => "services",
);
const nameTotals = computed(() => {
  const report = names.report.data.value;
  if (!report?.import.read_at) return undefined;
  const entries = nameEntries(report.names);
  // Of a list that is cut the number is only how many came.
  return { names: `${formatCount(entries.length)}${report.cut ? "+" : ""}`, nowhere: entries.some((entry) => entry.ends.includes("nowhere")) };
});

// Read here, not in the list, because the layer row prints its totals whichever layer is open.
const services = useServiceReport();
/** Undefined for a server from before signing, whose records were not taken over by anything. */
const signatures = computed(() => signingOf(services.report.data.value));
const serviceRowParam = serviceListParams(services.stateKey).row;

const overview = useAsyncData<CloudOverviewResponse>(
  (signal) => api.cloud.overview({ signal }),
  { immediate: canReadOverview.value, pollInterval: canReadOverview.value ? 15_000 : 0 },
);
const workloads = useAsyncData<WorkloadUnit[]>(
  (signal) => api.cloud.workloads.list({ signal }).then((r) => unwrap(r, "workloads")),
  { pollInterval: 15_000 },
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
  ...(canReadNodes.value ? [services.report] : []),
  workloads,
  databases,
  routes,
  ...(layer.value === "names" ? [names.report] : []),
]);

const tabs = computed<LayerTab<CloudLayer>[]>(() => {
  const totals = services.report.data.value?.totals;
  return [
    {
      value: "services",
      label: t("platform.cloud.tabs.services"),
      // The number of the list's first chip: missing services are rows of it, and the totals leave them out.
      count: signatures.value ? listedCount(signatures.value.services) : totals?.services,
      tone: totals?.failed ? "destructive" : totals?.flapping || totals?.drifted || totals?.gone || totals?.returned ? "warning" : "default",
    },
    ...(names.may.value && (names.report.data.value || names.report.error.value || layer.value === "names")
      ? [{ value: "names" as const, label: t("platform.cloud.tabs.names"), count: nameTotals.value?.names, tone: nameTotals.value?.nowhere ? ("warning" as const) : ("default" as const) }]
      : []),
    { value: "workloads", label: t("platform.cloud.tabs.workloads"), count: workloads.data.value?.length ?? 0 },
    { value: "databases", label: t("platform.cloud.tabs.databases"), count: databases.data.value?.length ?? 0 },
    { value: "routes", label: t("platform.cloud.tabs.routes"), count: routes.data.value?.length ?? 0 },
    { value: "sdk", label: t("platform.cloud.tabs.sdk") },
  ];
});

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
    if (target.kind === "databases") {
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
  if (canReadOverview.value) tasks.push(overview.refresh());
  if (canReadNodes.value) tasks.push(services.report.refresh());
  if (names.may.value && (layer.value === "names" || names.report.error.value)) tasks.push(names.report.refresh());
  await Promise.all(tasks);
}

/**
 * What became of each old record: the service that is signed, or why the
 * record still waits for a decision. Both come from the services report, so
 * without that read the column is left out.
 */
const recordServices = computed(() => new Map((signatures.value?.services ?? []).flatMap((row) => (row.workload_id && row.declaration ? [[row.workload_id, row] as const] : []))));
const recordPending = computed(() => new Map((signatures.value?.pending ?? []).map((record) => [record.record_id, record] as const)));
/** How many records wait, by reason, for the line under them. */
const pendingLine = computed(() => {
  const counts = new Map<string, number>();
  for (const { reason } of recordPending.value.values()) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  const n = recordPending.value.size;
  if (!n) return "";
  const reasons = [...counts].sort((a, b) => b[1] - a[1]).map(([reason, count]) => t("fleet.services.nameWithUser", { name: words.recordReason(reason), user: formatCount(count) }));
  return t("fleet.services.signing.records.waiting", { n: formatCount(n), reasons: reasons.join(t("fleet.services.listJoin")) }, n);
});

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

    <template v-if="layer === 'services'">
      <ServiceRoster :source="services" :nodes="nodes" />
      <ServiceCleanup />
    </template>

    <NamesRoster v-else-if="layer === 'names'" :source="names" />

    <section v-else-if="layer === 'workloads'" class="space-y-4">
      <p v-if="signatures" class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground" data-testid="workloads-moved">
        <span>{{ $t("fleet.services.signing.records.moved") }}</span>
        <RouterLink
          v-if="canReadNodes"
          to="/services"
          class="inline-flex min-h-6 items-center rounded-sm text-foreground underline decoration-dotted underline-offset-2 outline-none hover:decoration-solid focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
        >
          {{ $t("fleet.services.signing.records.open") }}
        </RouterLink>
      </p>

      <div class="overflow-x-auto rounded-md border border-border bg-card">
        <table class="w-full text-left text-xs">
          <thead class="border-b border-border bg-muted/40 text-muted-foreground">
            <tr>
              <th class="px-3 py-2.5 font-medium">{{ $t("platform.cloud.columns.service") }}</th>
              <th class="px-3 py-2.5 font-medium">{{ $t("platform.cloud.workloads.kindLabel") }}</th>
              <th class="px-3 py-2.5 font-medium">{{ $t("platform.cloud.columns.artifact") }}</th>
              <th class="px-3 py-2.5 font-medium">{{ $t("platform.cloud.columns.substrateNode") }}</th>
              <th class="px-3 py-2.5 font-medium">{{ $t("platform.cloud.columns.port") }}</th>
              <th v-if="signatures" class="px-3 py-2.5 font-medium">{{ $t("fleet.services.signing.records.state") }}</th>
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
              <td v-if="signatures" class="px-3 py-2.5">
                <RouterLink
                  v-if="recordServices.get(w.id)"
                  :to="{ path: '/services', query: { [serviceRowParam]: recordServices.get(w.id)!.id } }"
                  class="text-foreground underline decoration-dotted underline-offset-2 hover:decoration-solid"
                >
                  {{ $t("fleet.services.signing.records.signed") }}
                </RouterLink>
                <RouterLink
                  v-else-if="recordPending.get(w.id)?.service_id"
                  :to="{ path: '/services', query: { [serviceRowParam]: recordPending.get(w.id)!.service_id } }"
                  class="inline-block text-foreground underline decoration-dotted underline-offset-2 first-letter:uppercase hover:decoration-solid"
                >
                  {{ words.recordReason(recordPending.get(w.id)!.reason) }}
                </RouterLink>
                <span v-else-if="recordPending.has(w.id)" class="inline-block text-muted-foreground first-letter:uppercase">{{ words.recordReason(recordPending.get(w.id)!.reason) }}</span>
                <span v-else class="text-muted-foreground">{{ $t("common.misc.none") }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="pendingLine" class="text-xs text-muted-foreground [overflow-wrap:anywhere]" data-testid="records-pending">{{ pendingLine }}</p>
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
    Slug:         "site-api",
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
