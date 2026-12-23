<script setup lang="ts">
/**
 * The fleet map (design 23, 4.2; design 35, section 9): where the nodes are,
 * what they provide and how they are linked, over the whole main region.
 *
 *   +--------------------------------------------------------------------+
 *   | Fleet map  observed 4s ago · 41 of 44 located          [r]  +-----+|
 *   | [2D|Globe] [owner] [group]  Services Lines Latency ...      |panel||
 *   |                                                             |     ||
 *   |   map: marks coloured by their worst machine                |     ||
 *   |                                                             |     ||
 *   | what is wrong with a layer                              [+] |     ||
 *   | (c) source of the cables                                [-] +-----+|
 *   +--------------------------------------------------------------------+
 *
 * The page claims the viewport pane (layout/viewportPane), so the map runs
 * edge to edge and nothing scrolls; the title, the filters and the layers lie
 * over it, and the lists are in one panel that remembers whether it was
 * closed. The map is told what covers it (`inset`) and keeps its fits, glides
 * and spreads clear of that. On a phone the panel is a sheet from the bottom.
 *
 * A cluster that a zoom can split zooms in; one node opens the node sheet on
 * ?open=; several on one spot spread out around it (FleetMap), and the page
 * lists them beside the spread (along the bottom on a phone, folded until
 * asked for), non-reporting first, a row and its leg lit together under the
 * pointer. A pile the area cannot hold apart is listed alone, with focus
 * moved to the list.
 *
 * Beside the node list the page reads the services (GET /api/services), the
 * VPN lines (proxy:read), open incidents and the latency probes (both need
 * monitor:read). A read that fails, is forbidden or does not exist on this
 * server says so over the map or in the card rather than leaving a blank. One
 * that answered before and fails now keeps its last answer on the map, marked
 * as old with its age and a retry: the node list's own freshness in the title
 * says nothing about the others.
 *
 * In the address: ?mode=3d, ?owner=, ?group=, ?layer=latency, ?cables=on|off
 * and ?open=.
 */
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useElementSize, useNow } from "@vueuse/core";
import { toast } from "@/lib/toast";
import { Maximize2, Minimize2 } from "lucide-vue-next";

import {
  api,
  unwrap,
  type GroupView,
  type IncidentListResponse,
  type LineChainView,
  type MonitorWindow,
  type Node,
  type NodeGeoResolveResult,
} from "@/lib/api";
import { useServiceReport } from "@/components/services/useServiceReport";
import { claimViewportPane } from "@/layout/viewportPane";
import { loadCables } from "@/lib/map/loadMapData";
import type { CableLayer } from "@/lib/map/mapData";
import { useAsyncData, type AsyncData } from "@/composables/useAsyncData";
import { useMapFullscreen } from "@/composables/useMapFullscreen";
import { useProof, type ProofBinding } from "@/composables/useProof";
import { useOwnedRoute } from "@/composables/useOwnedRoute";
import { bindQueryParam } from "@/composables/useQueryParam";
import { bindRouteOpen } from "@/composables/useRouteOpen";
import { useAuthStore } from "@/stores/auth";
import { countryName } from "@/lib/fleet";
import { formatAge } from "@/lib/format";
import { compareByAttention, describeNodeStatus, isReporting, nodeStatus } from "@/lib/nodeStatus";
import { useMediaQuery } from "@/composables/useMediaQuery";
import { clusterPlace, type Inset } from "./fleetMapModel";
import { isActive as incidentIsOpen } from "./incidentsModel";
import { LOSS_ATTENTION } from "./latencyModel";
import { mapLatency } from "./mapLatencyModel";
import { machineLinks } from "./mapLinksModel";
import { hasAnswer, latencyLayerState, readState, serviceLayerState } from "./mapReadsModel";
import { PANEL_KEY, cableChoiceCodec, cablesShown, panelOpenAtStart, regionsOf, toggleCables, type CableChoice } from "./mapPanelModel";
import { serviceTotals, servicesByMachine } from "./mapServicesModel";
import { isMissingRoute } from "./pathsModel";
import { chainState } from "./topologyModel";
import { usePathsData } from "./usePathsData";
import { cn } from "@/lib/utils";
import { proofReason } from "@/components/common/proofModel";

import type { ProofSegment } from "@/components/common/ProofLine.vue";
import StatusDot from "@/components/common/StatusDot.vue";
import EmptyState from "@/components/common/EmptyState.vue";
import DataState from "@/components/common/DataState.vue";
import FleetGlobe from "@/components/fleet/FleetGlobe.vue";
import FleetMap, { type FleetMapSpread } from "@/components/fleet/FleetMap.vue";
import MapPanel from "@/components/fleet/MapPanel.vue";
import MapPanelLists from "@/components/fleet/MapPanelLists.vue";
import MapToolbar from "@/components/fleet/MapToolbar.vue";
import type { FleetMapFacts, LatencyFact } from "@/components/fleet/fleetMapTypes";
import NodeSheet from "@/components/fleet/NodeSheet.vue";
import { Button } from "@/components/ui/button";
import { splitNamePrefix } from "@/lib/fleet";

const auth = useAuthStore();
const { t, locale } = useI18n();
const canAdminNodes = computed(() => auth.can("node:admin"));
const canReadMonitors = computed(() => auth.can("monitor:read"));
const canReadGroups = computed(() => auth.can("group:read"));
const canReadProxy = computed(() => auth.can("proxy:read"));

