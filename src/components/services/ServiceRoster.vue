<script setup lang="ts">
/**
 * What runs on the fleet, or on one node (design 35, slice S1).
 *
 * The operator's questions, in the order the list answers them: is anything
 * broken and where (broken rows lead, and the state counts above the table
 * are also the state filter), what runs on this machine (pass `nodeId`),
 * which machines run a service (search, or group by service), and whether
 * the list is whole (the line under the counts names the machines that do
 * not report).
 *
 * The read belongs to whoever needs its totals: a page that prints them
 * passes its own `source` (useServiceReport); otherwise the list reads for
 * itself. Search, state, category and grouping are filtered here and kept in
 * the address under the state key; system parts are asked from the server.
 *
 * A row that an open incident is about says so in words beside its name and
 * leads to the incident. A link can name one row (`<state key>.row`): the
 * list then opens whatever hides it, scrolls to it and marks it for a moment.
 *
 * Registering a row only stores a record of it. Nothing on the machine
 * changes, and the dialog where the operator decides says so.
 */
import { computed, nextTick, onScopeDispose, ref, shallowRef, watch, type Component } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink } from "vue-router";
import { BookmarkPlus, CircleHelp, CircleX, Globe, Network, RotateCw, Search, Server, X } from "lucide-vue-next";

import { api, type FleetService, type Incident, type ServiceHealth } from "@/lib/api";
import { useAsyncData } from "@/composables/useAsyncData";
import { rowSelector } from "@/composables/routeOpenModel";
import { useOwnedRoute } from "@/composables/useOwnedRoute";
import { bindQueryParam } from "@/composables/useQueryParam";
import { formatAge, formatCount } from "@/lib/format";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth";
import { serviceMarks, type ServiceMark } from "@/views/fleet/attentionModel";

import ConfirmDialog from "@/components/common/ConfirmDialog.vue";
import DataTable, { type DataTableColumn } from "@/components/common/DataTable.vue";
import EmptyState from "@/components/common/EmptyState.vue";
import RowMenu from "@/components/common/RowMenu.vue";
import type { RowGroup } from "@/components/common/tableGroupModel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

import ServiceCoverageLine from "./ServiceCoverageLine.vue";
import {
  HEALTH_ORDER,
  OTHER_GROUP,
  SERVICE_AGENT_FLOOR,
  SERVICE_GROUP_BYS,
  categoriesOf,
  categoryCodec,
  filterServices,
  groupByCodec,
  hasPortDetail,
  healthCounts,
  healthFilterCodec,
  healthOf,
  healthRank,
  isFiltering,
  isUnmanaged,
  kindGroupKeys,
  knownSupervisor,
  narrowServices,
  realName,
  registerRequest,
  revealStep,
  serviceGroupSummary,
  serviceListParams,
  serviceRowCodec,
  serviceSearchCodec,
  serviceState,
  serviceUser,
  sortServices,
  summarizeCoverage,
  summarizePorts,
  type HealthFilter,
  type PortReach,
  type PortSummary,
  type ServiceState,
} from "./serviceRosterModel";
import { SERVICE_POLL_MS, useServiceReport, type ServiceReportSource } from "./useServiceReport";

const props = defineProps<{
  /** One node's services. Left out, the fleet's, with a machine column and grouping. */
  nodeId?: string;
  /** The page's own read, when the page prints its totals. Left out, the list reads for itself. */
  source?: ServiceReportSource;
}>();

const emit = defineEmits<{
  /** A service was registered: the page's list of records is out of date. */
  registered: [];
}>();

const { t, te, locale } = useI18n();
const auth = useAuthStore();

const source = props.source ?? useServiceReport({ nodeId: () => props.nodeId });
const { report, showSystem, confined } = source;
const fleet = computed(() => !props.nodeId);

/* ------------------------------ address state ----------------------------- */

const owned = useOwnedRoute();
const params = serviceListParams(source.stateKey);
const search = bindQueryParam(owned, params.q, serviceSearchCodec);
const health = bindQueryParam(owned, params.health, healthFilterCodec);
const category = bindQueryParam(owned, params.category, categoryCodec);
const groupBy = bindQueryParam(owned, params.group, groupByCodec);

/** Reka's Select has no empty value, so "every category" is spelled here. */
const ALL_CATEGORIES = "__all__";
const categoryChoice = computed({
  get: () => category.value || ALL_CATEGORIES,
  set: (value: string) => (category.value = value === ALL_CATEGORIES ? "" : value),
});

