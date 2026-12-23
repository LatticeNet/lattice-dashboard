<script setup lang="ts">
/**
 * What runs on the fleet, or on one node, and whether it is still what an
 * operator signed (design 35, slices S1 and S3).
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
 * itself. The query, state, category and grouping are worked out here and kept
 * in the address under the state key; system parts are asked from the server.
 *
 * The query field speaks the list query (serviceQuery.ts names the fields).
 * The state chips, the category and the grouping are shortcuts beside it: they
 * apply to what the query keeps, and the counts on the chips count that.
 *
 * A row that an open incident is about says so in words beside its name and
 * leads to the incident. A link can name one row (`<state key>.row`): the
 * list then opens whatever hides it, scrolls to it and marks it for a moment.
 *
 * What differs from its signature follows what is broken, and its state cell
 * says in one line what is different; pressing that line opens the decision.
 * The dialogs hold the requests (ServiceReviewDialog, ServiceBulkSignDialog,
 * ServiceBaselineDialog); this list opens them with the rows as they are at
 * that moment and reads again when they are done. Nothing here changes a
 * machine. A session that may not sign sees the same and has no action.
 */
import { computed, nextTick, onScopeDispose, ref, shallowRef, watch, type Component } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink } from "vue-router";
import { Archive, CircleHelp, CircleX, Diff, FileText, Globe, ListChecks, LoaderCircle, Network, PenLine, RotateCw, Search, SearchX, Server, Trash2, Undo2, X } from "lucide-vue-next";

import { api, type FleetService, type GroupView, type Incident, type Node, type ServiceHealth } from "@/lib/api";
import { useAsyncData, type AsyncData } from "@/composables/useAsyncData";
import { useListQuery, useQueryText } from "@/composables/useListQuery";
import { rowSelector } from "@/composables/routeOpenModel";
import { useOwnedRoute } from "@/composables/useOwnedRoute";
import { useProof } from "@/composables/useProof";
import { bindQueryParam } from "@/composables/useQueryParam";
import { formatAge, formatCount } from "@/lib/format";
import { withoutSorts } from "@/lib/query/syntax";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth";
import { activeIncidentsQuery, marksNotice, serviceMarks, type ServiceMark } from "@/views/fleet/attentionModel";

import ConfirmDialog from "@/components/common/ConfirmDialog.vue";
import DataTable, { type DataTableColumn } from "@/components/common/DataTable.vue";
import EmptyState from "@/components/common/EmptyState.vue";
import ListQueryBar from "@/components/common/ListQueryBar.vue";
import RowMenu, { type RowMenuItem } from "@/components/common/RowMenu.vue";
import type { RowGroup } from "@/components/common/tableGroupModel";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

import {
  MAX_SIGNED,
  changesOf,
  keptSelection,
  mainAction,
  rowActions,
  signBlock,
  unexpectedPorts,
  unknownReason,
  type LedgerAction,
} from "./serviceBalanceModel";
import ServiceBaselineDialog from "./ServiceBaselineDialog.vue";
import ServiceBulkSignDialog from "./ServiceBulkSignDialog.vue";
import ServiceCoverageLine from "./ServiceCoverageLine.vue";
import ServiceReviewDialog from "./ServiceReviewDialog.vue";
import ServiceSignedLine from "./ServiceSignedLine.vue";
import { SERVICE_QUERY_EXAMPLES, SERVICE_QUERY_SAMPLES, plainTextQuery, queryNeeds, queryPending, serviceQuerySchema } from "./serviceQuery";
import {
  HEALTH_ORDER,
  OFF_BALANCES,
  OTHER_GROUP,
  SERVICE_AGENT_FLOOR,
  SERVICE_GROUP_BYS,
  balanceCounts,
  balanceFilterCodec,
  categoriesOf,
  categoryCodec,
  filterServices,
  groupByCodec,
  hasPortDetail,
  healthCounts,
  healthFilterCodec,
  healthOf,
  isFiltering,
  isGone,
  isHiddenPart,
  isUnmanaged,
  kindGroupKeys,
  knownSupervisor,
  narrowServices,
  realName,
  offBalance,
  serviceGroupSummary,
  serviceListParams,
  serviceRank,
  serviceRowCodec,
  serviceSearchCodec,
  serviceState,
  serviceUser,
  sortServices,
  summarizeCoverage,
  summarizePorts,
  systemParts,
  type BalanceFilter,
  type HealthFilter,
  type OffBalance,
  type PortReach,
  type PortSummary,
  type ServiceState,
} from "./serviceRosterModel";
import { useLinkedRow } from "./useLinkedRow";
import { useSigningWords } from "./useSigningWords";
import { SERVICE_POLL_MS, useServiceReport, type ServiceReportSource } from "./useServiceReport";

const props = defineProps<{
  /** One node's services. Left out, the fleet's, with a machine column and grouping. */
  nodeId?: string;
  /** The page's own read, when the page prints its totals. Left out, the list reads for itself. */
  source?: ServiceReportSource;
  /** The fleet's nodes, so a service can be found by its machine's tag, group, region or provider. Left out, those fields are too. */
  nodes?: Pick<AsyncData<Node[]>, "data" | "error">;
}>();

const { t, te, locale } = useI18n();
const auth = useAuthStore();
const words = useSigningWords();