// Before the first render, so the page never flashes as a document that scrolls.
const releaseViewportPane = claimViewportPane();
onBeforeUnmount(releaseViewportPane);

const nodesQuery = useAsyncData<Node[]>((signal) => api.nodes.list({ signal }).then((r) => unwrap(r, "nodes")), {
  pollInterval: 10_000,
});
const groupsQuery = useAsyncData<GroupView[]>(
  (signal) => (canReadGroups.value ? api.groups.list({ signal }).then((r) => r.groups) : Promise.resolve([])),
  { immediate: canReadGroups.value, pollInterval: 30_000 },
);
const lineChainsQuery = useAsyncData<LineChainView[]>(
  (signal) => (canReadProxy.value ? api.proxy.lineChains({ signal }).then((r) => r.chains ?? []) : Promise.resolve([])),
  { immediate: canReadProxy.value, pollInterval: 30_000 },
);
const topologyEdgesQuery = useAsyncData(
  (signal) =>
    canReadProxy.value
      ? api.proxy.topologyEdges({ signal }).then(
          (r) => r.edges ?? [],
          (error: unknown) => {
            // A server from before the topology route still answers with its chains.
            if (isMissingRoute(error)) return [];
            throw error;
          },
        )
      : Promise.resolve([]),
  { immediate: canReadProxy.value, pollInterval: 30_000 },
);
const { report: servicesQuery, confined: servicesConfined } = useServiceReport();

const allNodes = computed(() => nodesQuery.data.value ?? []);
const proof = useProof(nodesQuery);

/** From here on the panel stands beside the map; below it is a sheet over it. */
const wide = useMediaQuery("(min-width: 768px)");

const owned = useOwnedRoute();
const sheet = bindRouteOpen(owned);
const mapMode = bindQueryParam<"2d" | "3d">(owned, "mode", {
  parse: (raw) => (raw === "3d" ? "3d" : "2d"),
  format: (v) => (v === "3d" ? "3d" : undefined),
});
const ownerFilter = bindQueryParam<string>(owned, "owner", {
  parse: (raw) => (typeof raw === "string" ? raw : ""),
  format: (v) => (v ? v : undefined),
});
const groupFilter = bindQueryParam<string>(owned, "group", {
  parse: (raw) => (typeof raw === "string" ? raw : ""),
  format: (v) => (v ? v : undefined),
});
const vpnLayerOn = ref(true);
const groupsLayerOn = ref(true);
const servicesLayerOn = ref(true);
const cableChoice = bindQueryParam<CableChoice>(owned, "cables", cableChoiceCodec);
const arcsOn = bindQueryParam<boolean>(owned, "layer", { parse: (raw) => raw === "latency", format: (on) => (on ? "latency" : undefined) });

const availableOwners = computed(() => {
  const s = new Set<string>();
  for (const n of allNodes.value) {
    const p = splitNamePrefix(n).prefix;
    if (p) s.add(p);
  }
  return [...s].sort();
});

const nodes = computed(() =>
  allNodes.value.filter((n) => {
    if (ownerFilter.value && splitNamePrefix(n).prefix !== ownerFilter.value) return false;
    if (groupFilter.value && !(n.group_ids ?? []).includes(groupFilter.value)) return false;
    return true;
  }),
);

const COLOR_HEX: Record<string, string> = {
  emerald: "#10b981",
  sky: "#38bdf8",
  amber: "#f59e0b",
  violet: "#a78bfa",
  rose: "#fb7185",
  cyan: "#22d3ee",
  indigo: "#818cf8",
  teal: "#2dd4bf",
};

const groupColorsByNode = computed(() => {
  const m = new Map<string, string>();
  for (const g of groupsQuery.data.value ?? []) {
    const hex = COLOR_HEX[g.color ?? ""] ?? "#38bdf8";
    for (const id of g.resolved_members) {
      if (!m.has(id)) m.set(id, hex);
    }
  }
  return m;
});

const hasActiveMapFilters = computed(() => Boolean(ownerFilter.value || groupFilter.value));

function clearMapFilters(): void {
  ownerFilter.value = "";
  groupFilter.value = "";
}

/** Every VPN line between two machines the filters leave at least one end of; the map counts those it cannot draw. */
const allLinks = computed(() => machineLinks(topologyEdgesQuery.data.value ?? [], (lineChainsQuery.data.value ?? []).map((chain) => ({ ...chain, state: chainState(chain) }))));
const links = computed(() => {
  if (!vpnLayerOn.value) return [];
  const visible = new Set(nodes.value.map((node) => node.id));
  return allLinks.value.filter((link) => visible.has(link.fromNodeId) || visible.has(link.toNodeId));
});
const undrawn = ref({ inside: 0, offMap: 0 });

function located(node: Node): boolean {
  return typeof node.geo?.lat === "number" && typeof node.geo?.lon === "number";
}
const locatedNodes = computed(() => nodes.value.filter(located));
const unlocated = computed(() => nodes.value.filter((node) => !located(node)));
const down = computed(() => nodes.value.filter((node) => ["offline", "never_reported"].includes(nodeStatus(node))));

