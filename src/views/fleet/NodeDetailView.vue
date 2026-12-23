<script setup lang="ts">
/**
 * NodeDetailView: the deep-linkable, full-page node detail (route
 * `node-detail`, path `/nodes/:id`). Replaces the cramped `?node=` modal that
 * used to live in NodesView: a whole node card now navigates here.
 *
 * The server exposes NO single-node GET, so v1 sources the node by finding it in
 * the polled `api.nodes.list()` (~5s, same cadence as the other fleet views) and
 * synthesizes an in-session sparkline from the shared {@link useMetricBuffer}.
 * Side panels (groups / DDNS / agent-updates / audit) are softened on 403 so a
 * read-only operator sees a quiet section rather than an error wall.
 */
import { computed, nextTick, reactive, watch, ref } from "vue";
import { useNow } from "@vueuse/core";
import { useI18n } from "vue-i18n";
import { RouterLink, useRoute, useRouter, type RouteLocationRaw } from "vue-router";
import { toast } from "@/lib/toast";
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Clock,
  Crown,
  FolderTree,
  Gauge,
  Globe,
  KeyRound,
  OctagonPause,
  Power,
  RefreshCw,
  RotateCw,
  Server,
  ListOrdered,
  ScrollText,
  ShieldCheck,
  SquareTerminal,
  Trash2,
  X,
} from "lucide-vue-next";
import {
  api,
  unwrap,
  ApiError,
  isAgentUpdateNoopError,
  type AgentLaunchConfig,
  type AgentRuntimeConfig,
  type Node,
  type GroupView,
  type DDNSView,
  type AgentUpdatePolicy,
  type AuditEvent,
  type ApprovalView,
  type TaskResult,
  type TaskView,
  type NodeDeletePlanView,
  type NodeCapability,
  type NodeCapabilityEffective,
} from "@/lib/api";
import {
  buildNodeTimeline,
  groupByDay,
  type TimelineEntry,
} from "./nodeTimelineModel";
import { buildNodeQueue, type NodeQueueEntry } from "./nodeTaskQueueModel";
import { reconfigureInstall } from "./reconfigureInstallModel";
import { leaseAttemptLabel, stalledText, taskStateStyle } from "@/lib/taskLease";
import { useAsyncData } from "@/composables/useAsyncData";
import { useLayer } from "@/composables/useLayer";
import { useProof } from "@/composables/useProof";
import { useMetricBuffer } from "@/composables/useMetricBuffer";
import { useOrderBlock } from "@/composables/useOrderBlock";
import { useAuthStore } from "@/stores/auth";
import { useOrderStopsStore } from "@/stores/orderStops";
import { hasNeverReported, statusMeta } from "@/lib/status";
import {
  describeNodeStatus,
  hasMetricSample,
  isReporting,
  metricFreshness,
  nodeStatus,
  nodeStatusReason,
  nodeStatusSince,
} from "@/lib/nodeStatus";
import { groupColor } from "@/lib/groupColors";
import {
  formatBytes,
  formatBytesPerSec,
  formatDateTime,
  formatRelativeTime,
  formatDuration,
  isZeroTime,
  NO_VALUE,
  shortId,
} from "@/lib/format";
import { cn } from "@/lib/utils";

import ProofLine, { type ProofSegment } from "@/components/common/ProofLine.vue";
import LayerTabs, { type LayerTab } from "@/components/common/LayerTabs.vue";
import StatusDot from "@/components/common/StatusDot.vue";
import SettingsSection from "@/components/fleet/SettingsSection.vue";
import NodeLevelNotice from "@/components/fleet/NodeLevelNotice.vue";
import NodeLevelLabel from "@/components/common/NodeLevelLabel.vue";
import WithheldMark from "@/components/common/WithheldMark.vue";
import { levelStatus, withholds } from "@/lib/nodeLevel";
import OrderStopPanel from "@/components/security/OrderStopPanel.vue";
import AgentLoopPanel from "@/components/fleet/AgentLoopPanel.vue";
import DataState from "@/components/common/DataState.vue";
import EmptyState from "@/components/common/EmptyState.vue";
import ConfirmDialog from "@/components/common/ConfirmDialog.vue";
import CopyButton from "@/components/common/CopyButton.vue";
import ShellText from "@/components/common/ShellText.vue";
import MetricBar from "@/components/common/MetricBar.vue";
import NodeBeaconCard from "./NodeBeaconCard.vue";
import NodeNetworkCard from "./NodeNetworkCard.vue";
import NodeNatPortCard from "./NodeNatPortCard.vue";
import NodePathsCard from "./NodePathsCard.vue";
import NodeHistoryCard from "./NodeHistoryCard.vue";
import NodeDeployedServicesCard from "./NodeDeployedServicesCard.vue";
import ServiceRoster from "@/components/services/ServiceRoster.vue";
import NodePostureCard from "./NodePostureCard.vue";
import RowMenu, { type RowMenuItem } from "@/components/common/RowMenu.vue";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogScrollContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { useObjectTitle } from "@/layout/useObjectTitle";

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const nodeId = computed(() => String(route.params.id ?? ""));

const canAdminNodes = computed(() => auth.can("node:admin"));
const canPlanUpdates = computed(() => auth.can("node:admin") && auth.can("network:plan"));
const canOpenTerminal = computed(() => auth.can("terminal:open"));

/**
 * The softened reads this principal may not make, by `forbiddenAs` key. A
 * card fed by one says "no access" instead of its empty message: "nothing is
 * waiting" for an operator who cannot read tasks is a claim nobody checked.
 */
const forbidden = reactive(new Set<string>());

/**
 * Treat 403 as "section not visible" rather than a hard error (per
 * OverviewView). With `forbiddenAs`, the refusal is remembered in `forbidden`.
 */
function soften<T>(fetcher: (signal: AbortSignal) => Promise<T>, forbiddenAs?: string) {
  return async (signal: AbortSignal): Promise<T | undefined> => {
    try {
      const value = await fetcher(signal);
      if (forbiddenAs) forbidden.delete(forbiddenAs);
      return value;
    } catch (e) {
      if (e instanceof ApiError && e.isForbidden) {
        if (forbiddenAs) forbidden.add(forbiddenAs);
        return undefined;
      }
      throw e;
    }
  };
}

/* ----------------------------------------------------------------- */
/* Data sources: node list is the spine; the rest are softened side   */
/* panels keyed off this node's id.                                    */
/* ----------------------------------------------------------------- */
const nodesQuery = useAsyncData((signal) => api.nodes.list({ signal }).then((r) => unwrap(r, "nodes")), {
  pollInterval: 5000,
});

const groupsQuery = useAsyncData<GroupView[] | undefined>(
  soften((signal) => api.groups.list({ signal }).then((r) => r.groups)),
);

const ddnsQuery = useAsyncData<DDNSView[] | undefined>(soften((signal) => api.ddns.list({ signal })));

/**
 * Capability enrolment: which capabilities are allowed to act on this node.
 *
 * This is the page that owns the decision, because it is a decision about the
 * node and not about whatever form happens to be open elsewhere. Excluding in
 * particular belongs here: it needs a reason, and a reason typed into a
 * capability's own screen tends to describe that screen rather than the machine.
 */
/**
 * The effective answer per capability for this node, not just the stored
 * records. A node can be allowed with no record at all, because its own older
 * configuration already says so - sing-box discovery switched on puts a node in
 * scope for sing-box management without anyone enrolling it. Listing only
 * records would show that as "not decided", which reads as blocked.
 */
const capabilitiesQuery = useAsyncData<NodeCapabilityEffective[] | undefined>(
  soften((signal) => api.nodes.nodeCapabilities(nodeId.value, { signal }).then((r) => r.effective ?? [])),
);

const nodeCapabilities = computed(() => capabilitiesQuery.data.value ?? []);

function capabilityState(capability: string): NodeCapabilityEffective | undefined {
  return nodeCapabilities.value.find((c) => c.capability === capability);
}

interface CapabilityRow {
  capability: string;
  record?: NodeCapabilityEffective;
  enforced: boolean;
}

const allCapabilityRows = computed<CapabilityRow[]>(() =>
  nodeCapabilities.value.map((c) => ({
    capability: c.capability,
    record: c,
    enforced: c.enforced,
  })),
);

/**
 * What is worth an operator's attention: the capabilities whose gate is live,
 * plus anything already decided.
 *
 * Listing all fifteen would put fourteen inert rows beside the one that
 * currently decides anything, each offering Enrol and Exclude buttons that
 * change nothing observable. That reads as fifteen equal decisions and it is
 * not one - it is one decision and fourteen placeholders. The rest stay one
 * click away for whoever is preparing the next capability's rollout.
 */
const capabilityRows = computed(() =>
  allCapabilityRows.value.filter((row) => row.enforced || row.record?.state),
);
const dormantCapabilityRows = computed(() =>
  allCapabilityRows.value.filter((row) => !row.enforced && !row.record?.state),
);
const showDormantCapabilities = ref(false);

/**
 * How one capability's answer reads. Four cases, and they are genuinely
 * different work: explicitly excluded (someone decided against it), explicitly
 * enrolled, allowed because the node is already configured for it, and nobody
 * has decided. Collapsing the third into the fourth is what made a working
 * sing-box node look blocked.
 */
function capabilityBadge(record?: NodeCapabilityEffective): {
  variant: "success" | "destructive" | "outline" | "secondary";
  label: string;
} {
  if (record?.state === "excluded") {
    return { variant: "destructive", label: t("fleet.nodes.detail.capabilities.state.excluded") };
  }
  if (record?.state === "enrolled") {
    return { variant: "success", label: t("fleet.nodes.detail.capabilities.state.enrolled") };
  }
  if (record?.allowed && record.source === "derived") {
    return { variant: "secondary", label: t("fleet.nodes.detail.capabilities.state.fromConfig") };
  }
  return { variant: "outline", label: t("fleet.nodes.detail.capabilities.state.undecided") };
}

/** The sentence under the capability name: the operator's own reason when they
 *  recorded one, otherwise why the gate would answer the way it does. */
function capabilityNote(record?: NodeCapabilityEffective): string {
  if (!record) return "";
  if (record.record_reason) return record.record_reason;
  if (record.source === "derived") {
    return record.allowed
      ? t("fleet.nodes.detail.capabilities.derivedAllowed")
      : t("fleet.nodes.detail.capabilities.derivedDenied");
  }
  if (record.state) return "";
  if (!record.enforced) return t("fleet.nodes.detail.capabilities.notEnforced");
  return "";
}

const capabilityPending = ref("");
const excludeOpen = ref(false);
const excludeCapability = ref("");
const excludeReason = ref("");

async function setCapability(capability: string, state: "enrolled" | "excluded" | "", reason?: string) {
  if (capabilityPending.value) return;
  capabilityPending.value = capability;
  try {
    await api.nodes.setCapability({ node_id: nodeId.value, capability, state, reason });
    toast.success(t("fleet.nodes.detail.capabilities.saved"));
    capabilitiesQuery.refresh();
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
  } finally {
    capabilityPending.value = "";
  }
}

function openExclude(capability: string) {
  excludeCapability.value = capability;
  excludeReason.value = capabilityState(capability)?.reason ?? "";
  excludeOpen.value = true;
}

async function confirmExclude() {
  if (!excludeReason.value.trim()) return;
  const capability = excludeCapability.value;
  excludeOpen.value = false;
  await setCapability(capability, "excluded", excludeReason.value.trim());
  excludeReason.value = "";
}

const agentUpdatesQuery = useAsyncData<AgentUpdatePolicy[] | undefined>(
  soften((signal) => api.agentUpdates.list({ signal }).then((r) => unwrap(r, "policies"))),
);

const auditQuery = useAsyncData<AuditEvent[] | undefined>(
  soften((signal) => api.audit.query({ node_id: nodeId.value, limit: 40 }, { signal }).then((r) => r.events ?? []), "audit"),
  { pollInterval: 15000 },
);

// The timeline's other two sources. Both are soft: a node page must still
// render when the operator cannot read tasks or approvals, and the timeline
// then simply shows fewer kinds of event rather than an error.
// Filtered by the server. The unfiltered list is every task the fleet has ever
// run and it grows without bound: measured at 3.2s on this fleet, on a page that
// polls it every twenty seconds and then throws away all but one node's rows.
const nodeTasksQuery = useAsyncData<TaskView[] | undefined>(
  soften((signal) => api.tasks.listForNode(nodeId.value, 100, { signal }).then((r) => unwrap(r, "tasks")), "tasks"),
  { pollInterval: 20000 },
);
const nodeResultsQuery = useAsyncData<TaskResult[] | undefined>(
  soften((signal) => api.tasks.results({ node_id: nodeId.value, limit: 40 }, { signal }).then((r) => unwrap(r, "results"))),
  { pollInterval: 20000 },
);
// Filtered by the server to this node, without plan text: the timeline prints
// status, actor and reason and never opens a plan.
const nodeApprovalsQuery = useAsyncData<ApprovalView[] | undefined>(
  soften((signal) => api.approvals.list({ node_id: nodeId.value }, { signal }).then((r) => unwrap(r, "approvals")), "approvals"),
  { pollInterval: 20000 },
);

// Loop health ages tick between polls.
const loopNow = useNow({ interval: 1000 });

const node = computed<Node | undefined>(() =>
  (nodesQuery.data.value ?? []).find((n) => n.id === nodeId.value),
);

/** The node names the tab: "dmit-la-1 · Node · Lattice". */
useObjectTitle(() => node.value?.name || node.value?.id);

/* ----------------------------------------------------------------- */
/* Layers (v3 360 workbench):                                        */
/*  - overview : hardware, live pressure, history & agent loop        */
/*  - network  : reachability & NAT, security/firewall, paths, DDNS   */
/*  - services : what runs here, then the records declared for it     */
/*  - activity : task queue & audit timeline                          */
/*  - settings : identity, IP discovery, launch, updates & danger     */
/* ----------------------------------------------------------------- */
const NODE_LAYERS = ["overview", "network", "services", "activity", "settings"] as const;
type NodeLayer = (typeof NODE_LAYERS)[number];
const layer = useLayer<NodeLayer>(() => NODE_LAYERS, () => "overview");
const layerTabs = computed<LayerTab<NodeLayer>[]>(() => [
  { value: "overview", label: t("fleet.nodes.detail.layers.overview") },
  { value: "network", label: t("fleet.nodes.detail.layers.network") },
  { value: "services", label: t("fleet.nodes.detail.layers.services") },
  { value: "activity", label: t("fleet.nodes.detail.layers.activity") },
  { value: "settings", label: t("fleet.nodes.detail.layers.settings") },
]);

/** Bumped when a service is registered, so the declared records under the list are read again. */
const declaredVersion = ref(0);

const HASH_LAYER: Readonly<Record<string, NodeLayer>> = {
  "#node-network": "network",
  "#node-nat-reachability": "network",
  "#node-beacon": "network",
  "#node-services": "services",
  "#node-geo": "settings",
  "#node-identity": "settings",
  "#node-updates": "settings",
  "#node-orders": "settings",
  "#node-danger": "settings",
};

const scrolledToHash = ref("");
watch(
  () => [layer.value, route.hash, !!node.value] as const,
  async ([current, hash, ready]) => {
    if (!current || !hash || !ready || scrolledToHash.value === hash) return;
    const wantedLayer = HASH_LAYER[hash];
    if (wantedLayer && current !== wantedLayer) {
      layer.value = wantedLayer;
      return;
    }
    await nextTick();
    const target = document.getElementById(decodeURIComponent(hash.slice(1)));
    if (!target) return;
    scrolledToHash.value = hash;
    target.scrollIntoView({ block: "start" });
  },
  { immediate: true },
);

const proof = useProof(nodesQuery);

const launchAllowExec = ref(false);
const launchAllowRootExec = ref(false);
const launchNoExec = ref(false);
const launchAllowTerminal = ref(false);
const launchTerminalTransport = ref<"poll" | "stream">("stream");
const launchSSHAlerts = ref(false);
const launchPlatform = ref<"linux" | "manual">("linux");
const reconfigurePending = ref(false);
const reconfigureResult = ref<
  { command: string; commands?: Record<string, string>; agent_launch?: AgentLaunchConfig; agent_version?: string } | undefined
>();

function seedLaunchDraft(n?: Node) {
  const launch = n?.agent_launch;
  launchAllowExec.value = !!launch?.allow_exec;
  launchAllowRootExec.value = !!launch?.allow_root_exec;
  launchNoExec.value = !!launch?.no_exec;
  launchAllowTerminal.value = !!launch?.allow_terminal;
  launchTerminalTransport.value = launch?.terminal_transport === "poll" ? "poll" : "stream";
  launchSSHAlerts.value = !!launch?.ssh_alerts;
  reconfigureResult.value = undefined;
}