const source = props.source ?? useServiceReport({ nodeId: () => props.nodeId });
const { report, showSystem, confined } = source;
const fleet = computed(() => !props.nodeId);

/* ------------------------------ address state ----------------------------- */

const owned = useOwnedRoute();
const params = serviceListParams(source.stateKey);
const search = bindQueryParam(owned, params.q, serviceSearchCodec);
const health = bindQueryParam(owned, params.health, healthFilterCodec);
const balance = bindQueryParam(owned, params.balance, balanceFilterCodec);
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
/** Turning system parts off hides them at once; the next read stops asking for them. The signed ones stay. */
const all = computed(() => (report.data.value?.services ?? []).filter((row) => !isHiddenPart(row, showSystem.value)));
/** Ordered once per read, so a keystroke filters rows and sorts nothing. */
const ordered = computed(() => sortServices(all.value));
const filter = computed(() => ({ health: health.value, category: category.value, balance: balance.value }));
const counts = computed(() => healthCounts(narrowed.value));
const balances = computed(() => balanceCounts(narrowed.value));
/** Processes that belong to no unit and no container, among the rows the counts are over. Counted, never an error. */
const unmanaged = computed(() => narrowed.value.filter(isUnmanaged).length);
const categories = computed(() => categoriesOf(all.value));
const coverage = computed(() => summarizeCoverage(report.data.value?.coverage ?? []));
const now = computed(() => report.lastUpdated.value ?? Date.now());

/** The states offered above the table: the ones that hold something, and the one chosen. */
const healthChips = computed(() => HEALTH_ORDER.filter((state) => counts.value[state] > 0 || health.value === state));

/** The balances offered beside them: the ones that ask for a decision and hold something, and the one chosen. */
const balanceChips = computed<Exclude<BalanceFilter, "all">[]>(() => {
  const chosen = balance.value;
  const off: Exclude<BalanceFilter, "all">[] = OFF_BALANCES.filter((state) => balances.value[state] > 0 || chosen === state);
  return chosen === "all" || off.includes(chosen) ? off : [...off, chosen];
});

/** One choice among all the chips, so the number on a chip is the number of rows it shows. */
function toggleHealth(state: HealthFilter): void {
  health.value = health.value === state ? "all" : state;
  balance.value = "all";
}
function toggleBalance(state: BalanceFilter): void {
  balance.value = balance.value === state ? "all" : state;
  health.value = "all";
}

const allStates = computed(() => health.value === "all" && balance.value === "all");
function showAllStates(): void {
  health.value = "all";
  balance.value = "all";
}

function clearFilters(): void {
  // One write: three bound keys written in one tick build on each other (useOwnedRoute).
  queryText.value = "";
  search.value = "";
  health.value = "all";
  balance.value = "all";
  category.value = "";
}

function categoryLabel(value: string): string {
  const key = `fleet.services.category.names.${value}`;
  return te(key) ? t(key) : value;
}

/* -------------------------------- incidents -------------------------------- */

const canReadIncidents = auth.can("monitor:read");
const incidents = useAsyncData<Incident[]>(
  (signal) => api.incidents.list(activeIncidentsQuery(props.nodeId), { signal }).then((answer) => answer.incidents ?? []),
  { immediate: canReadIncidents, pollInterval: canReadIncidents ? SERVICE_POLL_MS : 0 },
);
const marks = computed(() => serviceMarks(incidents.data.value ?? []));
const incidentsProof = useProof(incidents);
/** The marks are an extra: a failed read costs one line and nothing else of the list. */
const incidentsNotice = computed(() => {
  const { state, error, observedAt } = incidentsProof.value;
  const notice = marksNotice(state);
  if (notice === "failed") return t("fleet.services.incident.failed", { reason: error ?? "" });
  return notice === "stale" ? t("fleet.services.incident.stale", { age: formatAge(Date.now() - (observedAt ?? 0), locale.value) }) : "";
});

/** The ports nobody signed that an open incident names on the row. */
function unexpectedOn(row: FleetService): string | undefined {
  return marks.value.get(row.id)?.find((mark) => mark.unexpected !== undefined)?.unexpected;
}

function markLabel(mark: ServiceMark): string {
  if (mark.about === "certificate") return t("fleet.services.incident.certificate");
  return mark.acknowledged ? t("fleet.services.incident.acknowledged") : t("fleet.services.incident.open");
}

/* ---------------------------------- query --------------------------------- */

const canReadGroups = fleet.value && !!props.nodes && auth.can("group:read");
const groups = useAsyncData<GroupView[]>((signal) => api.groups.list({ signal }).then((answer) => answer.groups ?? []), { immediate: canReadGroups });
const groupNames = computed(() => new Map((groups.data.value ?? []).map((group) => [group.id, group.name] as const)));
const nodesById = computed(() => new Map((props.nodes?.data.value ?? []).map((node) => [node.id, node] as const)));