/** On a phone the line keeps to one or two rows: the machines without a place are in the panel, and a link there would be a row of its own. */
const proofSegments = computed<ProofSegment[]>(() => {
  const out: ProofSegment[] = [{ key: "located", text: t("fleet.map.proof.located", { located: locatedNodes.value.length, total: nodes.value.length }) }];
  if (down.value.length) out.push({ key: "down", text: t("fleet.map.proof.down", { n: down.value.length }), tone: "destructive", to: wide.value ? { name: "nodes", query: { status: "offline" } } : undefined });
  if (unlocated.value.length && wide.value) out.push({ key: "unlocated", text: t("fleet.map.proof.unlocated", { n: unlocated.value.length }), tone: "muted" });
  return out;
});

/* ------------------------- incidents and latency ------------------------- */

// Both need monitor:read; without it nothing is asked for and the card leaves the rows out.
const incidentsQuery = useAsyncData<IncidentListResponse | undefined>(
  (signal) => (canReadMonitors.value ? api.incidents.list(undefined, { signal }) : Promise.resolve(undefined)),
  { pollInterval: 30_000, immediate: canReadMonitors.value },
);
/**
 * The last hour of every path, the page's latency layer (design 32 R1: the
 * path set is a check like any other, so the matrix is where its pairs are).
 * The matrix read only: the retention settings and the path set plan are
 * Monitoring's.
 */
const latencyWindow = ref<MonitorWindow>("1h");
const pathsData = usePathsData({
  requested: latencyWindow,
  canRead: canReadMonitors,
  checkName: () => undefined,
  nodeName: (id) => nodes.value.find((n) => n.id === id)?.name,
  controlPlane: () => t("fleet.monitoring.result.controlPlane"),
  extras: false,
});
const pathsQuery = pathsData.pathsQuery;
// Access granted after the page opened (the session's scopes read later): read now rather than at the next poll.
watch(canReadMonitors, (can) => {
  if (!can) return;
  void incidentsQuery.refresh();
  void pathsQuery.refresh();
});

/* Each read's own freshness. The strings and times below change only when the state does, not with useProof's second, so the map is not redrawn by a clock. */
const servicesProof = useProof(servicesQuery);
const incidentsProof = useProof(incidentsQuery);
const latencyProof = useProof(pathsQuery);
const linesProof = useProof([topologyEdgesQuery, lineChainsQuery]);
const incidentsState = computed(() => readState(canReadMonitors.value, incidentsProof.value.state));
const linesState = computed(() => readState(canReadProxy.value, linesProof.value.state));

const openIncidents = computed(() => {
  const counts = new Map<string, number>();
  for (const incident of incidentsQuery.data.value?.incidents ?? []) {
    if (!incident.node_id || !incidentIsOpen(incident)) continue;
    counts.set(incident.node_id, (counts.get(incident.node_id) ?? 0) + 1);
  }
  return counts;
});

/** The source that measures the most nodes over the last hour, one reading per target (mapLatencyModel). */
const latency = computed(() => {
  const matrix = pathsData.matrix.value;
  const layer = matrix ? mapLatency(matrix) : undefined;
  return layer ? { ...layer, readings: layer.readings as ReadonlyMap<string, LatencyFact>, lossAttention: LOSS_ATTENTION } : undefined;
});

// Reading until the paths matrix has answered (fleetMapModel.latencyLayerState).
const latencyState = computed<FleetMapFacts["latencyState"]>(() =>
  latencyLayerState({
    canRead: canReadMonitors.value,
    proof: latencyProof.value.state,
    hasSource: !!latency.value,
  }),
);

/* -------------------------------- services -------------------------------- */

const servicesState = computed(() =>
  serviceLayerState({
    canRead: auth.can("node:read"),
    proof: servicesProof.value.state,
    error: servicesQuery.error.value as { status?: number } | undefined,
  }),
);
const machineServices = computed(() => (servicesQuery.data.value ? servicesByMachine(servicesQuery.data.value) : undefined));
const panelServices = computed(() => {
  const report = servicesQuery.data.value;
  const totals = report ? serviceTotals(report, new Set(nodes.value.map((node) => node.id))) : undefined;
  return { state: servicesState.value, confined: servicesConfined.value, lastGood: ageOf(lastGood.value.services), totals };
});

/** When each read whose newest try failed last answered, as one string so that it is the same value until one of them changes. */
const lastGoodKey = computed(() => {
  const at = (state: string, proof: ProofBinding) => (state === "stale" && proof.observedAt ? proof.observedAt : undefined);
  return JSON.stringify({
    services: at(servicesState.value, servicesProof.value),
    incidents: at(incidentsState.value, incidentsProof.value),
    latency: at(latencyState.value, latencyProof.value),
    lines: at(linesState.value, linesProof.value),
  });
});
const lastGood = computed(() => JSON.parse(lastGoodKey.value) as FleetMapFacts["lastGood"]);

const facts = computed<FleetMapFacts>(() => ({
  incidents: openIncidents.value,
  incidentsState: incidentsState.value,
  latency: latency.value,
  latencyState: latencyState.value,
  services: machineServices.value,
  servicesState: servicesState.value,
  lastGood: lastGood.value,
}));

const sourceNode = computed(() => (latency.value ? nodes.value.find((node) => node.id === latency.value!.sourceId) : undefined));
const latencyError = computed(() => pathsQuery.error.value);