watch(
  () => node.value?.id,
  () => seedLaunchDraft(node.value),
  { immediate: true },
);

function launchPayload(): AgentLaunchConfig {
  return {
    allow_exec: launchAllowExec.value,
    allow_root_exec: launchAllowRootExec.value,
    no_exec: launchNoExec.value,
    allow_terminal: launchAllowTerminal.value,
    terminal_transport: launchAllowTerminal.value ? launchTerminalTransport.value : undefined,
    ssh_alerts: launchSSHAlerts.value,
  };
}

type AgentProfileLike = AgentLaunchConfig | AgentRuntimeConfig | null | undefined;
type LaunchSnapshot = {
  allowExec: boolean;
  allowRootExec: boolean;
  noExec: boolean;
  terminal: "off" | "poll" | "stream";
  sshAlerts: boolean;
};

function launchSnapshot(profile: AgentProfileLike): LaunchSnapshot {
  const allowTerminal = !!profile?.allow_terminal && !profile?.no_exec;
  return {
    allowExec: !!profile?.allow_exec && !profile?.no_exec,
    allowRootExec: !!profile?.allow_root_exec && !!profile?.allow_exec && !profile?.no_exec,
    noExec: !!profile?.no_exec,
    terminal: allowTerminal ? (profile?.terminal_transport === "stream" ? "stream" : "poll") : "off",
    sshAlerts: !!profile?.ssh_alerts,
  };
}

const launchSnapshotKeys: Array<keyof LaunchSnapshot> = [
  "allowExec",
  "allowRootExec",
  "noExec",
  "terminal",
  "sshAlerts",
];

function launchValueLabel(value: LaunchSnapshot[keyof LaunchSnapshot]): string {
  if (typeof value === "boolean") return value ? t("fleet.nodes.detail.launch.enabled") : t("fleet.nodes.detail.launch.disabled");
  return String(value || t("common.misc.none"));
}

function launchSnapshotSummary(snapshot?: LaunchSnapshot): string {
  if (!snapshot) return t("fleet.nodes.detail.launch.runtimeUnknownHint");
  const parts = [
    snapshot.noExec ? "no-exec" : snapshot.allowExec ? "exec" : "no task exec",
    snapshot.allowRootExec ? "root" : "no root",
    `terminal:${snapshot.terminal}`,
  ];
  return parts.join(" · ");
}

function taskSandboxSummary(runtime?: AgentRuntimeConfig | null): string {
  if (!runtime?.task_sandbox) return t("fleet.nodes.detail.launch.taskSandboxUnknown");
  return runtime.task_sandbox;
}

function taskSandboxFeatures(runtime?: AgentRuntimeConfig | null): string {
  const features = runtime?.task_sandbox_features?.filter(Boolean) ?? [];
  return features.length ? features.join(" · ") : t("fleet.nodes.detail.launch.taskSandboxNoFeatures");
}

const savedLaunchSnapshot = computed(() => launchSnapshot(node.value?.agent_launch));
const runtimeLaunchSnapshot = computed(() => (node.value?.agent_runtime ? launchSnapshot(node.value.agent_runtime) : undefined));
const draftLaunchSnapshot = computed(() => launchSnapshot(launchPayload()));
const launchDirty = computed(() => JSON.stringify(savedLaunchSnapshot.value) !== JSON.stringify(draftLaunchSnapshot.value));
const launchRuntimeDrift = computed(
  () => !!runtimeLaunchSnapshot.value && JSON.stringify(runtimeLaunchSnapshot.value) !== JSON.stringify(savedLaunchSnapshot.value),
);
const launchDiffSummary = computed(() => {
  const before = savedLaunchSnapshot.value;
  const after = draftLaunchSnapshot.value;
  const diffs = launchSnapshotKeys
    .filter((key) => before[key] !== after[key])
    .map((key) => `${key}: ${launchValueLabel(before[key])} -> ${launchValueLabel(after[key])}`);
  return diffs.length ? diffs.join("; ") : t("fleet.nodes.detail.launch.noDraftChanges");
});

const reconfigureCommand = computed(() => {
  const result = reconfigureResult.value;
  if (!result) return "";
  return result.commands?.[launchPlatform.value] || result.command;
});

const reconfigureInstallNote = computed(() =>
  reconfigureInstall(reconfigureResult.value?.agent_version, node.value?.agent_version, launchPlatform.value),
);

function extractEnvAssignment(command: string, key: string): string {
  const match = command.match(new RegExp(`${key}=('([^']*)'|"([^"]*)"|([^\\s;]+))`));
  return match?.[2] || match?.[3] || match?.[4] || "";
}

const reconfigureCommandNodeId = computed(() => extractEnvAssignment(reconfigureCommand.value, "LATTICE_NODE_ID"));
const reconfigureCommandMismatch = computed(
  () => !!reconfigureCommand.value && !!node.value?.id && !!reconfigureCommandNodeId.value && reconfigureCommandNodeId.value !== node.value.id,
);

async function generateReconfigureCommand() {
  const id = node.value?.id;
  if (!id) return;
  reconfigurePending.value = true;
  try {
    reconfigureResult.value = await api.nodes.reconfigureCommand({
      node_id: id,
      agent_launch: launchPayload(),
    });
    toast.success(t("fleet.nodes.detail.launch.toastGenerated"));
    await nodesQuery.refresh();
  } catch (error) {
    toast.error(error instanceof Error ? error.message : t("fleet.nodes.detail.launch.toastFailed"));
  } finally {
    reconfigurePending.value = false;
  }
}

/** List has loaded but no node carries this id → render a "not found" state. */
const notFound = computed(
  () => nodesQuery.data.value !== undefined && !nodesQuery.loading.value && !node.value,
);

/** One reading for the badge, the sparkline colour and the terminal gate: the status word. */
const statusInfo = computed(() => describeNodeStatus(node.value ?? {}));
const meta = computed(() => statusMeta(statusInfo.value.health));
/** The agent is in contact: online or degraded. Disabled outranks a live agent. */
const isLive = computed(() => statusInfo.value.reporting);

const statusBadge = computed(() => ({
  variant: meta.value.badgeVariant,
  label: t(statusInfo.value.labelKey),
}));

/** Why an update cannot be planned for it: the machine itself takes no orders. The stop switches are no reason, a plan waits for them. */
const updateRefused = computed(() => orderBlock.reason(node.value, "plan"));
/** Orders to the machine: whether something keeps them from it, and the switch of its own. */
const orderBlock = useOrderBlock();
const stops = useOrderStopsStore();
const terminalBlocked = computed(() => (node.value && isReporting(node.value) ? orderBlock.reason(node.value, "terminal") : ""));
const ownStop = computed(() => (node.value ? stops.nodeStop(node.value.id) : null));

/** Why the header offers no terminal: the node is disabled, its agent is not reporting, or it takes no orders. */
const terminalOffText = computed(() => {
  const n = node.value;
  if (terminalBlocked.value) return terminalBlocked.value;
  return n && (n.disabled || nodeStatus(n) === "disabled") ? t("fleet.nodes.detail.terminalOffDisabled") : t("fleet.nodes.detail.terminalOffNotReporting");
});

/**
 * The server's account of the word: since when, and the one sentence naming
 * the evidence. A node offline since 2026-08-27 and one that never reported
 * used to print the same badge with nothing to tell them apart.
 */
const statusSince = computed(() => (node.value ? nodeStatusSince(node.value) : undefined));
/**
 * The server's sentence only where it names evidence the client cannot word
 * (degraded: which part broke). Other statuses read their translated
 * explanation; the server's English sentence repeated the age beside it and
 * froze it.
 */
const statusReason = computed(() => {
  if (!node.value) return "";
  return nodeStatus(node.value) === "degraded" ? nodeStatusReason(node.value) : "";
});

/**
 * Whether the resource card is reporting a measurement or a memory.
 *
 * It used to print CPU, throughput and a twelve-day uptime for a machine last
 * heard from six days earlier, under a heading that said "Live status". The
 * numbers are still worth showing; the heading and the description now say
 * which of the three cases the card is in.
 */
const metricSample = computed(() => metricFreshness(node.value ?? {}, hasMetricSample(node.value?.metrics)));
const metricsAreLive = computed(() => metricSample.value === "live");
const noSample = computed(() => metricSample.value === "none");
const levelHint = computed(() => levelStatus(node.value, statusInfo.value.status));
const metricsWithheld = computed(() => withholds(node.value, "metrics"));
const statusCardTitle = computed(() =>
  metricsAreLive.value || metricsWithheld.value ? t("fleet.nodes.detail.liveStatus") : t("fleet.nodes.detail.lastKnownStatus"),
);
const statusCardDesc = computed(() => {
  if (metricsWithheld.value) return t("orders.withheld.metrics");
  if (metricsAreLive.value) return t("fleet.nodes.detail.liveStatusDesc");
  if (noSample.value) return t("fleet.nodes.detail.noStatusDesc");
  return t("fleet.nodes.detail.lastKnownStatusDesc", {
    time: formatRelativeTime(node.value?.metrics?.collected_at ?? node.value?.last_seen),
  });
});

/* Feed each poll into the shared ring so the sparkline accrues history. */
const metricBuffer = useMetricBuffer();
watch(
  () => nodesQuery.data.value,
  (list) => {
    for (const n of list ?? []) metricBuffer.record(n.id, n.metrics);
  },
  { immediate: true },
);