/* ---------------------------------- rows ---------------------------------- */

/** Rows on a page. A list that fits on one shows no pager: "1 / 1" under five rows is noise. */
const PAGE_SIZE = 100;

const totals = computed(() => report.data.value?.totals);
/** Turning system parts off hides them at once; the next read stops asking for them. */
const all = computed(() => (report.data.value?.services ?? []).filter((row) => showSystem.value || !row.system));
const filter = computed(() => ({ text: search.value, health: health.value, category: category.value }));
const narrowed = computed(() => narrowServices(all.value, filter.value));
const rows = computed(() => sortServices(filterServices(all.value, filter.value)));
const filtering = computed(() => isFiltering(filter.value));
const counts = computed(() => healthCounts(narrowed.value));
/** Processes that belong to no unit and no container, among the rows the counts are over. Counted, never an error. */
const unmanaged = computed(() => narrowed.value.filter(isUnmanaged).length);
const categories = computed(() => categoriesOf(all.value));
const coverage = computed(() => summarizeCoverage(report.data.value?.coverage ?? []));
const now = computed(() => report.lastUpdated.value ?? Date.now());

/** The states offered above the table: the ones that hold something, and the one chosen. */
const healthChips = computed(() => HEALTH_ORDER.filter((state) => counts.value[state] > 0 || health.value === state));

function toggleHealth(state: HealthFilter): void {
  health.value = health.value === state ? "all" : state;
}

function clearFilters(): void {
  // One write: three bound keys written in one tick build on each other (useOwnedRoute).
  search.value = "";
  health.value = "all";
  category.value = "";
}

function categoryLabel(value: string): string {
  const key = `fleet.services.category.names.${value}`;
  return te(key) ? t(key) : value;
}

/* -------------------------------- incidents -------------------------------- */

const canReadIncidents = auth.can("monitor:read");
const incidents = useAsyncData<Incident[]>(
  (signal) => api.incidents.list({ state: "open,acknowledged", node_id: props.nodeId }, { signal }).then((answer) => answer.incidents ?? []),
  { immediate: canReadIncidents, pollInterval: canReadIncidents ? SERVICE_POLL_MS : 0 },
);
const marks = computed(() => serviceMarks(incidents.data.value ?? []));

function markLabel(mark: ServiceMark): string {
  if (mark.about === "certificate") return t("fleet.services.incident.certificate");
  return mark.acknowledged ? t("fleet.services.incident.acknowledged") : t("fleet.services.incident.open");
}

/* --------------------------- a row opened by link --------------------------- */

const MARKED_MS = 6_000;
const linkedRow = bindQueryParam(owned, params.row, serviceRowCodec);
const table = shallowRef<{ revealRow: (key: string) => boolean } | null>(null);
const markedRow = ref<string | null>(null);
/** Why the row a link names is not here. */
const linkNote = ref<"missing" | "certificate" | null>(null);
/** Whether this link turned the system parts on, and whether the read that has them is still out. */
let systemParts: "untouched" | "asked" | "read" = "untouched";
let askedAt: number | undefined;
let shownLink = "";
let unmark: ReturnType<typeof setTimeout> | undefined;
onScopeDispose(() => clearTimeout(unmark));

/** The key leaves the address with the mark, so changing layers and coming back does not jump to the row again. */
function endLink(): void {
  clearTimeout(unmark);
  markedRow.value = null;
  linkedRow.value = "";
}

function closeLinkNote(): void {
  linkNote.value = null;
  endLink();
  root.value?.querySelector<HTMLElement>("[data-testid=service-search]")?.focus();
}

async function showLinkedRow(id: string): Promise<void> {
  await nextTick(); // the table has the rows now
  if (!table.value?.revealRow(id)) return;
  await nextTick(); // and the page the row is on
  const row = root.value?.querySelector<HTMLElement>(rowSelector(id));
  if (!row) return;
  markedRow.value = id;
  row.tabIndex = -1;
  row.scrollIntoView({ block: "center" });
  row.focus({ preventScroll: true });
  clearTimeout(unmark);
  unmark = setTimeout(endLink, MARKED_MS);
}