/** The latency layer's one line of state while the arcs are asked for, or undefined when the arcs are drawn. */
const layerNotice = computed(() => {
  switch (latencyState.value) {
    case "loading":
      return t("fleet.map.layer.reading");
    case "failed":
      return t("fleet.map.layer.failed", { reason: proofReason(latencyError.value) });
    case "nosource":
      return t("fleet.map.layer.noSource");
    default:
      if (latency.value && (!sourceNode.value || !located(sourceNode.value))) return t("fleet.map.layer.sourceUnlocated", { source: latency.value.sourceName });
      return undefined;
  }
});

/** How old the matrix is, ticking with the proof line's second. */
const now = useNow({ interval: 1000 });
function ageOf(at: number | undefined): string {
  return at === undefined ? "" : formatAge(Math.max(0, now.value.getTime() - at), locale.value);
}
const rollupsAge = computed(() => {
  const at = pathsData.matrix.value?.observedAt;
  return at !== undefined && Number.isFinite(at) ? formatAge(Math.max(0, now.value.getTime() - at), locale.value) : "";
});

function retryLatency(): void {
  void pathsQuery.refresh();
}

const latencyLegend = computed(() =>
  arcsOn.value && latency.value && !layerNotice.value
    ? { source: latency.value.sourceName, lossPercent: Math.round(LOSS_ATTENTION * 100), age: rollupsAge.value, otherSources: latency.value.otherSources }
    : undefined,
);

/* --------------------------------- cables --------------------------------- */

const cablesOn = computed({
  get: () => cablesShown(cableChoice.value, wide.value),
  set: () => (cableChoice.value = toggleCables(cablesOn.value, wide.value)),
});
const cableLayer = shallowRef<CableLayer | null>(null);
const cableError = ref<string | null>(null);

async function readCables(): Promise<void> {
  cableError.value = null;
  try {
    cableLayer.value = await loadCables();
  } catch (error) {
    cableError.value = proofReason(error as Error);
  }
}
// The file is read the first time the layer is on, and kept.
watch(cablesOn, (on) => {
  if (on && !cableLayer.value) void readCables();
}, { immediate: true });
const shownCables = computed(() => (cablesOn.value ? cableLayer.value : null));
/** The cable the panel's list points at. */
const listedCable = ref<number | null>(null);

/* ------------------------------ over the map ------------------------------ */

interface MapNote {
  key: string;
  text: string;
  failed?: boolean;
  /** An old answer is still drawn. */
  old?: boolean;
  retry?: () => void;
}

/** The reads whose last answer is drawn although a newer one failed or is overdue. */
const staleReads = computed(() => {
  const reads: { state: string; name: string; queries: AsyncData<unknown>[] }[] = [
    { state: servicesState.value, name: t("fleet.map.overlays.services"), queries: [servicesQuery] },
    { state: incidentsState.value, name: t("fleet.map.card.incidents"), queries: [incidentsQuery] },
    { state: latencyState.value, name: t("fleet.map.overlays.monitors"), queries: [pathsQuery] },
    { state: linesState.value, name: t("fleet.map.overlays.vpnRoutes"), queries: [topologyEdgesQuery, lineChainsQuery] },
  ];
  return reads.filter((read) => read.state === "stale");
});
/** One line for them all, speaking for the oldest and the first reason, as useProof does for several reads. */
const staleProof = useProof(() => staleReads.value.flatMap((read) => read.queries));

/** What is wrong with a layer that is on, and what on the map is old, said over the map: the panel may be closed. */
const notes = computed<MapNote[]>(() => {
  const out: MapNote[] = [];
  if (!allNodes.value.length) return out;
  if (staleReads.value.length) {
    const { observedAt, error } = staleProof.value;
    out.push({
      key: "stale",
      text: t("fleet.map.reads.old", {
        what: staleReads.value.map((read) => read.name).join(t("fleet.services.listJoin")),
        age: t("common.proof.lastGood", { age: ageOf(observedAt ?? undefined) }),
        reason: error ? t("common.proof.refreshFailed", { reason: error }) : t("common.proof.noAnswer"),
      }),
      old: true,
      retry: () => {
        for (const read of staleReads.value) for (const query of read.queries) void query.refresh();
      },
    });
  }
  if (incidentsState.value === "failed") {
    out.push({ key: "incidents", text: t("fleet.map.reads.failed", { what: t("fleet.map.card.incidents"), reason: t("common.proof.notRead", { reason: proofReason(incidentsQuery.error.value) }) }), failed: true, retry: incidentsQuery.refresh });
  }
  if (servicesLayerOn.value) {
    if (servicesState.value === "missing") out.push({ key: "services", text: t("fleet.map.services.missing") });
    if (servicesState.value === "failed") out.push({ key: "services", text: t("fleet.map.services.failed", { reason: proofReason(servicesQuery.error.value) }), failed: true, retry: servicesQuery.refresh });
  }
  const linesError = topologyEdgesQuery.error.value ?? lineChainsQuery.error.value;
  if (vpnLayerOn.value && linesError && linesState.value === "failed") {
    out.push({
      key: "lines",
      text: t("fleet.map.links.failed", { reason: proofReason(linesError) }),
      failed: true,
      retry: () => {
        void topologyEdgesQuery.refresh();
        void lineChainsQuery.refresh();
      },
    });
  }
  if (arcsOn.value && layerNotice.value) {
    const failed = latencyState.value === "failed";
    out.push({ key: "latency", text: layerNotice.value, failed, retry: failed ? retryLatency : undefined });
  }
  if (cablesOn.value && cableError.value) out.push({ key: "cables", text: t("fleet.map.cables.failed", { reason: cableError.value }), failed: true, retry: readCables });
  return out;
});