/* ----------------------------------------------------------------- */
/* In-session CPU sparkline (inline SVG, CSP-safe, same approach as    */
/* NodeCard) from the shared metric buffer.                            */
/* ----------------------------------------------------------------- */
const SPARK_W = 240;
const SPARK_H = 44;
const cpuSeries = computed(() =>
  metricBuffer
    .series(nodeId.value, "cpu")
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v)),
);
const hasSpark = computed(() => cpuSeries.value.length >= 2);
const sparkPoints = computed(() => {
  const vs = cpuSeries.value;
  if (vs.length < 2) return "";
  const pad = 3;
  const usable = SPARK_H - pad * 2;
  const max = Math.max(100, ...vs);
  const min = 0;
  const span = max - min || 1;
  return vs
    .map((v, i) => {
      const x = (i / (vs.length - 1)) * SPARK_W;
      const y = pad + (1 - (v - min) / span) * usable;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
});

/* ----------------------------------------------------------------- */
/* Derived side-panel data.                                            */
/* ----------------------------------------------------------------- */
const groupBadges = computed(() => {
  const ids = node.value?.group_ids ?? [];
  const all = groupsQuery.data.value ?? [];
  return ids
    .map((id) => {
      const g = all.find((x) => x.id === id);
      return { id, name: g?.name ?? id, color: g?.color, leader: !!g && g.leader_id === nodeId.value };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
});

/** Cross-link a group chip to the Groups page with that group pre-selected. */
function goToGroup(id: string) {
  router.push({ name: "groups", query: { open: id } });
}

function goToGroups() {
  router.push({ name: "groups" });
}

const displayTags = computed(() =>
  [...(node.value?.tags ?? [])].sort((a, b) => a.localeCompare(b)),
);

const nodeDdns = computed(() =>
  (ddnsQuery.data.value ?? []).filter((d) => d.node_id === nodeId.value),
);

const updatePolicy = computed(() =>
  (agentUpdatesQuery.data.value ?? []).find((p) => p.node_id === nodeId.value),
);
const agentAppliedVersionMismatch = computed(() => {
  const current = node.value?.agent_version?.trim();
  const applied = updatePolicy.value?.last_applied_version?.trim();
  return !!current && !!applied && current !== applied;
});
const activeAgentUpdateError = computed(() => {
  const error = updatePolicy.value?.last_error?.trim();
  if (!error) return "";
  const current = node.value?.agent_version?.trim();
  const applied = updatePolicy.value?.last_applied_version?.trim();
  const target = updatePolicy.value?.target_version?.trim();
  if (current && applied && current === applied) return "";
  if (current && target && target !== "latest" && current === target) return "";
  return error;
});
const updateTarget = ref("latest");
const updateAuto = ref(false);
const updateDraftTouched = ref(false);
const updateDraftNodeId = ref("");
const updateDraftSeedKey = ref("");

function updatePolicySeedKey(policy: AgentUpdatePolicy | undefined, id: string) {
  return [
    id,
    policy?.target_version ?? "",
    policy?.enabled ? "1" : "0",
    policy?.auto_plan ? "1" : "0",
    policy?.last_planned_at ?? "",
    policy?.last_applied_version ?? "",
    policy?.last_error ?? "",
  ].join("|");
}

function seedUpdateDraft(policy: AgentUpdatePolicy | undefined, id: string) {
  updateTarget.value = policy?.target_version || "latest";
  updateAuto.value = !!policy?.enabled && !!policy?.auto_plan;
  updateDraftTouched.value = false;
  updateDraftNodeId.value = id;
  updateDraftSeedKey.value = updatePolicySeedKey(policy, id);
}

function touchUpdateDraft() {
  updateDraftTouched.value = true;
}

/**
 * Say "never checked in" rather than formatting the server's zero time, which
 * renders as a six-figure number of days ago. The reading itself lives in
 * `@/lib/status`; this used to be a private copy of it in each of three views.
 */
function lastSeenText(node: Node): string {
  // A disabled node keeps the disabled status, so the zero or absent
  // last_seen is what says it never checked in.
  if (hasNeverReported(node) || isZeroTime(node.last_seen)) return t("fleet.nodes.list.neverSeen");
  return t("fleet.nodes.list.lastSeen", { time: formatRelativeTime(node.last_seen) });
}

const savedUpdateSummary = computed(() => {
  const policy = updatePolicy.value;
  if (!policy) return t("fleet.nodes.detail.noUpdatePolicy");
  return `${policy.target_version || "latest"} · ${policy.enabled && policy.auto_plan ? t("fleet.nodes.detail.autoPlan") : t("common.status.disabled")}`;
});

const draftUpdateSummary = computed(() => `${updateTarget.value.trim() || "latest"} · ${updateAuto.value ? t("fleet.nodes.detail.autoPlan") : t("common.status.disabled")}`);

const updateDirty = computed(() => {
  const policy = updatePolicy.value;
  const savedTarget = policy?.target_version || "latest";
  const savedAuto = !!policy?.enabled && !!policy?.auto_plan;
  return (updateTarget.value.trim() || "latest") !== savedTarget || updateAuto.value !== savedAuto;
});

watch(
  [updatePolicy, () => node.value?.id],
  ([policy, id]) => {
    if (!id) return;
    const seedKey = updatePolicySeedKey(policy, id);
    if (updateDraftNodeId.value !== id) {
      seedUpdateDraft(policy, id);
      return;
    }
    if (seedKey === updateDraftSeedKey.value) return;
    if (!updateDraftTouched.value) seedUpdateDraft(policy, id);
  },
  { immediate: true },
);

const auditEvents = computed(() => auditQuery.data.value ?? []);

/**
 * What happened to this machine, in order, from every source that records it.
 * Audit alone answered "what did the server log"; the question an operator
 * arrives with is "what happened here", and a task run, the approval that
 * authorised it and the audit line it produced are three records of one story.
 */
const timeline = computed(() =>
  buildNodeTimeline({
    nodeId: nodeId.value,
    audit: auditEvents.value,
    tasks: nodeTasksQuery.data.value ?? [],
    results: nodeResultsQuery.data.value ?? [],
    approvals: nodeApprovalsQuery.data.value ?? [],
    limit: timelineExpanded.value ? 100 : 12,
  }),
);
const timelineDays = computed(() => groupByDay(timeline.value));
/** The timeline sources this principal cannot read, named for the line under the card title. */
const timelineHidden = computed(() => {
  const names = (["audit", "tasks", "approvals"] as const)
    .filter((key) => forbidden.has(key))
    .map((key) => t(`fleet.nodes.detail.activitySource.${key}`));
  return names.join(locale.value.startsWith("zh") ? "、" : ", ");
});

// What has not run yet on this machine. The timeline answers what already
// happened; when a node has been down, the question is what is stacked up
// against it and in what order it will be taken.
const nodeQueue = computed(() => buildNodeQueue(nodeTasksQuery.data.value ?? [], nodeId.value));

/** Translated fragments for the lease line, including the duration units. */
function leaseText() {
  return {
    leasedFor: (age: string) => t("operations.tasks.leasedFor", { age }),
    attemptOf: (attempt: number, max: number) => t("operations.tasks.attemptOf", { attempt, max }),
    duration: {
      days: (n: number) => t("common.duration.days", { n }),
      hours: (n: number) => t("common.duration.hours", { n }),
      minutes: (n: number) => t("common.duration.minutes", { n }),
      seconds: (n: number) => t("common.duration.seconds", { n }),
    },
    stalledNoLease: t("operations.tasks.stalledNoLease"),
  };
}

/**
 * "leased 41 min, attempt 2 of 3", or the whole account of a stall said once.
 * Empty on a server too old to count attempts.
 */
function queueLeaseLabel(entry: NodeQueueEntry): string {
  const text = leaseText();
  return entry.stalled ? stalledText(entry.lease, text) : leaseAttemptLabel(entry.lease, text);
}

/** The state this entry is in, in the vocabulary the Tasks page uses. */
function queueState(entry: NodeQueueEntry): "stalled" | "leased" | "queued" {
  if (entry.stalled) return "stalled";
  if (entry.running) return "leased";
  return "queued";
}

/**
 * Badge for a queue entry. The colour comes from the shared task-state table,
 * not from a private one: this used to paint Stalled red while the Tasks page
 * painted it amber, and Running amber while Tasks painted it grey.
 */
function queueBadge(entry: NodeQueueEntry): { variant: ReturnType<typeof taskStateStyle>["variant"]; label: string } {
  const labels = {
    stalled: "fleet.nodes.detail.queueStalled",
    leased: "fleet.nodes.detail.queueRunning",
    queued: "fleet.nodes.detail.queueWaiting",
  } as const;
  const state = queueState(entry);
  return { variant: taskStateStyle(state).variant, label: t(labels[state]) };
}
const timelineExpanded = ref(false);
const timelineHasMore = computed(
  () =>
    !timelineExpanded.value &&
    buildNodeTimeline({
      nodeId: nodeId.value,
      audit: auditEvents.value,
      tasks: nodeTasksQuery.data.value ?? [],
      results: nodeResultsQuery.data.value ?? [],
      approvals: nodeApprovalsQuery.data.value ?? [],
    }).length > timeline.value.length,
);

/** Icon per source, so the eye can separate kinds without reading. */
function timelineIcon(kind: TimelineEntry["kind"]) {
  if (kind === "task") return SquareTerminal;
  if (kind === "approval") return ShieldCheck;
  return ScrollText;
}

/** allow/ok are quiet; deny/failed/rejected are the ones worth finding. */
function outcomeVariant(outcome: string): "default" | "secondary" | "destructive" | "outline" {
  if (["deny", "failed", "rejected", "cancelled"].includes(outcome)) return "destructive";
  if (["allow", "ok", "applied", "finished", "approved"].includes(outcome)) return "secondary";
  return "outline";
}

/**
 * Where a timeline entry leads, with the record's own id along for the ride.
 * A bare /approvals drops the operator into a list of hundreds and asks them to
 * find again the row they just clicked; the destination opens it in its
 * sheet on ?open= (design 23, 3.5).
 */
function timelineHref(entry: TimelineEntry): RouteLocationRaw | undefined {
  if (!entry.ref) return undefined;
  return {
    name: entry.ref.kind === "task" ? "tasks" : "approvals",
    query: { open: entry.ref.id },
  };
}

function decisionVariant(d: string): "success" | "destructive" | "secondary" {
  if (d === "allow") return "success";
  if (d === "deny") return "destructive";
  return "secondary";
}

function geoSourceLabel(source?: string): string {
  if (source === "auto") return t("fleet.nodes.detail.geoSourceAuto");
  if (source === "operator" || !source) return t("fleet.nodes.detail.geoSourceOperator");
  return source;
}

const hasGeo = computed(() => {
  const g = node.value?.geo;
  return !!g && Object.values(g).some((v) => v !== undefined && v !== "" && v !== null);
});

/* ----------------------------------------------------------------- */
/* Navigation + mutations.                                             */
/* ----------------------------------------------------------------- */
function goBack() {
  router.push({ name: "nodes" });
}

function openTerminal() {
  if (!canOpenTerminal.value || !node.value || !isReporting(node.value) || terminalBlocked.value) return;
  router.push({ name: "terminal", query: { node_id: node.value.id, connect: "1" } });
}

function refreshAll() {
  nodesQuery.refresh();
  auditQuery.refresh();
  groupsQuery.refresh();
  ddnsQuery.refresh();
  agentUpdatesQuery.refresh();
}

/* ----------------------------------------------------------------- */
/* Identity editing (name / role / tags). Operator-owned; gated on    */
/* node:admin like the other admin controls. The form seeds once per  */
/* node id so the 5s poll never clobbers an in-progress edit.         */
/* ----------------------------------------------------------------- */
const editName = ref("");
const editRole = ref("");
const editTags = ref<string[]>([]);
const editComment = ref("");
const editAgentSourceAllowlist = ref("");
const editPurity = ref("");
const editQuality = ref("");
const editInventoryNotes = ref("");
const tagDraft = ref("");
const identityPending = ref(false);

watch(
  () => node.value?.id,
  () => {
    editName.value = node.value?.name ?? "";
    editRole.value = node.value?.role ?? "";
    editTags.value = [...(node.value?.tags ?? [])].sort((a, b) => a.localeCompare(b));
    editComment.value = node.value?.comment ?? "";
    editAgentSourceAllowlist.value = [...(node.value?.agent_source_allowlist ?? [])].join("\n");
    editPurity.value = node.value?.inventory?.purity_percent?.toString() ?? "";
    editQuality.value = node.value?.inventory?.quality ?? "";
    editInventoryNotes.value = node.value?.inventory?.notes ?? "";
    tagDraft.value = "";
  },
  { immediate: true },
);

/** Parsed purity draft: undefined when empty, NaN when invalid (blocks Save). */
const purityDraft = computed<number | undefined>(() => {
  const raw = editPurity.value.trim();
  if (!raw) return undefined;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 100) return Number.NaN;
  return parsed;
});
const purityInvalid = computed(() => Number.isNaN(purityDraft.value));

function addTag() {
  const v = tagDraft.value.trim();
  if (v && !editTags.value.includes(v)) {
    editTags.value = [...editTags.value, v].sort((a, b) => a.localeCompare(b));
  }
  tagDraft.value = "";
}

function removeTag(tag: string) {
  editTags.value = editTags.value.filter((t) => t !== tag);
}

function parseAgentSourceAllowlistDraft(): string[] {
  return editAgentSourceAllowlist.value
    .split(/[\n,]+/)
    .map((value) => value.trim())
    .filter(Boolean);
}

/** True when the form differs from the persisted identity (gates Save). */
const identityDirty = computed(() => {
  const n = node.value;
  if (!n) return false;
  const tags = [...(n.tags ?? [])].sort((a, b) => a.localeCompare(b));
  const tagsEqual =
    editTags.value.length === tags.length && editTags.value.every((t, i) => t === tags[i]);
  const persistedSources = [...(n.agent_source_allowlist ?? [])].sort((a, b) => a.localeCompare(b));
  const draftSources = parseAgentSourceAllowlistDraft().sort((a, b) => a.localeCompare(b));
  const sourcesEqual =
    draftSources.length === persistedSources.length &&
    draftSources.every((source, i) => source === persistedSources[i]);
  const inv = n.inventory ?? undefined;
  const purityEqual =
    (purityDraft.value === undefined && inv?.purity_percent === undefined) ||
    purityDraft.value === inv?.purity_percent;
  return (
    editName.value.trim() !== (n.name ?? "") ||
    editRole.value.trim() !== (n.role ?? "") ||
    editComment.value.trim() !== (n.comment ?? "") ||
    !tagsEqual ||
    !sourcesEqual ||
    !purityEqual ||
    editQuality.value.trim() !== (inv?.quality ?? "") ||
    editInventoryNotes.value.trim() !== (inv?.notes ?? "")
  );
});

async function saveIdentity() {
  if (!node.value || !canAdminNodes.value || purityInvalid.value) return;
  identityPending.value = true;
  try {
    const res = await api.nodes.update({
      node_id: node.value.id,
      name: editName.value.trim(),
      role: editRole.value.trim(),
      comment: editComment.value.trim(),
      tags: editTags.value,
      agent_source_allowlist: parseAgentSourceAllowlistDraft(),
      // Always sent: the form is seeded from the persisted value, so this is
      // replace-semantics; an all-empty object clears the inventory record.
      inventory: {
        purity_percent: purityDraft.value,
        quality: editQuality.value.trim() || undefined,
        notes: editInventoryNotes.value.trim() || undefined,
      },
    });
    editName.value = res.name;
    editRole.value = res.role;
    editComment.value = res.comment ?? "";
    editTags.value = [...(res.tags ?? [])].sort((a, b) => a.localeCompare(b));
    editAgentSourceAllowlist.value = [...(res.agent_source_allowlist ?? [])].join("\n");
    editPurity.value = res.inventory?.purity_percent?.toString() ?? "";
    editQuality.value = res.inventory?.quality ?? "";
    editInventoryNotes.value = res.inventory?.notes ?? "";
    toast.success(t("fleet.nodes.detail.identitySaved"));
    await nodesQuery.refresh();
  } catch (error) {
    if (error instanceof ApiError && error.isForbidden) {
      toast.error(t("fleet.nodes.detail.identityForbidden"));
    } else {
      toast.error(error instanceof Error ? error.message : t("fleet.nodes.detail.identitySaveFailed"));
    }
  } finally {
    identityPending.value = false;
  }
}

function displayInternalAddress(value?: string, publicValue?: string): string {
  if (!value) return t("common.misc.none");
  if (publicValue && value === publicValue) return t("fleet.nodes.detail.sameAsPublic");
  return value;
}

function copyableInternalAddress(value?: string, publicValue?: string): string {
  if (!value || (publicValue && value === publicValue)) return "";
  return value;
}

function hostKernel(facts?: Node["host_facts"]): string {
  return facts?.kernel_version || facts?.kernel || "";
}

const pending = ref(false);
const debugPending = ref(false);
const planningUpdate = ref(false);
const updateNoopOpen = ref(false);
const updateNoopMessage = ref("");
const savingUpdatePolicy = ref(false);
const resolvingGeo = ref(false);
const rotatedToken = ref<{ node_id: string; token: string } | undefined>();

/* Disabling a node and rotating its token both take effect the moment they run,
   so each is gated behind a confirm naming the node. Re-enabling is not
   destructive and still runs straight away. */
const disableOpen = ref(false);
const rotateOpen = ref(false);
const nodeLabel = computed(() => node.value?.name || node.value?.id || "");

function requestDisable(disabled: boolean) {
  if (!disabled) {
    void setDisabled(false);
    return;
  }
  disableOpen.value = true;
}

async function confirmDisable() {
  try {
    await setDisabled(true);
  } finally {
    disableOpen.value = false;
  }
}

async function confirmRotateToken() {
  try {
    await rotateToken();
  } finally {
    rotateOpen.value = false;
  }
}

async function setDisabled(disabled: boolean) {
  if (!node.value) return;
  pending.value = true;
  try {
    await api.nodes.disable(node.value.id, disabled);
    toast.success(disabled ? t("fleet.nodes.toast.nodeDisabled") : t("fleet.nodes.toast.nodeEnabled"));
    await nodesQuery.refresh();
  } catch (error) {
    toast.error(error instanceof Error ? error.message : t("fleet.nodes.toast.updateFailed"));
  } finally {
    pending.value = false;
  }
}

async function rotateToken() {
  if (!node.value) return;
  pending.value = true;
  rotatedToken.value = undefined;
  try {
    rotatedToken.value = await api.nodes.rotateToken(node.value.id);
    toast.success(t("fleet.nodes.toast.tokenRotated"));
  } catch (error) {
    toast.error(error instanceof Error ? error.message : t("fleet.nodes.toast.rotationFailed"));
  } finally {
    pending.value = false;
  }
}

/* ----------------------------------------------------------------- */
/* Hard delete (irreversible cascade). The flow previews the impact    */
/* via deletePlan, then gates the confirm button behind a type-the-    */
/* name check before calling delete and routing back to the fleet.     */
/* ----------------------------------------------------------------- */
const deleteOpen = ref(false);
const deletePending = ref(false);
const deletePlanning = ref(false);
const deletePlan = ref<NodeDeletePlanView | undefined>();
const deleteNameInput = ref("");

/** Count fields rendered as "label: N" rows, in cascade order. Only nonzero
 *  rows show, so a node with no dependents reads as a clean delete. */
const DELETE_COUNT_FIELDS: { key: string; field: keyof NodeDeletePlanView }[] = [
  { key: "tasksStripped", field: "tasks_stripped" },
  { key: "tasksDeleted", field: "tasks_deleted" },
  { key: "taskResults", field: "task_results" },
  { key: "ddnsProfiles", field: "ddns_profiles" },
  { key: "machineProfiles", field: "machine_profiles" },
  { key: "nftInputs", field: "nft_inputs" },
  { key: "dnsDeployments", field: "dns_deployments" },
  { key: "netPolicies", field: "net_policies" },
  { key: "netPeerRulesStripped", field: "net_peer_rules_stripped" },
  { key: "groupPolicyRulesStripped", field: "group_policy_rules_stripped" },
  { key: "groupPolicyScopesStripped", field: "group_policy_scopes_stripped" },
  { key: "geoRoutingStripped", field: "geo_routing_stripped" },
  { key: "geoRoutingDeleted", field: "geo_routing_deleted" },
  { key: "agentUpdatePolicies", field: "agent_update_policies" },
  { key: "monitorsStripped", field: "monitors_stripped" },
  { key: "monitorResults", field: "monitor_results" },
  { key: "logSources", field: "log_sources" },
  { key: "groups", field: "groups" },
  { key: "approvals", field: "approvals" },
  { key: "tunnels", field: "tunnels" },
  // These were reported by the server and never shown. A delete preview that
  // under-reports is worse than none: it is the one screen whose entire job is
  // telling the operator what disappears.
  { key: "proxyNodeProfiles", field: "proxy_node_profiles" },
  { key: "proxyUsageSnapshots", field: "proxy_usage_snapshots" },
  { key: "guardRealitySnapshots", field: "guard_reality_snapshots" },
  { key: "guardBindings", field: "guard_bindings" },
  { key: "managedLines", field: "managed_lines" },
  { key: "lineChainAttemptsReleased", field: "line_chain_attempts_released" },
  { key: "lineChainDefinitionsDeleted", field: "line_chain_definitions_deleted" },
  { key: "lineChainTargetsDrifted", field: "line_chain_targets_drifted" },
  { key: "lineChainLeaseConflicts", field: "line_chain_lease_conflicts" },
  { key: "terminalSessions", field: "terminal_sessions" },
];

const deleteImpactRows = computed(() => {
  const plan = deletePlan.value;
  if (!plan) return [];
  return DELETE_COUNT_FIELDS.map((f) => ({
    key: f.key,
    label: t(`fleet.nodes.detail.deleteCounts.${f.key}`),
    count: Number(plan[f.field] ?? 0),
  })).filter((r) => r.count > 0);
});

/** Confirm is gated until the typed value exactly matches what the prompt asks
 *  for: the node name, or its id when the node has no name (matches the prompt
 *  copy, which falls back to id). */
const deleteNameMatches = computed(
  () =>
    !!node.value &&
    deleteNameInput.value.trim() === (node.value.name || node.value.id),
);

async function openDeleteDialog() {
  if (!node.value || !canAdminNodes.value) return;
  deleteNameInput.value = "";
  deletePlan.value = undefined;
  deleteOpen.value = true;
  deletePlanning.value = true;
  try {
    deletePlan.value = await api.nodes.deletePlan(node.value.id);
  } catch (error) {
    // The dialog still opens; the operator can confirm without the preview.
    toast.error(error instanceof Error ? error.message : t("fleet.nodes.detail.deletePlanFailed"));
  } finally {
    deletePlanning.value = false;
  }
}

async function deleteNode() {
  if (!node.value || !canAdminNodes.value || !deleteNameMatches.value) return;
  deletePending.value = true;
  try {
    await api.nodes.delete(node.value.id);
    toast.success(t("fleet.nodes.toast.nodeDeleted"));
    deleteOpen.value = false;
    goBack();
  } catch (error) {
    toast.error(error instanceof Error ? error.message : t("fleet.nodes.toast.deleteFailed"));
  } finally {
    deletePending.value = false;
  }
}

function onDeleteOpenChange(value: boolean) {
  if (deletePending.value) return;
  deleteOpen.value = value;
  if (!value) {
    deleteNameInput.value = "";
    deletePlan.value = undefined;
  }
}

async function setNodeDebug(enabled: boolean, collect?: boolean) {
  if (!node.value || !canAdminNodes.value) return;
  debugPending.value = true;
  try {
    await api.nodes.setDebug(node.value.id, enabled, collect);
    toast.success(t("fleet.nodes.toast.debugUpdated"));
    await nodesQuery.refresh();
  } catch (error) {
    toast.error(error instanceof Error ? error.message : t("fleet.nodes.toast.debugFailed"));
  } finally {
    debugPending.value = false;
  }
}

// Per-node public-IP discovery override editor. "inherit" maps to the empty
// server mode (clear the override). The form seeds once per node id so a 5s
// poll never clobbers an in-progress edit.
const ipMode = ref<"inherit" | "auto" | "static" | "resolver" | "script">("inherit");
const ipStaticV4 = ref("");
const ipStaticV6 = ref("");
const ipResolvers = ref("");
const ipScript = ref("");
const ipConfigPending = ref(false);
const canSaveIPConfig = computed(() => {
  if (ipMode.value !== "script") return true;
  return !!ipScript.value.trim() || !!node.value?.ip_config?.script_sha256;
});

watch(
  () => node.value?.id,
  () => {
    const c = node.value?.ip_config;
    ipMode.value = c?.mode ? c.mode : "inherit";
    ipStaticV4.value = c?.static_ipv4 ?? "";
    ipStaticV6.value = c?.static_ipv6 ?? "";
    ipResolvers.value = (c?.resolvers ?? []).join("\n");
    ipScript.value = "";
  },
  { immediate: true },
);

/** A script runs on the machine, so saving one is an order; an address or resolvers are pushed as a setting. The server's answer explains the rest. */
const ipSaveBlocked = computed(() => {
  if (ipMode.value === "script") return orderBlock.reason(node.value, "ip_script");
  const pushes = ["static", "resolver"].includes(ipMode.value) || (ipMode.value === "auto" && !!(ipStaticV4.value.trim() || ipStaticV6.value.trim() || ipResolvers.value.trim()));
  return pushes ? orderBlock.reason(node.value, "setting") : "";
});

async function saveIPConfig() {
  if (!node.value || !canAdminNodes.value) return;
  if (ipSaveBlocked.value) {
    toast.error(ipSaveBlocked.value);
    return;
  }
  ipConfigPending.value = true;
  try {
    await api.nodes.ipConfig({
      node_id: node.value.id,
      mode: ipMode.value === "inherit" ? "" : ipMode.value,
      static_ipv4: ipStaticV4.value.trim(),
      static_ipv6: ipStaticV6.value.trim(),
      resolvers: ipResolvers.value
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
      script: ipMode.value === "script" ? ipScript.value : undefined,
    });
    toast.success(t("fleet.nodes.detail.ipConfig.saved"));
    await nodesQuery.refresh();
  } catch (error) {
    toast.error(error instanceof Error ? error.message : t("fleet.nodes.detail.ipConfig.saveFailed"));
  } finally {
    ipConfigPending.value = false;
  }
}

// Clearing drops the override and saves immediately, so it asks first.
const clearIPOpen = ref(false);

async function clearIPConfig() {
  ipMode.value = "inherit";
  try {
    await saveIPConfig();
  } finally {
    clearIPOpen.value = false;
  }
}

function officialUpdateRequest(autoPlan = updateAuto.value) {
  return {
    node_id: node.value?.id ?? "",
    enabled: true,
    auto_plan: autoPlan,
    target_version: updateTarget.value.trim() || "latest",
  };
}

async function saveAutoUpdate() {
  if (!node.value || !canAdminNodes.value) return;
  savingUpdatePolicy.value = true;
  try {
    await api.agentUpdates.upsert(officialUpdateRequest(updateAuto.value));
    toast.success(t("fleet.nodes.detail.updatePolicySaved"));
    updateDraftTouched.value = false;
    await agentUpdatesQuery.refresh();
  } catch (error) {
    toast.error(error instanceof Error ? error.message : t("fleet.nodes.detail.updatePolicySaveFailed"));
  } finally {
    savingUpdatePolicy.value = false;
  }
}

async function planUpdate(force = false) {
  if (!node.value || !canPlanUpdates.value) return;
  // Before anything is saved: the header menu, the button and the forced retry all come here.
  if (updateRefused.value) {
    toast.error(updateRefused.value);
    return;
  }
  planningUpdate.value = true;
  try {
    await api.agentUpdates.upsert(officialUpdateRequest(updateAuto.value));
    updateDraftTouched.value = false;
    await api.agentUpdates.plan(node.value.id, force || undefined);
    toast.success(t("fleet.nodes.detail.updatePlanned"));
    updateNoopOpen.value = false;
    await agentUpdatesQuery.refresh();
  } catch (error) {
    if (isAgentUpdateNoopError(error) && !force) {
      updateNoopMessage.value = error.message || t("fleet.nodes.detail.nodeAlreadyTarget");
      updateNoopOpen.value = true;
      await agentUpdatesQuery.refresh();
    } else {
      toast.error(error instanceof Error ? error.message : t("fleet.nodes.detail.updatePlanFailed"));
    }
  } finally {
    planningUpdate.value = false;
  }
}

function forcePlanUpdate() {
  void planUpdate(true);
}

async function resolveGeo() {
  if (!node.value || !canAdminNodes.value) return;
  resolvingGeo.value = true;
  try {
    const res = await api.nodes.resolveGeo({ node_id: node.value.id, overwrite: true });
    const results = res.results ?? [];
    if (results.some((r) => r.status === "resolver_disabled")) {
      toast.error(t("fleet.map.toast.resolverDisabled"));
      return;
    }
    const updated = results.filter((r) => r.status === "updated").length;
    if (updated > 0) {
      toast.success(t("fleet.map.toast.resolved", { count: updated }));
      await nodesQuery.refresh();
      return;
    }
    if (results.some((r) => r.status === "no_public_ip")) {
      toast.error(t("fleet.map.toast.resolveNoPublicIp", { count: 1 }));
      return;
    }
    toast.info(t("fleet.map.toast.resolveNoop"));
  } catch (error) {
    toast.error(error instanceof Error ? error.message : t("fleet.map.toast.resolveFailed"));
  } finally {
    resolvingGeo.value = false;
  }
}

/** What the node page knows and from where: the status read and the agent's version. */
const proofSegments = computed<ProofSegment[]>(() => {
  const n = node.value;
  if (!n) return [];
  const out: ProofSegment[] = [{ key: "status", text: statusBadge.value.label }];
  if (n.agent_version) out.push({ key: "agent", text: t("fleet.nodes.detail.proofAgent", { version: n.agent_version }) });
  out.push({ key: "via", text: t("fleet.nodes.detail.proofVia"), tone: "muted" });
  return out;
});

/* ----------------------------------------------------------------- */
/* Location (moved here from the Map's editor, design 23, 4.2). The   */
/* form seeds once per node id so a poll never clobbers an edit.      */
/* ----------------------------------------------------------------- */
const geoCountry = ref("");
const geoRegion = ref("");
const geoCity = ref("");
const geoLat = ref("");
const geoLon = ref("");
const geoPending = ref(false);
const clearGeoOpen = ref(false);

function seedGeo(n?: Node): void {
  geoCountry.value = n?.geo?.country ?? "";
  geoRegion.value = n?.geo?.region ?? "";
  geoCity.value = n?.geo?.city ?? "";
  geoLat.value = n?.geo?.lat?.toString() ?? "";
  geoLon.value = n?.geo?.lon?.toString() ?? "";
}
watch(() => node.value?.id, () => seedGeo(node.value), { immediate: true });

function parseCoordinate(value: string, limit: number): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && Math.abs(parsed) <= limit ? parsed : undefined;
}

const geoLatValue = computed(() => parseCoordinate(geoLat.value, 90));
const geoLonValue = computed(() => parseCoordinate(geoLon.value, 180));
const geoInvalid = computed(() => geoLatValue.value === undefined || geoLonValue.value === undefined);
const geoDirty = computed(() => {
  const g = node.value?.geo;
  return (
    geoCountry.value.trim() !== (g?.country ?? "") ||
    geoRegion.value.trim() !== (g?.region ?? "") ||
    geoCity.value.trim() !== (g?.city ?? "") ||
    geoLat.value.trim() !== (g?.lat?.toString() ?? "") ||
    geoLon.value.trim() !== (g?.lon?.toString() ?? "")
  );
});

async function saveGeo(): Promise<void> {
  const n = node.value;
  if (!n || !canAdminNodes.value || geoInvalid.value) return;
  geoPending.value = true;
  try {
    await api.nodes.updateGeo(n.id, {
      country: geoCountry.value.trim() || undefined,
      region: geoRegion.value.trim() || undefined,
      city: geoCity.value.trim() || undefined,
      lat: geoLatValue.value,
      lon: geoLonValue.value,
      provider: n.geo?.provider,
      asn: n.geo?.asn,
      as_org: n.geo?.as_org,
    });
    toast.success(t("fleet.map.toast.locationSaved"));
    await nodesQuery.refresh();
    seedGeo(node.value);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : t("fleet.map.toast.saveFailed"));
  } finally {
    geoPending.value = false;
  }
}

async function clearGeo(): Promise<void> {
  const n = node.value;
  if (!n || !canAdminNodes.value) return;
  geoPending.value = true;
  try {
    await api.nodes.clearGeo(n.id);
    toast.success(t("fleet.map.toast.locationCleared"));
    clearGeoOpen.value = false;
    await nodesQuery.refresh();
    seedGeo(node.value);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : t("fleet.map.toast.clearFailed"));
  } finally {
    geoPending.value = false;
  }
}