watch(
  [linkedRow, report.data, showSystem, filter],
  ([id]) => {
    if (!id || id === shownLink) {
      if (!id) {
        shownLink = "";
        systemParts = "untouched";
      }
      return;
    }
    if (systemParts === "asked" && report.lastUpdated.value !== askedAt) systemParts = "read";
    const step = revealStep(id, { report: report.data.value, current: systemParts !== "asked", showSystem: showSystem.value, filter: filter.value });
    if (step === "showSystem") {
      systemParts = "asked";
      askedAt = report.lastUpdated.value;
      showSystem.value = true;
    } else if (step === "clearFilters") clearFilters();
    else if (step === "mark") {
      shownLink = id;
      linkNote.value = null;
      void showLinkedRow(id);
    } else if (step === "missing") {
      shownLink = id;
      linkNote.value = id.startsWith("cert:") ? "certificate" : "missing";
      if (systemParts === "read") showSystem.value = false;
    }
  },
  { immediate: true, flush: "post" },
);

/* ---------------------------------- cells --------------------------------- */

const HEALTH_ICON: Partial<Record<ServiceHealth, Component>> = { failed: CircleX, flapping: RotateCw, unknown: CircleHelp };
const TONE_INK: Record<ServiceState["tone"], string> = {
  destructive: "font-medium text-destructive",
  warning: "font-medium text-warning-text",
  muted: "text-muted-foreground",
  success: "text-foreground",
};
const GLYPH_INK: Record<ServiceHealth, string> = {
  failed: "text-destructive",
  flapping: "text-warning-text",
  unknown: "text-muted-foreground",
  running: "",
  stopped: "",
};
const REACH_ICON: Record<PortReach, Component> = { any: Globe, public: Globe, private: Network, local: Server };

function age(at: string | undefined): string {
  return at ? formatAge(now.value - Date.parse(at), locale.value) : "";
}

function supervisorLabel(row: FleetService): string {
  const known = knownSupervisor(row.supervisor);
  return known ? t(`fleet.services.supervisor.${known}`) : row.supervisor;
}

/** Whose it is, for a user unit or a loose process: two users can run the same name on one machine. */
function userLabel(row: FleetService): string {
  const uid = serviceUser(row);
  if (uid === undefined) return "";
  return uid === "0" ? "root" : t("fleet.services.user", { uid });
}

/** The line under "how it runs": the image of a container, the user of a user unit, or the user and process count of a loose process. */
function runsDetail(row: FleetService): string {
  if (row.supervisor === "compose" || row.supervisor === "container") return row.image ?? "";
  const processes = isUnmanaged(row) && (row.count ?? 0) > 1 ? t("fleet.services.processes", { n: formatCount(row.count!) }) : "";
  return [userLabel(row), processes].filter(Boolean).join(t("fleet.services.listJoin"));
}

/** What the register dialog calls the row: its plain name, with the user when that is what tells it apart. Never the prefixed name the server binds by. */
function plainName(row: FleetService | null): string {
  if (!row) return "";
  const name = realName(row) ?? (row.title || row.name);
  const user = userLabel(row);
  return user ? t("fleet.services.nameWithUser", { name, user }) : name;
}

function failureWords(state: ServiceState): string {
  const reason = state.reason;
  if (!reason) return "";
  if (reason.kind === "exitCode") return t("fleet.services.state.exitCode", { code: reason.code });
  return reason.kind === "result" ? t(`fleet.services.state.result.${reason.result}`) : reason.text;
}

/** The state in words: what an operator would say, with the number that matters. */
function stateLines(row: FleetService): { primary: string; secondary: string; ink: string; short: boolean } {
  const state = serviceState(row);
  const replicas = state.replicas ? t("fleet.services.state.replicas", { running: state.replicas.running, total: state.replicas.total }) : "";
  const why = failureWords(state);
  let primary = "";
  let secondary = "";
  switch (state.health) {
    case "failed":
      primary = why ? t("fleet.services.state.failedWith", { reason: why }) : t("fleet.services.state.failed");
      secondary = replicas;
      break;
    case "flapping":
      primary = state.restarts ? t("fleet.services.state.flappingCount", { n: formatCount(state.restarts) }) : t("fleet.services.state.flapping");
      secondary = why;
      break;
    case "unknown":
      primary = t("fleet.services.state.unknown");
      secondary = state.lastSeen ? t("fleet.services.state.lastSeen", { age: age(state.lastSeen) }) : "";
      break;
    case "stopped":
      primary = t("fleet.services.state.stopped");
      secondary = replicas;
      break;
    default:
      primary = replicas || (state.since ? t("fleet.services.state.runningFor", { age: age(state.since) }) : t("fleet.services.state.running"));
      secondary = replicas && state.since ? t("fleet.services.state.since", { age: age(state.since) }) : "";
  }
  // `short`: it answers, with a replica down. The mark beside the name turns amber with the sentence.
  return { primary, secondary, ink: TONE_INK[state.tone], short: state.health === "running" && state.tone === "warning" };
}