const denied = computed(() => ({
  latency: canReadMonitors.value ? undefined : t("fleet.map.layer.denied"),
  lines: canReadProxy.value ? undefined : t("fleet.map.links.denied"),
  services: servicesState.value === "denied" ? t("fleet.map.services.denied") : undefined,
}));

const fullscreen = useMapFullscreen();
async function toggleFullscreen(): Promise<void> {
  try {
    await fullscreen.toggle();
  } catch {
    // The browser may refuse (a policy, a frame without permission).
    toast.error(t("fleet.map.fullscreen.refused"));
  }
}

const panelOpen = ref(panelOpenAtStart(localStorage.getItem(PANEL_KEY), wide.value));
const mapPanel = ref<InstanceType<typeof MapPanel> | null>(null);
function setPanel(open: boolean): void {
  panelOpen.value = open;
  localStorage.setItem(PANEL_KEY, open ? "open" : "closed");
  // The button that was pressed is gone; focus goes to the one that undoes it.
  void nextTick(() => root.value?.querySelector<HTMLElement>(open ? '[data-testid="map-panel-close"]' : '[data-testid="map-panel-open"]')?.focus({ preventScroll: true }));
}

const regions = computed(() => regionsOf(nodes.value));

const root = ref<HTMLElement | null>(null);
const toolbar = ref<InstanceType<typeof MapToolbar> | null>(null);
const { height: toolbarHeight } = useElementSize(() => toolbar.value?.$el as HTMLElement | undefined, undefined, { box: "border-box" });
const { height: sheetHeight } = useElementSize(() => mapPanel.value?.$el as HTMLElement | undefined, undefined, { box: "border-box" });
const PANEL_SPACE = 320 + 12;
const credit = ref<HTMLElement | null>(null);
const { height: creditHeight } = useElementSize(credit, undefined, { box: "border-box" });
/** The strip along the bottom that cards and lists leave free, so the cables' credit under it can always be read (docs/map-data.md). */
const foot = computed(() => (shownCables.value ? inset.value.bottom + 12 + Math.max(20, Math.ceil(creditHeight.value)) + 4 : inset.value.bottom));

/** Said to a screen reader when the panel's list put a machine on the map; the mark's own label may be a pile's. */
const announced = ref("");
/** One machine from the list of regions: on the map, in focus, with its card. On a phone the sheet makes room for it. */
async function showMachine(node: Node): Promise<void> {
  if (!wide.value) {
    panelOpen.value = false;
    localStorage.setItem(PANEL_KEY, "closed");
    await nextTick();
  }
  announced.value = t("fleet.map.regions.shown", { name: node.name || node.id });
  map.value?.showMachine(node.id);
}

/* ------------------------------ locate missing ------------------------------ */

const resolving = ref(false);

async function locateMissing(): Promise<void> {
  resolving.value = true;
  try {
    const response = await api.nodes.resolveGeo({ all: true, missing_only: true });
    report(response.results ?? []);
    await nodesQuery.refresh();
  } catch (error) {
    toast.error(error instanceof Error ? error.message : t("fleet.map.toast.resolveFailed"));
  } finally {
    resolving.value = false;
  }
}

function report(results: NodeGeoResolveResult[]): void {
  if (results.some((result) => result.status === "resolver_disabled")) {
    toast.error(t("fleet.map.toast.resolverDisabled"));
    return;
  }
  const updated = results.filter((result) => result.status === "updated").length;
  const unresolved = results.filter((result) => ["lookup_failed", "store_failed", "no_public_ip"].includes(result.status)).length;
  if (updated > 0 && unresolved > 0) toast.warning(t("fleet.map.toast.resolvedWithFailures", { count: updated, failed: unresolved }));
  else if (updated > 0) toast.success(t("fleet.map.toast.resolved", { count: updated }));
  else if (unresolved > 0) toast.error(t("fleet.map.toast.resolveNoPublicIp", { count: unresolved }));
  else toast.info(t("fleet.map.toast.resolveNoop"));
}

/* --------------------------- a cluster on one spot --------------------------- */

/**
 * Members of a pile on one spot. Spread on the map, they are listed beside
 * the spread from 768 px, clear of its legs, and in a bar along the bottom of
 * a phone, folded so it does not cover the legs; focus stays with the map's
 * first leg. A pile too big to spread in the area is listed alone, with focus moved to the list's heading. Escape or
 * Close gives focus back to the cluster either way. Non-reporting members
 * come first: the offline node was eighth of twelve.
 */