// IP discovery saves only when the form differs from the stored override.
const ipDirty = computed(() => {
  const c = node.value?.ip_config;
  return (
    ipMode.value !== (c?.mode ? c.mode : "inherit") ||
    ipStaticV4.value.trim() !== (c?.static_ipv4 ?? "") ||
    ipStaticV6.value.trim() !== (c?.static_ipv6 ?? "") ||
    ipResolvers.value.split("\n").map((v) => v.trim()).filter(Boolean).join("\n") !== (c?.resolvers ?? []).join("\n") ||
    !!ipScript.value.trim()
  );
});

const headerActions = computed<RowMenuItem[]>(() => {
  const n = node.value;
  if (!n) return [];
  return [
    {
      key: "network",
      label: t("fleet.nodes.detail.actionsMenu.network"),
      icon: Globe,
      run: () => {
        layer.value = "network";
      },
    },
    {
      key: "services",
      label: t("fleet.nodes.detail.actionsMenu.services"),
      icon: Server,
      run: () => {
        layer.value = "services";
      },
    },
    {
      key: "sshguard",
      label: t("fleet.nodes.detail.viewSshGuard"),
      icon: ShieldCheck,
      to: { name: "network-ssh-guard", query: { node_id: n.id } },
    },
    {
      key: "planUpdate",
      label: t("fleet.nodes.detail.actionsMenu.planUpdate"),
      icon: RefreshCw,
      hidden: !canPlanUpdates.value,
      disabled: planningUpdate.value || !!updateRefused.value,
      reason: updateRefused.value || undefined,
      run: () => void planUpdate(false),
    },
    {
      key: "rotate",
      label: t("fleet.nodes.detail.rotateToken"),
      icon: KeyRound,
      hidden: !canAdminNodes.value,
      disabled: pending.value,
      run: () => {
        rotateOpen.value = true;
      },
    },
    {
      key: "toggleDisable",
      label: n.disabled ? t("common.actions.enable") : t("common.actions.disable"),
      icon: Power,
      hidden: !canAdminNodes.value,
      disabled: pending.value,
      run: () => requestDisable(!n.disabled),
    },
    {
      key: "stopOrders",
      label: t("orders.stop.stopNode"),
      icon: OctagonPause,
      hidden: !stops.canStopNode || (stops.stateOf(n.id) === "on" && stops.sure),
      run: () => stops.ask({ scope: "node", node_id: n.id }, n.name || n.id),
    },
    {
      key: "delete",
      label: t("fleet.nodes.detail.deleteNode"),
      icon: Trash2,
      danger: true,
      hidden: !canAdminNodes.value,
      disabled: pending.value || deletePending.value,
      run: () => openDeleteDialog(),
    },
  ];
});

// Diagnostics: a draft and a Save like every other section, instead of
// checkboxes that wrote to the node on every click.
const debugEnabledDraft = ref(false);
const debugCollectDraft = ref(false);
function seedDebug(n?: Node): void {
  debugEnabledDraft.value = !!n?.agent_debug?.enabled;
  debugCollectDraft.value = !!n?.agent_debug?.collect;
}
watch(() => node.value?.id, () => seedDebug(node.value), { immediate: true });
const debugDirty = computed(
  () => debugEnabledDraft.value !== !!node.value?.agent_debug?.enabled || (debugEnabledDraft.value && debugCollectDraft.value !== !!node.value?.agent_debug?.collect),
);
async function saveDebug(): Promise<void> {
  await setNodeDebug(debugEnabledDraft.value, debugEnabledDraft.value ? debugCollectDraft.value : false);
  seedDebug(node.value);
}
</script>