// The machines, the group names and the marks are read when the query runs, so it follows lists that load later.
const querySchema = serviceQuerySchema({
  fleet: fleet.value
    ? {
        nodeOf: props.nodes && ((row) => nodesById.value.get(row.node_id)),
        groupName: canReadGroups ? (id) => groupNames.value.get(id) : undefined,
      }
    : undefined,
  incident: canReadIncidents ? (row) => (incidents.data.value ? marks.value.has(row.id) : undefined) : undefined,
  unexpected: canReadIncidents ? (row) => (incidents.data.value ? unexpectedOn(row) !== undefined : undefined) : undefined,
});
const queryText = useQueryText(search);
const query = useListQuery(ordered, querySchema, queryText);
/** What the query and the category keep: what the state counts are over. */
const narrowed = computed(() => narrowServices(query.rows.value, filter.value));
/** The rows on the page: broken first unless the query sorts. */
const rows = computed(() => filterServices(query.rows.value, filter.value));
const shortcuts = computed(() => isFiltering(filter.value));
const filtering = computed(() => query.filtering.value || shortcuts.value);
/** The rows answer an earlier query: dimmed, and nothing in them can be pressed. An empty list keeps its buttons. */
const staleRows = computed(() => query.invalid.value && rows.value.length > 0);

// The first address may hold plain text that is a mistake as a query, such as an image and its tag.
let checkedPlainText = false;
watch(
  () => report.data.value,
  (data) => {
    if (!data || checkedPlainText) return;
    checkedPlainText = true;
    const plain = plainTextQuery(queryText.value, data.services, querySchema);
    if (plain) queryText.value = plain;
  },
  { immediate: true },
);

const examples = computed(() =>
  SERVICE_QUERY_EXAMPLES.filter((example) => fleet.value || !example.fleet).map((example) => ({ query: example.query, note: t(`fleet.services.query.examples.${example.key}`) })),
);
const help = computed(() => ({
  samples: SERVICE_QUERY_SAMPLES,
  word: t("fleet.services.query.help.word"),
  precedence: t("fleet.services.query.help.precedence"),
  missing: t("fleet.services.query.help.missing", { negated: "-up<1d", plain: "up>=1d" }),
}));

const SORT_COLUMN: Readonly<Record<string, string>> = { name: "service", node: "machine", state: "state" };
const sortMark = computed(() => {
  const first = query.active.value.sorts[0];
  const column = first && SORT_COLUMN[first.field.key];
  return column ? { key: column, dir: first.desc ? ("desc" as const) : ("asc" as const) } : null;
});

const needs = computed(() => queryNeeds(query.active.value.source));
const system = computed(() => systemParts(report.data.value, showSystem.value, report.loading.value || report.refreshing.value));
/** The query or the category asks for system parts and they are not in the list: said in words, never as an empty list. */
const systemNote = computed(() => {
  if (system.value === "none" || system.value === "here" || !(needs.value.system || category.value === "system")) return "";
  return t(`fleet.services.query.system.${system.value}`, { n: formatCount(totals.value?.system ?? 0) });
});
/** A query over the machines finds nothing until the list of machines was read. */
const machinesNote = computed(() => {
  if (!props.nodes || !needs.value.machine) return "";
  if (!props.nodes.data.value) {
    const failure = props.nodes.error.value;
    return failure ? t("fleet.services.query.machinesNotRead", { reason: failure.message }) : t("fleet.services.query.machinesReading");
  }
  return needs.value.group && groups.error.value && !groups.data.value ? t("fleet.services.query.groupsNotRead", { reason: groups.error.value.message }) : "";
});

/**
 * The notices stand above the table when the table's own empty state does not:
 * over rows, and over a failed read, which keeps the old table and its banner
 * even when no row matches.
 */
const noticesAbove = computed(() => rows.value.length > 0 || !!report.error.value);

/* --------------------------- a row opened by link --------------------------- */

const MARKED_MS = 6_000;
const SEARCH_FIELD = "[data-testid=service-query-field]";
const linkedRow = bindQueryParam(owned, params.row, serviceRowCodec);
const table = shallowRef<{ revealRow: (key: string) => boolean } | null>(null);
const markedRow = ref<string | null>(null);
let unmark: ReturnType<typeof setTimeout> | undefined;
onScopeDispose(() => clearTimeout(unmark));

/** The key leaves the address with the mark, so changing layers and coming back does not jump to the row again. */
function endLink(): void {
  clearTimeout(unmark);
  markedRow.value = null;
  linkedRow.value = "";
}

/** For an action that goes away with its notice: the focus would fall to the page. */
function focusSearch(): void {
  root.value?.querySelector<HTMLElement>(SEARCH_FIELD)?.focus();
}