const listedIds = ref<string[]>([]);
/** spread: the map shows the members as legs; list: the list is all there is. */
const listedFrom = ref<"spread" | "list">("list");
const listed = computed(() =>
  listedIds.value
    .map((id) => nodes.value.find((node) => node.id === id))
    .filter((node): node is Node => !!node)
    .sort((a, b) => compareByAttention(a, b) || (a.name || a.id).localeCompare(b.name || b.id)),
);
const listedPlace = computed(() => {
  const where = clusterPlace(listed.value.map((node) => node.geo));
  switch (where.kind) {
    case "city":
      return [where.city, where.country].filter(Boolean).join(", ");
    case "country":
      return countryName(where.country, locale.value);
    case "places":
      return t("fleet.map.cluster.places", { n: where.count });
    default:
      return "";
  }
});
const map = ref<InstanceType<typeof FleetMap> | InstanceType<typeof FleetGlobe> | null>(null);
/** On a phone, whether the bar under a spread shows its members. */
const listUnfolded = ref(false);
const listHeading = ref<HTMLElement | null>(null);
let listOpener: Element | null = null;
/** What the list stays clear of, in px inside the map: the spread's box, or the listed cluster's mark. */
const anchor = ref<{ left: number; top: number; right: number; bottom: number; width: number; height: number } | null>(null);
const PANEL_W = 320;
/** The side of the spread or the mark the list takes: the right when it fits. */
const panelSide = computed<"left" | "right" | null>(() => {
  const at = anchor.value;
  if (!at || !wide.value || !listed.value.length) return null;
  return at.right + 16 + PANEL_W <= at.width - 8 ? "right" : "left";
});
/** Where the panel sits, in px inside the map. */
const panelRect = computed(() => {
  const at = anchor.value;
  if (!at) return null;
  const maxHeight = Math.max(160, Math.min(360, at.height - 16));
  const left = panelSide.value === "right" ? at.right + 16 : Math.max(8, at.left - 16 - PANEL_W);
  const top = Math.min(Math.max(8, at.top), Math.max(8, at.height - maxHeight - 8));
  return { left, top, maxHeight };
});
const panelStyle = computed(() => {
  const rect = panelRect.value;
  if (!rect) return {};
  return { left: `${rect.left}px`, top: `${rect.top}px`, width: `${PANEL_W}px`, maxHeight: `${rect.maxHeight}px` };
});
const panel = ref<HTMLElement | null>(null);
const { height: panelHeight } = useElementSize(panel, undefined, { box: "border-box" });

/** What lies over the map's edges. The list of a spread floats beside it and is not counted from 768 px. */
const inset = computed<Inset>(() => ({
  left: 0,
  top: Math.round(toolbarHeight.value) + 20,
  right: wide.value && panelOpen.value ? PANEL_SPACE : 0,
  bottom: wide.value ? 0 : Math.round(listed.value.length ? panelHeight.value : panelOpen.value ? sheetHeight.value : 0),
}));
/** Width and height of the page, less the map's panel: where the list may go. */
function clearSize(): { width: number; height: number } | undefined {
  const box = root.value?.getBoundingClientRect();
  return box ? { width: box.width - inset.value.right, height: box.height - foot.value + inset.value.bottom } : undefined;
}
/** The box the panel covers beside a spread, so a leg's card on the map keeps clear of it. */
const listBox = computed(() => {
  const rect = panelRect.value;
  if (!rect || listedFrom.value !== "spread" || !panelSide.value) return null;
  const height = panelHeight.value > 0 ? panelHeight.value : rect.maxHeight;
  return { left: rect.left, top: rect.top, right: rect.left + PANEL_W, bottom: rect.top + height };
});

/** The member under the pointer, on the map or in the list: both light up. */
const hoverId = ref<string | null>(null);
let hoverFromMap = false;

/** The map's leg under the pointer; its "none" (sent a moment after the pointer leaves) never clears a row hovered since. */
function onMapHover(id: string | null): void {
  if (id) hoverId.value = id;
  else if (hoverFromMap) hoverId.value = null;
  hoverFromMap = !!id;
}

function onRowHover(id: string | null): void {
  hoverFromMap = false;
  hoverId.value = id;
}

function onSelect(ids: string[], opener: Element): void {
  if (ids.length === 1) {
    if (listedFrom.value === "list") closeList(false);
    sheet.open(ids[0]!, opener as HTMLElement);
    return;
  }
  // Too many to spread in this frame: list them, focus on the list.
  listOpener = opener;
  listedFrom.value = "list";
  const wrap = root.value?.getBoundingClientRect();
  const size = clearSize();
  const mark = opener.getBoundingClientRect();
  listUnfolded.value = true;
  anchor.value = wrap && size
    ? {
        left: mark.left - wrap.left,
        top: mark.top - wrap.top - 28,
        right: mark.right - wrap.left,
        bottom: mark.bottom - wrap.top,
        ...size,
      }
    : null;
  listedIds.value = ids;
  void nextTick(() => listHeading.value?.focus({ preventScroll: true }));
}

function onSpread(spread: FleetMapSpread | null): void {
  if (!spread) {
    if (listedFrom.value === "spread") {
      listedIds.value = [];
      anchor.value = null;
    }
    return;
  }
  listOpener = null;
  listedFrom.value = "spread";
  listUnfolded.value = false;
  const size = clearSize();
  anchor.value = size ? { ...spread.box, ...size } : null;
  listedIds.value = spread.ids;
}

function closeList(returnFocus = true): void {
  if (listedFrom.value === "spread") {
    // The map folds the spread and gives focus back to its pile.
    map.value?.collapse(returnFocus);
    return;
  }
  listedIds.value = [];
  anchor.value = null;
  const opener = listOpener;
  listOpener = null;
  if (returnFocus && (opener instanceof HTMLElement || opener instanceof SVGElement)) opener.focus();
}

// The other projection draws neither the spread nor the mark the list belongs to.
watch(mapMode, () => {
  listedIds.value = [];
  anchor.value = null;
  hoverId.value = null;
});