<template>
  <!-- Resolved node: a one-line sticky header, the proof line, and three layers. -->
  <div v-if="node">
    <!-- One line (design 23, 4.2): the header took 41% of a phone screen. -->
    <div class="sticky top-0 z-20 flex min-w-0 items-center gap-2.5 border-b border-border bg-background px-4 py-2.5 sm:px-6">
      <StatusDot :status="statusInfo.health" />
      <h1 class="min-w-0 truncate text-lg font-semibold tracking-tight" :title="node.name || node.id">{{ node.name || node.id }}</h1>
      <NodeLevelLabel :node="node" />
      <span :class="cn('shrink-0 text-sm', statusBadge.variant === 'destructive' ? 'text-destructive' : statusBadge.variant === 'warning' ? 'text-warning-text' : 'text-muted-foreground')">
        {{ statusBadge.label }}
      </span>
      <Button
        v-if="canOpenTerminal && isReporting(node) && !terminalBlocked"
        size="sm"
        class="ms-auto shrink-0 pointer-coarse:min-w-11"
        :aria-label="$t('fleet.nodes.list.openTerminal')"
        @click="openTerminal"
      >
        <SquareTerminal class="size-4" aria-hidden="true" />
        <span class="hidden sm:inline">{{ $t('fleet.nodes.list.openTerminal') }}</span>
      </Button>
      <!-- No session without the agent: say why instead of a dimmed teal button.
           On a phone the name needs the line ("[Metix]-D..." beside this
           sentence made the DMIT nodes look alike): the dimmed icon stays
           beside the status word, the sentence is its title and is read out. -->
      <span
        v-else-if="canOpenTerminal"
        class="ms-auto inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground"
        :title="terminalOffText"
        data-testid="node-terminal-off"
      >
        <SquareTerminal class="size-4 opacity-60" aria-hidden="true" />
        <span class="max-sm:sr-only">{{ terminalOffText }}</span>
      </span>
      <span v-else class="ms-auto" />
      <RowMenu v-if="headerActions.length" :name="node.name || node.id" :items="headerActions" />
    </div>

    <div class="space-y-5 p-4 sm:p-6">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <ProofLine v-bind="proof" :segments="proofSegments" class="min-w-0 flex-1" @retry="refreshAll" />
        <Button variant="outline" size="sm" :disabled="nodesQuery.refreshing.value" @click="refreshAll">
          <RotateCw :class="cn('size-4', nodesQuery.refreshing.value && 'animate-spin')" aria-hidden="true" />
          {{ $t('common.actions.refresh') }}
        </Button>
      </div>

      <LayerTabs v-model="layer" :tabs="layerTabs" :label="$t('fleet.nodes.detail.layers.label')" />

      <!-- ───────────── Overview: state first ───────────── -->
      <template v-if="layer === 'overview'">
        <section class="space-y-3 rounded-lg border border-border bg-card p-4" :aria-label="$t('fleet.nodes.detail.stateTitle')">
          <p class="flex flex-wrap items-center gap-x-2 gap-y-1">
            <StatusDot :status="statusInfo.health" />
            <span class="font-medium">{{ statusBadge.label }}</span>
            <span v-if="statusSince" class="text-sm text-muted-foreground" :title="statusSince">
              {{ $t('fleet.nodes.detail.statusSince', { time: formatRelativeTime(statusSince) }) }}
            </span>
            <span class="ms-auto inline-flex items-center gap-1 text-xs text-muted-foreground tabular">
              <Clock class="size-3.5" aria-hidden="true" />
              {{ lastSeenText(node) }}
            </span>
          </p>
          <!-- Why the word says what it says, printed rather than hidden behind a hover. -->
          <p class="text-sm text-muted-foreground">{{ statusReason || $t(levelHint ? `orders.level.status.${levelHint}` : statusInfo.hintKey) }}</p>
          <p v-if="ownStop" class="flex flex-wrap items-baseline gap-x-2 text-sm text-warning-text" data-testid="node-orders-stopped">
            <OctagonPause class="size-4 shrink-0 self-center" aria-hidden="true" />
            {{ $t('orders.stop.nodeNotice') }}
            <RouterLink :to="{ hash: '#node-orders' }" class="text-foreground underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">{{ $t('orders.stop.bannerLink') }}</RouterLink>
          </p>
          <NodeLevelNotice :key="node.id" :node="node" :can-admin="canAdminNodes" @changed="nodesQuery.refresh" />
          <p v-if="node.comment" class="flex items-start gap-2 rounded-md bg-muted/30 p-2.5 text-sm text-muted-foreground">
            <ScrollText class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span class="whitespace-pre-wrap">{{ node.comment }}</span>
          </p>
          <div class="flex flex-wrap items-center gap-2 text-sm">
            <Badge v-if="node.role" variant="secondary">{{ node.role }}</Badge>
            <Badge v-for="tag in displayTags" :key="tag" variant="outline">{{ tag }}</Badge>
            <button
              v-for="g in groupBadges"
              :key="g.id"
              type="button"
              :class="cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11',
                groupColor(g.color).border,
                groupColor(g.color).soft,
                groupColor(g.color).text,
              )"
              @click="goToGroup(g.id)"
            >
              <span :class="cn('size-2 shrink-0 rounded-[2px]', groupColor(g.color).dot)" aria-hidden="true" />
              {{ g.name }}
              <Crown v-if="g.leader" class="size-3 shrink-0" aria-hidden="true" />
            </button>
            <!-- The whole id: it is what gets copied and quoted, and a cut one
                 dropped its last character with no mark. Only a line too
                 narrow for it truncates it, with an ellipsis. -->
            <span class="inline-flex min-w-0 max-w-full items-center gap-1.5 font-mono text-xs text-muted-foreground tabular">
              <span class="truncate" :title="node.id">{{ node.id }}</span>
              <CopyButton :value="node.id" />
            </span>
          </div>
          <!-- Where else this node shows up, pre-scoped to it. -->
          <nav class="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-3 text-xs" :aria-label="$t('fleet.nodes.detail.relatedViews')">
            <RouterLink :to="{ name: 'tasks', query: { node_id: node.id } }" class="text-muted-foreground underline decoration-dotted underline-offset-2 hover:text-foreground pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:items-center">{{ $t('fleet.nodes.detail.viewTasks') }}</RouterLink>
            <RouterLink :to="{ name: 'network-ssh-guard', query: { node_id: node.id } }" class="text-muted-foreground underline decoration-dotted underline-offset-2 hover:text-foreground pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:items-center">{{ $t('fleet.nodes.detail.viewSshGuard') }}</RouterLink>
            <RouterLink :to="{ name: 'inventory', query: { node: node.id } }" class="text-muted-foreground underline decoration-dotted underline-offset-2 hover:text-foreground pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:items-center">{{ $t('fleet.nodes.detail.viewInventory') }}</RouterLink>
            <RouterLink :to="{ name: 'monitoring', query: { node: node.id } }" class="text-muted-foreground underline decoration-dotted underline-offset-2 hover:text-foreground pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:items-center">{{ $t('fleet.nodes.detail.viewMonitoring') }}</RouterLink>
          </nav>
        </section>

        <div class="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-3">
          <div class="min-w-0 space-y-6 lg:col-span-2">
            <!-- What waits on it. -->
            <!-- Work still waiting on this node -->
            <Card>
              <CardHeader>
                <CardTitle class="flex items-center gap-2">
                  <ListOrdered class="size-4 text-muted-foreground" aria-hidden="true" />
                  {{ $t('fleet.nodes.detail.queue') }}
                  <Badge v-if="nodeQueue.entries.length" variant="secondary">{{ nodeQueue.entries.length }}</Badge>
                </CardTitle>
                <CardDescription>{{ $t('fleet.nodes.detail.queueDesc') }}</CardDescription>
              </CardHeader>
              <CardContent>
                <p v-if="forbidden.has('tasks')" class="text-sm text-muted-foreground">{{ $t('fleet.nodes.detail.queueNoAccess') }}</p>
                <DataState
                  v-else
                  :loading="nodeTasksQuery.loading.value"
                  :error="nodeTasksQuery.error.value"
                  :has-data="nodeTasksQuery.data.value !== undefined"
                  :is-empty="nodeQueue.entries.length === 0"
                  :empty-description="$t('fleet.nodes.detail.queueEmpty')"
                  :skeleton-rows="2"
                  @retry="nodeTasksQuery.refresh"
                >
                  <ol class="space-y-2">
                    <li
                      v-for="(entry, index) in nodeQueue.entries"
                      :key="entry.id"
                      class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2"
                    >
                      <div class="flex min-w-0 items-center gap-3">
                        <span class="w-5 shrink-0 text-xs text-muted-foreground tabular">{{ index + 1 }}</span>
                        <div class="min-w-0 space-y-0.5">
                          <RouterLink
                            class="block truncate font-mono text-xs hover:underline pointer-coarse:flex pointer-coarse:min-h-11 pointer-coarse:items-center"
                            :to="{ name: 'tasks', query: { id: entry.id } }"
                          >{{ entry.id }}</RouterLink>
                          <p class="text-xs text-muted-foreground">
                            {{ entry.interpreter }}
                            <template v-if="entry.targetCount > 1">
                              · {{ $t('fleet.nodes.detail.queueFanout', { count: entry.targetCount }) }}
                            </template>
                            <template v-if="entry.createdAt">
                              · {{ formatRelativeTime(entry.createdAt) }}
                            </template>
                          </p>
                          <!-- The lease line is what turns "Running" into evidence: how
                               long, which attempt, and why the store stopped if it did. -->
                          <p
                            v-if="queueLeaseLabel(entry)"
                            :class="cn('text-xs', taskStateStyle(queueState(entry)).textClass)"
                            :title="queueLeaseLabel(entry)"
                          >
                            {{ queueLeaseLabel(entry) }}
                          </p>
                        </div>
                      </div>
                      <Badge :variant="queueBadge(entry).variant">
                        {{ queueBadge(entry).label }}
                      </Badge>
                    </li>
                  </ol>
                  <p v-if="node && !isReporting(node) && nodeQueue.queued > 0" class="mt-3 text-xs text-muted-foreground">
                    {{ $t('fleet.nodes.detail.queueOfflineHint') }}
                  </p>
                </DataState>
              </CardContent>
            </Card>

            <!-- Live status + metrics -->
            <Card>
              <CardHeader>
                <CardTitle class="flex items-center gap-2">
                  <Activity class="size-4 text-muted-foreground" aria-hidden="true" />
                  {{ statusCardTitle }}
                </CardTitle>
                <CardDescription>{{ statusCardDesc }}</CardDescription>
              </CardHeader>
              <CardContent v-if="!metricsWithheld" class="space-y-5">
                <div class="space-y-2.5">
                  <MetricBar
                    :label="$t('fleet.nodes.metric.cpu')"
                    tone="cpu"
                    :percent="node.metrics?.cpu_percent"
                    :unavailable="noSample"
                  />
                  <MetricBar
                    :label="$t('fleet.nodes.metric.memory')"
                    tone="memory"
                    :used="node.metrics?.memory_used"
                    :total="node.metrics?.memory_total"
                    :unavailable="noSample"
                  />
                  <MetricBar
                    :label="$t('fleet.nodes.metric.disk')"
                    tone="disk"
                    :used="node.metrics?.disk_used"
                    :total="node.metrics?.disk_total"
                    :unavailable="noSample"
                  />
                </div>

                <!-- In-session CPU trend. -->
                <div>
                  <p class="mb-1 text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.sparklineLabel') }}</p>
                  <svg
                    v-if="hasSpark"
                    :viewBox="`0 0 ${SPARK_W} ${SPARK_H}`"
                    :style="{ height: SPARK_H + 'px' }"
                    class="block w-full"
                    preserveAspectRatio="none"
                    role="img"
                    :aria-label="$t('fleet.nodes.detail.sparklineLabel')"
                  >
                    <polyline
                      :points="sparkPoints"
                      fill="none"
                      :class="['stroke-current', meta.textClass]"
                      stroke-width="1.5"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      vector-effect="non-scaling-stroke"
                    />
                  </svg>
                  <!-- A node that is not reporting will not poll: no promise of a trend. -->
                  <p v-else-if="metricsAreLive" class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.sparklinePending') }}</p>
                </div>

                <!-- Secondary stats grid. -->
                <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <div class="rounded-md border border-border bg-muted/20 p-3">
                    <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.load') }}</p>
                    <p class="mt-1 inline-flex items-center gap-1.5 font-mono text-sm tabular">
                      <Gauge class="size-3.5 text-muted-foreground" aria-hidden="true" />
                      {{ noSample ? NO_VALUE : (node.metrics?.load1?.toFixed(2) ?? NO_VALUE) }}
                    </p>
                  </div>
                  <div class="rounded-md border border-border bg-muted/20 p-3">
                    <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.uptime') }}</p>
                    <p class="mt-1 inline-flex items-center gap-1.5 font-mono text-sm tabular">
                      <Clock class="size-3.5 text-muted-foreground" aria-hidden="true" />
                      {{ noSample ? NO_VALUE : formatDuration(node.metrics?.uptime_seconds) }}
                    </p>
                  </div>
                  <div class="rounded-md border border-border bg-muted/20 p-3">
                    <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.sampleTime') }}</p>
                    <p class="mt-1 font-mono text-sm tabular">{{ noSample ? NO_VALUE : formatRelativeTime(node.metrics?.collected_at) }}</p>
                  </div>
                  <!-- A rate is a reading of now; a node that is not reporting has none.
                       Upload, then Download, as the Nodes list (design 32 R5). -->
                  <div v-if="metricsAreLive" class="rounded-md border border-border bg-muted/20 p-3">
                    <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.upload') }}</p>
                    <p class="mt-1 inline-flex items-center gap-1.5 font-mono text-sm tabular">
                      <ArrowUp class="size-3.5 text-primary" aria-hidden="true" />
                      {{ formatBytesPerSec(node.metrics?.net_tx_speed) }}
                    </p>
                  </div>
                  <div v-if="metricsAreLive" class="rounded-md border border-border bg-muted/20 p-3">
                    <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.download') }}</p>
                    <p class="mt-1 inline-flex items-center gap-1.5 font-mono text-sm tabular">
                      <ArrowDown class="size-3.5 text-success" aria-hidden="true" />
                      {{ formatBytesPerSec(node.metrics?.net_rx_speed) }}
                    </p>
                  </div>
                  <div class="rounded-md border border-border bg-muted/20 p-3">
                    <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.transferred') }}</p>
                    <p v-if="noSample" class="mt-1 font-mono text-sm tabular">{{ NO_VALUE }}</p>
                    <p v-else class="mt-1 font-mono text-sm tabular">
                      <span class="text-primary">{{ formatBytes(node.metrics?.net_tx_bytes) }}</span>
                      /
                      <span class="text-success">{{ formatBytes(node.metrics?.net_rx_bytes) }}</span>
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <!-- Multi-disk, local users, and 24h environment & architecture assessment -->
            <NodePostureCard :node="node" :can-admin="canAdminNodes" @refreshed="nodesQuery.refresh" />

            <!-- Whether now is normal: what its beats carried over days and months. -->
            <NodeHistoryCard :node-id="node.id" :withheld="metricsWithheld" />

            <!-- Is the agent doing its work, or only beating (node-agent 0.3.10+). -->
            <AgentLoopPanel :health="node.loop_health" :withheld="withholds(node, 'config')" :now="loopNow.getTime()" />
          </div>

          <!-- Right rail on Overview: Host facts, Addresses & Groups -->
          <div class="min-w-0 space-y-6">
            <!-- Host facts -->
            <Card>
              <CardHeader>
                <CardTitle class="flex items-center gap-2">
                  <Server class="size-4 text-muted-foreground" aria-hidden="true" />
                  {{ $t('fleet.nodes.detail.hostFacts') }}
                </CardTitle>
                <CardDescription>{{ $t('fleet.nodes.detail.hostFactsDesc') }}</CardDescription>
              </CardHeader>
              <CardContent>
                <div v-if="withholds(node, 'host_facts')" class="space-y-3" data-withheld>
                  <p class="text-sm text-muted-foreground">{{ $t('orders.withheld.hostFacts') }}</p>
                  <dl v-if="node.host_facts?.os">
                    <dt class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.factOs') }}</dt>
                    <dd class="mt-0.5 text-sm">{{ node.host_facts.os }}</dd>
                  </dl>
                </div>
                <dl v-else-if="node.host_facts" class="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
                  <div>
                    <dt class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.factHostname') }}</dt>
                    <dd v-if="withholds(node, 'hostname')" class="mt-0.5 text-sm"><WithheldMark /></dd>
                    <dd v-else class="mt-0.5 truncate font-mono text-sm" :title="node.host_facts.hostname || $t('fleet.nodes.detail.notReported')">{{ node.host_facts.hostname || $t('fleet.nodes.detail.notReported') }}</dd>
                  </div>
                  <div>
                    <dt class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.factOs') }}</dt>
                    <dd class="mt-0.5 text-sm">{{ node.host_facts.os || $t('fleet.nodes.detail.notReported') }}</dd>
                  </div>
                  <div>
                    <dt class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.factPlatform') }}</dt>
                    <dd class="mt-0.5 text-sm">
                      {{ [node.host_facts.platform, node.host_facts.platform_version].filter(Boolean).join(' ') || $t('fleet.nodes.detail.notReported') }}
                    </dd>
                  </div>
                  <div>
                    <dt class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.factKernel') }}</dt>
                    <dd class="mt-0.5 truncate font-mono text-sm" :title="hostKernel(node.host_facts) || $t('fleet.nodes.detail.notReported')">{{ hostKernel(node.host_facts) || $t('fleet.nodes.detail.notReported') }}</dd>
                  </div>
                  <div>
                    <dt class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.factArch') }}</dt>
                    <dd class="mt-0.5 text-sm">{{ node.host_facts.arch || $t('fleet.nodes.detail.notReported') }}</dd>
                  </div>
                  <div>
                    <dt class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.factCpu') }}</dt>
                    <dd class="mt-0.5 text-sm">
                      {{ node.host_facts.cpu_cores ? $t('fleet.nodes.detail.coresValue', { value: node.host_facts.cpu_cores }) : $t('fleet.nodes.detail.notReported') }}
                    </dd>
                  </div>
                  <div class="sm:col-span-2">
                    <dt class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.factCpuModel') }}</dt>
                    <dd class="mt-0.5 truncate text-sm" :title="node.host_facts.cpu_model || $t('fleet.nodes.detail.notReported')">{{ node.host_facts.cpu_model || $t('fleet.nodes.detail.notReported') }}</dd>
                  </div>
                  <div>
                    <dt class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.factMemory') }}</dt>
                    <dd class="mt-0.5 font-mono text-sm">{{ formatBytes(node.host_facts.memory_total) }}</dd>
                  </div>
                  <div>
                    <dt class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.factSwap') }}</dt>
                    <dd class="mt-0.5 font-mono text-sm">{{ formatBytes(node.host_facts.swap_total) }}</dd>
                  </div>
                  <div>
                    <dt class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.factVirtualization') }}</dt>
                    <dd class="mt-0.5 text-sm">{{ node.host_facts.virtualization || $t('fleet.nodes.detail.notReported') }}</dd>
                  </div>
                  <div v-if="node.host_facts.init_system">
                    <dt class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.factInitSystem') }}</dt>
                    <dd class="mt-0.5 font-mono text-sm">{{ node.host_facts.init_system }}</dd>
                  </div>
                  <div>
                    <dt class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.factBootTime') }}</dt>
                    <dd class="mt-0.5 text-sm">{{ node.host_facts.boot_time ? formatDateTime(node.host_facts.boot_time) : $t('fleet.nodes.detail.notReported') }}</dd>
                  </div>
                </dl>
                <p v-else class="text-sm text-muted-foreground">{{ $t('fleet.nodes.detail.noHostFacts') }}</p>
              </CardContent>
            </Card>

            <!-- Addresses: what the agent reported. Discovery is in Settings. -->
            <Card>
              <CardHeader>
                <CardTitle class="flex items-center gap-2">
                  <Globe class="size-4 text-muted-foreground" aria-hidden="true" />
                  {{ $t('fleet.nodes.detail.addresses') }}
                </CardTitle>
                <CardDescription>{{ $t('fleet.nodes.detail.addressesDesc') }}</CardDescription>
              </CardHeader>
              <CardContent>
                <p v-if="withholds(node, 'addresses')" class="text-sm text-muted-foreground" data-withheld>{{ $t('orders.withheld.addresses') }}</p>
                <div v-else class="grid grid-cols-1 gap-3">
                  <div class="flex items-start justify-between gap-2 rounded-md border border-border p-3">
                    <div class="min-w-0">
                      <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.publicIp') }}</p>
                      <p class="mt-1 truncate font-mono text-sm" :title="node.public_ip || $t('common.misc.none')">{{ node.public_ip || $t('common.misc.none') }}</p>
                    </div>
                    <CopyButton v-if="node.public_ip" :value="node.public_ip" />
                  </div>
                  <div class="flex items-start justify-between gap-2 rounded-md border border-border p-3">
                    <div class="min-w-0">
                      <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.publicIpv6') }}</p>
                      <p class="mt-1 truncate font-mono text-sm" :title="node.public_ipv6 || $t('common.misc.none')">{{ node.public_ipv6 || $t('common.misc.none') }}</p>
                    </div>
                    <CopyButton v-if="node.public_ipv6" :value="node.public_ipv6" />
                  </div>
                  <div class="flex items-start justify-between gap-2 rounded-md border border-border p-3">
                    <div class="min-w-0">
                      <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.internalIp') }}</p>
                      <p class="mt-1 truncate font-mono text-sm" :title="displayInternalAddress(node.internal_ip, node.public_ip)">{{ displayInternalAddress(node.internal_ip, node.public_ip) }}</p>
                    </div>
                    <CopyButton
                      v-if="copyableInternalAddress(node.internal_ip, node.public_ip)"
                      :value="copyableInternalAddress(node.internal_ip, node.public_ip)"
                    />
                  </div>
                  <div class="flex items-start justify-between gap-2 rounded-md border border-border p-3">
                    <div class="min-w-0">
                      <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.internalIpv6') }}</p>
                      <p class="mt-1 truncate font-mono text-sm" :title="displayInternalAddress(node.internal_ipv6, node.public_ipv6)">{{ displayInternalAddress(node.internal_ipv6, node.public_ipv6) }}</p>
                    </div>
                    <CopyButton
                      v-if="copyableInternalAddress(node.internal_ipv6, node.public_ipv6)"
                      :value="copyableInternalAddress(node.internal_ipv6, node.public_ipv6)"
                    />
                  </div>
                </div>
              </CardContent>
            </Card>

            <!-- Group membership -->
            <Card>
              <CardHeader>
                <CardTitle class="flex items-center gap-2">
                  <FolderTree class="size-4 text-muted-foreground" aria-hidden="true" />
                  {{ $t('fleet.nodes.detail.groups') }}
                </CardTitle>
              </CardHeader>
              <CardContent class="space-y-4">
                <div v-if="groupBadges.length" class="flex flex-wrap gap-2">
                  <button
                    v-for="g in groupBadges"
                    :key="g.id"
                    type="button"
                    :class="cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11',
                      groupColor(g.color).border,
                      groupColor(g.color).soft,
                      groupColor(g.color).text,
                    )"
                    @click="goToGroup(g.id)"
                  >
                    <span :class="cn('size-2 shrink-0 rounded-[2px]', groupColor(g.color).dot)" aria-hidden="true" />
                    {{ g.name }}
                    <Crown v-if="g.leader" class="size-3 shrink-0" aria-hidden="true" />
                  </button>
                </div>
                <p v-else class="text-sm text-muted-foreground">{{ $t('fleet.nodes.detail.ungrouped') }}</p>

                <div class="space-y-2 border-t border-border pt-3">
                  <p class="text-xs font-medium uppercase text-muted-foreground">{{ $t('fleet.nodes.detail.manageGroups') }}</p>
                  <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.manageGroupsHint') }}</p>
                  <Button variant="outline" size="sm" @click="goToGroups">
                    <FolderTree class="size-4" aria-hidden="true" />
                    {{ $t('fleet.nodes.detail.editGroupsInGroups') }}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </template>

      <!-- ───────────── Network & NAT: posture, port mappings, paths, beacon, DDNS ───────────── -->
      <template v-else-if="layer === 'network'">
        <div class="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-3">
          <div class="min-w-0 space-y-6 lg:col-span-2">
            <NodeNatPortCard :node="node" :can-admin="canAdminNodes" @updated="nodesQuery.refresh()" />
            <NodeNetworkCard :node="node" />
          </div>
          <div class="min-w-0 space-y-6">
            <NodePathsCard :node="node" :nodes="nodesQuery.data.value ?? []" />
            <NodeBeaconCard :key="node.id" :node="node" />
            <Card>
              <CardHeader>
                <CardTitle class="flex items-center gap-2">
                  <Globe class="size-4 text-muted-foreground" aria-hidden="true" />
                  {{ $t('fleet.nodes.detail.ddns') }}
                </CardTitle>
                <CardDescription>{{ $t('fleet.nodes.detail.ddnsDesc') }}</CardDescription>
              </CardHeader>
              <CardContent class="space-y-3">
                <div
                  v-for="d in nodeDdns"
                  :key="d.id"
                  class="rounded-md border border-border p-3"
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="truncate text-sm font-medium" :title="d.name">{{ d.name }}</span>
                    <Badge variant="secondary">{{ d.provider }}</Badge>
                  </div>
                  <p
                    class="mt-1 truncate font-mono text-xs text-muted-foreground"
                    :title="d.domains.join(', ') || $t('common.misc.none')"
                  >
                    {{ d.domains.join(', ') || $t('common.misc.none') }}
                  </p>
                  <p v-if="d.last_run_at" class="mt-1 text-xs text-muted-foreground">
                    {{ $t('fleet.nodes.detail.ddnsLastRun', { time: formatRelativeTime(d.last_run_at) }) }}
                  </p>
                </div>
                <p v-if="nodeDdns.length === 0" class="text-sm text-muted-foreground">{{ $t('fleet.nodes.detail.noDdns') }}</p>
              </CardContent>
            </Card>
          </div>
        </div>
      </template>

      <!-- ───────────── Services: what the node reports running, then the records declared for it ───────────── -->
      <template v-else-if="layer === 'services'">
        <div id="node-services" class="scroll-mt-20 space-y-6">
          <ServiceRoster :node-id="node.id" @registered="declaredVersion += 1" />
          <!-- Keyed, so registering a service above reads the records again at once. -->
          <NodeDeployedServicesCard :key="declaredVersion" :node="node" class="max-w-4xl" />
        </div>
      </template>

      <!-- ───────────── Activity: what happened here ───────────── -->
      <template v-else-if="layer === 'activity'">
      <!-- Recent audit-for-node -->
      <Card>
        <CardHeader>
          <CardTitle class="flex items-center gap-2">
            <ScrollText class="size-4 text-muted-foreground" aria-hidden="true" />
            {{ $t('fleet.nodes.detail.activity') }}
          </CardTitle>
          <CardDescription>{{ $t('fleet.nodes.detail.activityDesc') }}</CardDescription>
        </CardHeader>
        <CardContent>
          <p v-if="timelineHidden" class="mb-3 text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.activityHidden', { sources: timelineHidden }) }}</p>
          <DataState
            :loading="auditQuery.loading.value"
            :error="auditQuery.error.value"
            :has-data="auditQuery.data.value !== undefined || forbidden.has('audit')"
            :is-empty="timeline.length === 0"
            :empty-description="timelineHidden ? $t('fleet.nodes.detail.noActivityReadable') : $t('fleet.nodes.detail.noActivity')"
            :skeleton-rows="4"
            @retry="auditQuery.refresh"
          >
            <div class="space-y-4">
              <section v-for="day in timelineDays" :key="day.day" class="space-y-1">
                <p class="text-xs font-medium text-muted-foreground tabular">{{ day.day }}</p>
                <ol class="relative space-y-0 border-l border-border pl-4">
                  <li v-for="entry in day.entries" :key="entry.id" class="relative py-2">
                    <span
                      class="absolute -left-[1.4rem] top-2.5 flex size-4 items-center justify-center rounded-full bg-background text-muted-foreground"
                    >
                      <component :is="timelineIcon(entry.kind)" class="size-3.5" aria-hidden="true" />
                    </span>
                    <div class="flex items-start gap-2">
                      <div class="min-w-0 flex-1">
                        <p class="truncate font-mono text-xs tabular" :title="entry.action">
                          <RouterLink
                            v-if="timelineHref(entry)"
                            :to="timelineHref(entry)!"
                            class="hover:underline"
                          >
                            {{ entry.action }}
                          </RouterLink>
                          <template v-else>{{ entry.action }}</template>
                        </p>
                        <p
                          class="truncate text-xs text-muted-foreground"
                          :title="[entry.actor, entry.detail].filter(Boolean).join(' · ') || $t('common.misc.none')"
                        >
                          <template v-if="entry.actor">{{ entry.actor }}</template>
                          <template v-if="entry.actor && entry.detail"> · </template>
                          <template v-if="entry.detail">{{ entry.detail }}</template>
                          <template v-if="!entry.actor && !entry.detail">{{ $t('common.misc.none') }}</template>
                        </p>
                      </div>
                      <Badge :variant="outcomeVariant(entry.outcome)" class="shrink-0">{{ entry.outcome }}</Badge>
                      <span class="shrink-0 text-xs text-muted-foreground tabular">
                        {{ formatRelativeTime(entry.at) }}
                      </span>
                    </div>
                  </li>
                </ol>
              </section>
              <Button
                v-if="timelineHasMore"
                variant="outline"
                size="sm"
                class="w-full"
                @click="timelineExpanded = true"
              >
                {{ $t('common.actions.loadMore') }}
              </Button>
            </div>
          </DataState>
        </CardContent>
      </Card>
      </template>

      <!-- ───────────── Settings: one save pattern, danger zone last ───────────── -->
      <div v-else class="max-w-3xl space-y-5">
        <p v-if="!canAdminNodes" class="rounded-md border border-border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
          {{ $t('fleet.nodes.detail.settingsReadOnly') }}
        </p>

        <SettingsSection v-if="canAdminNodes" id="node-identity" :title="$t('fleet.nodes.detail.identity')" :description="$t('fleet.nodes.detail.identityDesc')">
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div class="grid gap-1.5">
              <Label for="identity-name">{{ $t('fleet.nodes.detail.identityName') }}</Label>
              <Input id="identity-name" v-model="editName" :placeholder="node.id" />
            </div>
            <div class="grid gap-1.5">
              <Label for="identity-role">{{ $t('fleet.nodes.detail.identityRole') }}</Label>
              <Input id="identity-role" v-model="editRole" :placeholder="$t('fleet.nodes.enroll.rolePlaceholder')" />
            </div>
          </div>
          <div class="grid gap-1.5">
            <Label for="identity-tags">{{ $t('fleet.nodes.detail.identityTags') }}</Label>
            <div v-if="editTags.length" class="flex flex-wrap gap-1.5">
              <Badge v-for="tag in editTags" :key="tag" variant="outline" class="gap-1">
                {{ tag }}
                <button
                  type="button"
                  class="text-muted-foreground hover:text-foreground"
                  :aria-label="$t('fleet.nodes.detail.identityRemoveTag')"
                  @click="removeTag(tag)"
                >
                  <X class="size-3" aria-hidden="true" />
                </button>
              </Badge>
            </div>
            <Input
              id="identity-tags"
              v-model="tagDraft"
              :placeholder="$t('fleet.nodes.detail.identityTagPlaceholder')"
              @keydown.enter.prevent="addTag"
            />
            <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.identityTagHint') }}</p>
          </div>
          <div class="grid gap-1.5">
            <Label for="identity-comment">{{ $t('fleet.nodes.detail.identityComment') }}</Label>
            <Textarea
              id="identity-comment"
              v-model="editComment"
              rows="3"
              :placeholder="$t('fleet.nodes.detail.identityCommentPlaceholder')"
            />
            <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.identityCommentHint') }}</p>
          </div>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div class="grid gap-1.5">
              <Label for="identity-purity">{{ $t('fleet.nodes.detail.identityPurity') }}</Label>
              <Input
                id="identity-purity"
                v-model="editPurity"
                inputmode="numeric"
                placeholder="98"
                :aria-invalid="purityInvalid"
                :class="cn(purityInvalid && 'border-destructive')"
              />
              <p v-if="purityInvalid" class="text-xs text-destructive">
                {{ $t('fleet.nodes.detail.identityPurityInvalid') }}
              </p>
              <p v-else class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.identityPurityHint') }}</p>
            </div>
            <div class="grid gap-1.5">
              <Label for="identity-quality">{{ $t('fleet.nodes.detail.identityQuality') }}</Label>
              <Input
                id="identity-quality"
                v-model="editQuality"
                :placeholder="$t('fleet.nodes.detail.identityQualityPlaceholder')"
              />
              <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.identityQualityHint') }}</p>
            </div>
          </div>
          <div class="grid gap-1.5">
            <Label for="identity-inventory-notes">{{ $t('fleet.nodes.detail.identityInventoryNotes') }}</Label>
            <Textarea
              id="identity-inventory-notes"
              v-model="editInventoryNotes"
              rows="2"
              :placeholder="$t('fleet.nodes.detail.identityInventoryNotesPlaceholder')"
            />
          </div>
          <div class="grid gap-1.5">
            <Label for="identity-agent-source-allowlist">{{ $t('fleet.nodes.detail.identityAgentSourceAllowlist') }}</Label>
            <Textarea
              id="identity-agent-source-allowlist"
              v-model="editAgentSourceAllowlist"
              rows="3"
              :placeholder="$t('fleet.nodes.detail.identityAgentSourceAllowlistPlaceholder')"
            />
            <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.identityAgentSourceAllowlistHint') }}</p>
          </div>
          <template #actions>
            <Button size="sm" :disabled="identityPending || !identityDirty || purityInvalid" @click="saveIdentity">
              <RefreshCw v-if="identityPending" class="size-3.5 animate-spin" aria-hidden="true" />
              {{ $t('common.actions.save') }}
            </Button>
          </template>
        </SettingsSection>

        <SettingsSection v-if="canAdminNodes" id="node-ip" :title="$t('fleet.nodes.detail.ipConfig.title')">
          <template #status>
            <Badge :variant="node.ip_config?.mode ? 'outline' : 'secondary'">
              {{ node.ip_config?.mode ? $t('fleet.nodes.detail.ipConfig.overrideActive') : $t('fleet.nodes.detail.ipConfig.inheriting') }}
            </Badge>
          </template>
          <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.ipConfig.hint') }}</p>
          <div class="grid gap-1.5 sm:max-w-xs">
            <Label>{{ $t('fleet.nodes.detail.ipConfig.mode') }}</Label>
            <Select v-model="ipMode">
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="inherit">{{ $t('fleet.nodes.detail.ipConfig.modeInherit') }}</SelectItem>
                <SelectItem value="auto">{{ $t('fleet.nodes.detail.ipConfig.modeAuto') }}</SelectItem>
                <SelectItem value="static">{{ $t('fleet.nodes.detail.ipConfig.modeStatic') }}</SelectItem>
                <SelectItem value="resolver">{{ $t('fleet.nodes.detail.ipConfig.modeResolver') }}</SelectItem>
                <SelectItem value="script">{{ $t('fleet.nodes.detail.ipConfig.modeScript') }}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div v-if="ipMode === 'static' || ipMode === 'auto'" class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div class="grid gap-1.5">
              <Label>{{ $t('fleet.nodes.detail.ipConfig.staticV4') }}</Label>
              <Input v-model="ipStaticV4" placeholder="203.0.113.10" class="font-mono" />
            </div>
            <div class="grid gap-1.5">
              <Label>{{ $t('fleet.nodes.detail.ipConfig.staticV6') }}</Label>
              <Input v-model="ipStaticV6" placeholder="2001:db8::1" class="font-mono" />
            </div>
          </div>
          <div v-if="ipMode === 'resolver' || ipMode === 'auto'" class="grid gap-1.5">
            <Label>{{ $t('fleet.nodes.detail.ipConfig.resolvers') }}</Label>
            <Textarea
              v-model="ipResolvers"
              rows="2"
              class="font-mono"
              placeholder="https://api.ipify.org&#10;https://ifconfig.co/ip"
            />
            <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.ipConfig.resolversHint') }}</p>
          </div>
          <div v-if="ipMode === 'script'" class="grid gap-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <Label>{{ $t('fleet.nodes.detail.ipConfig.script') }}</Label>
              <Badge v-if="node.ip_config?.script_sha256" variant="outline" class="font-mono" :title="node.ip_config.script_sha256">
                {{ shortId(node.ip_config.script_sha256, 16) }}
              </Badge>
            </div>
            <Textarea
              v-model="ipScript"
              rows="5"
              class="font-mono"
              placeholder="curl -fsS https://api.ipify.org&#10;# optional: echo an IPv6 on another line"
            />
            <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.ipConfig.scriptHint') }}</p>
            <p v-if="node.ip_config?.script_sha256 && !ipScript.trim()" class="text-xs text-muted-foreground">
              {{ $t('fleet.nodes.detail.ipConfig.scriptPreserveHint') }}
            </p>
          </div>
          <template #actions>
            <span v-if="ipSaveBlocked" id="ip-save-blocked" class="text-xs text-warning-text">{{ ipSaveBlocked }}</span>
            <Button size="sm" :disabled="ipConfigPending || !ipDirty || !canSaveIPConfig || !!ipSaveBlocked" :aria-describedby="ipSaveBlocked ? 'ip-save-blocked' : undefined" @click="saveIPConfig">
              <RefreshCw v-if="ipConfigPending" class="size-3.5 animate-spin" aria-hidden="true" />
              {{ $t('common.actions.save') }}
            </Button>
            <Button v-if="node.ip_config?.mode" variant="ghost" size="sm" :disabled="ipConfigPending" @click="clearIPOpen = true">
              {{ $t('fleet.nodes.detail.ipConfig.clear') }}
            </Button>
          </template>
        </SettingsSection>

        <SettingsSection v-if="canAdminNodes" id="node-launch" :title="$t('fleet.nodes.detail.launch.title')" :description="$t('fleet.nodes.detail.launch.hint')">
          <template #status>
          <Badge :variant="node.agent_launch?.updated_at ? 'outline' : 'secondary'">
            {{ node.agent_launch?.updated_at ? $t('fleet.nodes.detail.launch.profileSaved') : $t('fleet.nodes.detail.launch.profileUnknown') }}
          </Badge>
          <Badge :variant="node.agent_runtime?.reported_at ? 'success' : 'secondary'">
            {{ node.agent_runtime?.reported_at ? $t('fleet.nodes.detail.launch.runtimeReported') : $t('fleet.nodes.detail.launch.runtimeUnknown') }}
          </Badge>
          <Badge v-if="launchDirty" variant="outline">
            {{ $t('fleet.nodes.detail.launch.unsavedDraft') }}
          </Badge>
          <Badge v-if="launchRuntimeDrift" variant="secondary">
            {{ $t('fleet.nodes.detail.launch.runtimeDrift') }}
          </Badge>
          </template>
          <div class="grid grid-cols-1 gap-2 text-xs md:grid-cols-3">
            <div class="rounded-md border border-border bg-background/60 p-2">
              <p class="font-medium text-muted-foreground">{{ $t('fleet.nodes.detail.launch.runtimeNow') }}</p>
              <p class="mt-1 text-foreground">{{ launchSnapshotSummary(runtimeLaunchSnapshot) }}</p>
              <p class="mt-2 font-medium text-muted-foreground">{{ $t('fleet.nodes.detail.launch.taskSandbox') }}</p>
              <p class="mt-1 text-foreground">{{ taskSandboxSummary(node.agent_runtime) }}</p>
              <p class="mt-1 text-muted-foreground">{{ taskSandboxFeatures(node.agent_runtime) }}</p>
              <p v-if="node.agent_runtime?.task_sandbox_warning" class="mt-1 text-warning-text">
                {{ node.agent_runtime.task_sandbox_warning }}
              </p>
            </div>
            <div class="rounded-md border border-border bg-background/60 p-2">
              <p class="font-medium text-muted-foreground">{{ $t('fleet.nodes.detail.launch.savedDesired') }}</p>
              <p class="mt-1 text-foreground">{{ launchSnapshotSummary(savedLaunchSnapshot) }}</p>
            </div>
            <div :class="cn('rounded-md border p-2', launchDirty ? 'border-warning/50 bg-warning/5' : 'border-border bg-background/60')">
              <p class="font-medium text-muted-foreground">{{ $t('fleet.nodes.detail.launch.draft') }}</p>
              <p class="mt-1 text-foreground">{{ launchSnapshotSummary(draftLaunchSnapshot) }}</p>
            </div>
          </div>
          <p class="text-xs" :class="launchDirty ? 'text-warning-text' : 'text-muted-foreground'">
            {{ launchDirty ? $t('fleet.nodes.detail.launch.draftChanges', { changes: launchDiffSummary }) : $t('fleet.nodes.detail.launch.noDraftChanges') }}
          </p>

          <div class="grid grid-cols-1 min-w-0 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <label class="flex items-start gap-2 rounded-md border border-border bg-background/60 p-3 text-sm">
              <Checkbox v-model="launchAllowExec" class="mt-0.5" :disabled="launchNoExec" />
              <span>
                <span class="block font-medium">{{ $t('fleet.nodes.enroll.allowExec') }}</span>
                <span class="text-xs text-muted-foreground">{{ $t('fleet.nodes.enroll.allowExecHint') }}</span>
              </span>
            </label>
            <label class="flex items-start gap-2 rounded-md border border-border bg-background/60 p-3 text-sm">
              <Checkbox v-model="launchAllowRootExec" class="mt-0.5" :disabled="launchNoExec || !launchAllowExec" />
              <span>
                <span class="block font-medium">{{ $t('fleet.nodes.enroll.allowRootExec') }}</span>
                <span class="text-xs text-muted-foreground">{{ $t('fleet.nodes.enroll.allowRootExecHint') }}</span>
              </span>
            </label>
            <label class="flex items-start gap-2 rounded-md border border-border bg-background/60 p-3 text-sm">
              <Checkbox v-model="launchNoExec" class="mt-0.5" />
              <span>
                <span class="block font-medium">{{ $t('fleet.nodes.enroll.noExec') }}</span>
                <span class="text-xs text-muted-foreground">{{ $t('fleet.nodes.enroll.noExecHint') }}</span>
              </span>
            </label>
            <label class="flex items-start gap-2 rounded-md border border-border bg-background/60 p-3 text-sm">
              <Checkbox v-model="launchAllowTerminal" class="mt-0.5" :disabled="launchNoExec" />
              <span>
                <span class="block font-medium">{{ $t('fleet.nodes.enroll.allowTerminal') }}</span>
                <span class="text-xs text-muted-foreground">{{ $t('fleet.nodes.enroll.allowTerminalHint') }}</span>
              </span>
            </label>
            <label class="flex items-start gap-2 rounded-md border border-border bg-background/60 p-3 text-sm">
              <Checkbox v-model="launchSSHAlerts" class="mt-0.5" />
              <span>
                <span class="block font-medium">{{ $t('fleet.nodes.enroll.sshAlerts') }}</span>
                <span class="text-xs text-muted-foreground">{{ $t('fleet.nodes.enroll.sshAlertsHint') }}</span>
              </span>
            </label>
          </div>

          <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div class="grid gap-1.5">
              <Label>{{ $t('fleet.nodes.enroll.terminalTransport') }}</Label>
              <Select v-model="launchTerminalTransport" :disabled="!launchAllowTerminal">
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="poll">poll</SelectItem>
                  <SelectItem value="stream">stream</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div v-if="reconfigureCommand" class="space-y-2">
            <p
              v-if="reconfigureCommandMismatch"
              class="rounded-md border border-destructive/40 bg-destructive/5 p-2 text-xs text-destructive"
            >
              {{ $t('fleet.nodes.detail.launch.nodeIdMismatch', { expected: node.id, actual: reconfigureCommandNodeId }) }}
            </p>
            <div class="inline-flex w-fit rounded-md border border-border bg-background/70 p-1">
              <button
                type="button"
                :class="cn(
                  'rounded px-2.5 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  launchPlatform === 'linux' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
                )"
                :aria-pressed="launchPlatform === 'linux'"
                @click="launchPlatform = 'linux'"
              >
                {{ $t('fleet.nodes.enroll.platformLinux') }}
              </button>
              <button
                type="button"
                :class="cn(
                  'rounded px-2.5 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  launchPlatform === 'manual' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
                )"
                :aria-pressed="launchPlatform === 'manual'"
                @click="launchPlatform = 'manual'"
              >
                {{ $t('fleet.nodes.enroll.platformManual') }}
              </button>
            </div>
            <p
              v-if="reconfigureInstallNote"
              data-testid="reconfigure-install-note"
              :class="cn(
                'rounded-md border p-2 text-xs',
                reconfigureInstallNote.moves ? 'border-warning/40 bg-warning/5 text-warning-text' : 'border-border bg-background/60 text-muted-foreground',
              )"
            >
              {{
                reconfigureInstallNote.moves
                  ? $t('fleet.nodes.detail.launch.installMoves', { target: reconfigureInstallNote.target, current: reconfigureInstallNote.current })
                  : $t('fleet.nodes.detail.launch.installs', { target: reconfigureInstallNote.target })
              }}
            </p>
            <code class="block relative overflow-x-auto whitespace-pre-wrap rounded-md bg-background/70 p-3 font-mono text-xs"><ShellText :text="reconfigureCommand" /></code>
          </div>
          <template #actions>
            <Button size="sm" :disabled="reconfigurePending || !launchDirty" @click="generateReconfigureCommand">
              <RefreshCw v-if="reconfigurePending" class="size-3.5 animate-spin" aria-hidden="true" />
              {{ $t('fleet.nodes.detail.launch.generate') }}
            </Button>
            <CopyButton v-if="reconfigureCommand" :value="reconfigureCommand" :label="$t('fleet.nodes.detail.launch.copy')" />
          </template>
        </SettingsSection>

        <!-- Location: moved here from the Map's editor. -->
        <SettingsSection id="node-geo" class="scroll-mt-20" :title="$t('fleet.nodes.detail.geo')" :description="$t('fleet.nodes.detail.geoDesc')">
          <template #status>
            <Badge v-if="hasGeo" variant="outline">{{ geoSourceLabel(node.geo?.source) }}</Badge>
          </template>
          <div v-if="canAdminNodes" class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div class="grid gap-1.5">
              <Label for="geo-lat">{{ $t('fleet.map.editor.latitude') }}</Label>
              <Input id="geo-lat" v-model="geoLat" inputmode="decimal" class="font-mono" :aria-invalid="geoLat.trim() !== '' && geoLatValue === undefined" />
            </div>
            <div class="grid gap-1.5">
              <Label for="geo-lon">{{ $t('fleet.map.editor.longitude') }}</Label>
              <Input id="geo-lon" v-model="geoLon" inputmode="decimal" class="font-mono" :aria-invalid="geoLon.trim() !== '' && geoLonValue === undefined" />
            </div>
            <div class="grid gap-1.5">
              <Label for="geo-country">{{ $t('fleet.map.editor.country') }}</Label>
              <Input id="geo-country" v-model="geoCountry" placeholder="US" />
            </div>
            <div class="grid gap-1.5">
              <Label for="geo-region">{{ $t('fleet.map.editor.region') }}</Label>
              <Input id="geo-region" v-model="geoRegion" :placeholder="$t('fleet.map.editor.regionPlaceholder')" />
            </div>
            <div class="grid gap-1.5 sm:col-span-2">
              <Label for="geo-city">{{ $t('fleet.map.editor.city') }}</Label>
              <Input id="geo-city" v-model="geoCity" :placeholder="$t('fleet.map.editor.cityPlaceholder')" />
            </div>
            <p v-if="geoDirty && geoInvalid" class="text-xs text-destructive sm:col-span-2" role="alert">{{ $t('fleet.map.toast.coordinatesRequired') }}</p>
          </div>
          <dl v-else-if="hasGeo" class="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
            <div><dt class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.geoCountry') }}</dt><dd>{{ node.geo?.country || $t('common.misc.none') }}</dd></div>
            <div><dt class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.geoRegion') }}</dt><dd>{{ node.geo?.region || $t('common.misc.none') }}</dd></div>
            <div><dt class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.geoCity') }}</dt><dd>{{ node.geo?.city || $t('common.misc.none') }}</dd></div>
          </dl>
          <p v-else class="text-muted-foreground">{{ $t('fleet.nodes.detail.noGeo') }}</p>
          <p v-if="hasGeo" class="text-xs text-muted-foreground">
            {{ [node.geo?.as_org, node.geo?.asn ? `AS${node.geo.asn}` : '', node.geo?.provider].filter(Boolean).join(' · ') }}
            <template v-if="node.geo?.updated_at"> · {{ $t('fleet.nodes.detail.geoUpdated', { time: formatDateTime(node.geo.updated_at) }) }}</template>
          </p>
          <template v-if="canAdminNodes" #actions>
            <Button size="sm" :disabled="geoPending || !geoDirty || geoInvalid" @click="saveGeo">
              <RefreshCw v-if="geoPending" class="size-3.5 animate-spin" aria-hidden="true" />
              {{ $t('common.actions.save') }}
            </Button>
            <Button variant="outline" size="sm" :disabled="resolvingGeo" @click="resolveGeo">
              <RefreshCw :class="cn('size-4', resolvingGeo && 'animate-spin')" aria-hidden="true" />
              {{ $t('fleet.nodes.detail.resolveGeo') }}
            </Button>
            <Button v-if="hasGeo" variant="ghost" size="sm" :disabled="geoPending" @click="clearGeoOpen = true">
              {{ $t('fleet.map.editor.clear') }}
            </Button>
          </template>
        </SettingsSection>

        <SettingsSection id="node-updates" :title="$t('fleet.nodes.detail.agentUpdates')" :description="$t('fleet.nodes.detail.agentUpdatesDesc')">
          <div class="flex items-center justify-between gap-2">
            <span class="text-muted-foreground">{{ $t('fleet.nodes.detail.agentVersion') }}</span>
            <span class="font-mono">{{ node.agent_version || $t('fleet.nodes.detail.unknown') }}</span>
          </div>
          <template v-if="updatePolicy">
            <div class="flex items-center justify-between gap-2">
              <span class="text-muted-foreground">{{ $t('fleet.nodes.detail.targetVersion') }}</span>
              <span class="font-mono">{{ updatePolicy.target_version || $t('common.misc.none') }}</span>
            </div>
            <div class="flex items-center justify-between gap-2">
              <span class="text-muted-foreground">{{ $t('fleet.nodes.detail.lastApplied') }}</span>
              <span class="font-mono">{{ updatePolicy.last_applied_version || $t('common.misc.none') }}</span>
            </div>
            <div class="flex items-center justify-between gap-2">
              <span class="text-muted-foreground">{{ $t('fleet.nodes.detail.lastPlanned') }}</span>
              <span class="tabular text-xs text-muted-foreground">{{ updatePolicy.last_planned_at ? formatRelativeTime(updatePolicy.last_planned_at) : $t('common.misc.none') }}</span>
            </div>
            <div class="flex flex-wrap items-center gap-2 pt-1">
              <Badge :variant="updatePolicy.enabled ? 'success' : 'secondary'">
                {{ updatePolicy.enabled ? $t('fleet.nodes.detail.updatesEnabled') : $t('common.status.disabled') }}
              </Badge>
              <Badge v-if="updatePolicy.auto_plan" variant="info">{{ $t('fleet.nodes.detail.autoPlan') }}</Badge>
            </div>
            <p v-if="activeAgentUpdateError" class="rounded-md border border-destructive/40 bg-destructive/5 p-2 text-xs text-destructive">
              {{ activeAgentUpdateError }}
            </p>
            <p v-else-if="agentAppliedVersionMismatch" class="rounded-md border border-warning/40 bg-warning/5 p-2 text-xs text-warning-text">
              {{ $t('fleet.nodes.detail.agentVersionMismatch', { current: node.agent_version, applied: updatePolicy.last_applied_version }) }}
            </p>
          </template>
          <p v-else class="text-muted-foreground">{{ $t('fleet.nodes.detail.noUpdatePolicy') }}</p>
          <div v-if="canAdminNodes" class="space-y-3 border-t border-border pt-4">
            <div class="rounded-md border border-border bg-background/60 p-2 text-xs">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="font-medium text-muted-foreground">{{ $t('fleet.nodes.detail.savedPolicy') }}</span>
                <Badge v-if="updateDirty" variant="outline">{{ $t('fleet.nodes.detail.unsavedDraft') }}</Badge>
              </div>
              <p class="mt-1 text-foreground">{{ savedUpdateSummary }}</p>
              <p class="mt-1 text-muted-foreground">{{ $t('fleet.nodes.detail.draftPolicy', { value: draftUpdateSummary }) }}</p>
            </div>
            <div class="grid gap-2">
              <Label for="agent-update-target">{{ $t('fleet.nodes.detail.targetVersion') }}</Label>
              <Input
                id="agent-update-target"
                v-model="updateTarget"
                class="font-mono"
                :placeholder="$t('fleet.nodes.detail.targetVersionPlaceholder')"
                @input="touchUpdateDraft"
              />
            </div>
            <label class="flex items-start gap-2 text-sm">
              <Checkbox v-model="updateAuto" class="mt-0.5" @update:model-value="touchUpdateDraft" />
              <span>
                <span class="block font-medium">{{ $t('fleet.nodes.detail.autoPlan') }}</span>
                <span class="block text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.autoUpdateHint') }}</span>
              </span>
            </label>
            <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.updateRequiresExec') }}</p>
          </div>
          <template v-if="canAdminNodes" #actions>
            <Button size="sm" :disabled="savingUpdatePolicy || !updateDirty" @click="saveAutoUpdate">
              <RefreshCw v-if="savingUpdatePolicy" class="size-3.5 animate-spin" aria-hidden="true" />
              {{ $t('common.actions.save') }}
            </Button>
            <span v-if="canPlanUpdates && updateRefused" id="update-refused" class="text-xs text-muted-foreground">{{ updateRefused }}</span>
            <Button v-if="canPlanUpdates" variant="outline" size="sm" :disabled="planningUpdate || !!updateRefused" :aria-describedby="updateRefused ? 'update-refused' : undefined" @click="planUpdate()">
              <RefreshCw :class="cn('size-4', planningUpdate && 'animate-spin')" aria-hidden="true" />
              {{ $t('fleet.nodes.detail.planUpdate') }}
            </Button>
          </template>
        </SettingsSection>

        <SettingsSection v-if="canAdminNodes" id="node-capabilities" :title="$t('fleet.nodes.detail.capabilities.title')" :description="$t('fleet.nodes.detail.capabilities.description')">
          <p v-if="capabilitiesQuery.data.value !== undefined && allCapabilityRows.length === 0" class="text-muted-foreground">{{ $t('fleet.nodes.detail.capabilities.none') }}</p>
          <div class="divide-y divide-border/60">
            <div
              v-for="row in (showDormantCapabilities ? allCapabilityRows : capabilityRows)"
              :key="row.capability"
              class="flex flex-wrap items-center gap-3 py-2 first:pt-0 last:pb-0"
            >
              <div class="min-w-0 flex-1">
                <p class="truncate font-mono text-sm">{{ row.capability }}</p>
                <p
                  v-if="capabilityNote(row.record)"
                  class="truncate text-xs text-muted-foreground"
                  :title="capabilityNote(row.record)"
                >
                  {{ capabilityNote(row.record) }}
                </p>
              </div>
              <!-- The effective answer, not just the stored record. A node
                   allowed because of its own configuration is in scope, and
                   labelling that "not decided" would read as blocked. -->
              <Badge :variant="capabilityBadge(row.record).variant">
                {{ capabilityBadge(row.record).label }}
              </Badge>
              <div class="flex shrink-0 items-center gap-1">
                <Button
                  v-if="row.record?.state !== 'enrolled'"
                  size="sm"
                  variant="outline"
                  :disabled="capabilityPending === row.capability"
                  @click="setCapability(row.capability, 'enrolled')"
                >
                  {{ $t('fleet.nodes.detail.capabilities.enrol') }}
                </Button>
                <Button
                  v-if="row.record?.state !== 'excluded'"
                  size="sm"
                  variant="ghost"
                  :disabled="capabilityPending === row.capability"
                  @click="openExclude(row.capability)"
                >
                  {{ $t('fleet.nodes.detail.capabilities.exclude') }}
                </Button>
                <!-- Clearing is not the same as excluding: it removes the
                     decision so the capability's own default applies again. -->
                <Button
                  v-if="row.record"
                  size="sm"
                  variant="ghost"
                  :disabled="capabilityPending === row.capability"
                  :title="$t('fleet.nodes.detail.capabilities.clearHint')"
                  @click="setCapability(row.capability, '')"
                >
                  {{ $t('fleet.nodes.detail.capabilities.clear') }}
                </Button>
              </div>
            </div>
          </div>
          <!-- The capabilities that are declared but not yet gated. Kept out
               of the way rather than out of reach: a decision recorded now
               will apply the moment that capability goes live. -->
          <Button
            v-if="dormantCapabilityRows.length"
            variant="ghost"
            size="sm"
            class="mt-2 text-muted-foreground"
            @click="showDormantCapabilities = !showDormantCapabilities"
          >
            {{ showDormantCapabilities
              ? $t('fleet.nodes.detail.capabilities.hideDormant')
              : $t('fleet.nodes.detail.capabilities.showDormant', { count: dormantCapabilityRows.length }) }}
          </Button>
        </SettingsSection>

        <SettingsSection v-if="canAdminNodes" id="node-diagnostics" :title="$t('fleet.nodes.detail.diagnostics')" :description="$t('fleet.nodes.detail.debugDescription')">
          <template #status>
            <Badge :variant="node.agent_debug?.enabled ? 'warning' : 'secondary'">
              {{ node.agent_debug?.enabled ? $t('common.status.enabled') : $t('common.status.disabled') }}
            </Badge>
          </template>
          <label class="flex items-start gap-3">
            <Checkbox v-model="debugEnabledDraft" class="mt-0.5" :disabled="debugPending" />
            <span class="space-y-1">
              <span class="block font-medium">{{ $t('fleet.nodes.detail.debugEnabled') }}</span>
              <span class="block text-muted-foreground">{{ $t('fleet.nodes.detail.debugLocalHint') }}</span>
            </span>
          </label>
          <label class="flex items-start gap-3" :class="!debugEnabledDraft && 'opacity-60'">
            <Checkbox v-model="debugCollectDraft" class="mt-0.5" :disabled="!debugEnabledDraft || debugPending" />
            <span class="space-y-1">
              <span class="block font-medium">{{ $t('fleet.nodes.detail.debugCollect') }}</span>
              <span class="block text-muted-foreground">{{ $t('fleet.nodes.detail.debugCollectHint', { path: `agent-debug://${node.id}` }) }}</span>
            </span>
          </label>
          <template #actions>
            <Button size="sm" :disabled="debugPending || !debugDirty" @click="saveDebug">
              <RefreshCw v-if="debugPending" class="size-3.5 animate-spin" aria-hidden="true" />
              {{ $t('common.actions.save') }}
            </Button>
          </template>
        </SettingsSection>

        <SettingsSection v-if="stops.known" id="node-orders" class="scroll-mt-20" :title="$t('orders.stop.nodeTitle')" :description="$t('orders.stop.nodeDescription')">
          <OrderStopPanel :node-id="node.id" :node-name="node.name || node.id" />
        </SettingsSection>

        <!-- Danger zone, last. Disable is reversible and is not drawn red (design 23, 3.8). -->
        <SettingsSection v-if="canAdminNodes" id="node-danger" danger :title="$t('fleet.nodes.detail.admin')" :description="$t('fleet.nodes.detail.adminDesc')">
          <div class="divide-y divide-border">
            <div class="flex flex-wrap items-center justify-between gap-3 pb-3">
              <div class="min-w-0">
                <p class="font-medium">{{ node.disabled ? $t('fleet.nodes.detail.dangerEnableTitle') : $t('fleet.nodes.detail.dangerDisableTitle') }}</p>
                <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.dangerDisableHint') }}</p>
              </div>
              <Button variant="outline" size="sm" :disabled="pending" @click="requestDisable(!node.disabled)">
                <Power class="size-4" aria-hidden="true" />
                {{ node.disabled ? $t('common.actions.enable') : $t('common.actions.disable') }}
              </Button>
            </div>
            <div class="flex flex-wrap items-center justify-between gap-3 py-3">
              <div class="min-w-0">
                <p class="font-medium">{{ $t('fleet.nodes.detail.rotateToken') }}</p>
                <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.dangerRotateHint') }}</p>
              </div>
              <Button variant="outline" size="sm" :disabled="pending" @click="rotateOpen = true">
                <KeyRound class="size-4" aria-hidden="true" />
                {{ $t('fleet.nodes.detail.rotateToken') }}
              </Button>
            </div>
            <!-- One-time token reveal (mirrors NodesView). -->
            <div v-if="rotatedToken" class="grid gap-3 rounded-md border border-warning/40 bg-warning/5 p-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p class="text-sm font-medium">{{ $t('fleet.nodes.rotated.tokenFor', { id: rotatedToken.node_id }) }}</p>
                  <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.rotated.hint') }}</p>
                </div>
                <CopyButton :value="rotatedToken.token" :label="$t('fleet.nodes.rotated.copyToken')" />
              </div>
              <code class="block relative overflow-x-auto whitespace-pre-wrap rounded-md bg-background/70 p-3 font-mono text-xs">{{ rotatedToken.token }}</code>
            </div>
            <div class="flex flex-wrap items-center justify-between gap-3 pt-3">
              <div class="min-w-0">
                <p class="font-medium">{{ $t('fleet.nodes.detail.deleteNode') }}</p>
                <p class="text-xs text-muted-foreground">{{ $t('fleet.nodes.detail.dangerDeleteHint') }}</p>
              </div>
              <Button variant="destructive" size="sm" :disabled="pending || deletePending" @click="openDeleteDialog">
                <Trash2 class="size-4" aria-hidden="true" />
                {{ $t('fleet.nodes.detail.deleteNode') }}
              </Button>
            </div>
          </div>
        </SettingsSection>
      </div>
    </div>

    <!-- Agent update no-op: node already reports target version. -->
    <!-- Excluding needs a reason, and the API refuses without one. The reason
         is the whole point of the state: "not this one" tells the next reader
         nothing, and six months later nobody re-derives why a machine was left
         out. -->
    <Dialog v-model:open="excludeOpen">
      <DialogScrollContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{{ $t('fleet.nodes.detail.capabilities.excludeTitle', { capability: excludeCapability }) }}</DialogTitle>
          <DialogDescription>{{ $t('fleet.nodes.detail.capabilities.excludeDescription') }}</DialogDescription>
        </DialogHeader>
        <div class="grid gap-1.5">
          <Label for="exclude-reason">{{ $t('fleet.nodes.detail.capabilities.excludeReason') }}</Label>
          <Input
            id="exclude-reason"
            v-model="excludeReason"
            :placeholder="$t('fleet.nodes.detail.capabilities.excludeReasonPlaceholder')"
            @keydown.enter.prevent="confirmExclude"
          />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" @click="excludeOpen = false">
            {{ $t('common.actions.cancel') }}
          </Button>
          <Button type="button" variant="destructive" :disabled="!excludeReason.trim()" @click="confirmExclude">
            {{ $t('fleet.nodes.detail.capabilities.exclude') }}
          </Button>
        </DialogFooter>
      </DialogScrollContent>
    </Dialog>

    <Dialog v-model:open="updateNoopOpen">
      <DialogScrollContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{{ $t('fleet.nodes.detail.updateNoopTitle') }}</DialogTitle>
          <DialogDescription>{{ updateNoopMessage }}</DialogDescription>
        </DialogHeader>
        <p class="text-sm text-muted-foreground">
          {{ $t('fleet.nodes.detail.updateNoopHint') }}
        </p>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            :disabled="planningUpdate"
            @click="updateNoopOpen = false"
          >
            {{ $t('common.actions.cancel') }}
          </Button>
          <Button
            type="button"
            :disabled="planningUpdate"
            @click="forcePlanUpdate"
          >
            <RefreshCw :class="cn('size-4', planningUpdate && 'animate-spin')" aria-hidden="true" />
            {{ $t('fleet.nodes.detail.forceUpdatePlan') }}
          </Button>
        </DialogFooter>
      </DialogScrollContent>
    </Dialog>

    <!-- Hard-delete confirm: previews the cascade impact, then gates the
         destructive confirm behind typing the node name. -->
    <Dialog :open="deleteOpen" @update:open="onDeleteOpenChange">
      <DialogScrollContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2 text-destructive">
            <Trash2 class="size-4" aria-hidden="true" />
            {{ $t('fleet.nodes.detail.deleteTitle') }}
          </DialogTitle>
          <DialogDescription>
            {{ $t('fleet.nodes.detail.deleteConfirm', { name: node.name || node.id }) }}
          </DialogDescription>
        </DialogHeader>

        <div class="space-y-4">
          <!-- Cascade impact preview. -->
          <div class="rounded-md border border-border bg-muted/20 p-3">
            <p v-if="deletePlanning" class="inline-flex items-center gap-2 text-sm text-muted-foreground">
              <RefreshCw class="size-3.5 animate-spin" aria-hidden="true" />
              {{ $t('common.actions.refresh') }}…
            </p>
            <template v-else-if="deleteImpactRows.length">
              <p class="mb-2 text-xs font-medium uppercase text-muted-foreground">
                {{ $t('fleet.nodes.detail.deleteImpact') }}
              </p>
              <ul class="space-y-1 text-sm">
                <li
                  v-for="row in deleteImpactRows"
                  :key="row.key"
                  class="flex items-center justify-between gap-3"
                >
                  <span class="text-muted-foreground">{{ row.label }}</span>
                  <span class="font-mono tabular">{{ row.count }}</span>
                </li>
              </ul>
            </template>
            <p v-else class="text-sm text-muted-foreground">
              {{ $t('fleet.nodes.detail.deleteNoImpact') }}
            </p>
          </div>

          <!-- Type-the-name gate. -->
          <div class="grid gap-1.5">
            <Label for="delete-node-name">
              {{ $t('fleet.nodes.detail.deleteTypeNamePrompt', { name: node.name || node.id }) }}
            </Label>
            <Input
              id="delete-node-name"
              v-model="deleteNameInput"
              :disabled="deletePending"
              autocomplete="off"
              class="font-mono"
            />
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            :disabled="deletePending"
            @click="onDeleteOpenChange(false)"
          >
            {{ $t('common.actions.cancel') }}
          </Button>
          <Button
            type="button"
            variant="destructive"
            :disabled="deletePending || !deleteNameMatches"
            @click="deleteNode"
          >
            <RefreshCw v-if="deletePending" class="size-4 animate-spin" aria-hidden="true" />
            <Trash2 v-else class="size-4" aria-hidden="true" />
            {{ deletePending ? $t('fleet.nodes.detail.deleteRemoving') : $t('fleet.nodes.detail.deleteNode') }}
          </Button>
        </DialogFooter>
      </DialogScrollContent>
    </Dialog>

    <ConfirmDialog
      v-model:open="disableOpen"
      :title="$t('fleet.nodes.confirm.disableTitle')"
      :description="$t('fleet.nodes.confirm.disableDescription', { name: nodeLabel })"
      :confirm-label="$t('common.actions.disable')"
      :cancel-label="$t('common.actions.cancel')"
      variant="default"
      :pending="pending"
      @confirm="confirmDisable"
    />

    <ConfirmDialog
      v-model:open="rotateOpen"
      :title="$t('fleet.nodes.confirm.rotateTitle')"
      :description="$t('fleet.nodes.confirm.rotateDescription', { name: nodeLabel })"
      :impact="[$t('fleet.nodes.confirm.rotateImpact', { name: nodeLabel })]"
      :confirm-label="$t('fleet.nodes.detail.rotateToken')"
      :cancel-label="$t('common.actions.cancel')"
      :pending="pending"
      @confirm="confirmRotateToken"
    />

    <ConfirmDialog
      v-model:open="clearIPOpen"
      :title="$t('fleet.nodes.confirm.clearIpTitle')"
      :description="$t('fleet.nodes.confirm.clearIpDescription', { name: nodeLabel })"
      :confirm-label="$t('fleet.nodes.detail.ipConfig.clear')"
      :cancel-label="$t('common.actions.cancel')"
      :pending="ipConfigPending"
      @confirm="clearIPConfig"
    />

    <ConfirmDialog
      v-model:open="clearGeoOpen"
      :title="$t('fleet.map.confirm.clearTitle')"
      :description="$t('fleet.map.confirm.clearDescription', { name: nodeLabel })"
      :confirm-label="$t('fleet.map.editor.clear')"
      :cancel-label="$t('common.actions.cancel')"
      :pending="geoPending"
      @confirm="clearGeo"
    />
  </div>

  <!-- Loading / error / not-found. -->
  <div v-else class="space-y-4 p-4 sm:p-6">
    <Button variant="ghost" size="sm" @click="goBack">
      <ArrowLeft class="size-4" aria-hidden="true" />
      {{ $t('fleet.nodes.detail.backToNodes') }}
    </Button>
    <!-- No node to show yet: the line still says what was read, or why not. -->
    <ProofLine v-bind="proof" @retry="nodesQuery.refresh" />
    <DataState
      :loading="nodesQuery.loading.value"
      :error="nodesQuery.error.value"
      :has-data="nodesQuery.data.value !== undefined"
      :is-empty="notFound"
      :empty-title="$t('fleet.nodes.detail.notFoundTitle')"
      :empty-description="$t('fleet.nodes.detail.notFoundDescription')"
      @retry="nodesQuery.refresh"
    >
      <template #empty>
        <EmptyState
          :icon="Server"
          :title="$t('fleet.nodes.detail.notFoundTitle')"
          :description="$t('fleet.nodes.detail.notFoundDescription')"
        >
          <Button size="sm" @click="goBack">
            <ArrowLeft class="size-4" aria-hidden="true" />
            {{ $t('fleet.nodes.detail.backToNodes') }}
          </Button>
        </EmptyState>
      </template>
    </DataState>
  </div>
</template>