function closeLinkNote(): void {
  linkNote.value = null;
  endLink();
  focusSearch();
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

const pending = computed(() =>
  queryPending(needs.value, { nodes: props.nodes, groups: canReadGroups ? groups : undefined, incidents: canReadIncidents ? incidents : undefined }),
);
const { note: linkNote } = useLinkedRow({ owned, id: linkedRow, report, showSystem, rows, unread: query.stale, pending, clearFilters, show: (id) => void showLinkedRow(id) });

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
const OFF_ICON: Record<string, Component> = { drifted: Diff, gone: SearchX, returned: Undo2 } satisfies Record<OffBalance, Component>;
const isOff = (state: string): state is OffBalance => state in OFF_ICON;
const isBroken = (row: FleetService): boolean => !isGone(row) && ["failed", "flapping"].includes(healthOf(row.health));
/** The row's mark is the one of what differs, unless the service is broken as well. */
const offGlyph = (row: FleetService): boolean => isOff(row.balance) && !isBroken(row);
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

function failureWords(state: ServiceState): string {
  const reason = state.reason;
  if (!reason) return "";
  if (reason.kind === "exitCode") return t("fleet.services.state.exitCode", { code: reason.code });
  return reason.kind === "result" ? t(`fleet.services.state.result.${reason.result}`) : reason.text;
}

/** The state in words: what an operator would say, with the number that matters. */
function stateLines(row: FleetService): { primary: string; secondary: string; ink: string; short: boolean } {
  if (unknownReason(row, now.value) === "idle") return { primary: t("fleet.services.signing.line.idle"), secondary: "", ink: TONE_INK.muted, short: false };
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

/** What differs from the signature, in one line that opens the decision. Undefined for a row that asks for none. */
interface SigningLine {
  text: string;
  /** How many more differences the dialog has. */
  more: number;
  /** Under the line, in place of the state of a service that has none. */
  detail?: string;
  /** For the tooltip and a screen reader: every difference. */
  whole: string;
}
function signingLine(row: FleetService): SigningLine | undefined {
  const line = (text: string, over: Partial<SigningLine> = {}): SigningLine => ({ text, more: 0, whole: text, ...over });
  const off = offBalance(row);
  const date = words.day(row.declaration?.signed_at);
  if (off === "gone") {
    const checked = age(row.observed_at);
    return line(t("fleet.services.signing.balance.gone"), {
      detail: checked ? t("fleet.services.signing.line.goneChecked", { date, age: checked }) : t("fleet.services.signing.line.goneSigned", { date }),
    });
  }
  if (off === "returned") return line(t("fleet.services.signing.balance.returned"), { detail: t("fleet.services.signing.line.returned", { date }) });
  if (off === "drifted") {
    const changes = changesOf(row.drift ?? []).map(words.change);
    if (!changes.length) return line(t("fleet.services.signing.balance.drifted"));
    return line(t("fleet.services.signing.line.drifted", { change: changes[0]! }), {
      more: changes.length - 1,
      whole: t("fleet.services.signing.line.drifted", { change: changes.join(t("fleet.services.listJoin")) }),
    });
  }
  const unexpected = unexpectedOn(row);
  if (unexpected === undefined) return undefined;
  const { ports, more } = unexpectedPorts(unexpected);
  const names = ports.map(({ port, reach }) => t("fleet.services.signing.portAt", { port, reach: t(`fleet.services.ports.reach.${reach}`) }));
  if (!names.length) return line(t("fleet.services.signing.home.unexpected"));
  return line(t("fleet.services.signing.line.unexpected", { port: names[0]! }), {
    more: names.length - 1 + more,
    whole: t("fleet.services.signing.line.unexpected", { port: names.join(t("fleet.services.listJoin")) }),
  });
}

/** What a row's cells print, worked out when the row is first drawn and kept until the next read, so typing costs only the rows on the page. */
interface RowView {
  health: ServiceHealth;
  name: string;
  realName?: string;
  runs: string;
  runsDetail: string;
  ports: PortSummary;
  portDetail: boolean;
  state: ReturnType<typeof stateLines>;
  signing?: SigningLine;
}
function viewOf(row: FleetService): RowView {
  const ports = summarizePorts(row.ports);
  return {
    health: healthOf(row.health),
    name: row.title || row.name,
    realName: realName(row),
    runs: supervisorLabel(row),
    runsDetail: runsDetail(row),
    ports,
    portDetail: hasPortDetail(row, ports),
    state: stateLines(row),
    signing: signingLine(row),
  };
}
/** Empty again after each read (new rows, a new "now") and in another language. */
const views = computed(() => {
  void [now.value, locale.value, marks.value];
  return new WeakMap<FleetService, RowView>();
});
function view(row: FleetService): RowView {
  const cache = views.value;
  let known = cache.get(row);
  if (!known) cache.set(row, (known = viewOf(row)));
  return known;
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

/** The server decides node by node, so a session confined to some nodes signs there. */
const maySign = computed(() => auth.can("workload:admin"));

const columns = computed<DataTableColumn<FleetService>[]>(() => [
  { key: "service", label: t("fleet.services.columns.service"), sortable: true, value: (row) => row.title || row.name, class: "[--pin-max:24rem] md:w-[30%] max-md:[--pin-share:max(38vw,min(50vw,12rem))]" },
  ...(fleet.value ? [{ key: "machine", label: t("fleet.services.columns.machine"), sortable: true, value: (row: FleetService) => row.node_name || row.node_id }] : []),
  // State sits before how it runs and the ports: at 768 px the table scrolls sideways, and what is broken and where has to be in view before that.
  { key: "state", label: t("fleet.services.columns.state"), sortable: true, value: serviceRank },
  { key: "runs", label: t("fleet.services.columns.runs"), value: supervisorLabel },
  { key: "ports", label: t("fleet.services.columns.ports") },
  // 44 px on a phone: the menu trigger, no padding around it.
  ...(maySign.value ? [{ key: "actions", label: "", class: "w-12 max-md:w-11 max-md:px-0", pin: "end" as const }] : []),
]);

/* --------------------------------- signing --------------------------------- */

const root = ref<HTMLElement | null>(null);
const baselines = computed(() => new Map((report.data.value?.baselines ?? []).map((entry) => [entry.node_id, entry] as const)));

const ACTION_ICON: Record<LedgerAction | "undeclare", Component> = { sign: PenLine, accept: Diff, signAgain: Undo2, retire: Archive, view: FileText, undeclare: Trash2 };

function baselineLabel(row: FleetService): string {
  const machine = row.node_name || row.node_id;
  const at = baselines.value.get(row.node_id)?.signed_at;
  return at ? t("fleet.services.signing.baseline.changeFor", { machine, date: words.day(at) }) : t("fleet.services.signing.baseline.setFor", { machine });
}

function menuItems(row: FleetService): RowMenuItem[] {
  const items = rowActions(row).map(({ action, blocked }): RowMenuItem => ({
    key: action,
    label: t(`fleet.services.signing.action.${action}`),
    icon: ACTION_ICON[action],
    disabled: !!blocked,
    reason: blocked && t(`fleet.services.signing.blocked.${blocked}`),
    run: () => (action === "undeclare" ? askUndeclare(row) : review(row, action)),
  }));
  if (!signBlock(row) && !selecting.value) {
    items.push({ key: "select", label: t("fleet.services.signing.summary.select"), icon: ListChecks, run: () => { selecting.value = true; selected.value = new Set([row.id]); } });
  }
  return items;
}

/**
 * Where focus goes when a dialog closes: what opened it, or, when that is gone
 * with the action, the row's first control, or the search when the row is gone
 * too. Never the page body.
 */
let opener: HTMLElement | null = null;
let openedFor = "";
function rememberOpener(rowId = ""): void {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  openedFor = rowId;
}
function returnFocus(): HTMLElement | null {
  if (opener?.isConnected && opener !== document.body) return opener;
  const row = openedFor ? root.value?.querySelector<HTMLElement>(rowSelector(openedFor)) : null;
  return row?.querySelector<HTMLElement>("[data-testid=row-menu]") ?? row?.querySelector<HTMLElement>("a, button:not([disabled])") ?? root.value?.querySelector<HTMLElement>(SEARCH_FIELD) ?? null;
}
/** The read after an action can take the focused control away with its row, once the dialog is long closed. */
async function readAgain(): Promise<void> {
  await report.refresh();
  if (canReadIncidents) void incidents.refresh();
  await nextTick();
  if (document.activeElement === document.body) returnFocus()?.focus({ preventScroll: true });
}

/** The row as it was when the dialog opened: the list goes on reading behind it. */
const reviewed = shallowRef<{ row: FleetService; action: LedgerAction } | null>(null);
const reviewOpen = ref(false);
function review(row: FleetService, action: LedgerAction = mainAction(row, maySign.value)): void {
  rememberOpener(row.id);
  reviewed.value = { row, action };
  reviewOpen.value = true;
}

const undeclared = shallowRef<FleetService | null>(null);
const undeclareOpen = ref(false);
const undeclaring = ref(false);
function askUndeclare(row: FleetService): void {
  rememberOpener(row.id);
  undeclared.value = row;
  undeclareOpen.value = true;
}
const undeclareText = computed(() => {
  const row = undeclared.value;
  if (!row) return "";
  const machine = row.node_name || row.node_id;
  const text = t("fleet.services.signing.undeclare.description", { machine });
  return baselines.value.get(row.node_id)?.signed_at && !isGone(row) ? `${text} ${t("fleet.services.signing.undeclare.baseline", { machine })}` : text;
});
async function confirmUndeclare(): Promise<void> {
  const row = undeclared.value;
  if (!row) return;
  undeclaring.value = true;
  try {
    await api.services.undeclare(row.id);
    undeclareOpen.value = false;
    toast.success(t("fleet.services.signing.done.undeclare", { name: words.serviceName(row) }));
    void readAgain();
  } catch (error) {
    toast.error(t("fleet.services.signing.dialog.failed", { reason: words.reason(error) }));
  } finally {
    undeclaring.value = false;
  }
}

const baselineOpen = ref(false);
const baselineNode = ref("");
function openBaseline(nodeId = props.nodeId ?? ""): void {
  rememberOpener();
  baselineNode.value = nodeId;
  baselineOpen.value = true;
}

/* -------------------------------- selection -------------------------------- */

const selecting = ref(false);
const selected = ref<Set<string>>(new Set());
function toggleSelecting(): void {
  selecting.value = !selecting.value;
  if (!selecting.value) selected.value = new Set();
}
const canSelectRow = (row: FleetService): boolean => !signBlock(row);
const selectLabel = (row: FleetService): string =>
  t("fleet.services.signing.bulk.selectRow", { name: fleet.value ? t("fleet.services.nameWithUser", { name: words.serviceName(row), user: row.node_name || row.node_id }) : words.serviceName(row) });
// A row that left the list, or that someone signed meanwhile, leaves the selection with it.
watch(all, (list) => {
  const kept = keptSelection(selected.value, list);
  if (kept !== selected.value) selected.value = new Set(kept);
});

const bulkRows = shallowRef<FleetService[]>([]);
const bulkOpen = ref(false);
/** In the list's own order, rows that a filter hides now included: they are still selected, and the dialog names them all. */
function openBulk(): void {
  if (selected.value.size > MAX_SIGNED) return;
  rememberOpener();
  bulkRows.value = ordered.value.filter((row) => selected.value.has(row.id));
  if (bulkRows.value.length) bulkOpen.value = true;
}
function keepFirst(): void {
  const first = [...rows.value, ...ordered.value].filter((row) => selected.value.has(row.id)).map((row) => row.id);
  selected.value = new Set([...new Set(first)].slice(0, MAX_SIGNED));
}
function onBulkSigned(ids: string[]): void {
  const left = new Set(selected.value);
  for (const id of ids) left.delete(id);
  selected.value = left;
  if (!left.size) selecting.value = false;
  void readAgain();
}

/* ---------------------------------- empty ---------------------------------- */

/** No machine in view has ever sent a list: an empty table then means "not told", not "nothing runs". */
const neverReported = computed(() => coverage.value.machines > 0 && coverage.value.silent.length === coverage.value.machines);
const hiddenSystem = computed(() => (system.value === "hidden" ? (totals.value?.system ?? 0) : 0));
const hasData = computed(() => report.data.value !== undefined);
const noMatchText = computed(() => {
  if (machinesNote.value) return machinesNote.value;
  const text = query.filtering.value && shortcuts.value ? t("fleet.services.query.conflict") : t("fleet.services.empty.noMatch");
  return hiddenSystem.value ? t("fleet.services.empty.systemHidden", { text, n: formatCount(hiddenSystem.value) }) : text;
});

/** Ask for the system parts, or ask again when they did not come. */
function readSystem(): void {
  if (showSystem.value) void report.refresh();
  else showSystem.value = true;
  focusSearch();
}

function clearFromNotice(): void {
  clearFilters();
  focusSearch();
}

const NOTE_ACTION =
  "inline-flex min-h-6 items-center rounded-sm text-foreground underline decoration-dotted underline-offset-2 outline-none hover:decoration-solid focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11";
const showHead = computed(() => hasData.value && (all.value.length > 0 || filtering.value || !!queryText.value || (totals.value?.system ?? 0) > 0));
</script>

<template>
  <section
    ref="root"
    class="space-y-3 [&_tr[data-active]>td]:shadow-[inset_0_2px_0_var(--ring),inset_0_-2px_0_var(--ring)]"
    :aria-label="t('fleet.services.label')"
    data-testid="service-roster"
  >
    <!-- What the search cannot see, said for a screen reader. Always here, because a region that arrives with its text is not read out; the visible notice is above the table or in its empty state. -->
    <p class="sr-only" role="status" aria-live="polite" data-testid="service-notice-live">{{ [systemNote, machinesNote].filter(Boolean).join(" ") }}</p>
    <template v-if="hasData">
      <!-- What is broken, and whether the list is whole. The counts are the state filter. -->
      <div class="space-y-2">
        <div v-if="showHead" class="flex flex-wrap items-center gap-x-3 gap-y-2">
          <!-- On a phone the counts are one strip that scrolls sideways, edge to edge: wrapped, six 44 px buttons took three rows above the table. -->
          <div
            data-lead
            class="flex items-center gap-1.5 max-sm:-mx-4 max-sm:w-screen max-sm:overflow-x-auto max-sm:px-4 max-sm:[scrollbar-width:none] sm:flex-wrap max-sm:[&::-webkit-scrollbar]:hidden"
            role="group"
            :aria-label="t('fleet.services.signing.filterLabel')"
            data-testid="service-health-filter"
          >
            <button
              type="button"
              :class="cn(
                'inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11',
                allStates ? 'border-foreground/25 bg-muted font-medium text-foreground' : 'border-border text-muted-foreground hover:text-foreground',
              )"
              :aria-pressed="allStates"
              @click="showAllStates"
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
            <button
              v-for="state in balanceChips"
              :key="`balance-${state}`"
              type="button"
              :class="cn(
                'inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11',
                balance === state ? 'border-foreground/25 bg-muted font-medium' : 'border-border hover:bg-muted/50',
                isOff(state) && balances[state] > 0 ? 'font-medium text-warning-text' : balance === state ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
              )"
              :aria-pressed="balance === state"
              :data-balance="state"
              @click="toggleBalance(state)"
            >
              <component :is="OFF_ICON[state]" v-if="isOff(state)" class="size-3.5" aria-hidden="true" />
              {{ t(`fleet.services.signing.balance.${state}`) }}
              <span class="tabular">{{ formatCount(balances[state]) }}</span>
            </button>
          </div>
          <p v-if="unmanaged" class="text-xs text-muted-foreground" data-testid="service-unmanaged">
            {{ t("fleet.services.unmanaged", { n: formatCount(unmanaged) }) }}
          </p>
        </div>
        <ServiceSignedLine
          v-if="totals && showHead && !neverReported"
          :totals="totals"
          :baseline="nodeId ? baselines.get(nodeId) : undefined"
          :fleet="fleet"
          :may-sign="maySign"
          :selecting="selecting"
          :shows-unsigned="balance === 'undeclared'"
          @baseline="openBaseline()"
          @unsigned="toggleBalance('undeclared')"
          @select="toggleSelecting"
        />
        <ServiceCoverageLine :coverage="coverage" :scope="fleet ? 'fleet' : 'node'" :confined="confined" :now="now" />
        <p v-if="incidentsNotice" class="break-words text-xs text-muted-foreground" data-testid="service-incidents-notice">{{ incidentsNotice }}</p>
      </div>

      <!-- What the list shows. Every control is in the address. -->
      <div v-if="showHead" class="flex flex-wrap items-start gap-2">
        <ListQueryBar
          v-model="queryText"
          class="flex-[1_1_16rem] max-lg:basis-full"
          :storage-key="fleet ? 'services' : 'services-node'"
          testid="service-query"
          :query="query"
          :count="filtering ? { shown: rows.length, total: all.length } : undefined"
          :label="t('fleet.services.query.label')"
          :placeholder="fleet ? t('fleet.services.query.placeholder') : t('fleet.services.query.placeholderNode')"
          :examples="examples"
          :help="help"
        />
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

      <!-- What the search cannot see, and the way out of the shortcuts. The empty list below has both itself. -->
      <p v-if="noticesAbove && machinesNote" class="break-words text-xs text-muted-foreground" data-testid="service-machines-note">{{ machinesNote }}</p>
      <p v-if="noticesAbove && (systemNote || shortcuts)" class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span v-if="systemNote" data-testid="service-system-note">{{ systemNote }}</span>
        <button v-if="systemNote && system !== 'reading'" type="button" :class="NOTE_ACTION" @click="readSystem">
          {{ system === "hidden" ? t("fleet.services.system.show") : t("common.actions.retry") }}
        </button>
        <button v-if="shortcuts" type="button" :class="NOTE_ACTION" @click="clearFromNotice">{{ t("fleet.services.clearFilters") }}</button>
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
      v-model:selected="selected"
      :selectable="selecting"
      :row-selectable="canSelectRow"
      :select-row-label="selectLabel"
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
      :external-sort="query.sorted.value"
      :external-sort-mark="sortMark"
      :class="staleRows && 'opacity-50'"
      :inert="staleRows || undefined"
      @retry="report.refresh"
      @sort="queryText = withoutSorts(queryText)"
    >
      <template #empty>
        <EmptyState
          v-if="systemNote"
          :icon="system === 'reading' ? LoaderCircle : Search"
          :title="t(`fleet.services.query.systemTitle.${system}`)"
          :description="systemNote"
          data-testid="service-system-empty"
        >
          <div v-if="system !== 'reading'" class="flex flex-wrap justify-center gap-2">
            <Button variant="outline" size="sm" type="button" @click="readSystem">
              {{ system === "hidden" ? t("fleet.services.system.show") : t("common.actions.retry") }}
            </Button>
            <Button variant="ghost" size="sm" type="button" @click="clearFromNotice">
              <X aria-hidden="true" />
              {{ t("fleet.services.clearFilters") }}
            </Button>
          </div>
        </EmptyState>
        <EmptyState v-else-if="filtering && all.length > 0" :icon="Search" :title="t('fleet.services.empty.noMatchTitle')" :description="noMatchText">
          <div class="flex flex-wrap justify-center gap-2">
            <Button variant="outline" size="sm" type="button" @click="clearFromNotice">
              <X aria-hidden="true" />
              {{ t("fleet.services.clearFilters") }}
            </Button>
            <Button v-if="hiddenSystem" variant="outline" size="sm" type="button" @click="readSystem">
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
          <Button v-if="hiddenSystem" variant="outline" size="sm" type="button" @click="readSystem">
            {{ t("fleet.services.system.show") }}
          </Button>
        </EmptyState>
      </template>

      <template #bulk-actions="{ count }">
        <template v-if="count > MAX_SIGNED">
          <span class="text-xs text-muted-foreground">{{ t("fleet.services.signing.bulk.tooMany", { max: formatCount(MAX_SIGNED) }) }}</span>
          <Button size="sm" variant="outline" type="button" @click="keepFirst">{{ t("fleet.services.signing.bulk.keepFirst", { max: formatCount(MAX_SIGNED) }) }}</Button>
        </template>
        <Button size="sm" type="button" :disabled="count > MAX_SIGNED" data-testid="service-bulk-open" @click="openBulk">
          <PenLine aria-hidden="true" />
          {{ t("fleet.services.signing.bulk.sign", { n: formatCount(count) }, count) }}
        </Button>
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
        <template v-for="state in OFF_BALANCES" :key="state">
          <span v-if="groupSummaries.get(group.key)?.[state]" class="font-medium text-warning-text">
            {{ t(`fleet.services.signing.balance.${state}`) }} {{ formatCount(groupSummaries.get(group.key)?.[state] ?? 0) }}
          </span>
        </template>
        <span v-if="groupSummaries.get(group.key)?.unknown" class="text-muted-foreground">
          {{ t("fleet.services.groupRow.unknown", { n: groupSummaries.get(group.key)?.unknown }) }}
        </span>
      </template>

      <!-- The state's mark rides with the name: on a phone the name is the pinned column, and the state column is off screen. -->
      <template #cell-service="{ row }">
        <div class="flex min-w-0 items-start gap-2" :data-health="isGone(row) ? undefined : view(row).health" :data-balance="row.balance">
          <!-- Broken wins over changed; a service that is gone has no state of its own to show. -->
          <span v-if="offGlyph(row)" class="flex h-5 w-4 shrink-0 items-center justify-center text-warning-text">
            <component :is="OFF_ICON[row.balance]" class="size-4" aria-hidden="true" />
            <span class="sr-only">{{ t(`fleet.services.signing.balance.${row.balance}`) }}</span>
          </span>
          <span v-else :class="cn('flex h-5 w-4 shrink-0 items-center justify-center', GLYPH_INK[view(row).health])">
            <component :is="HEALTH_ICON[view(row).health]" v-if="HEALTH_ICON[view(row).health]" class="size-4" aria-hidden="true" />
            <span v-else :class="cn('size-2 rounded-full', view(row).health !== 'running' ? 'border border-control-border' : view(row).state.short ? 'bg-warning' : 'bg-success')" aria-hidden="true" />
            <span class="sr-only">{{ t(`fleet.services.health.${view(row).health}`) }}</span>
          </span>
          <div class="min-w-0">
            <p class="flex min-w-0 items-center gap-2">
              <span class="truncate font-medium text-foreground" :title="view(row).name">{{ view(row).name }}</span>
              <button
                v-if="row.ownership === 'declared' && !offBalance(row)"
                type="button"
                class="touch-target shrink-0 rounded-sm border border-border px-1 text-xs leading-4 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:hidden"
                :aria-label="t('fleet.services.signing.mark', { name: view(row).name })"
                data-testid="service-signed-mark"
                @click="review(row, 'view')"
              >
                {{ t("fleet.services.signing.balance.ok") }}
              </button>
            </p>
            <p v-if="view(row).realName" class="truncate font-mono text-xs text-muted-foreground" :title="view(row).realName">{{ view(row).realName }}</p>
            <p v-if="selecting && signBlock(row)" class="text-xs text-muted-foreground" data-testid="service-sign-block">{{ t(`fleet.services.signing.blocked.${signBlock(row)}`) }}</p>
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
        <button
          v-if="maySign"
          type="button"
          class="rounded-sm text-xs text-muted-foreground underline decoration-transparent underline-offset-2 outline-none hover:text-foreground hover:decoration-current focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
          :aria-label="baselineLabel(row)"
          @click="openBaseline(row.node_id)"
        >
          {{ t(baselines.get(row.node_id)?.signed_at ? "fleet.services.signing.baseline.label" : "fleet.services.signing.baseline.set") }}
        </button>
        <span v-else-if="baselines.get(row.node_id)?.signed_at" class="text-xs text-muted-foreground">{{ t("fleet.services.signing.baseline.label") }}</span>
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
        <!-- A service that is gone has no ports, which is not worth saying. -->
        <span v-else-if="!isGone(row)" class="text-xs text-muted-foreground">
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
        <!-- Broken is said first, then what differs. A row that only differs leads with that, and its state is the second line. -->
        <template v-if="!view(row).signing || isBroken(row)">
          <p :class="view(row).state.ink">{{ view(row).state.primary }}</p>
          <p v-if="view(row).state.secondary" class="text-xs text-muted-foreground">{{ view(row).state.secondary }}</p>
        </template>
        <button
          v-if="view(row).signing"
          type="button"
          class="flex max-w-80 items-center gap-1 rounded-sm text-left font-medium text-warning-text underline decoration-dotted underline-offset-2 outline-none hover:decoration-solid focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
          :title="view(row).signing!.whole"
          :aria-label="t(offBalance(row) === 'drifted' ? 'fleet.services.signing.line.open' : 'fleet.services.signing.line.openPlain', { line: view(row).signing!.whole, name: view(row).name })"
          data-testid="service-signing-line"
          @click="review(row)"
        >
          <span class="min-w-0 truncate">{{ view(row).signing!.text }}</span>
          <span v-if="view(row).signing!.more" class="shrink-0 tabular">{{ t("fleet.services.signing.more", { n: view(row).signing!.more }) }}</span>
        </button>
        <p v-if="view(row).signing && !isBroken(row)" class="text-xs text-muted-foreground">{{ view(row).signing!.detail ?? view(row).state.primary }}</p>
      </template>

      <template #cell-actions="{ row }">
        <RowMenu :name="view(row).name" :items="menuItems(row)" />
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

    <ServiceReviewDialog v-model:open="reviewOpen" :row="reviewed?.row ?? null" :action="reviewed?.action ?? 'view'" :return-focus="returnFocus" @done="readAgain" />
    <ServiceBulkSignDialog v-model:open="bulkOpen" :rows="bulkRows" :return-focus="returnFocus" @signed="onBulkSigned" />
    <ServiceBaselineDialog v-model:open="baselineOpen" :node-id="baselineNode" :machines="report.data.value?.baselines ?? []" :return-focus="returnFocus" @done="readAgain" />
    <ConfirmDialog
      v-model:open="undeclareOpen"
      variant="default"
      :title="t('fleet.services.signing.undeclare.title', { name: undeclared ? words.serviceName(undeclared) : '' })"
      :description="undeclareText"
      :confirm-label="t('fleet.services.signing.undeclare.confirm')"
      :pending="undeclaring"
      :return-focus="returnFocus"
      @confirm="confirmUndeclare"
    />
  </section>
</template>