/** The ring on the map: the open sheet's node, or every member of a pile listed without a spread. */
const activeIds = computed(() => (sheet.openId.value ? [sheet.openId.value] : listedFrom.value === "list" ? listedIds.value : []));

/** Why the node read failed, for the sheet; null while a first read retries, so the sheet shows it loading. */
const sheetError = computed(() => (nodesQuery.error.value && !nodesQuery.loading.value ? proofReason(nodesQuery.error.value) : null));

function openTerminal(node: Node): void {
  if (!auth.can("terminal:open") || !isReporting(node)) return;
  window.open(`/terminal?node_id=${encodeURIComponent(node.id)}&connect=1`, "_blank", "noopener");
}

const STATUS_TEXT: Record<string, string> = {
  success: "text-muted-foreground",
  warning: "text-warning-text",
  destructive: "text-destructive",
  muted: "text-muted-foreground",
};
</script>

<template>
  <div ref="root" class="absolute inset-0 overflow-hidden bg-[oklch(0.18_0.025_265)]">
    <component
      :is="mapMode === '3d' ? FleetGlobe : FleetMap"
      v-if="nodesQuery.data.value !== undefined && allNodes.length > 0"
      ref="map"
      :nodes="nodes"
      :active-ids="activeIds"
      :facts="facts"
      :arcs="arcsOn"
      :links="links"
      :group-colors-by-node="groupColorsByNode"
      :show-groups="groupsLayerOn"
      :show-services="servicesLayerOn"
      :cables="shownCables"
      :listed-cable="listedCable"
      :inset="inset"
      :foot="foot"
      v-bind="mapMode === '3d' ? {} : { highlightId: hoverId, listBox, onSpread, onHover: onMapHover }"
      @select="onSelect"
      @undrawn="undrawn = $event"
    >
      <template #buttons="{ buttonClass }">
        <button
          v-if="fullscreen.supported"
          type="button"
          :class="buttonClass"
          :aria-pressed="fullscreen.active.value"
          :aria-label="$t(fullscreen.active.value ? 'fleet.map.fullscreen.leave' : 'fleet.map.fullscreen.enter')"
          :title="$t(fullscreen.active.value ? 'fleet.map.fullscreen.leave' : 'fleet.map.fullscreen.enter')"
          data-testid="map-fullscreen"
          @click="toggleFullscreen"
        >
          <component :is="fullscreen.active.value ? Minimize2 : Maximize2" class="size-4" aria-hidden="true" />
        </button>
      </template>
    </component>

    <!-- Nothing to draw: no node, a first read under way, or one that failed. No map is drawn from nothing. -->
    <div v-else class="absolute inset-0 grid place-items-center p-4">
      <div class="w-full max-w-md rounded-lg border border-border bg-card p-4">
        <EmptyState v-if="nodesQuery.data.value !== undefined" :title="$t('fleet.map.emptyTitle')" :description="$t('fleet.map.emptyDescription')" />
        <p v-else-if="nodesQuery.loading.value" class="text-center text-sm text-muted-foreground">{{ $t('common.proof.reading') }}</p>
        <DataState v-else :loading="false" :error="nodesQuery.error.value ?? null" @retry="nodesQuery.refresh" />
      </div>
    </div>

    <p id="fleet-map-keys" class="sr-only">{{ $t('fleet.map.keysHint') }}</p>
    <p class="sr-only" aria-live="polite">{{ announced }}</p>

    <MapToolbar
      ref="toolbar"
      v-model:mode="mapMode"
      v-model:owner="ownerFilter"
      v-model:group="groupFilter"
      v-model:lines="vpnLayerOn"
      v-model:latency="arcsOn"
      v-model:services="servicesLayerOn"
      v-model:cables="cablesOn"
      v-model:halos="groupsLayerOn"
      class="absolute left-3 top-3 z-20"
      :style="{ right: `${inset.right + 12}px` }"
      :proof="proof"
      :segments="proofSegments"
      :refreshing="nodesQuery.refreshing.value"
      :owners="availableOwners"
      :groups="groupsQuery.data.value ?? []"
      :filtered="hasActiveMapFilters"
      :panel-open="panelOpen"
      :denied="denied"
      :latency-title="latency ? $t('fleet.map.layer.latency', { source: latency.sourceName }) : undefined"
      @refresh="nodesQuery.refresh"
      @clear="clearMapFilters"
      @panel="setPanel(true)"
    />

    <!-- A filter that matches nothing keeps the map in place and says why it is empty. -->
    <div
      v-if="allNodes.length > 0 && nodes.length === 0 && hasActiveMapFilters"
      class="pointer-events-none absolute inset-x-0 z-10 flex justify-center px-4"
      :style="{ top: `${inset.top + 24}px`, right: `${inset.right}px` }"
      data-testid="map-filter-empty"
    >
      <div class="pointer-events-auto flex max-w-md flex-col items-center gap-2 rounded-lg border border-border bg-card px-4 py-3 text-center text-sm shadow-lg" role="status">
        <strong class="font-medium">{{ $t("fleet.map.filters.noMatchTitle") }}</strong>
        <span class="text-xs text-muted-foreground">{{ $t("fleet.map.filters.noMatchBody", { n: allNodes.length }) }}</span>
        <Button variant="outline" size="sm" type="button" class="pointer-coarse:h-11" @click="clearMapFilters">{{ $t("fleet.map.filters.showAll", { n: allNodes.length }) }}</Button>
      </div>
    </div>

    <!-- What is wrong with a layer, and whose data the cables are. The credit stays while they are drawn (docs/map-data.md). -->
    <div class="pointer-events-none absolute left-3 z-10 flex max-w-[calc(100%-5.5rem)] flex-col items-start gap-1.5 text-xs sm:max-w-md" :style="{ bottom: `${inset.bottom + 12}px` }">
      <p v-for="note in notes" :key="note.key" :class="cn('pointer-events-auto rounded-md border border-border bg-card px-2.5 py-1.5 shadow-sm', note.failed ? 'text-destructive' : note.old ? 'text-warning-text' : 'text-muted-foreground')" role="status" :data-testid="`map-note-${note.key}`">
        {{ note.text }}
        <button v-if="note.retry" type="button" class="ms-1 rounded-sm text-foreground underline decoration-dotted underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center" @click="note.retry()">{{ $t('common.actions.retry') }}</button>
      </p>
      <p v-if="shownCables" ref="credit" class="pointer-events-auto rounded-sm bg-black/60 px-1.5 py-0.5 text-[11px] text-white/85" data-testid="map-cable-credit">
        {{ $t('fleet.map.cables.credit') }}
        <a :href="shownCables.source.sourceUrl" target="_blank" rel="noopener noreferrer" class="rounded-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-white">{{ shownCables.source.attribution }}</a>,
        <a :href="shownCables.source.licenseUrl" target="_blank" rel="noopener noreferrer" class="rounded-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-white">ODbL</a>
      </p>
    </div>

    <MapPanel v-if="panelOpen && (wide || !listed.length)" ref="mapPanel" :wide="wide" :title="$t('fleet.map.panel.title')" @close="setPanel(false)">
      <MapPanelLists
        :regions="regions"
        :unlocated="unlocated"
        :can-admin="canAdminNodes"
        :resolving="resolving"
        :services="panelServices"
        :lines-on="vpnLayerOn && canReadProxy"
        :undrawn="undrawn"
        :latency="latencyLegend"
        :halos-on="groupsLayerOn && groupColorsByNode.size > 0"
        :cables="shownCables"
        @show="map?.showPoints($event)"
        @machine="showMachine"
        @open="(id, opener) => sheet.open(id, opener)"
        @locate="locateMissing"
        @cable="listedCable = $event"
      />
    </MapPanel>

    <!-- The members of a pile: beside its spread or its mark from 768 px, along the bottom on a phone. -->
    <section
      v-if="listed.length"
      ref="panel"
      :class="cn('absolute z-20 flex flex-col overflow-hidden border-border bg-popover text-popover-foreground shadow-lg', wide ? 'rounded-lg border' : 'inset-x-0 bottom-0 max-h-[45%] rounded-t-xl border-t')"
      :style="wide ? panelStyle : undefined"
      aria-labelledby="map-listed"
      data-testid="map-listed-panel"
      :data-from="listedFrom"
      @keydown.esc.stop.prevent="closeList()"
    >
      <header class="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <h2 id="map-listed" ref="listHeading" tabindex="-1" class="min-w-0 truncate rounded-sm text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {{ $t('fleet.map.listed.title', { n: listed.length, place: listedPlace || $t('fleet.map.cluster.somewhere') }) }}
        </h2>
        <Button v-if="!wide" variant="ghost" size="sm" class="ms-auto shrink-0 pointer-coarse:h-11" type="button" :aria-expanded="listUnfolded" aria-controls="map-listed-rows" @click="listUnfolded = !listUnfolded">
          {{ $t(listUnfolded ? 'fleet.map.listed.fold' : 'fleet.map.listed.unfold') }}
        </Button>
        <Button variant="ghost" size="sm" :class="cn('shrink-0 pointer-coarse:h-11', wide && 'ms-auto')" type="button" @click="closeList()">{{ $t('common.actions.close') }}</Button>
      </header>
      <ul v-show="wide || listUnfolded" id="map-listed-rows" class="min-h-0 divide-y divide-border overflow-y-auto overscroll-contain">
        <li v-for="node in listed" :key="node.id">
          <button
            type="button"
            :class="cn('flex h-8 w-full items-center gap-2 px-3 text-left text-sm outline-none transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:h-11', hoverId === node.id && 'bg-muted/40')"
            :data-node="node.id"
            @click="sheet.open(node.id, $event.currentTarget as HTMLElement)"
            @pointerenter="onRowHover(node.id)"
            @pointerleave="onRowHover(null)"
            @focus="onRowHover(node.id)"
            @blur="onRowHover(null)"
          >
            <StatusDot :status="describeNodeStatus(node).health" :pulse="false" />
            <span class="min-w-0 truncate font-mono text-[13px]">{{ node.name || node.id }}</span>
            <span v-if="nodeStatus(node) !== 'online'" :class="cn('ms-auto shrink-0 text-xs', STATUS_TEXT[describeNodeStatus(node).tone])">{{ $t(describeNodeStatus(node).labelKey) }}</span>
          </button>
        </li>
      </ul>
    </section>

    <NodeSheet
      :node-id="sheet.openId.value"
      :nodes="nodesQuery.data.value"
      :error="sheetError"
      :return-focus="sheet.returnFocus"
      @close="sheet.close"
      @terminal="openTerminal"
      @retry="nodesQuery.refresh"
    />
  </div>
</template>