/** What each row's cells print, worked out once per read and not once per render. */
interface RowView {
  health: ServiceHealth;
  name: string;
  realName?: string;
  runs: string;
  runsDetail: string;
  ports: PortSummary;
  portDetail: boolean;
  state: ReturnType<typeof stateLines>;
  canRegister: boolean;
}
const views = computed(() => {
  const map = new Map<string, RowView>();
  for (const row of rows.value) {
    const ports = summarizePorts(row.ports);
    map.set(row.id, {
      health: healthOf(row.health),
      name: row.title || row.name,
      realName: realName(row),
      runs: supervisorLabel(row),
      runsDetail: runsDetail(row),
      ports,
      portDetail: hasPortDetail(row, ports),
      state: stateLines(row),
      canRegister: !!registerRequest(row),
    });
  }
  return map;
});
function view(row: FleetService): RowView {
  return views.value.get(row.id)!;
}

/** Counts for each group row, by group key. */
const groupSummaries = computed(() => {
  const map = new Map<string, ReturnType<typeof serviceGroupSummary>>();
  const keyOf = groupKeyFn.value;
  if (!keyOf) return map;
  const buckets = new Map<string, FleetService[]>();
  for (const row of rows.value) {
    const key = keyOf(row);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(row);
    else buckets.set(key, [row]);
  }
  for (const [key, bucket] of buckets) map.set(key, serviceGroupSummary(bucket));
  return map;
});

const expandedPorts = ref(new Set<string>());
/** Long-lived UDP sockets in the ephemeral range, which the agent lists apart from the ports. */
function highUdp(row: FleetService): string {
  return summarizePorts(row.udp_high ?? [], Infinity)
    .all.flatMap((group) => group.ports)
    .join(", ");
}

function togglePorts(id: string): void {
  const next = new Set(expandedPorts.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  expandedPorts.value = next;
}

/* --------------------------------- grouping -------------------------------- */

const collapsedGroups = ref(new Set<string>());
const activeGroupBy = computed(() => (fleet.value ? groupBy.value : "none"));
const kindKeys = computed(() => (activeGroupBy.value === "kind" ? kindGroupKeys(rows.value) : new Map<string, string>()));
const groupKeyFn = computed(() => {
  if (activeGroupBy.value === "kind") return (row: FleetService) => kindKeys.value.get(row.id) ?? OTHER_GROUP;
  if (activeGroupBy.value === "machine") return (row: FleetService) => row.node_id;
  return undefined;
});

function groupTitle(group: RowGroup<FleetService>): string {
  const first = group.rows[0];
  if (activeGroupBy.value === "machine") return first?.node_name || first?.node_id || group.key;
  if (group.key === OTHER_GROUP) return t("fleet.services.groupRow.other");
  return first?.title || first?.name || group.key;
}

function groupCount(group: RowGroup<FleetService>): string {
  const summary = groupSummaries.value.get(group.key) ?? serviceGroupSummary(group.rows);
  if (activeGroupBy.value === "machine") return t("fleet.services.groupRow.services", { n: summary.services }, summary.services);
  const machines = t("fleet.services.groupRow.machines", { n: summary.machines }, summary.machines);
  if (summary.services === summary.machines) return machines;
  return t("fleet.services.groupRow.both", { machines, services: t("fleet.services.groupRow.services", { n: summary.services }, summary.services) });
}

/* --------------------------------- columns --------------------------------- */

const canRegister = computed(() => auth.can("workload:admin") && !confined.value);

const columns = computed<DataTableColumn<FleetService>[]>(() => [
  { key: "service", label: t("fleet.services.columns.service"), sortable: true, value: (row) => row.title || row.name, class: "[--pin-max:24rem] md:w-[30%] max-md:[--pin-share:max(38vw,min(50vw,12rem))]" },
  ...(fleet.value ? [{ key: "machine", label: t("fleet.services.columns.machine"), sortable: true, value: (row: FleetService) => row.node_name || row.node_id }] : []),
  // State sits before how it runs and the ports: at 768 px the table scrolls sideways, and what is broken and where has to be in view before that.
  { key: "state", label: t("fleet.services.columns.state"), sortable: true, value: (row) => healthRank(row.health) },
  { key: "runs", label: t("fleet.services.columns.runs"), value: supervisorLabel },
  { key: "ports", label: t("fleet.services.columns.ports") },
  // 44 px on a phone: the menu trigger, no padding around it.
  ...(canRegister.value ? [{ key: "actions", label: "", class: "w-12 max-md:w-11 max-md:px-0", pin: "end" as const }] : []),
]);

/* -------------------------------- registering ------------------------------ */

const registerTarget = ref<FleetService | null>(null);
const registerOpen = ref(false);
const registering = ref(false);

const root = ref<HTMLElement | null>(null);

/**
 * Where focus goes when the dialog closes. After a cancel the row's menu is
 * still there. After registering it is gone with the action, so focus lands
 * on the row's first control, or on the search when the row has none, never
 * on the page body.
 */
function registerReturnFocus(): HTMLElement | null {
  const id = registerTarget.value?.id;
  const row = id ? root.value?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(id)}"]`) : null;
  return row?.querySelector<HTMLElement>("[data-testid=row-menu]") ?? row?.querySelector<HTMLElement>("a, button") ?? root.value?.querySelector<HTMLElement>("[data-testid=service-search]") ?? null;
}

function askRegister(row: FleetService): void {
  registerTarget.value = row;
  registerOpen.value = true;
}

async function confirmRegister(): Promise<void> {
  const row = registerTarget.value;
  const request = row && registerRequest(row);
  if (!row || !request) return;
  registering.value = true;
  try {
    await api.cloud.adopt(request);
    registerOpen.value = false;
    toast.success(t("fleet.services.register.done", { name: row.title || row.name }));
    emit("registered");
    await report.refresh();
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
  } finally {
    registering.value = false;
  }
}

/* ---------------------------------- empty ---------------------------------- */

/** No machine in view has ever sent a list: an empty table then means "not told", not "nothing runs". */
const neverReported = computed(() => coverage.value.machines > 0 && coverage.value.silent.length === coverage.value.machines);
const hiddenSystem = computed(() => (showSystem.value ? 0 : (totals.value?.system ?? 0)));
const hasData = computed(() => report.data.value !== undefined);
const showHead = computed(() => hasData.value && (all.value.length > 0 || filtering.value || (totals.value?.system ?? 0) > 0));
</script>

<template>
  <section
    ref="root"
    class="space-y-3 [&_tr[data-active]>td]:shadow-[inset_0_2px_0_var(--ring),inset_0_-2px_0_var(--ring)]"
    :aria-label="t('fleet.services.label')"
    data-testid="service-roster"
  >
    <template v-if="hasData">
      <!-- What is broken, and whether the list is whole. The counts are the state filter. -->
      <div class="space-y-2">
        <div v-if="showHead" class="flex flex-wrap items-center gap-x-3 gap-y-2">
          <!-- On a phone the counts are one strip that scrolls sideways, edge to edge: wrapped, six 44 px buttons took three rows above the table. -->
          <div
            data-lead
            class="flex items-center gap-1.5 max-sm:-mx-4 max-sm:w-screen max-sm:overflow-x-auto max-sm:px-4 max-sm:[scrollbar-width:none] sm:flex-wrap max-sm:[&::-webkit-scrollbar]:hidden"
            role="group"
            :aria-label="t('fleet.services.health.label')"
            data-testid="service-health-filter"
          >
            <button
              type="button"
              :class="cn(
                'inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11',
                health === 'all' ? 'border-foreground/25 bg-muted font-medium text-foreground' : 'border-border text-muted-foreground hover:text-foreground',
              )"
              :aria-pressed="health === 'all'"
              @click="health = 'all'"
            >
              {{ t("fleet.services.health.all") }}
              <span class="tabular">{{ formatCount(narrowed.length) }}</span>
            </button>
            <button
              v-for="state in healthChips"
              :key="state"
              type="button"
              :class="cn(
                'inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11',
                health === state ? 'border-foreground/25 bg-muted font-medium' : 'border-border hover:bg-muted/50',
                state === 'failed' && counts[state] > 0 ? 'font-medium text-destructive' : state === 'flapping' && counts[state] > 0 ? 'font-medium text-warning-text' : health === state ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
              )"
              :aria-pressed="health === state"
              :data-health="state"
              @click="toggleHealth(state)"
            >
              <component :is="HEALTH_ICON[state]" v-if="HEALTH_ICON[state] && state !== 'unknown'" class="size-3.5" aria-hidden="true" />
              {{ t(`fleet.services.health.${state}`) }}
              <span class="tabular">{{ formatCount(counts[state]) }}</span>
            </button>
          </div>
          <p v-if="unmanaged" class="text-xs text-muted-foreground" data-testid="service-unmanaged">
            {{ t("fleet.services.unmanaged", { n: formatCount(unmanaged) }) }}
          </p>
        </div>
        <ServiceCoverageLine :coverage="coverage" :scope="fleet ? 'fleet' : 'node'" :confined="confined" :now="now" />
      </div>

      <!-- What the list shows. Every control is in the address. -->
      <div v-if="showHead" class="flex flex-wrap items-center gap-2">
        <div class="relative min-w-0 flex-[1_1_16rem] max-sm:basis-full">
          <Search class="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            v-model="search"
            class="pl-8 pr-8"
            type="search"
            :aria-label="t('fleet.services.search.label')"
            :placeholder="t('fleet.services.search.placeholder')"
            data-testid="service-search"
          />
          <button
            v-if="search"
            type="button"
            class="touch-target absolute right-2 top-1/2 -translate-y-1/2 rounded-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            :aria-label="t('common.table.clearSearch')"
            @click="search = ''"
          >
            <X class="size-4" aria-hidden="true" />
          </button>
        </div>
        <Select v-model="categoryChoice">
          <SelectTrigger class="w-[calc(50%-0.25rem)] sm:w-44" :aria-label="t('fleet.services.category.label')">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem :value="ALL_CATEGORIES">{{ t("fleet.services.category.all") }}</SelectItem>
            <SelectItem v-for="entry in categories" :key="entry.category" :value="entry.category">
              {{ categoryLabel(entry.category) }} ({{ formatCount(entry.count) }})
            </SelectItem>
          </SelectContent>
        </Select>
        <Select v-if="fleet" v-model="groupBy">
          <SelectTrigger class="w-[calc(50%-0.25rem)] sm:w-auto sm:min-w-44" :aria-label="t('fleet.services.groupBy.label')">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="by in SERVICE_GROUP_BYS" :key="by" :value="by">{{ t(`fleet.services.groupBy.${by}`) }}</SelectItem>
          </SelectContent>
        </Select>
        <label class="inline-flex h-9 cursor-pointer items-center gap-2 text-sm text-foreground pointer-coarse:min-h-11">
          <Switch v-model="showSystem" data-testid="service-system-switch" />
          <span>
            {{ t("fleet.services.system.label") }}
            <span class="tabular text-muted-foreground">({{ formatCount(totals?.system ?? 0) }})</span>
          </span>
        </label>
      </div>

      <p v-if="filtering && rows.length > 0" class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span class="tabular">{{ t("fleet.services.shown", { shown: formatCount(rows.length), total: formatCount(all.length) }) }}</span>
        <button
          type="button"
          class="inline-flex min-h-6 items-center rounded-sm text-foreground underline decoration-dotted underline-offset-2 outline-none hover:decoration-solid focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
          @click="clearFilters"
        >
          {{ t("fleet.services.clearFilters") }}
        </button>
      </p>
    </template>

    <p v-if="linkNote" class="flex items-start gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-foreground" role="status" data-testid="service-link-note">
      <CircleHelp class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span class="min-w-0 flex-1">{{ t(`fleet.services.linked.${linkNote}`) }}</span>
      <button
        type="button"
        class="touch-target rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        :aria-label="t('fleet.services.linked.dismiss')"
        @click="closeLinkNote"
      >
        <X class="size-4" aria-hidden="true" />
      </button>
    </p>

    <DataTable
      ref="table"
      v-model:collapsed-groups="collapsedGroups"
      :active-row-id="markedRow"
      :state-key="source.stateKey"
      :columns="columns"
      :rows="rows"
      :row-key="(row) => row.id"
      :loading="report.loading.value"
      :error="report.error.value ?? null"
      :has-data="hasData"
      :skeleton-rows="8"
      :page-size="rows.length > PAGE_SIZE ? PAGE_SIZE : 0"
      :show-summary="false"
      :group-key="groupKeyFn"
      :row-expanded="(row) => expandedPorts.has(row.id)"
      @retry="report.refresh"
    >
      <template #empty>
        <EmptyState v-if="filtering" :icon="Search" :title="t('fleet.services.empty.noMatchTitle')" :description="hiddenSystem ? t('fleet.services.empty.noMatchSystem', { n: formatCount(hiddenSystem) }) : t('fleet.services.empty.noMatch')">
          <div class="flex flex-wrap justify-center gap-2">
            <Button variant="outline" size="sm" type="button" @click="clearFilters">
              <X aria-hidden="true" />
              {{ t("fleet.services.clearFilters") }}
            </Button>
            <Button v-if="hiddenSystem" variant="outline" size="sm" type="button" @click="showSystem = true">
              {{ t("fleet.services.system.show") }}
            </Button>
          </div>
        </EmptyState>
        <EmptyState
          v-else-if="neverReported"
          :icon="Server"
          :title="fleet ? t('fleet.services.empty.neverFleetTitle') : t('fleet.services.empty.neverNodeTitle')"
          :description="t('fleet.services.empty.never', { version: SERVICE_AGENT_FLOOR })"
        />
        <EmptyState v-else :icon="Server" :title="t('fleet.services.empty.noneTitle')" :description="hiddenSystem ? t('fleet.services.empty.noneSystem', { n: formatCount(hiddenSystem) }) : t('fleet.services.empty.none')">
          <Button v-if="hiddenSystem" variant="outline" size="sm" type="button" @click="showSystem = true">
            {{ t("fleet.services.system.show") }}
          </Button>
        </EmptyState>
      </template>

      <template #group="{ group }">
        <span class="max-w-[60vw] truncate font-medium text-foreground md:max-w-md">{{ groupTitle(group) }}</span>
        <span class="tabular text-muted-foreground">{{ groupCount(group) }}</span>
        <span v-if="groupSummaries.get(group.key)?.failed" class="font-medium text-destructive">
          {{ t("fleet.services.groupRow.failed", { n: groupSummaries.get(group.key)?.failed }) }}
        </span>
        <span v-if="groupSummaries.get(group.key)?.flapping" class="font-medium text-warning-text">
          {{ t("fleet.services.groupRow.flapping", { n: groupSummaries.get(group.key)?.flapping }) }}
        </span>
        <span v-if="groupSummaries.get(group.key)?.unknown" class="text-muted-foreground">
          {{ t("fleet.services.groupRow.unknown", { n: groupSummaries.get(group.key)?.unknown }) }}
        </span>
      </template>

      <!-- The state's mark rides with the name: on a phone the name is the pinned column, and the state column is off screen. -->
      <template #cell-service="{ row }">
        <div class="flex min-w-0 items-start gap-2" :data-health="view(row).health">
          <span :class="cn('flex h-5 w-4 shrink-0 items-center justify-center', GLYPH_INK[view(row).health])">
            <component :is="HEALTH_ICON[view(row).health]" v-if="HEALTH_ICON[view(row).health]" class="size-4" aria-hidden="true" />
            <span v-else :class="cn('size-2 rounded-full', view(row).health !== 'running' ? 'border border-control-border' : view(row).state.short ? 'bg-warning' : 'bg-success')" aria-hidden="true" />
            <span class="sr-only">{{ t(`fleet.services.health.${view(row).health}`) }}</span>
          </span>
          <div class="min-w-0">
            <p class="flex min-w-0 items-center gap-2">
              <span class="truncate font-medium text-foreground" :title="view(row).name">{{ view(row).name }}</span>
              <span v-if="row.ownership === 'declared'" class="shrink-0 rounded-sm border border-border px-1 text-xs leading-4 text-muted-foreground max-md:hidden">
                {{ t("fleet.services.registered") }}
              </span>
            </p>
            <p v-if="view(row).realName" class="truncate font-mono text-xs text-muted-foreground" :title="view(row).realName">{{ view(row).realName }}</p>
            <!-- Beside the name and not in the state column, which is off screen on a phone. -->
            <RouterLink
              v-for="mark in marks.get(row.id) ?? []"
              :key="mark.incidentId"
              :to="mark.to"
              class="flex w-fit items-center rounded-sm py-0.5 text-xs font-medium text-foreground underline decoration-dotted underline-offset-2 outline-none hover:decoration-solid focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
              :aria-label="t('fleet.services.incident.label', { mark: markLabel(mark), name: view(row).name })"
              data-testid="service-incident"
            >
              {{ markLabel(mark) }}
            </RouterLink>
          </div>
        </div>
      </template>

      <template #cell-machine="{ row }">
        <RouterLink
          :to="{ path: `/nodes/${encodeURIComponent(row.node_id)}`, query: { view: 'services' } }"
          class="block max-w-48 truncate rounded-sm py-0.5 text-foreground underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
          :title="row.node_name || row.node_id"
        >
          {{ row.node_name || row.node_id }}
        </RouterLink>
      </template>

      <template #cell-runs="{ row }">
        <p :class="cn('whitespace-nowrap', isUnmanaged(row) && 'text-muted-foreground')">{{ view(row).runs }}</p>
        <p v-if="view(row).runsDetail" :class="cn('max-w-40 truncate text-xs text-muted-foreground', (row.supervisor === 'compose' || row.supervisor === 'container') && 'font-mono')" :title="view(row).runsDetail">
          {{ view(row).runsDetail }}
        </p>
      </template>

      <template #cell-ports="{ row }">
        <div v-if="view(row).ports.shown.length" class="space-y-0.5">
          <p v-for="group in view(row).ports.shown" :key="group.reach" class="flex flex-wrap items-center gap-x-1.5" :data-reach="group.reach">
            <component :is="REACH_ICON[group.reach]" class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span class="font-mono text-xs tabular text-foreground">{{ group.ports.join(", ") }}</span>
            <span class="text-xs text-muted-foreground">{{ t(`fleet.services.ports.reach.${group.reach}`) }}</span>
          </p>
        </div>
        <span v-else class="text-xs text-muted-foreground">
          {{ row.exposure === "unknown" ? t("fleet.services.ports.unknown") : t("fleet.services.ports.none") }}
        </span>
        <button
          v-if="view(row).portDetail"
          type="button"
          class="flex min-h-6 min-w-6 items-center rounded-sm text-xs text-foreground underline decoration-dotted underline-offset-2 outline-none hover:decoration-solid focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
          :aria-expanded="expandedPorts.has(row.id)"
          :aria-label="t('fleet.services.ports.showAll', { name: view(row).name })"
          @click="togglePorts(row.id)"
        >
          {{ view(row).ports.more > 0 ? t("fleet.services.ports.more", { n: view(row).ports.more }) : t("fleet.services.ports.all") }}
        </button>
      </template>

      <template #cell-state="{ row }">
        <p :class="view(row).state.ink">{{ view(row).state.primary }}</p>
        <p v-if="view(row).state.secondary" class="text-xs text-muted-foreground">{{ view(row).state.secondary }}</p>
      </template>

      <template #cell-actions="{ row }">
        <RowMenu
          v-if="view(row).canRegister"
          :name="view(row).name"
          :items="[{ key: 'register', label: t('fleet.services.register.action'), icon: BookmarkPlus, run: () => askRegister(row) }]"
        />
      </template>

      <template #row-detail="{ row }">
        <div class="space-y-2 pt-1 text-xs" data-testid="service-ports-detail">
          <dl class="grid gap-x-4 gap-y-1 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <template v-for="group in view(row).ports.all" :key="group.reach">
              <dt class="flex items-center gap-1.5 text-muted-foreground">
                <component :is="REACH_ICON[group.reach]" class="size-3.5 shrink-0" aria-hidden="true" />
                {{ t(`fleet.services.ports.reach.${group.reach}`) }}
              </dt>
              <dd class="min-w-0 break-words font-mono tabular text-foreground">{{ group.ports.join(", ") }}</dd>
            </template>
            <template v-if="row.udp_high?.length">
              <dt class="text-muted-foreground">{{ t("fleet.services.ports.udpHigh") }}</dt>
              <dd class="min-w-0 break-words font-mono tabular text-foreground">{{ highUdp(row) }}</dd>
            </template>
            <template v-if="view(row).ports.unread.length">
              <dt class="text-muted-foreground">{{ t("fleet.services.ports.unread") }}</dt>
              <dd class="min-w-0 break-words font-mono text-foreground">{{ view(row).ports.unread.join(", ") }}</dd>
            </template>
          </dl>
          <p v-if="row.truncated" class="text-warning-text">{{ t("fleet.services.ports.truncated") }}</p>
          <p class="text-muted-foreground">{{ t("fleet.services.ports.reachNote") }}</p>
        </div>
      </template>
    </DataTable>

    <ConfirmDialog
      v-model:open="registerOpen"
      variant="default"
      :title="t('fleet.services.register.title', { name: registerTarget?.title || registerTarget?.name || '' })"
      :description="t('fleet.services.register.description', { name: plainName(registerTarget), machine: registerTarget?.node_name || registerTarget?.node_id || '' })"
      :confirm-label="t('fleet.services.register.confirm')"
      :pending="registering"
      :return-focus="registerReturnFocus"
      @confirm="confirmRegister"
    />
  </section>
</template>
