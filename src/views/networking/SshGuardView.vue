<script setup lang="ts">
/**
 * SSH Guard: shrink a fleet's SSH exposure without locking yourself out.
 *
 * The page is a coverage board first, a fleet table second and a plan sheet
 * third. The board answers "where is the rollout": how many nodes are
 * confirmed, how many arms failed, how many are sitting on a revert timer
 * right now. The table answers it per node, and it answers with evidence
 * rather than intent: what sshd is bound to according to the node's own
 * guard-reality report, and when that was observed. The sheet is where a
 * plan gets written, once, for one node or for a batch, and it names the
 * consequence before it files anything.
 *
 * The state machine is still two approvals with a gap between them. Arming
 * applies the hardening and schedules an automatic revert; confirming cancels
 * the revert. The gap exists so a human can open a fresh connection over the
 * new path and get a shell, and the one urgent thing on this page is a node
 * inside that gap, because it has a deadline.
 */
import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { toast } from "@/lib/toast";
import { AlertTriangle, Archive, ChevronDown, ChevronRight, Eye, KeyRound, Lock, RefreshCw, RotateCw, Timer, X } from "lucide-vue-next";

import {
  api,
  ApiError,
  unwrap,
  type ApprovalView,
  type GuardNodeReality,
  type GuardRealitySummary,
  type Node,
  type NodeCapability,
  type SSHGuardFinding,
  type SSHGuardKnockRevealResponse,
  type SSHGuardKnockStateResponse,
  type SSHGuardNodeStatus,
} from "@/lib/api";
import { useAsyncData } from "@/composables/useAsyncData";
import { useStepUp } from "@/composables/useStepUp";
import { useAuthStore } from "@/stores/auth";
import { formatDateTime, formatDuration, shortId } from "@/lib/format";
import { fieldNumber } from "@/lib/formValue";
import { cn } from "@/lib/utils";
import { partitionBatchResults, runWithConcurrency } from "@/views/operations/approvalsModel";
// Through the alias rather than "./", so the harness can swap it the way it swaps @/lib/api.
import { guardReality } from "@/views/networking/sshGuardReality";

import PageHeader from "@/components/common/PageHeader.vue";
import ListQueryBar from "@/components/common/ListQueryBar.vue";
import { useListQuery, useQueryText } from "@/composables/useListQuery";
import ProofLine, { type ProofSegment } from "@/components/common/ProofLine.vue";
import { useProof } from "@/composables/useProof";
import DataState from "@/components/common/DataState.vue";
import CopyButton from "@/components/common/CopyButton.vue";
import WithheldMark from "@/components/common/WithheldMark.vue";
import RowMenu, { type RowMenuItem } from "@/components/common/RowMenu.vue";
import SshGuardRetireDialog from "@/components/networking/SshGuardRetireDialog.vue";
import ShellText from "@/components/common/ShellText.vue";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogScrollContent,
  DialogTitle,
} from "@/components/ui/dialog";

import {
  ADVANCED_DEFAULTS,
  DEFAULT_CONFIRM_WINDOW_SEC,
  KNOCK_OPEN_FOR_VALUES,
  PERMIT_ROOT_LOGIN_VALUES,
  armFailureText,
  armRejection,
  armSuperseded,
  buildFleetStates,
  buildPlanRequest,
  defaultGuardForm,
  hasBlocking,
  isSSHGuardApproval,
  KNOCK_INSTALLED,
  knockRowKnowledge,
  parseMgmtSources,
  revertDeadline,
  ROTATION_CONFIRM_WINDOW_SEC,
  buildRotationRequest,
  governingArm,
  rotateEligibility,
  rotateOpenable,
  rotationDeadline,
  rotationFallbackFor,
  rotationRefusal,
  rotationSshPort,
  sortFindings,
  validateForm,
  type GuardForm,
  type NodeGuardState,
  type RotateEligibility,
  type RotateRefusalCode,
  type RotationInput,
  type RotationRefusal,
} from "./sshGuardModel";
import {
  COVERAGE_FILTERS,
  POSTURE_FILTERS,
  armCommitment,
  batchRefusal,
  boardStage,
  controlPlaneNodeIds,
  coverageBucket,
  coverageCounts,
  filterByCoverage,
  filterByPosture,
  foldReality,
  gateAction,
  formatAge,
  formatCountdown,
  isCoverageFilter,
  isPostureFilter,
  membersToFile,
  newestObservation,
  orderForBoard,
  knockFingerprints,
  knockStatesToFetch,
  mergeKnockAnswers,
  postureCounts,
  postureTone,
  proofCounts,
  realityDetailsToFetch,
  revealAffordance,
  revertingNodes,
  rowHistory,
  realityWithheld,
  rowPosture,
  type RowPosture,
  summarizeBatch,
  timerRunning,
  withRetirements,
  type BatchMember,
  type BatchOutcome,
  type BoardStage,
  type CoverageFilter,
  type KnockAnswer,
  type PostureFilter,
  type PostureTone,
  type ScopeState,
  type SshPosture,
} from "./sshGuardBoardModel";
import { SSH_GUARD_QUERY_EXAMPLES, sshGuardQuerySchema, type GuardRowFacts } from "./sshGuardQuery";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

// Both scopes are required server-side: the capability's own and the plan
// scope the approval is minted under. Checking only one would offer a button
// that always fails.
const canAdmin = computed(() => auth.canAll(["sshguard:admin", "network:plan"]));
const canReadReality = computed(() => auth.can("netguard:read"));

/* ------------------------------------------------------------------ */
/* The knock sequence.                                                  */
/* ------------------------------------------------------------------ */

/*
 * This page used to say nothing at all about how to reach a node, which is
 * what produced the question: an operator who cannot get in has no way to find
 * the sequence, so he goes to an operations note that holds it in clear. The
 * table now answers "does the control plane know this" on every row, and the
 * dialog answers "what is it" behind a second factor.
 *
 * The two halves are deliberately different. Knowing whether a sequence exists
 * is not a secret and needs no ceremony. Being told the sequence is being told
 * the way into the machine, so it costs a passkey or a passcode and leaves an
 * audit row.
 */
const knockOpen = ref(false);
const knockNodeId = ref("");
const knockState = shallowRef<SSHGuardKnockStateResponse | undefined>();
const knockLoading = ref(false);
const knockError = ref("");
const knockRevealed = shallowRef<SSHGuardKnockRevealResponse | undefined>();
const knockRevealing = ref(false);

const knockStepUp = useStepUp({
  required: t("networking.sshGuard.knock.stepUp.required"),
  failed: t("networking.sshGuard.knock.stepUp.failed"),
  passkeyFailed: t("networking.sshGuard.knock.stepUp.passkeyFailed"),
});
const knockStepUpOpen = knockStepUp.open;
const knockStepUpCode = knockStepUp.code;
const knockStepUpError = knockStepUp.error;
const knockStepUpPending = knockStepUp.pending;

/**
 * The server's sentence carries a caveat the page styles as a warning: an
 * applied arm with no applied confirm, whose revert may have undone it, or a
 * sequence known only from a record the server retired as superseded.
 */
const knockUnconfirmed = computed(
  () =>
    knockState.value?.knowledge === "installed_superseded" ||
    (knockState.value?.knowledge === "installed" && knockState.value.confirmed === false),
);

const knockNodeName = computed(
  () => nodesQuery.data.value?.find((n) => n.id === knockNodeId.value)?.name || knockNodeId.value,
);

const KNOCK_KEY = {
  installed: "installed",
  installed_superseded: "installedSuperseded",
  planned: "planned",
  no_knock: "noKnock",
  unknown: "unknown",
} as const;

/** The word the Knock column shows, and the title that explains it. */
function knockCell(state: NodeGuardState): { text: string; title: string; tone: string; previousHonoured: boolean } {
  const row = knockRowKnowledge(state, knockRows.value.get(state.nodeId));
  const key = KNOCK_KEY[row.knowledge];
  return {
    text: t(`networking.sshGuard.knock.${key}`),
    // The server's own sentence once it has answered; the page's until then.
    title: row.note ?? t(`networking.sshGuard.knock.${key}Title`),
    // Only a sequence that reached the node is worth reading as present, and
    // one known from a retired record reads as present with a caveat.
    tone:
      row.knowledge === "installed"
        ? "text-foreground"
        : row.knowledge === "installed_superseded"
          ? "text-warning-text"
          : "text-muted-foreground",
    previousHonoured: row.previousHonoured,
  };
}

/** Whether the row's key button belongs: the node is listening for a sequence the server holds. */
function knockKnown(state: NodeGuardState): boolean {
  return KNOCK_INSTALLED.has(knockRowKnowledge(state, knockRows.value.get(state.nodeId)).knowledge);
}

/**
 * Open the dialog and ask the server what it knows.
 *
 * The table's answer is derived from the plan the page already holds; this one
 * comes from the server, which is the authority and whose sentence the dialog
 * renders verbatim. Asking again on open also means a node armed in another
 * tab is not reported from a stale board.
 */
async function openKnock(nodeId: string) {
  knockNodeId.value = nodeId;
  knockRevealed.value = undefined;
  knockState.value = undefined;
  knockError.value = "";
  knockOpen.value = true;
  if (!canAdmin.value) return;
  knockLoading.value = true;
  try {
    knockState.value = await api.sshGuard.knockState(nodeId);
  } catch (error) {
    knockError.value = error instanceof Error ? error.message : t("networking.sshGuard.knock.toastRevealFailed");
  } finally {
    knockLoading.value = false;
  }
}

/**
 * Reveal, or put it away again.
 *
 * Toggling off drops the only copy the page holds. There is no timer on the
 * display: an operator reading a sequence off the screen is usually typing it
 * into another window, and a value that vanished mid-type would send him back
 * through the second factor for no security gain.
 */
async function revealKnock() {
  if (knockRevealed.value) {
    knockRevealed.value = undefined;
    return;
  }
  if (knockRevealing.value || !knockNodeId.value) return;
  knockRevealing.value = true;
  try {
    const grant = await knockStepUp.request();
    knockRevealed.value = await api.sshGuard.revealKnock(knockNodeId.value, grant);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : t("networking.sshGuard.knock.toastRevealFailed"));
  } finally {
    knockRevealing.value = false;
  }
}

/**
 * The row's "Reveal sequence" button: open the dialog and go straight into
 * the step-up reveal, so a gated node is one click and one second factor
 * from its sequence. When the server holds nothing to reveal the dialog
 * stays open on its sentence saying so, which is the answer in that case.
 */
async function openKnockAndReveal(nodeId: string) {
  await openKnock(nodeId);
  if (knockOpen.value && knockNodeId.value === nodeId && knockState.value?.revealable && !knockRevealed.value) {
    await revealKnock();
  }
}

// Closing the dialog drops the sequence rather than leaving it in memory for
// the next open.
watch(knockOpen, (open) => {
  if (!open) {
    knockRevealed.value = undefined;
    knockState.value = undefined;
    knockError.value = "";
  }
});

/* ------------------------------------------------------------------ */
/* Rotating the knock sequence.                                        */
/* ------------------------------------------------------------------ */

/*
 * A rotation is an arm with one promise on top: the sequence the node runs
 * today stays honoured beside the new one until the confirm applies, so
 * nobody is locked out between the two. The page never handles the old
 * ports on this path. It runs the same step-up reveal as the dialog above,
 * keeps only the digest the reveal returned, and hands the server that; the
 * server resolves the installed sequence itself and refuses if the digest
 * names anything else. The advanced path, for a node Lattice never armed,
 * is the one place ports are typed, and the dialog says so.
 */
const rotateOpen = ref(false);
const rotateNodeId = ref("");
const rotateState = shallowRef<SSHGuardKnockStateResponse | undefined>();
const rotateLoading = ref(false);
const rotatePrevious = ref("");
const rotateAdvancedOpen = ref(false);
const rotateFiling = ref(false);
const rotateRefusal = shallowRef<RotationRefusal | undefined>();
// The port is pinned at filing: once the approvals refresh, the row's arm is
// the pending rotation and its plan no longer says what was asked.
const rotateFiled = shallowRef<{ approvalId: string; sshPort: number; findings: SSHGuardFinding[] } | undefined>();

const rotateTarget = computed(() => states.value.find((s) => s.nodeId === rotateNodeId.value));
const rotateNodeName = computed(() => rotateTarget.value?.name || rotateNodeId.value);

/** The server's answer for a row: the one read on open for the dialog's node, the row's own otherwise. */
function rotateServerFor(state: NodeGuardState): SSHGuardKnockStateResponse | undefined {
  return (state.nodeId === rotateNodeId.value && rotateState.value) || knockRows.value.get(state.nodeId);
}

/**
 * The arm the rotation repeats. Not `state.arm`: that is the newest record,
 * and a hardening-only re-arm or a rejected re-plan is newest without
 * governing the knock. The server names the governing arm in its answer.
 */
function rotateGoverningFor(state: NodeGuardState): ApprovalView | undefined {
  return governingArm(approvals.value, state.nodeId, rotateServerFor(state));
}

function rotateSshPortFor(state: NodeGuardState): number | undefined {
  return rotationSshPort(rotateServerFor(state), rotateGoverningFor(state), evidence.value.get(state.nodeId)?.sshd?.ports ?? []);
}

/** Whether one row can be rotated as it stands, with the advanced field empty. */
function rowRotate(state: NodeGuardState): RotateEligibility {
  return rotateEligibility([knockRowKnowledge(state, rotateServerFor(state))], "", rotateSshPortFor(state), rotateGoverningFor(state));
}

/** The header button reads the selection; the dialog reads its own node and the advanced field. */
const headerRotate = computed<RotateEligibility>(() => {
  const rows = selectedVisible.value;
  if (rows.length === 1) return rowRotate(rows[0] as NodeGuardState);
  return rotateEligibility(
    rows.map((row) => knockRowKnowledge(row, rotateServerFor(row))),
    "",
    undefined,
    undefined,
  );
});
const rotateEligible = computed<RotateEligibility>(() => {
  const target = rotateTarget.value;
  if (!target) return rotateEligibility([], rotatePrevious.value, undefined, undefined);
  return rotateEligibility(
    [knockRowKnowledge(target, rotateServerFor(target))],
    rotatePrevious.value,
    rotateSshPortFor(target),
    rotateGoverningFor(target),
  );
});

const ROTATE_REASON: Record<RotateRefusalCode, string> = {
  select_one: "selectOne",
  planned: "planned",
  no_knock: "noKnock",
  port_unknown: "portUnknown",
  previous_ports_required: "previousRequired",
  previous_ports_invalid: "previousInvalid",
  arm_unresolved: "armUnresolved",
};

/** One sentence for why the control is inert, or nothing when it is not. */
function rotateReason(e: RotateEligibility): string | undefined {
  return e.ok ? undefined : t(`networking.sshGuard.rotate.${ROTATE_REASON[e.code]}`);
}

const rotateSshPort = computed(() => (rotateTarget.value ? rotateSshPortFor(rotateTarget.value) : undefined));
const rotateFallback = computed(() => rotationFallbackFor(rotateTarget.value ? rotateGoverningFor(rotateTarget.value) : undefined));
const rotateUnknown = computed(
  () => !!rotateTarget.value && knockRowKnowledge(rotateTarget.value, rotateServerFor(rotateTarget.value)).knowledge === "unknown",
);
const rotateWindow = formatDuration(ROTATION_CONFIRM_WINDOW_SEC);

/**
 * Open the dialog and ask the server again. The rows were asked when the
 * approvals last moved; a rotation is filed against what the server holds
 * right now, and a stale "installed" is exactly the case that yields a
 * digest refusal. When the fresh read fails, the row's answer stands.
 */
async function openRotate(nodeId: string) {
  rotateNodeId.value = nodeId;
  rotateState.value = undefined;
  rotatePrevious.value = "";
  rotateRefusal.value = undefined;
  rotateFiled.value = undefined;
  rotateOpen.value = true;
  if (!canAdmin.value) return;
  rotateLoading.value = true;
  try {
    rotateState.value = await api.sshGuard.knockState(nodeId);
  } catch {
    // The row's reading stands in.
  } finally {
    rotateLoading.value = false;
  }
  // The advanced field is the only way forward for an unknown row, so it
  // starts open there and closed everywhere else.
  rotateAdvancedOpen.value = rotateUnknown.value;
}

async function fileRotation() {
  const target = rotateTarget.value;
  const e = rotateEligible.value;
  if (!target || !e.ok || rotateFiling.value) return;
  rotateFiling.value = true;
  rotateRefusal.value = undefined;
  let from: RotationInput["from"];
  try {
    if (e.path === "digest") {
      const grant = await knockStepUp.request();
      const revealed = await api.sshGuard.revealKnock(target.nodeId, grant);
      from = { sha256: revealed.sequence_sha256 };
    } else {
      from = { previousPorts: e.ports };
    }
  } catch (error) {
    // Nothing was filed: a cancelled second factor or a failed reveal is not
    // a refusal, so it is a toast, not the refusal block.
    toast.error(error instanceof Error ? error.message : t("networking.sshGuard.knock.toastRevealFailed"));
    rotateFiling.value = false;
    return;
  }
  try {
    const sshPort = rotateSshPort.value ?? 0;
    const request = buildRotationRequest({ nodeId: target.nodeId, sshPort, from, fallback: rotateFallback.value });
    const res = await api.sshGuard.plan(request);
    rotateFiled.value = { approvalId: res.approval.id, sshPort, findings: res.findings ?? [] };
    toast.success(t("networking.sshGuard.rotate.toastFiled", { id: shortId(res.approval.id), name: rotateNodeName.value }));
    approvalsQuery.refresh();
  } catch (error) {
    rotateRefusal.value = rotationRefusal(error);
  } finally {
    rotateFiling.value = false;
  }
}

// A refusal describes the request it answered; a change to the advanced
// field is a different request.
watch(rotatePrevious, () => {
  rotateRefusal.value = undefined;
});

watch(rotateOpen, (open) => {
  if (!open) {
    rotateState.value = undefined;
    rotatePrevious.value = "";
    rotateRefusal.value = undefined;
  }
});

/* ------------------------------------------------------------------ */
/* Data: approvals, fleet, scope, and what the nodes report.            */
/* ------------------------------------------------------------------ */

// Only this plugin's rows, and with plan text: the board reads the knock
// declaration, the confirm window, the SSH port and the management sources
// out of the arm plan, so a plan-less listing would answer "unknown" for
// every node. The plugin filter is what keeps it small; the whole listing was
// 2.6 MB on a fleet with a thousand applied approvals of every kind.
const approvalsQuery = useAsyncData<ApprovalView[] | undefined>(
  (signal) => api.approvals.list({ plugin: "sshguard", include: "plan" }, { signal }).then((r) => unwrap(r, "approvals")),
  { pollInterval: 15000 },
);
const approvals = computed(() => (approvalsQuery.data.value ?? []).filter(isSSHGuardApproval));

// The fleet, not just the nodes with history: the remaining work here is
// rolling this out, and that work is made of the machines still open.
const nodesQuery = useAsyncData<Node[] | undefined>(
  (signal) => api.nodes.list({ signal }).then((r) => unwrap(r, "nodes")),
  { pollInterval: 30000 },
);

// The server's per-node truth: the posture it derives from the node's own
// sshd facts and whether the knock gate is on the node. One call for the
// fleet, on the reality cadence; the approvals above stay the source for the
// stage machine. Needs the pair of scopes the knock state needs, per node,
// which is what canAdmin already checks.
const statusQuery = useAsyncData<SSHGuardNodeStatus[] | undefined>(
  async (signal) => {
    if (!canAdmin.value) return [];
    const res = await api.sshGuard.status(undefined, { signal });
    return res.nodes ?? [];
  },
  { pollInterval: 60000 },
);
const statusById = computed(() => new Map((statusQuery.data.value ?? []).map((r) => [r.node_id, r] as const)));
watch(canAdmin, () => statusQuery.refresh());

/**
 * Enrolment: whether SSH Guard is allowed to act on a node at all. Hardening
 * decides who can reach a machine over SSH, so it is opt-in per node, and the
 * server refuses a plan for a node nobody has enrolled.
 */
const capabilitiesQuery = useAsyncData<NodeCapability[] | undefined>(
  (signal) => api.nodes.capabilities({ signal }).then((r) => r.capabilities ?? []),
  { pollInterval: 60000 },
);

/**
 * The fleet summary of guard-reality snapshots: one call, paged by cursor,
 * saying when each node was last observed. The listeners themselves are only
 * on the per-node detail, read below and only when the summary says a node's
 * snapshot moved.
 */
const realityQuery = useAsyncData<GuardRealitySummary[] | undefined>(
  async (signal) => {
    if (!canReadReality.value) return undefined;
    const all: GuardRealitySummary[] = [];
    let cursor: string | undefined;
    do {
      const page = await guardReality.list({ limit: 500, cursor }, { signal });
      all.push(...(page.nodes ?? []));
      cursor = page.next_cursor || undefined;
    } while (cursor);
    return all;
  },
  { pollInterval: 60000 },
);

const realityDetails = shallowRef<Map<string, GuardNodeReality>>(new Map());
const detailCollectedAt = new Map<string, string>();
const detailsReading = ref(false);

watch(
  () => realityQuery.data.value,
  async (summaries) => {
    const ids = realityDetailsToFetch(summaries ?? [], detailCollectedAt);
    if (!ids.length) return;
    detailsReading.value = true;
    const next = new Map(realityDetails.value);
    try {
      await runWithConcurrency(ids, 4, async (nodeId) => {
        const res = await guardReality.detail(nodeId);
        const reality = res.node.reality;
        if (!reality) return;
        next.set(nodeId, reality);
        detailCollectedAt.set(nodeId, reality.collected_at);
      });
    } finally {
      realityDetails.value = next;
      detailsReading.value = false;
    }
  },
);

const summariesById = computed(
  () => new Map((realityQuery.data.value ?? []).map((s) => [s.node_id, s] as const)),
);

/* ------------------------------------------------------------------ */
/* The clock. A revert countdown is the one thing on this page that     */
/* changes without a poll, so it gets a one-second tick; the ages in    */
/* the table only need to move every quarter minute.                    */
/* ------------------------------------------------------------------ */

const now = ref(Date.now());
let ticks = 0;
const clock = setInterval(() => {
  ticks += 1;
  if (urgent.value.length || ticks % 15 === 0) now.value = Date.now();
}, 1000);
onBeforeUnmount(() => clearInterval(clock));

/* ------------------------------------------------------------------ */
/* Fleet state and the coverage board.                                  */
/* ------------------------------------------------------------------ */

/* The fleet as the approvals describe it, unordered. The table order needs
   each row's posture, which is folded from this same list below, so the two
   are kept apart rather than ordered in one step. */
const fleet = computed<NodeGuardState[]>(() =>
  withRetirements(buildFleetStates(approvals.value, nodesQuery.data.value ?? []), statusById.value),
);

/* The table order: the finding first (password open, partial, not reported),
   then the calm secured rows, each group in rollout order. */
const states = computed<NodeGuardState[]>(() => orderForBoard(fleet.value, now.value, (id) => postureOf(id).posture));

/*
 * What the server knows per row. The plan on this page can say whether an
 * arm declared a knock and whether it applied; only the server, reading the
 * node's whole history, can say that a retired record still governs the box
 * or that a rotation left the previous sequence honoured. So every row asks
 * it once, and again only when that node's approvals move.
 */
const knockRows = shallowRef<Map<string, SSHGuardKnockStateResponse>>(new Map());
const knockAsked = new Map<string, string>();

async function readKnockRows() {
  if (!canAdmin.value) return;
  const prints = knockFingerprints(approvals.value);
  const ids = knockStatesToFetch(states.value.map((s) => s.nodeId), prints, knockAsked);
  if (!ids.length) return;
  // Merged into whatever the map holds when they land, never into a copy
  // taken now, and each answer carries the print it was asked against so an
  // older pass landing late cannot overwrite a newer one: see
  // mergeKnockAnswers for both.
  const answers = new Map<string, KnockAnswer<SSHGuardKnockStateResponse>>();
  try {
    await runWithConcurrency(ids, 4, async (nodeId) => {
      // Recorded before the request, so a refusal is not retried on every
      // poll; the row falls back to its plan until the approvals move.
      const print = prints.get(nodeId) ?? "";
      knockAsked.set(nodeId, print);
      try {
        answers.set(nodeId, { print, answer: await api.sshGuard.knockState(nodeId) });
      } catch {
        answers.set(nodeId, { print, answer: undefined });
      }
    });
  } finally {
    knockRows.value = mergeKnockAnswers(knockRows.value, answers, knockAsked);
  }
}

watch([() => approvals.value, () => nodesQuery.data.value, canAdmin], () => void readKnockRows());

/**
 * The board's word for a row. It is the approval stage except for one case
 * the approvals cannot see: an applied arm whose window has closed, which the
 * box has already reverted. Read against the clock, so the second the window
 * closes the row, the chips, the proof line and the urgent card all change.
 */
function stageOf(state: NodeGuardState): BoardStage {
  return boardStage(state, now.value);
}

const urgent = computed(() => revertingNodes(states.value, now.value));
const confirmable = computed(() => urgent.value.filter((s) => s.stage === "awaitingConfirm"));

function scopeOf(nodeId: string): ScopeState {
  const record = (capabilitiesQuery.data.value ?? []).find(
    (c) => c.node_id === nodeId && c.capability === "sshguard",
  );
  if (record?.state === "enrolled") return "enrolled";
  if (record?.state === "excluded") return "excluded";
  return "undecided";
}

function nameOf(nodeId: string): string {
  return states.value.find((s) => s.nodeId === nodeId)?.name || nodeId;
}

/** The filter lives in the address bar, so a pasted link lands on the same chip. */
const coverageFilter = computed<CoverageFilter>({
  get: () => (isCoverageFilter(route.query.coverage) ? route.query.coverage : "all"),
  set: (value) => {
    const query = { ...route.query };
    if (value === "all") delete query.coverage;
    else query.coverage = value;
    router.replace({ query }).catch(() => {});
  },
});

/*
 * The posture filter: the triage entry point. "password_open" answers the
 * board's real question (which nodes are not secure) with exactly those
 * rows, whatever became of their arms. It composes with the arm-history
 * chips and lives in the address bar beside them.
 */
const postureFilter = computed<PostureFilter>({
  get: () => (isPostureFilter(route.query.posture) ? route.query.posture : "all"),
  set: (value) => {
    const query = { ...route.query };
    if (value === "all") delete query.posture;
    else query.posture = value;
    router.replace({ query }).catch(() => {});
  },
});

const counts = computed(() => coverageCounts(states.value, scopeOf, now.value));
/** No node list was ever read (a failed poll keeps the last good one). */
const nodesNotRead = computed(() => !!nodesQuery.error.value && !nodesQuery.data.value);
const postureChipCounts = computed<Record<PostureFilter, number>>(() => ({ all: states.value.length, ...postures.value }));
const chipStates = computed(() =>
  filterByCoverage(
    filterByPosture(states.value, postureFilter.value, (id) => postureOf(id).posture),
    coverageFilter.value,
    scopeOf,
    now.value,
  ),
);

/*
 * The query field narrows and orders what the two chip groups leave, in the
 * list query (src/lib/query): the shared node fields plus what this board
 * knows per row. Every board field reads the facts folded here, once per
 * render, from the same sources the row prints.
 */
const nodesById = computed(() => new Map((nodesQuery.data.value ?? []).map((n) => [n.id, n] as const)));
const rowFacts = computed(
  () =>
    new Map(
      states.value.map((state) => {
        const stage = stageOf(state);
        const scope = scopeOf(state.nodeId);
        const posture = postureOf(state.nodeId);
        const facts: GuardRowFacts = {
          node: nodesById.value.get(state.nodeId),
          posture: posture.posture,
          gate: posture.gate,
          stage,
          state: coverageBucket(stage, scope),
          scope,
          evidence: evidence.value.get(state.nodeId),
          knock: knockRowKnowledge(state, knockRows.value.get(state.nodeId)).knowledge,
          reverting: timerRunning(state, now.value),
          armable: isArmable(state),
        };
        return [state.nodeId, facts] as const;
      }),
    ),
);
const querySchema = sshGuardQuerySchema((state) => rowFacts.value.get(state.nodeId));
/** `?q=`, beside the chips' own keys, written when the typing pauses. */
const storedQuery = computed<string>({
  get: () => (typeof route.query.q === "string" ? route.query.q : ""),
  set: (value) => {
    const query = { ...route.query };
    if (value.trim()) query.q = value;
    else delete query.q;
    router.replace({ query }).catch(() => {});
  },
});
const queryText = useQueryText(storedQuery);
const query = useListQuery(chipStates, querySchema, queryText);
/** The rows on the page: the chips, then the query; finding first unless the query sorts. */
const visibleStates = query.rows;
const chipsNarrow = computed(() => postureFilter.value !== "all" || coverageFilter.value !== "all");
const queryNarrows = computed(() => query.filtering.value || chipsNarrow.value);
/** Both chip groups back to All in one write: two setters in one tick would each start from the old address. */
function resetChips(): void {
  const next = { ...route.query };
  delete next.posture;
  delete next.coverage;
  router.replace({ query: next }).catch(() => {});
}
const queryExamples = computed(() =>
  SSH_GUARD_QUERY_EXAMPLES.map((example) => ({ query: example.query, note: t(`networking.sshGuard.query.examples.${example.key}`) })),
);

const proof = computed(() => proofCounts(states.value, now.value));
const observedAt = computed(() => newestObservation(realityQuery.data.value ?? []));
/**
 * The proof line on the shared ProofLine. Its state follows the node and
 * status reads the board is built from, so a failed read shows the reason
 * and no counts instead of a row of zeros. Its age is the newest reality
 * snapshot the nodes sent, which is what "observed" means on this page.
 */
const proofBinding = useProof([nodesQuery, statusQuery]);
const proofObservedAt = computed(() => {
  const ms = observedAt.value ? Date.parse(observedAt.value) : Number.NaN;
  return Number.isNaN(ms) ? null : ms;
});
const proofSegments = computed<ProofSegment[]>(() => [
  ...(proofObservedAt.value === null ? [{ key: "not-observed", text: t("networking.sshGuard.proof.notObserved") }] : []),
  { key: "nodes", text: t("networking.sshGuard.proof.nodes", { n: proof.value.total }) },
  { key: "secured", text: t("networking.sshGuard.proof.secured", { n: postures.value.secured }) },
  { key: "password", text: t("networking.sshGuard.proof.passwordOpen", { n: postures.value.password_open }) },
  { key: "partial", text: t("networking.sshGuard.proof.partial", { n: postures.value.partial }) },
  { key: "unknown", text: t("networking.sshGuard.proof.postureUnknown", { n: postures.value.unknown }) },
  ...(postures.value.withheld ? [{ key: "withheld", text: t("networking.sshGuard.proof.postureWithheld", { n: postures.value.withheld }) }] : []),
  { key: "confirmed", text: t("networking.sshGuard.proof.confirmed", { n: proof.value.confirmed }) },
  { key: "failed-arms", text: t("networking.sshGuard.proof.failedArms", { n: proof.value.failedArms }) },
  { key: "reverting", text: t("networking.sshGuard.proof.reverting", { n: proof.value.reverting }) },
]);
function retryProof(): void {
  nodesQuery.refresh();
  statusQuery.refresh();
}

const withheldNow = (nodeId: string): boolean => realityWithheld(nodesById.value.get(nodeId), summariesById.value.get(nodeId));
const evidence = computed(
  () => new Map(states.value.map((s) => [s.nodeId, foldReality(s.nodeId, summariesById.value, realityDetails.value, withheldNow(s.nodeId))] as const)),
);

/*
 * The row's primary word and its knock gate, both from the node's own report:
 * the server's status row when it serves one, the detail's sshd facts and
 * table list when it does not. Never from the approvals: what became of the
 * last arm is history and is printed as such under the badge.
 */
const postureRows = computed(
  () =>
    new Map(
      fleet.value.map((s) => {
        const row = rowPosture(withheldNow(s.nodeId), statusById.value.get(s.nodeId), knockRows.value.get(s.nodeId), realityDetails.value.get(s.nodeId));
        return [s.nodeId, row] as const;
      }),
    ),
);
function postureOf(nodeId: string): RowPosture {
  return postureRows.value.get(nodeId) ?? { posture: "unknown", gate: false };
}
const postures = computed(() => postureCounts([...postureRows.value.values()].map((r) => r.posture)));

/** Which knock control the row offers, from the gate and what the control plane holds. */
function rowReveal(state: NodeGuardState) {
  return revealAffordance(postureOf(state.nodeId).gate, knockRowKnowledge(state, knockRows.value.get(state.nodeId)).knowledge);
}

const POSTURE_KEY: Record<SshPosture, string> = { secured: "secured", password_open: "passwordOpen", partial: "partial", unknown: "unknown", withheld: "withheld" };
/** A chip for withheld only on a fleet that has such a machine, or while it is the filter. */
const postureFilters = computed(() => POSTURE_FILTERS.filter((key) => key !== "withheld" || postureChipCounts.value.withheld > 0 || postureFilter.value === "withheld"));

/**
 * The posture badge's word. "secured" beside an amber legacy port on the same
 * row read as a contradiction (design 23, 4.4): the badge only ever meant
 * password login is off, so on such a row it says that.
 */
function postureLabelKey(nodeId: string): string {
  const posture = postureOf(nodeId).posture;
  if (posture === "secured" && evidence.value.get(nodeId)?.sshd?.kind === "legacy") {
    return "networking.sshGuard.posture.securedPasswordOff";
  }
  return `networking.sshGuard.posture.${POSTURE_KEY[posture]}`;
}

/**
 * Secured is the outline badge in the success colour rather than the filled
 * one: thirty calm green rows are the normal state of a hardened fleet, and
 * the one warning row has to be the thing the eye lands on. Nothing here is
 * the destructive badge.
 */
const POSTURE_CLASS: Record<PostureTone, string> = {
  // The word takes the ink token, not the fill: app.css measures the
  // light-scheme green fill at 3.4:1 as text, the -text step at 5.6:1.
  secured: "border-success/50 bg-success/10 text-success-text",
  warning: "",
  muted: "",
};
const POSTURE_VARIANT: Record<PostureTone, "outline" | "warning" | "secondary"> = {
  secured: "outline",
  warning: "warning",
  muted: "secondary",
};

/* A gate that was replaced on purpose is retired, so its absence stops raising an alert. Nothing is sent to the node either way. */
const retireTarget = ref<{ id: string; name: string } | null>(null);
const unretiring = ref("");

async function watchGateAgain(nodeId: string): Promise<void> {
  if (unretiring.value) return;
  unretiring.value = nodeId;
  try {
    await api.sshGuard.unretire(nodeId);
    toast.success(t("networking.sshGuard.retire.watching", { name: nameOf(nodeId) }));
  } catch (err) {
    toast.error(`${nameOf(nodeId)}: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    unretiring.value = "";
    void statusQuery.refresh();
  }
}

function rowMenu(state: NodeGuardState): RowMenuItem[] {
  if (!canAdmin.value) return [];
  const action = gateAction(statusById.value.get(state.nodeId));
  if (action === "watch") {
    return [{ key: "watch", label: t("networking.sshGuard.retire.watchAgain"), icon: Eye, disabled: unretiring.value !== "", run: () => void watchGateAgain(state.nodeId) }];
  }
  if (action !== "retire") return [];
  return [{ key: "retire", label: t("networking.sshGuard.retire.action"), icon: Archive, run: () => (retireTarget.value = { id: state.nodeId, name: state.name || state.nodeId }) }];
}

/** The history line under the badge, in words; the reason toggle prints a failure's text itself. */
function historyOf(state: NodeGuardState) {
  return rowHistory(state, now.value).arm;
}

/* ------------------------------------------------------------------ */
/* Selection. Rows are picked for one of two things: a scope change or  */
/* a batch arm. Select-all acts on the current chip, never on the whole  */
/* fleet behind it.                                                     */
/* ------------------------------------------------------------------ */

const selectedNodes = ref<Set<string>>(new Set());
let selectionAnchor = "";

const selectedVisible = computed(() =>
  visibleStates.value.filter((state) => selectedNodes.value.has(state.nodeId)),
);

function toggleRow(nodeId: string, event?: MouseEvent) {
  const next = new Set(selectedNodes.value);
  // Shift-click selects the run between the anchor and here, which is what
  // makes partitioning a sorted fleet quick instead of 33 individual clicks.
  if (event?.shiftKey && selectionAnchor) {
    const ids = visibleStates.value.map((s) => s.nodeId);
    const from = ids.indexOf(selectionAnchor);
    const to = ids.indexOf(nodeId);
    if (from !== -1 && to !== -1) {
      const [lo, hi] = from < to ? [from, to] : [to, from];
      for (const id of ids.slice(lo, hi + 1)) next.add(id);
      selectedNodes.value = next;
      return;
    }
  }
  if (next.has(nodeId)) next.delete(nodeId);
  else next.add(nodeId);
  selectionAnchor = nodeId;
  selectedNodes.value = next;
}

function toggleSelectAllVisible(on: boolean) {
  const next = new Set(selectedNodes.value);
  for (const state of visibleStates.value) {
    if (on) next.add(state.nodeId);
    else next.delete(state.nodeId);
  }
  selectedNodes.value = next;
}

const allVisibleSelected = computed(
  () => visibleStates.value.length > 0 && selectedVisible.value.length === visibleStates.value.length,
);

function clearSelection() {
  selectedNodes.value = new Set();
  selectionAnchor = "";
  scopeFailures.value = [];
}

/**
 * A node an arm plan can be written for: nothing live on it, and in scope. A
 * node whose window closed has nothing live either; its hardening is gone.
 * Arming a node whose gate was retired is how it gets a gate again.
 */
function isArmable(state: NodeGuardState): boolean {
  const stage = stageOf(state);
  return (stage === "idle" || stage === "retired" || stage === "armFailed" || stage === "reverted") && scopeOf(state.nodeId) === "enrolled";
}
const armableSelected = computed(() => selectedVisible.value.filter(isArmable));

/* ------------------------------------------------------------------ */
/* Scope changes. Cheap and reversible: neither touches the machine.    */
/* Four in flight at once, and every failure named per node, because a  */
/* partial change that toasts "done" is how a fleet ends up in a state   */
/* nobody can describe.                                                  */
/* ------------------------------------------------------------------ */

const bulkRunning = ref(false);
const bulkProgress = reactive({ done: 0, total: 0 });
const bulkExcludeOpen = ref(false);
const bulkExcludeReason = ref("");
const scopeFailures = ref<{ nodeId: string; error: string }[]>([]);

async function applyScope(nodeIds: string[], state: "enrolled" | "excluded" | "", reason?: string) {
  if (!nodeIds.length || bulkRunning.value) return;
  bulkRunning.value = true;
  bulkProgress.done = 0;
  bulkProgress.total = nodeIds.length;
  scopeFailures.value = [];
  try {
    const results = await runWithConcurrency(
      nodeIds,
      4,
      (nodeId) => api.nodes.setCapability({ node_id: nodeId, capability: "sshguard", state, reason }),
      (done) => {
        bulkProgress.done = done;
        // Refresh as it goes so the chips move while the work happens.
        if (done % 5 === 0) capabilitiesQuery.refresh();
      },
    );
    const { failed } = partitionBatchResults(nodeIds, results);
    if (failed.length) {
      scopeFailures.value = failed.map((f) => ({ nodeId: f.item, error: f.error }));
      toast.error(
        t("networking.sshGuard.scope.bulkPartial", {
          done: nodeIds.length - failed.length,
          failed: failed.length,
          nodes: failed.slice(0, 3).map((f) => nameOf(f.item)).join(", "),
        }),
      );
      // Keep the failures selected so the retry is one click, and drop the rest.
      selectedNodes.value = new Set(failed.map((f) => f.item));
    } else {
      toast.success(t("networking.sshGuard.scope.bulkDone", { count: nodeIds.length }));
      clearSelection();
    }
    capabilitiesQuery.refresh();
  } finally {
    bulkRunning.value = false;
    bulkProgress.done = 0;
    bulkProgress.total = 0;
  }
}

async function confirmBulkExclude() {
  const reason = bulkExcludeReason.value.trim();
  if (!reason) return;
  bulkExcludeOpen.value = false;
  await applyScope(selectedVisible.value.map((s) => s.nodeId), "excluded", reason);
  bulkExcludeReason.value = "";
}

/* ------------------------------------------------------------------ */
/* Confirming. One call per node; "confirm all" is that call in a loop, */
/* so a node that fails to confirm is reported on its own.              */
/* ------------------------------------------------------------------ */

const confirming = ref<Set<string>>(new Set());
const confirmingAll = ref(false);

async function confirmNode(nodeId: string): Promise<boolean> {
  if (confirming.value.has(nodeId)) return false;
  confirming.value = new Set(confirming.value).add(nodeId);
  try {
    const res = await api.sshGuard.confirm(nodeId);
    toast.success(t("networking.sshGuard.confirmPlanned", { id: shortId(res.approval.id) }));
    return true;
  } catch (err) {
    toast.error(`${nameOf(nodeId)}: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  } finally {
    const next = new Set(confirming.value);
    next.delete(nodeId);
    confirming.value = next;
    approvalsQuery.refresh();
  }
}

async function confirmAllUrgent() {
  if (confirmingAll.value) return;
  confirmingAll.value = true;
  try {
    for (const state of confirmable.value) await confirmNode(state.nodeId);
  } finally {
    confirmingAll.value = false;
  }
}

/* ------------------------------------------------------------------ */
/* The plan sheet. One shared policy, one plan per node, filed in the   */
/* order shown, with the outcome written against each node.             */
/* ------------------------------------------------------------------ */

const sheetOpen = ref(false);
const members = ref<BatchMember[]>([]);
const filing = ref(false);
const fileProgress = reactive({ done: 0, total: 0 });

const form = reactive<GuardForm>(defaultGuardForm());

function resetForm() {
  Object.assign(form, defaultGuardForm());
}

/**
 * The port field. Blank is the keep-current sentinel the model stores as 0;
 * the input never shows a literal 0, which reads as a port number.
 */
const sshPortInput = computed<string | number>({
  get: () => (form.sshPort > 0 ? form.sshPort : ""),
  set: (value) => {
    const n = fieldNumber(value);
    form.sshPort = n !== undefined && n > 0 ? Math.trunc(n) : 0;
  },
});

/**
 * The control-plane host is identified by the address the console was reached
 * on (see controlPlaneNodeIds for why, and for what that misses). A batch of
 * more than one that includes it is refused: if that node's arm strands the
 * operator, nobody is left to confirm the others.
 */
const controlPlane = computed(() => controlPlaneNodeIds(nodesQuery.data.value ?? [], window.location.host));
const controlPlaneMember = computed(() => members.value.find((m) => controlPlane.value.has(m.nodeId)));
const refusal = computed(() => batchRefusal(members.value.map((m) => m.nodeId), controlPlane.value));
const notEnrolledCount = computed(() => members.value.filter((m) => scopeOf(m.nodeId) !== "enrolled").length);
const batch = computed(() => summarizeBatch(members.value));
const anyBlocking = computed(() =>
  members.value.some((m) => m.outcome?.kind === "blocked" && hasBlocking(m.outcome.findings)),
);

const sourceParse = computed(() => parseMgmtSources(form.mgmtSources));
// The policy is validated once for the batch; the node id is per member, so
// the first member stands in. With no members left, node_required is exactly
// the right complaint. The list is shown from the moment the sheet opens: the
// defaults already trip single_way_in, and a disabled "File" button with no
// reason beside it is a dead end.
const policyErrors = computed(() => validateForm({ ...form, nodeId: members.value[0]?.nodeId ?? "" }));

const consequence = computed(() => {
  const count = members.value.length;
  const what = form.sshPort > 0
    ? t("networking.sshGuard.sheet.whatPort", { port: form.sshPort, count }, count)
    : t("networking.sshGuard.sheet.whatNoPort", { count }, count);
  const legacy = form.sshPort > 0
    ? (form.keepLegacyPort ? t("networking.sshGuard.sheet.legacyKeep") : t("networking.sshGuard.sheet.legacyDrop"))
    : "";
  const knock = form.enableKnock ? t("networking.sshGuard.sheet.knockOn") : t("networking.sshGuard.sheet.knockOff");
  const tail = commitment.value.kind === "durable"
    ? t("networking.sshGuard.sheet.consequenceDurable")
    : t("networking.sshGuard.sheet.consequence", { window: formatDuration(commitment.value.windowSec) });
  return `${[what, legacy, knock].filter(Boolean).join(", ")}. ${tail}`;
});

/*
 * What the plan commits the operator to. The durability claim is the
 * server's: a hardening-only plan is durable only when the status row
 * attests a key path in (posture.key_access) on every member, because that
 * is the condition under which the server's plan says `durable: true` and
 * its apply skips the revert timer. A server that serves no status rows, or
 * one that attests no key on some member, arms the timer on every arm, so
 * the sheet then keeps the confirm instruction and the window. A firewall
 * always needs the confirm within the window.
 */
const commitment = computed(() =>
  armCommitment(
    form,
    members.value.map((m) => ({ nodeId: m.nodeId, keyAccess: statusById.value.get(m.nodeId)?.posture?.key_access })),
  ),
);

const sheetTitle = computed(() =>
  members.value.length === 1
    ? t("networking.sshGuard.sheet.titleOne", { name: members.value[0]?.name ?? "" })
    : t("networking.sshGuard.sheet.titleMany", { count: members.value.length }),
);

function openSheet(nodeIds: string[]) {
  members.value = nodeIds.map((id) => ({ nodeId: id, name: nameOf(id) }));
  resetForm();
  fileProgress.done = 0;
  fileProgress.total = 0;
  sheetOpen.value = true;
}

function removeMember(nodeId: string) {
  if (filing.value) return;
  members.value = members.value.filter((m) => m.nodeId !== nodeId);
}

function setOutcome(nodeId: string, outcome: BatchOutcome) {
  members.value = members.value.map((m) => (m.nodeId === nodeId ? { ...m, outcome } : m));
}

// Findings and the acceptance that went with them belong to the exact policy
// they were computed for. Editing any field that shapes the plan drops the
// refusals and failures, which describe a plan that no longer exists; a filed
// approval is a fact and stays.
watch(
  () => [
    form.sshPort,
    form.keepLegacyPort,
    form.mgmtSources,
    form.enableKnock,
    form.outOfBandFallback,
    form.confirmWindowSec,
    JSON.stringify(form.advanced),
  ],
  () => {
    form.acceptFindings = false;
    members.value = members.value.map((m) => (m.outcome && m.outcome.kind !== "filed" ? { ...m, outcome: undefined } : m));
  },
);

async function fileBatch(retryBlocked: boolean) {
  if (refusal.value || policyErrors.value.length || filing.value) return;
  const todo = membersToFile(members.value, retryBlocked);
  if (!todo.length) return;
  filing.value = true;
  fileProgress.done = 0;
  fileProgress.total = todo.length;
  try {
    // Sequential on purpose: the order is the operator's, and a refusal on
    // the first node is worth seeing before the rest are filed.
    for (const member of todo) {
      const acceptFindings = retryBlocked && form.acceptFindings && member.outcome?.kind === "blocked";
      const request = buildPlanRequest({ ...form, nodeId: member.nodeId, acceptFindings });
      let outcome: BatchOutcome;
      try {
        const res = await api.sshGuard.plan(request);
        outcome = { kind: "filed", approvalId: res.approval.id, findings: res.findings ?? [] };
      } catch (err) {
        // 409 is the lint refusing the plan. It carries the reasons, so show
        // them instead of a generic failure: the operator's next move is to
        // read them.
        if (err instanceof ApiError && err.status === 409) {
          const body = err.body as { findings?: SSHGuardFinding[] } | undefined;
          outcome = { kind: "blocked", findings: body?.findings ?? [] };
        } else {
          outcome = { kind: "failed", error: err instanceof Error ? err.message : String(err) };
        }
      }
      setOutcome(member.nodeId, outcome);
      fileProgress.done += 1;
    }
    const summary = summarizeBatch(members.value);
    const text = t("networking.sshGuard.sheet.summary", { ...summary });
    if (summary.blocked || summary.failed) toast.error(text);
    else toast.success(text);
    approvalsQuery.refresh();
    clearSelection();
  } finally {
    filing.value = false;
  }
}

async function enrolNode(nodeId: string) {
  await applyScope([nodeId], "enrolled");
}

/**
 * Seed from ?node_id=, so a node page can link straight to "harden this one"
 * instead of making the operator find it in a 33-row table. The sheet opens
 * once the fleet is known, so the member has its name.
 */
{
  const seeded = route.query.node_id;
  if (typeof seeded === "string" && seeded) {
    const stop = watch(
      () => nodesQuery.data.value,
      (nodes) => {
        if (!nodes) return;
        openSheet([seeded]);
        stop();
      },
      { immediate: true },
    );
  }
}

/**
 * Failure reasons are one line until asked. A click, or Enter on the focused
 * line, opens the full text in place; the key names the list the line is in.
 */
const expandedReasons = ref<Set<string>>(new Set());
function toggleReason(key: string) {
  const next = new Set(expandedReasons.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  expandedReasons.value = next;
}

const advancedId = (name: string) => `sshguard-adv-${name}`;
</script>

<template>
  <div class="p-4 sm:p-6 space-y-5">
    <PageHeader
      :title="$t('networking.sshGuard.title')"
      :description="$t('networking.sshGuard.description')"
    >
      <template #actions>
        <!-- Rotation acts on one selected row whose sequence the control
             plane holds. The control stays visible when it cannot act; the
             title says why, in one sentence per case. -->
        <Button
          variant="outline"
          size="sm"
          :disabled="!canAdmin || !rotateOpenable(headerRotate)"
          :title="rotateReason(headerRotate)"
          data-testid="rotate-knock"
          @click="selectedVisible[0] && openRotate(selectedVisible[0].nodeId)"
        >
          <RotateCw class="size-4" aria-hidden="true" />
          {{ $t('networking.sshGuard.actions.rotateKnock') }}
        </Button>
        <Button
          size="sm"
          :disabled="!canAdmin || !armableSelected.length || query.invalid.value"
          :title="query.invalid.value ? $t('networking.sshGuard.query.staleActions') : armableSelected.length ? undefined : $t('networking.sshGuard.actions.armSelectedNone')"
          @click="openSheet(armableSelected.map((s) => s.nodeId))"
        >
          {{ armableSelected.length
            ? $t('networking.sshGuard.actions.armSelectedCount', { count: armableSelected.length })
            : $t('networking.sshGuard.actions.armSelected') }}
        </Button>
      </template>
    </PageHeader>

    <!-- The proof line: what was observed, and the numbers the board is made of. -->
    <ProofLine v-bind="proofBinding" :observed-at="proofObservedAt" :segments="proofSegments" @retry="retryProof" />

    <!-- The only state with a deadline. It goes first and it is loud. -->
    <section
      v-if="urgent.length"
      class="rounded-md border border-warning bg-warning/5"
      aria-live="polite"
    >
      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-warning/40 px-4 py-3">
        <h2 class="flex items-center gap-2 text-sm font-semibold tracking-[-0.01em]">
          <Timer class="size-4 text-warning-text" aria-hidden="true" />
          {{ $t('networking.sshGuard.urgent.title', { count: urgent.length }, urgent.length) }}
        </h2>
        <Button
          v-if="confirmable.length > 1"
          size="sm"
          variant="outline"
          :disabled="!canAdmin || confirmingAll || confirming.size > 0"
          @click="confirmAllUrgent"
        >
          {{ confirmable.length === 2
            ? $t('networking.sshGuard.actions.confirmBoth')
            : $t('networking.sshGuard.actions.confirmAll') }}
        </Button>
      </div>
      <p class="px-4 pt-3 text-sm">{{ $t('networking.sshGuard.awaiting.instruction') }}</p>
      <ul class="divide-y divide-warning/30 px-4 pb-1">
        <li
          v-for="state in urgent"
          :key="state.nodeId"
          class="flex flex-wrap items-center gap-x-4 gap-y-1 py-3"
        >
          <div class="min-w-0 flex-1 basis-40">
            <p class="truncate text-sm font-medium" :title="state.nodeId">{{ state.name || state.nodeId }}</p>
            <p v-if="state.name" class="truncate font-mono text-xs text-muted-foreground">{{ state.nodeId }}</p>
          </div>
          <div
            v-if="revertDeadline(state)"
            class="font-mono text-sm tabular"
            :title="$t('networking.sshGuard.urgent.windowNote', { window: formatDuration(revertDeadline(state)!.windowSec) })"
          >
            <span class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.urgent.revertsIn') }}</span>
            <span class="ml-2 text-base font-semibold text-warning-text">{{ formatCountdown(revertDeadline(state)!.at - now) }}</span>
            <span class="ml-2 text-xs text-muted-foreground">
              {{ $t('networking.sshGuard.urgent.deadlineAt', { time: formatDateTime(revertDeadline(state)!.at) }) }}
            </span>
          </div>
          <Button
            v-if="state.stage === 'awaitingConfirm'"
            class="shrink-0"
            size="sm"
            variant="outline"
            :disabled="!canAdmin || confirming.has(state.nodeId)"
            @click="confirmNode(state.nodeId)"
          >
            {{ $t('networking.sshGuard.confirmAction') }}
          </Button>
          <Badge v-else class="shrink-0" variant="warning">
            {{ $t(`networking.sshGuard.stageShort.${state.stage}`) }}
          </Badge>
        </li>
      </ul>
    </section>

    <!-- Without the node list the board holds only the nodes that have SSH
         Guard history, so the chips count part of the fleet. Said here,
         beside the counts it qualifies; "Not armed" is mostly the nodes
         that are missing, so it prints no count at all. -->
    <p
      v-if="states.length && nodesNotRead"
      class="text-xs text-warning-text"
      data-testid="nodes-not-read"
    >
      {{ $t('networking.sshGuard.coverage.nodesNotRead', { n: states.length }) }}
    </p>

    <!-- 4-State Security Posture Summary Matrix -->
    <div v-if="states.length" class="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <button
        type="button"
        class="rounded-lg border border-border bg-card p-3.5 text-left transition-colors hover:border-emerald-500/50"
        @click="coverageFilter = 'confirmed'; postureFilter = 'all'"
      >
        <div class="text-xs text-muted-foreground">{{ $t("networking.sshGuard.matrix.confirmed") }}</div>
        <div class="mt-1 font-mono text-xl font-semibold tabular text-emerald-400">{{ counts.confirmed }}</div>
        <div class="mt-0.5 text-[11px] text-muted-foreground">{{ $t("networking.sshGuard.matrix.confirmedSub") }}</div>
      </button>

      <button
        type="button"
        :class="cn('rounded-lg border p-3.5 text-left transition-colors', counts.reverting > 0 ? 'border-amber-500/50 bg-amber-500/10' : 'border-border bg-card hover:border-primary/40')"
        @click="coverageFilter = 'reverting'; postureFilter = 'all'"
      >
        <div class="text-xs text-muted-foreground">{{ $t("networking.sshGuard.matrix.reverting") }}</div>
        <div class="mt-1 font-mono text-xl font-semibold tabular text-warning-text">{{ counts.reverting }}</div>
        <div class="mt-0.5 text-[11px] text-muted-foreground">{{ $t("networking.sshGuard.matrix.revertingSub") }}</div>
      </button>

      <button
        type="button"
        class="rounded-lg border border-border bg-card p-3.5 text-left transition-colors hover:border-sky-500/50"
        @click="postureFilter = 'secured'; coverageFilter = 'all'"
      >
        <div class="text-xs text-muted-foreground">{{ $t("networking.sshGuard.matrix.keyOnly") }}</div>
        <div class="mt-1 font-mono text-xl font-semibold tabular text-sky-400">{{ postureChipCounts.secured }}</div>
        <div class="mt-0.5 text-[11px] text-muted-foreground">{{ $t("networking.sshGuard.matrix.keyOnlySub") }}</div>
      </button>

      <button
        type="button"
        :class="cn('rounded-lg border p-3.5 text-left transition-colors', (postureChipCounts.password_open + postureChipCounts.partial) > 0 ? 'border-destructive/45 bg-destructive/5' : 'border-border bg-card')"
        @click="postureFilter = 'password_open'; coverageFilter = 'all'"
      >
        <div class="text-xs text-muted-foreground">{{ $t("networking.sshGuard.matrix.exposed") }}</div>
        <div class="mt-1 font-mono text-xl font-semibold tabular text-destructive">
          {{ postureChipCounts.password_open + postureChipCounts.partial }}
        </div>
        <div class="mt-0.5 text-[11px] text-muted-foreground">{{ $t("networking.sshGuard.matrix.exposedSub") }}</div>
      </button>
    </div>
    <!-- Coverage chips: the filter and the count are the same control, so
         they can never disagree. -->
    <!-- Two chip groups in one strip. Posture first: it is the triage entry
         point, and the one password-open chip is what an operator asking
         "which nodes are not secure" clicks. Arm history second: what is
         still in motion. The two compose. At phone width the strip scrolls
         sideways, edge to edge, instead of wrapping into five lines. From
         sm up each group may shrink to its widest chip and wraps inside
         itself, so the strip never pushes the page sideways (in the 768
         shell the column is 528 px and the chips need about 1100). The rule
         between the groups is the second group's own left edge, so a group
         that wraps to a line of its own never leaves it standing alone. -->
    <div
      v-if="states.length"
      class="flex items-center gap-1 max-sm:-mx-4 max-sm:overflow-x-auto max-sm:px-4 max-sm:pb-1 sm:flex-wrap sm:gap-y-1.5"
      data-testid="chip-strip"
    >
    <div
      class="flex shrink-0 gap-1 sm:shrink sm:flex-wrap sm:gap-y-1.5"
      role="group"
      :aria-label="$t('networking.sshGuard.coverage.postureLabel')"
      data-testid="posture-chips"
    >
      <button
        v-for="key in postureFilters"
        :key="key"
        type="button"
        :aria-pressed="postureFilter === key"
        :title="key === 'all' ? undefined : $t(`networking.sshGuard.posture.${POSTURE_KEY[key]}Title`)"
        :class="cn(
          'board-chip inline-flex h-7 pointer-coarse:h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
          postureFilter === key
            ? 'border-primary bg-primary/10 text-foreground'
            : key === 'password_open' || key === 'partial'
              ? 'border-warning/60 text-warning-text hover:bg-warning/10'
              : 'border-border text-muted-foreground hover:bg-muted/40',
        )"
        :data-posture-filter="key"
        @click="postureFilter = key"
      >
        {{ $t(`networking.sshGuard.coverage.posture.${key}`) }}
        <span class="font-mono tabular">{{ postureChipCounts[key] }}</span>
      </button>
    </div>
    <div
      class="ms-1 flex shrink-0 gap-1 border-s border-border ps-2 sm:shrink sm:flex-wrap sm:gap-y-1.5"
      role="group"
      :aria-label="$t('networking.sshGuard.coverage.filterLabel')"
      data-testid="history-chips"
    >
      <button
        v-for="key in COVERAGE_FILTERS"
        :key="key"
        type="button"
        :aria-pressed="coverageFilter === key"
        :title="key === 'reverting' || key === 'armPending' ? $t(`networking.sshGuard.coverage.covers.${key}`) : undefined"
        :class="cn(
          'board-chip inline-flex h-7 pointer-coarse:h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
          coverageFilter === key
            ? 'border-primary bg-primary/10 text-foreground'
            : 'border-border text-muted-foreground hover:bg-muted/40',
        )"
        @click="coverageFilter = key"
      >
        {{ $t(`networking.sshGuard.coverage.filter.${key}`) }}
        <!-- "Not armed" and "Excluded" are mostly the nodes with no history,
             which the board does not hold without the node list; a count
             would disagree with the rows the chip filters to. -->
        <span class="font-mono tabular">{{ (key === 'open' || key === 'excluded') && nodesNotRead ? $t('common.proof.notReadBare') : counts[key] }}</span>
      </button>
    </div>
    </div>

    <!-- The query field: search, filter and sort inside what the chips leave. -->
    <ListQueryBar
      v-if="states.length"
      v-model="queryText"
      class="max-w-3xl"
      storage-key="ssh-guard"
      testid="ssh-guard-query"
      :query="query"
      :count="queryNarrows ? { shown: visibleStates.length, total: states.length } : undefined"
      :label="$t('networking.sshGuard.query.label')"
      :placeholder="$t('networking.sshGuard.query.placeholder')"
      :examples="queryExamples"
    />

    <DataState
      :loading="approvalsQuery.loading.value || nodesQuery.loading.value"
      :error="approvalsQuery.error.value"
      :has-data="approvalsQuery.data.value !== undefined"
      :is-empty="states.length === 0"
      :empty-description="$t('networking.sshGuard.fleet.empty')"
      :skeleton-rows="6"
      @retry="approvalsQuery.refresh"
    >
      <!-- Bulk bar. Present only while something is selected, and it names
           what the action would do rather than how many rows are ticked. -->
      <div
        v-if="selectedVisible.length"
        class="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted px-3 py-2 text-sm"
      >
        <span class="font-medium tabular">
          {{ $t('networking.sshGuard.scope.selected', { count: selectedVisible.length }) }}
        </span>
        <span v-if="bulkRunning" class="text-xs tabular text-muted-foreground">
          {{ $t('networking.sshGuard.scope.bulkProgress', { done: bulkProgress.done, total: bulkProgress.total }) }}
        </span>
        <div class="ms-auto flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" :disabled="!canAdmin || bulkRunning || query.invalid.value"
            @click="applyScope(selectedVisible.map((s) => s.nodeId), 'enrolled')">
            {{ $t('networking.sshGuard.scope.bulkEnrol') }}
          </Button>
          <Button size="sm" variant="outline" :disabled="!canAdmin || bulkRunning || query.invalid.value"
            @click="bulkExcludeOpen = true">
            {{ $t('networking.sshGuard.scope.bulkExclude') }}
          </Button>
          <Button size="sm" variant="ghost" :disabled="bulkRunning" @click="clearSelection">
            {{ $t('networking.sshGuard.scope.clearSelection') }}
          </Button>
        </div>
        <ul v-if="scopeFailures.length" class="basis-full space-y-0.5 text-xs text-destructive">
          <li v-for="f in scopeFailures" :key="f.nodeId" class="truncate font-mono" :title="f.error">
            {{ nameOf(f.nodeId) }}: {{ f.error }}
          </li>
        </ul>
      </div>

      <div v-if="!visibleStates.length" class="rounded-md border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
        <p>{{ $t('networking.sshGuard.coverage.emptyFilter') }}</p>
        <!-- The chips and the field both narrow the table; say so when together they leave nothing. -->
        <p v-if="query.filtering.value && chipsNarrow" class="mt-1 text-xs" data-testid="ssh-guard-conflict">
          {{ $t('networking.sshGuard.query.conflict') }}
          <button
            type="button"
            class="ms-1 rounded-sm font-medium text-foreground underline underline-offset-2 outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
            @click="resetChips"
          >{{ $t('networking.sshGuard.query.showAllChips') }}</button>
        </p>
      </div>

      <!-- The table scrolls sideways inside itself at narrow widths and keeps
           the node column pinned; the page stays the only vertical scroller. -->
      <div
        v-else
        :class="cn('relative overflow-x-auto rounded-md border border-border', query.staleRows.value && 'opacity-50')"
        :inert="query.staleRows.value || undefined"
      >
        <table class="w-full border-collapse text-sm">
          <thead class="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <!-- On a coarse pointer the checkbox sits in a 44 px lane at the
                   cell's edge (no start padding, 14 px each side), so its pad
                   is not cut by the scroller, and the head row is 44 px so the
                   pad is not cut above or covered by the first row. -->
              <th scope="col" class="sticky left-0 z-10 bg-background px-2 py-2 text-left font-medium max-sm:w-[min(8.5rem,38vw)] pointer-coarse:h-11 pointer-coarse:ps-0">
                <span class="flex items-center gap-2 pointer-coarse:gap-0">
                  <Checkbox
                    class="touch-target pointer-coarse:mx-3.5"
                    :model-value="allVisibleSelected"
                    :aria-label="$t('networking.sshGuard.table.selectAllInFilter')"
                    @update:model-value="(v) => toggleSelectAllVisible(v === true)"
                  />
                  {{ $t('networking.sshGuard.table.node') }}
                </span>
              </th>
              <th scope="col" class="px-2 py-2 text-left font-medium">
                <span class="cursor-help underline decoration-dotted underline-offset-4" :title="$t('networking.sshGuard.table.postureTitle')">{{ $t('networking.sshGuard.table.posture') }}</span>
              </th>
              <th scope="col" class="px-2 py-2 text-left font-medium whitespace-nowrap">{{ $t('networking.sshGuard.table.sshdNow') }}</th>
              <th scope="col" class="px-2 py-2 text-left font-medium">
                <span class="cursor-help underline decoration-dotted underline-offset-4" :title="$t('networking.sshGuard.table.passwordTitle')">{{ $t('networking.sshGuard.table.password') }}</span>
              </th>
              <!-- Knock state is not in the snapshot. The reason is printed
                   once, here, instead of on every row. -->
              <th scope="col" class="px-2 py-2 text-left font-medium">
                <span class="cursor-help underline decoration-dotted underline-offset-4" :title="$t('networking.sshGuard.table.notReportedTitle')">{{ $t('networking.sshGuard.table.knock') }}</span>
              </th>
              <th scope="col" class="px-2 py-2 text-left font-medium">{{ $t('networking.sshGuard.table.observed') }}</th>
              <!-- Pinned to the right edge from md up, the mirror of the Node
                   column, so a row's actions stay on screen when the table is
                   wider than its scroller: at 1440 the table ran 125px past it
                   and cut 76px off the Reveal sequence button. Not below md: at
                   375 the two pinned columns (136px and up to 282px) are wider
                   than the 349px scroller and would cover each other. -->
              <th scope="col" class="px-2 py-2 text-right font-medium md:sticky md:right-0 md:z-10 md:bg-background md:shadow-[inset_1px_0_0_var(--border)]">{{ $t('networking.sshGuard.table.actions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="state in visibleStates"
              :key="state.nodeId"
              :aria-selected="selectedNodes.has(state.nodeId)"
              class="group/row board-row h-10 border-t border-border"
              :class="selectedNodes.has(state.nodeId) ? 'bg-primary/5' : 'hover:bg-muted/30'"
            >
              <td
                class="sticky left-0 z-10 bg-background px-2 py-1 max-sm:w-[min(8.5rem,38vw)] pointer-coarse:ps-0"
                :class="selectedNodes.has(state.nodeId) ? 'shadow-[inset_2px_0_0_var(--primary)]' : ''"
              >
                <!-- The same 44 px lane as the head; the name takes what is left of
                     136 px, or of 38vw on a phone under 358 px, so the column never passes the cap. -->
                <div class="flex items-center gap-2 pointer-coarse:gap-0">
                  <Checkbox
                    class="touch-target pointer-coarse:mx-3.5"
                    :model-value="selectedNodes.has(state.nodeId)"
                    :aria-label="$t('networking.sshGuard.scope.selectRow', { node: state.name || state.nodeId })"
                    @click="(e: MouseEvent) => toggleRow(state.nodeId, e)"
                    @update:model-value="() => {}"
                  />
                  <div class="min-w-0 max-sm:w-[calc(min(8.5rem,38vw)_-_2.5rem)] max-sm:pointer-coarse:w-[calc(min(8.5rem,38vw)_-_3.25rem)]">
                    <p class="truncate font-medium max-sm:text-xs" :title="state.name ? `${state.name} (${state.nodeId})` : state.nodeId">
                      {{ state.name || state.nodeId }}
                    </p>
                    <p v-if="state.name" class="truncate font-mono text-[11px] text-muted-foreground max-sm:hidden">{{ state.nodeId }}</p>
                  </div>
                </div>
              </td>

              <td class="px-2 py-1 align-top">
                <!-- Narrow by default at phone width so the table stays compact;
                     an opened reason gets the room to be read. -->
                <div :class="expandedReasons.has(`row:${state.nodeId}`) ? 'max-sm:w-64' : 'max-sm:w-24'">
                <!-- POSTURE: what the node's own sshd says. Secured is calm,
                     password open warns, not reported is muted. The last arm's
                     disposition never sets this badge: a key-only node whose
                     arm reverted or was refused is secure and reads so. -->
                <!-- At phone width the cell is 96 px and the longest word
                     ("password login off") needs about 140, so the badge wraps
                     there instead of running under the next column. -->
                <Badge
                  class="whitespace-nowrap max-sm:max-w-full max-sm:justify-start max-sm:rounded-md max-sm:text-left max-sm:whitespace-normal"
                  :class="POSTURE_CLASS[postureTone(postureOf(state.nodeId).posture)]"
                  :variant="POSTURE_VARIANT[postureTone(postureOf(state.nodeId).posture)]"
                  :title="postureOf(state.nodeId).reason ?? $t(`networking.sshGuard.posture.${POSTURE_KEY[postureOf(state.nodeId).posture]}Title`)"
                  :data-posture="postureOf(state.nodeId).posture"
                >
                  <Lock v-if="postureOf(state.nodeId).posture === 'secured'" class="shrink-0" aria-hidden="true" />
                  {{ $t(postureLabelKey(state.nodeId)) }}
                </Badge>
                <!-- HISTORY: what became of the last arm plan, as one muted
                     line. A stage still in motion keeps its word so the next
                     move stays on the row; a reverted, refused, retired or
                     failed arm is stated as a fact with its moment, never as
                     a colour. -->
                <template v-if="state.retired">
                  <p class="mt-1 text-[11px] text-muted-foreground" :title="$t('networking.sshGuard.stage.retired')" data-history="retired">
                    {{ $t('networking.sshGuard.table.gateRetired', { who: state.retired.by, time: formatDateTime(state.retired.at) }) }}
                  </p>
                  <button
                    type="button"
                    class="reason-toggle block max-w-[18rem] text-left text-[11px] text-foreground"
                    :class="expandedReasons.has(`row:${state.nodeId}`) ? 'whitespace-pre-wrap break-words' : 'truncate max-sm:max-w-24'"
                    :aria-expanded="expandedReasons.has(`row:${state.nodeId}`)"
                    :title="expandedReasons.has(`row:${state.nodeId}`) ? $t('networking.sshGuard.table.reasonCollapse') : $t('networking.sshGuard.table.reasonExpand')"
                    @click="toggleReason(`row:${state.nodeId}`)"
                  >{{ state.retired.note }}</button>
                </template>
                <p
                  v-if="historyOf(state).kind === 'done'"
                  class="mt-1 text-[11px] text-muted-foreground max-sm:truncate"
                  :title="$t('networking.sshGuard.stage.confirmed')"
                  data-history="done"
                >{{ $t('networking.sshGuard.table.armConfirmed') }}</p>
                <p
                  v-else-if="historyOf(state).kind === 'hardened'"
                  class="mt-1 text-[11px] text-muted-foreground max-sm:truncate"
                  :title="$t('networking.sshGuard.table.armHardenedTitle')"
                  data-history="hardened"
                >{{ $t('networking.sshGuard.table.armHardened') }}</p>
                <p
                  v-else-if="historyOf(state).kind === 'live'"
                  class="mt-1 text-[11px]"
                  :class="state.revertArmed ? 'text-warning-text' : 'text-muted-foreground'"
                  :title="$t(`networking.sshGuard.stage.${stageOf(state)}`)"
                  data-history="live"
                >{{ $t(`networking.sshGuard.stageShort.${stageOf(state)}`) }}</p>
                <p
                  v-else-if="historyOf(state).kind === 'reverted'"
                  class="mt-1 text-[11px] text-muted-foreground max-sm:truncate"
                  :title="$t('networking.sshGuard.table.armRevertedTitle')"
                  data-history="reverted"
                >{{ $t('networking.sshGuard.table.armReverted', { time: formatDateTime(revertDeadline(state)!.at) }) }}</p>
                <!-- A refusal is not a failure: the plan never reached the box.
                     The actor is named when the server recorded one; a row
                     from before it did says only that an operator refused. -->
                <p
                  v-else-if="historyOf(state).kind === 'rejected'"
                  class="mt-1 text-[11px] text-muted-foreground max-sm:truncate"
                  :title="$t('networking.sshGuard.table.rejectedByTitle', { summary: state.arm?.reason || '' })"
                  data-history="rejected"
                >
                  {{ armRejection(state)!.by
                    ? $t('networking.sshGuard.table.rejectedByActor', { actor: armRejection(state)!.by, time: formatDateTime(armRejection(state)!.at) })
                    : $t('networking.sshGuard.table.rejectedBy', { time: formatDateTime(armRejection(state)!.at) }) }}
                </p>
                <!-- Retired by a newer plan: neither a fault nor a refusal. -->
                <p
                  v-else-if="historyOf(state).kind === 'superseded'"
                  class="mt-1 text-[11px] text-muted-foreground max-sm:truncate"
                  :title="$t('networking.sshGuard.table.supersededTitle')"
                  data-history="superseded"
                >{{ $t('networking.sshGuard.table.supersededOn', { time: formatDateTime(armSuperseded(state)!.at) }) }}</p>
                <!-- The box could not apply it. The task's last line, in the
                     server's words, muted: the badge above says whether the
                     box is safe, and this says why the plan is not on it. One
                     line until asked; the button opens the full text in place. -->
                <template v-else-if="historyOf(state).kind === 'failed'">
                  <p class="mt-1 text-[11px] text-muted-foreground" data-history="failed">{{ $t('networking.sshGuard.table.armDidNotApply') }}</p>
                  <button
                    type="button"
                    class="reason-toggle block max-w-[18rem] text-left font-mono text-[11px] text-muted-foreground"
                    :class="expandedReasons.has(`row:${state.nodeId}`) ? 'whitespace-pre-wrap break-words' : 'truncate max-sm:max-w-24'"
                    :aria-expanded="expandedReasons.has(`row:${state.nodeId}`)"
                    :title="expandedReasons.has(`row:${state.nodeId}`) ? $t('networking.sshGuard.table.reasonCollapse') : $t('networking.sshGuard.table.reasonExpand')"
                    @click="toggleReason(`row:${state.nodeId}`)"
                  >{{ expandedReasons.has(`row:${state.nodeId}`) ? armFailureText(state)!.full : armFailureText(state)!.line }}</button>
                </template>
                <p
                  v-else-if="historyOf(state).kind === 'failedNoReason'"
                  class="mt-1 text-[11px] text-muted-foreground"
                  data-history="failed"
                >{{ $t('networking.sshGuard.table.armDidNotApply') }}</p>
                <p
                  v-else-if="scopeOf(state.nodeId) !== 'enrolled' && state.stage === 'idle'"
                  class="mt-1 text-[11px] text-muted-foreground"
                >
                  {{ scopeOf(state.nodeId) === 'excluded'
                    ? $t('networking.sshGuard.table.scopeExcluded')
                    : $t('networking.sshGuard.table.scopeUndecided') }}
                </p>
                </div>
              </td>

              <!-- SSHD NOW: a claim from the node's own report, or an honest
                   reason there is none. Never a status word. -->
              <td class="px-2 py-1 align-top font-mono text-xs tabular whitespace-nowrap max-sm:text-[11px]">
                <template v-if="evidence.get(state.nodeId)?.sshd">
                  <span v-if="evidence.get(state.nodeId)!.sshd!.kind === 'none'" class="text-muted-foreground" :title="$t('networking.sshGuard.table.noSshdTitle')">
                    {{ $t('networking.sshGuard.table.noSshd') }}
                  </span>
                  <span v-else :class="evidence.get(state.nodeId)!.sshd!.kind === 'legacy' ? 'text-warning-text' : ''">
                    {{ evidence.get(state.nodeId)!.sshd!.text }}
                  </span>
                </template>
                <span v-else-if="!canReadReality" class="text-muted-foreground" :title="$t('networking.sshGuard.table.noAccessTitle')">
                  {{ $t('networking.sshGuard.table.noAccess') }}
                </span>
                <WithheldMark v-else-if="evidence.get(state.nodeId)?.status === 'withheld'" />
                <span v-else-if="evidence.get(state.nodeId)?.status === 'unknown'" class="text-muted-foreground" :title="$t('networking.sshGuard.table.noSnapshotTitle')">
                  {{ $t('networking.sshGuard.table.noSnapshot') }}
                </span>
                <span v-else class="text-muted-foreground">{{ $t('networking.sshGuard.table.reading') }}</span>
              </td>

              <!-- PASSWORD: PasswordAuthentication as the node's own sshd -T
                   printed it. "on" is the finding this board exists for, so it
                   is the one value with a colour. A snapshot past its freshness
                   says so beside the value rather than printing an age alone:
                   a stale "off" is a claim about the past. -->
              <td class="px-2 py-1 align-top font-mono text-xs tabular whitespace-nowrap max-sm:text-[11px]">
                <template v-if="evidence.get(state.nodeId)?.password">
                  <span
                    :class="evidence.get(state.nodeId)!.password!.enabled ? 'text-warning-text' : ''"
                    :title="$t('networking.sshGuard.table.passwordObserved', { time: formatDateTime(evidence.get(state.nodeId)!.password!.observedAt) })"
                  >{{ evidence.get(state.nodeId)!.password!.enabled ? $t('networking.sshGuard.table.passwordOn') : $t('networking.sshGuard.table.passwordOff') }}</span>
                  <span
                    v-if="evidence.get(state.nodeId)!.status === 'stale'"
                    class="ml-1 text-warning-text"
                    :title="$t('networking.sshGuard.table.staleTitle')"
                  >{{ $t('networking.sshGuard.table.staleSince', { time: formatDateTime(evidence.get(state.nodeId)!.staleSince) }) }}</span>
                </template>
                <span
                  v-else-if="evidence.get(state.nodeId)?.sshd"
                  class="text-muted-foreground"
                  :title="evidence.get(state.nodeId)!.sshdNote || $t('networking.sshGuard.table.passwordNotReportedTitle')"
                >{{ $t('networking.sshGuard.table.notReported') }}</span>
                <span v-else-if="!canReadReality" class="text-muted-foreground" :title="$t('networking.sshGuard.table.noAccessTitle')">
                  {{ $t('networking.sshGuard.table.noAccess') }}
                </span>
                <WithheldMark v-else-if="evidence.get(state.nodeId)?.status === 'withheld'" />
                <span v-else-if="evidence.get(state.nodeId)?.status === 'unknown'" class="text-muted-foreground" :title="$t('networking.sshGuard.table.noSnapshotTitle')">
                  {{ $t('networking.sshGuard.table.noSnapshot') }}
                </span>
                <span v-else class="text-muted-foreground">{{ $t('networking.sshGuard.table.reading') }}</span>
              </td>

              <!-- KNOCK is not in the snapshot either, but the control plane
                   does not need the node to tell it: the arm plan it filed is
                   the record of the sequence. So this cell reports what the
                   control plane knows rather than what the agent reports, and
                   never leaves the question unanswered. -->
              <td class="px-2 py-1 align-top text-xs whitespace-nowrap">
                <button
                  type="button"
                  class="reason-toggle touch-target text-left underline-offset-4 hover:underline"
                  :class="knockCell(state).tone"
                  :title="knockCell(state).title"
                  @click="openKnock(state.nodeId)"
                >
                  {{ knockCell(state).text }}
                </button>
                <!-- Mid-rotation: the sequence the operator already holds
                     still opens the node until the confirm applies. -->
                <span
                  v-if="knockCell(state).previousHonoured"
                  class="block text-[11px] text-muted-foreground"
                  :title="$t('networking.sshGuard.knock.previousHonouredTitle')"
                >{{ $t('networking.sshGuard.knock.previousHonoured') }}</span>
                <!-- And until when: the applied moment plus the arm's window.
                     A sequence known only from a retired record has no
                     applied moment, and then no deadline is invented. -->
                <span
                  v-if="knockCell(state).previousHonoured && rotationDeadline(state, knockRows.get(state.nodeId))"
                  class="block font-mono text-[11px] tabular text-warning-text"
                  :title="$t('networking.sshGuard.knock.confirmByTitle', { window: formatDuration(rotationDeadline(state, knockRows.get(state.nodeId))!.windowSec) })"
                  data-testid="confirm-by"
                >{{ $t('networking.sshGuard.knock.confirmBy', { time: formatDateTime(rotationDeadline(state, knockRows.get(state.nodeId))!.at) }) }}</span>
              </td>

              <td class="px-2 py-1 align-top font-mono text-xs tabular whitespace-nowrap">
                <template v-if="evidence.get(state.nodeId)?.collectedAt">
                  <span :title="formatDateTime(evidence.get(state.nodeId)!.collectedAt)">
                    {{ $t('networking.sshGuard.table.ago', { age: formatAge(now - Date.parse(evidence.get(state.nodeId)!.collectedAt!)) }) }}
                  </span>
                  <span
                    v-if="evidence.get(state.nodeId)!.status === 'stale'"
                    class="ml-1 text-warning-text"
                    :title="$t('networking.sshGuard.table.staleTitle')"
                  >{{ $t('networking.sshGuard.table.stale') }}</span>
                </template>
                <WithheldMark v-else-if="evidence.get(state.nodeId)?.status === 'withheld'" />
                <span v-else class="text-muted-foreground">{{ canReadReality ? $t('networking.sshGuard.table.noSnapshot') : $t('networking.sshGuard.table.noAccess') }}</span>
              </td>

              <td class="px-2 py-1 text-right align-top whitespace-nowrap md:sticky md:right-0 md:z-10 md:bg-background md:shadow-[inset_1px_0_0_var(--border)]">
                <span class="inline-flex items-center justify-end gap-1">
                  <!-- Past the window the Confirm stays where it was, disabled,
                       with the reason: the revert already ran and there is
                       nothing left to cancel. A control that vanished would
                       leave the operator wondering where it went. -->
                  <span
                    v-if="state.stage === 'awaitingConfirm' && stageOf(state) !== 'retired'"
                    :title="stageOf(state) === 'reverted'
                      ? $t('networking.sshGuard.table.confirmReverted', { time: formatDateTime(revertDeadline(state)!.at) })
                      : undefined"
                  >
                    <Button
                      size="sm"
                      variant="outline"
                      :disabled="!canAdmin || confirming.has(state.nodeId) || stageOf(state) === 'reverted'"
                      @click="confirmNode(state.nodeId)"
                    >
                      {{ $t('networking.sshGuard.confirmAction') }}
                    </Button>
                  </span>
                  <RouterLink
                    v-else-if="state.actionableApprovalId"
                    :to="{ path: '/approvals', query: { selected: state.actionableApprovalId } }"
                    class="row-action font-mono text-xs text-primary underline-offset-4 hover:underline"
                    :title="$t('networking.sshGuard.actions.openApproval', { id: state.actionableApprovalId })"
                  >
                    {{ $t('networking.sshGuard.table.awaitingApproval') }} {{ shortId(state.actionableApprovalId) }}
                  </RouterLink>
                  <Button
                    v-else-if="state.stage === 'idle' && scopeOf(state.nodeId) === 'undecided'"
                    class="row-action"
                    size="sm"
                    variant="outline"
                    :disabled="!canAdmin || bulkRunning"
                    @click="enrolNode(state.nodeId)"
                  >
                    {{ $t('networking.sshGuard.actions.enrol') }}
                  </Button>
                  <Button
                    v-if="isArmable(state)"
                    class="row-action"
                    size="sm"
                    variant="outline"
                    :disabled="!canAdmin"
                    @click="openSheet([state.nodeId])"
                  >
                    {{ $t('networking.sshGuard.actions.arm') }}
                  </Button>
                  <!-- A node that runs the gate says so in words: the row an
                       operator opens when he cannot get in must not hide the
                       way in behind an icon. One click, one second factor. -->
                  <Button
                    v-if="rowReveal(state) === 'reveal'"
                    class="reveal-action"
                    size="sm"
                    variant="outline"
                    :disabled="!canAdmin"
                    :title="$t('networking.sshGuard.knock.gateTitle')"
                    data-testid="reveal-sequence"
                    @click="openKnockAndReveal(state.nodeId)"
                  >
                    <KeyRound class="size-4" aria-hidden="true" />
                    {{ $t('networking.sshGuard.knock.reveal') }}
                  </Button>
                  <!-- A sequence the control plane holds for a node whose
                       snapshot shows no gate keeps the quiet key. -->
                  <Button
                    v-else-if="rowReveal(state) === 'icon'"
                    class="row-action"
                    size="sm"
                    variant="ghost"
                    :title="$t('networking.sshGuard.knock.openFor', { node: state.name || state.nodeId })"
                    @click="openKnock(state.nodeId)"
                  >
                    <KeyRound class="size-4" aria-hidden="true" />
                    <span class="sr-only">{{ $t('networking.sshGuard.knock.openFor', { node: state.name || state.nodeId }) }}</span>
                  </Button>
                  <Button
                    v-if="knockKnown(state)"
                    class="row-action"
                    size="sm"
                    variant="ghost"
                    :disabled="!canAdmin || !rotateOpenable(rowRotate(state))"
                    :title="rotateReason(rowRotate(state)) ?? $t('networking.sshGuard.rotate.titleFor', { name: state.name || state.nodeId })"
                    @click="openRotate(state.nodeId)"
                  >
                    <RotateCw class="size-4" aria-hidden="true" />
                    <span class="sr-only">{{ $t('networking.sshGuard.rotate.titleFor', { name: state.name || state.nodeId }) }}</span>
                  </Button>
                  <RowMenu :name="state.name || state.nodeId" :items="rowMenu(state)" />
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </DataState>

    <SshGuardRetireDialog :node="retireTarget" @close="retireTarget = null" @retired="statusQuery.refresh()" />

    <!-- The plan sheet. Full screen at phone width; a wide dialog otherwise. -->
    <Dialog v-model:open="sheetOpen">
      <!-- self-start at phone width: the overlay centres its grid item, and an
           item taller than the viewport centred in a scroll container overflows
           above the top, where no scroll can reach it. -->
      <DialogScrollContent class="sm:max-w-2xl max-sm:my-0 max-sm:min-h-dvh max-sm:max-w-none max-sm:self-start max-sm:rounded-none max-sm:border-0">
        <DialogHeader>
          <DialogTitle class="tracking-[-0.02em]">{{ sheetTitle }}</DialogTitle>
          <DialogDescription>{{ consequence }}</DialogDescription>
        </DialogHeader>

        <div class="space-y-5">
          <!-- The batch, in filing order, with each node's outcome against it. -->
          <section class="space-y-2">
            <h3 class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {{ $t('networking.sshGuard.sheet.nodes') }}
            </h3>
            <p
              v-if="refusal === 'control_plane_in_batch' && controlPlaneMember"
              class="rounded-md border border-destructive/50 bg-destructive/5 px-3 py-2 text-sm text-destructive"
            >
              {{ $t('networking.sshGuard.sheet.controlPlaneRefused', { name: controlPlaneMember.name }) }}
            </p>
            <p
              v-if="notEnrolledCount"
              class="rounded-md border border-warning/50 bg-warning/5 px-3 py-2 text-sm"
            >
              {{ $t('networking.sshGuard.sheet.notEnrolled', { count: notEnrolledCount }, notEnrolledCount) }}
            </p>
            <ul class="divide-y divide-border rounded-md border border-border">
              <li
                v-for="member in members"
                :key="member.nodeId"
                class="px-3 py-2"
                :class="member.outcome?.kind === 'failed' || member.outcome?.kind === 'blocked' ? 'bg-destructive/5' : ''"
              >
                <div class="flex flex-wrap items-center gap-3">
                  <div class="min-w-0 flex-1">
                    <p class="truncate text-sm font-medium">{{ member.name }}</p>
                    <p class="truncate font-mono text-[11px] text-muted-foreground">{{ member.nodeId }}</p>
                  </div>
                  <span
                    v-if="member.outcome?.kind === 'filed'"
                    class="font-mono text-xs text-success-text"
                  >
                    <RouterLink
                      :to="{ path: '/approvals', query: { selected: member.outcome.approvalId } }"
                      class="underline-offset-4 hover:underline"
                    >{{ $t('networking.sshGuard.sheet.outcomeFiled', { id: shortId(member.outcome.approvalId) }) }}</RouterLink>
                  </span>
                  <span v-else-if="member.outcome?.kind === 'blocked'" class="font-mono text-xs text-destructive">
                    {{ $t('networking.sshGuard.sheet.outcomeBlocked') }}
                  </span>
                  <button
                    v-else-if="member.outcome?.kind === 'failed'"
                    type="button"
                    class="reason-toggle min-w-0 text-left font-mono text-xs text-destructive"
                    :class="expandedReasons.has(`outcome:${member.nodeId}`) ? 'basis-full whitespace-pre-wrap break-words' : 'max-w-[14rem] truncate'"
                    :aria-expanded="expandedReasons.has(`outcome:${member.nodeId}`)"
                    :title="expandedReasons.has(`outcome:${member.nodeId}`) ? $t('networking.sshGuard.table.reasonCollapse') : $t('networking.sshGuard.table.reasonExpand')"
                    @click="toggleReason(`outcome:${member.nodeId}`)"
                  >{{ $t('networking.sshGuard.sheet.outcomeFailed') }}: {{ member.outcome.error }}</button>
                  <span v-else-if="fileProgress.total" class="font-mono text-xs text-muted-foreground">
                    {{ $t('networking.sshGuard.sheet.outcomePending') }}
                  </span>
                  <Button
                    v-if="!member.outcome && members.length > 1"
                    size="icon-sm"
                    variant="ghost"
                    :disabled="filing"
                    :aria-label="$t('networking.sshGuard.sheet.remove', { name: member.name })"
                    :title="$t('networking.sshGuard.sheet.remove', { name: member.name })"
                    @click="removeMember(member.nodeId)"
                  >
                    <X aria-hidden="true" />
                  </Button>
                </div>
                <!-- Findings from the pre-check, per node, sorted blocking first. -->
                <ul
                  v-if="member.outcome && member.outcome.kind !== 'failed' && member.outcome.findings.length"
                  class="mt-2 space-y-1"
                >
                  <li
                    v-for="finding in sortFindings(member.outcome.findings)"
                    :key="finding.code"
                    class="flex items-start gap-2 text-xs"
                  >
                    <Badge class="mt-px shrink-0" :variant="finding.severity === 'block' ? 'destructive' : 'warning'">
                      {{ finding.severity }}
                    </Badge>
                    <span class="min-w-0">
                      <code class="font-mono">{{ finding.code }}</code>
                      <span class="ml-1 text-muted-foreground">{{ finding.message }}</span>
                    </span>
                  </li>
                </ul>
              </li>
            </ul>
            <label v-if="anyBlocking" class="flex items-start gap-3 text-sm">
              <Checkbox class="mt-0.5" :model-value="form.acceptFindings" :disabled="!canAdmin || filing"
                @update:model-value="(v) => (form.acceptFindings = v === true)" />
              <span class="space-y-1">
                <span class="block font-medium">{{ $t('networking.sshGuard.sheet.acceptAll') }}</span>
                <span class="block text-muted-foreground">{{ $t('networking.sshGuard.findings.acceptHint') }}</span>
              </span>
            </label>
          </section>

          <!-- The shared policy. -->
          <section class="space-y-4">
            <h3 class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {{ $t('networking.sshGuard.sheet.policy') }}
            </h3>
            <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div class="grid gap-1.5">
                <Label for="sshguard-port">{{ $t('networking.sshGuard.fields.sshPort') }}</Label>
                <Input id="sshguard-port" v-model="sshPortInput" type="number" min="1" max="65535" :placeholder="$t('networking.sshGuard.fields.sshPortKeep')" :disabled="!canAdmin || filing" />
                <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.fields.sshPortHint') }}</p>
              </div>
              <!-- Always shown: even a durable arm falls back to this window
                   when the host check finds no key, and every other arm runs
                   its revert timer on it. -->
              <div class="grid gap-1.5">
                <Label for="sshguard-window">{{ $t('networking.sshGuard.fields.window') }}</Label>
                <Input id="sshguard-window" v-model.number="form.confirmWindowSec" type="number" min="120" max="3600" :disabled="!canAdmin || filing" />
                <p class="text-xs text-muted-foreground">
                  {{ commitment.kind === 'durable' ? $t('networking.sshGuard.fields.windowHintDurable') : $t('networking.sshGuard.fields.windowHint') }}
                </p>
              </div>
            </div>

            <!-- What this plan commits the operator to, in the server's
                 terms. Durable only when the server attested a key path on
                 every member and no firewall is installed; otherwise the
                 arm keeps its revert timer and the confirm deadline is
                 stated. -->
            <div
              class="rounded-md border px-3 py-2 text-sm"
              :class="commitment.kind === 'durable' ? 'border-success/40 bg-success/5' : 'border-warning/50 bg-warning/5'"
              data-testid="commitment"
              :data-commitment="commitment.kind"
              :data-firewall="commitment.firewall"
            >
              <p class="flex items-center gap-2 font-medium">
                <Lock v-if="commitment.kind === 'durable'" class="size-4 text-success-text" aria-hidden="true" />
                <Timer v-else class="size-4 text-warning-text" aria-hidden="true" />
                {{ commitment.kind === 'firewall'
                  ? $t('networking.sshGuard.sheet.firewallTitle')
                  : commitment.kind === 'durable'
                    ? $t('networking.sshGuard.sheet.durableTitle')
                    : $t('networking.sshGuard.sheet.hardeningTitle') }}
              </p>
              <p class="mt-1 text-xs text-muted-foreground">
                {{ commitment.kind === 'firewall'
                  ? $t('networking.sshGuard.sheet.firewallWindow', { window: formatDuration(commitment.windowSec) })
                  : commitment.kind === 'durable'
                    ? $t('networking.sshGuard.sheet.durable', { window: formatDuration(commitment.windowSec) })
                    : commitment.unattested.length >= members.length
                      ? $t('networking.sshGuard.sheet.hardeningAll', { count: members.length, window: formatDuration(commitment.windowSec) }, members.length)
                      : $t('networking.sshGuard.sheet.hardening', { count: commitment.unattested.length, total: members.length, window: formatDuration(commitment.windowSec) }, commitment.unattested.length) }}
                <template v-if="form.enableKnock">{{ ' ' }}{{ $t('networking.sshGuard.sheet.knockCloudFirewall') }}</template>
              </p>
              <p v-if="commitment.kind !== 'durable'" class="mt-1 font-mono text-xs tabular text-warning-text" data-testid="confirm-deadline">
                {{ $t('networking.sshGuard.sheet.confirmDeadline', { window: formatDuration(commitment.windowSec) }) }}
              </p>
            </div>

            <div class="grid gap-1.5">
              <Label for="sshguard-sources">{{ $t('networking.sshGuard.fields.mgmtSources') }}</Label>
              <Input id="sshguard-sources" v-model="form.mgmtSources" :disabled="!canAdmin || filing"
                :placeholder="$t('networking.sshGuard.fields.mgmtSourcesPlaceholder')" />
              <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.fields.mgmtSourcesHint') }}</p>
              <p v-if="sourceParse.invalid.length" class="text-xs text-destructive">
                {{ $t('networking.sshGuard.fields.mgmtSourcesInvalid', { values: sourceParse.invalid.join(', ') }) }}
              </p>
            </div>

            <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label class="flex items-start gap-3 text-sm">
                <Checkbox class="mt-0.5" :model-value="form.keepLegacyPort" :disabled="!canAdmin || filing"
                  @update:model-value="(v) => (form.keepLegacyPort = v === true)" />
                <span class="space-y-1">
                  <span class="block font-medium">{{ $t('networking.sshGuard.fields.keepLegacy') }}</span>
                  <span class="block text-xs text-muted-foreground">{{ $t('networking.sshGuard.fields.keepLegacyHint') }}</span>
                </span>
              </label>
              <label class="flex items-start gap-3 text-sm">
                <Checkbox class="mt-0.5" :model-value="form.enableKnock" :disabled="!canAdmin || filing"
                  @update:model-value="(v) => (form.enableKnock = v === true)" />
                <span class="space-y-1">
                  <span class="block font-medium">{{ $t('networking.sshGuard.fields.knock') }}</span>
                  <span class="block text-xs text-muted-foreground">{{ $t('networking.sshGuard.fields.knockHint') }}</span>
                </span>
              </label>
              <label class="flex items-start gap-3 text-sm">
                <Checkbox class="mt-0.5" :model-value="form.outOfBandFallback" :disabled="!canAdmin || filing"
                  @update:model-value="(v) => (form.outOfBandFallback = v === true)" />
                <span class="space-y-1">
                  <span class="block font-medium">{{ $t('networking.sshGuard.fields.fallback') }}</span>
                  <span class="block text-xs text-muted-foreground">{{ $t('networking.sshGuard.fields.fallbackHint') }}</span>
                </span>
              </label>
            </div>
          </section>

          <!-- Advanced: the eight overrides the server accepts. Placeholders
               are the verified defaults; blank sends nothing. -->
          <details class="group rounded-md border border-border" data-testid="advanced">
            <summary class="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm font-medium select-none">
              <ChevronRight class="advanced-chevron size-4 group-open:rotate-90" aria-hidden="true" />
              {{ $t('networking.sshGuard.sheet.advanced') }}
            </summary>
            <div v-if="form.advanced" class="space-y-4 border-t border-border px-3 py-3">
              <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.sheet.advancedHint') }}</p>
              <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div class="grid gap-1.5">
                  <Label :for="advancedId('gate')">{{ $t('networking.sshGuard.advancedFields.gatePorts') }}</Label>
                  <Input :id="advancedId('gate')" v-model="form.advanced.gatePorts" class="font-mono" :disabled="!canAdmin || filing"
                    :placeholder="$t('networking.sshGuard.advancedFields.gatePortsPlaceholder')" />
                  <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.advancedFields.gatePortsHint') }}</p>
                </div>
                <div class="grid gap-1.5">
                  <Label :for="advancedId('knock')">{{ $t('networking.sshGuard.advancedFields.knockPorts') }}</Label>
                  <Input :id="advancedId('knock')" v-model="form.advanced.knockPorts" class="font-mono" :disabled="!canAdmin || filing"
                    :placeholder="$t('networking.sshGuard.advancedFields.knockPortsPlaceholder')" />
                  <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.advancedFields.knockPortsHint') }}</p>
                </div>
                <div class="grid gap-1.5">
                  <Label :for="advancedId('open')">{{ $t('networking.sshGuard.advancedFields.knockOpenFor') }}</Label>
                  <select
                    :id="advancedId('open')"
                    v-model="form.advanced.knockOpenFor"
                    class="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
                    :disabled="!canAdmin || filing"
                  >
                    <option value="">{{ $t('networking.sshGuard.advancedFields.serverDefault') }} ({{ ADVANCED_DEFAULTS.knockOpenFor }})</option>
                    <option v-for="v in KNOCK_OPEN_FOR_VALUES" :key="v" :value="v">{{ v }}</option>
                  </select>
                  <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.advancedFields.knockOpenForHint') }}</p>
                </div>
                <div class="grid gap-1.5">
                  <Label :for="advancedId('seq')">{{ $t('networking.sshGuard.advancedFields.knockSeqTimeout') }}</Label>
                  <Input :id="advancedId('seq')" v-model="form.advanced.knockSeqTimeoutSec" type="number" min="3" max="120" :disabled="!canAdmin || filing"
                    :placeholder="String(ADVANCED_DEFAULTS.knockSeqTimeoutSec)" />
                  <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.advancedFields.knockSeqTimeoutHint') }}</p>
                </div>
                <div class="grid gap-1.5">
                  <Label :for="advancedId('grace')">{{ $t('networking.sshGuard.advancedFields.loginGrace') }}</Label>
                  <Input :id="advancedId('grace')" v-model="form.advanced.loginGraceTimeSec" type="number" min="5" max="600" :disabled="!canAdmin || filing"
                    :placeholder="String(ADVANCED_DEFAULTS.loginGraceTimeSec)" />
                  <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.advancedFields.loginGraceHint') }}</p>
                </div>
                <div class="grid gap-1.5">
                  <Label :for="advancedId('tries')">{{ $t('networking.sshGuard.advancedFields.maxAuthTries') }}</Label>
                  <Input :id="advancedId('tries')" v-model="form.advanced.maxAuthTries" type="number" min="1" max="10" :disabled="!canAdmin || filing"
                    :placeholder="String(ADVANCED_DEFAULTS.maxAuthTries)" />
                  <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.advancedFields.maxAuthTriesHint') }}</p>
                </div>
                <div class="grid gap-1.5">
                  <Label :for="advancedId('startups')">{{ $t('networking.sshGuard.advancedFields.maxStartups') }}</Label>
                  <Input :id="advancedId('startups')" v-model="form.advanced.maxStartups" class="font-mono" :disabled="!canAdmin || filing"
                    :placeholder="ADVANCED_DEFAULTS.maxStartups" />
                  <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.advancedFields.maxStartupsHint') }}</p>
                </div>
                <div class="grid gap-1.5">
                  <Label :for="advancedId('root')">{{ $t('networking.sshGuard.advancedFields.permitRootLogin') }}</Label>
                  <select
                    :id="advancedId('root')"
                    v-model="form.advanced.permitRootLogin"
                    class="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
                    :disabled="!canAdmin || filing"
                  >
                    <option value="">{{ $t('networking.sshGuard.advancedFields.serverDefault') }} ({{ ADVANCED_DEFAULTS.permitRootLogin }})</option>
                    <option v-for="v in PERMIT_ROOT_LOGIN_VALUES" :key="v" :value="v">{{ v }}</option>
                  </select>
                  <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.advancedFields.permitRootLoginHint') }}</p>
                </div>
              </div>
            </div>
          </details>

          <ul v-if="policyErrors.length" class="space-y-1 text-xs text-destructive">
            <li v-for="code in policyErrors" :key="code">{{ $t(`networking.sshGuard.errors.${code}`) }}</li>
          </ul>

          <!-- What pressing the button calls, so an agent reading the screen
               can do the same thing. -->
          <p class="font-mono text-[11px] text-muted-foreground">{{ $t('networking.sshGuard.sheet.method') }}</p>
        </div>

        <DialogFooter class="gap-2 sm:items-center">
          <span v-if="filing" class="me-auto font-mono text-xs tabular text-muted-foreground">
            {{ $t('networking.sshGuard.sheet.filing', { done: fileProgress.done, total: fileProgress.total }) }}
          </span>
          <span v-else-if="fileProgress.total" class="me-auto font-mono text-xs tabular" :class="batch.blocked || batch.failed ? 'text-destructive' : 'text-success-text'">
            {{ $t('networking.sshGuard.sheet.summary', { ...batch }) }}
          </span>
          <Button type="button" variant="outline" :disabled="filing" @click="sheetOpen = false">
            {{ fileProgress.total ? $t('common.actions.close') : $t('common.actions.cancel') }}
          </Button>
          <Button
            v-if="batch.blocked && anyBlocking"
            type="button"
            variant="destructive"
            :disabled="!canAdmin || filing || !form.acceptFindings || !!refusal || policyErrors.length > 0"
            @click="fileBatch(true)"
          >
            {{ $t('networking.sshGuard.sheet.retryBlocked', { count: batch.blocked }) }}
          </Button>
          <Button
            v-if="batch.pending"
            type="button"
            :disabled="!canAdmin || filing || !!refusal || policyErrors.length > 0"
            @click="fileBatch(false)"
          >
            {{ $t('networking.sshGuard.sheet.file', { count: batch.pending }, batch.pending) }}
          </Button>
        </DialogFooter>
      </DialogScrollContent>
    </Dialog>

    <!-- Bulk exclude. One reason for the whole selection, because that is how
         these decisions are actually made: "the NAT boxes, because no exposed
         port". -->
    <Dialog v-model:open="bulkExcludeOpen">
      <DialogScrollContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {{ $t('networking.sshGuard.scope.bulkExcludeTitle', { count: selectedVisible.length }) }}
          </DialogTitle>
          <DialogDescription>{{ $t('networking.sshGuard.scope.bulkExcludeDescription') }}</DialogDescription>
        </DialogHeader>
        <div class="grid gap-1.5">
          <Label for="bulk-exclude-reason">{{ $t('networking.sshGuard.scope.reason') }}</Label>
          <Input
            id="bulk-exclude-reason"
            v-model="bulkExcludeReason"
            :placeholder="$t('networking.sshGuard.scope.reasonPlaceholder')"
            @keydown.enter.prevent="confirmBulkExclude"
          />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" @click="bulkExcludeOpen = false">
            {{ $t('common.actions.cancel') }}
          </Button>
          <Button
            type="button"
            variant="destructive"
            :disabled="!bulkExcludeReason.trim() || bulkRunning"
            @click="confirmBulkExclude"
          >
            {{ $t('networking.sshGuard.scope.bulkExclude') }}
          </Button>
        </DialogFooter>
      </DialogScrollContent>
    </Dialog>
  </div>

    <!-- The knock sequence.

         The whole point of this dialog is that it always says something. Even
         with no sequence to show it states which of the four cases this node
         is in, because the version of this page that said nothing is what sent
         an operator to read the sequence out of an operations note. -->
    <Dialog v-model:open="knockOpen">
      <DialogScrollContent class="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{{ $t('networking.sshGuard.knock.title') }}</DialogTitle>
          <DialogDescription>{{ $t('networking.sshGuard.knock.description') }}</DialogDescription>
        </DialogHeader>

        <div class="space-y-4">
          <p class="font-mono text-xs tabular text-muted-foreground">{{ knockNodeName }}</p>

          <p v-if="!canAdmin" class="rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
            {{ $t('networking.sshGuard.knock.noScope') }}
          </p>

          <template v-else>
            <p v-if="knockLoading" class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.table.reading') }}</p>
            <p v-else-if="knockError" class="text-xs text-destructive">{{ knockError }}</p>

            <template v-else-if="knockState">
              <!-- The server's own sentence, verbatim and once, so the page and
                   the API cannot describe the same node differently. It carries
                   the revert caveat itself, so this styles it as a warning
                   rather than repeating it underneath. -->
              <p
                :class="knockUnconfirmed
                  ? 'rounded-md border border-warning/40 bg-warning/5 p-3 text-sm text-warning-text'
                  : 'text-sm text-foreground'"
              >
                {{ knockState.note }}
              </p>

              <p v-if="knockState.plan_unreadable" class="text-xs text-warning-text">
                {{ $t('networking.sshGuard.knock.unreadable') }}
              </p>

              <!-- Mid-rotation. Said before the reveal, so an operator who
                   already holds the old sequence knows it still works. -->
              <p v-if="knockState.previous_honoured" class="text-xs text-foreground">
                {{ $t('networking.sshGuard.knock.previousHonouredNote') }}
              </p>

              <!-- Shape without secret: enough to plan the attempt (how many
                   datagrams, how fast, how long the door stays open) and not
                   enough to narrow a guess at the ports. -->
              <p v-if="knockState.port_count" class="font-mono text-xs tabular text-muted-foreground">
                {{ $t('networking.sshGuard.knock.shape', {
                  count: knockState.port_count,
                  seconds: knockState.seq_timeout_sec ?? 0,
                  openFor: knockState.open_for ?? '',
                }) }}
                <span v-if="knockState.ssh_port"> · {{ $t('networking.sshGuard.knock.sshPort', { port: knockState.ssh_port }) }}</span>
              </p>

              <div v-if="knockState.revealable" class="space-y-3">
                <Button variant="outline" size="sm" :disabled="knockRevealing" @click="revealKnock">
                  <RefreshCw v-if="knockRevealing" class="size-4 animate-spin" aria-hidden="true" />
                  <KeyRound v-else class="size-4" aria-hidden="true" />
                  {{ knockRevealed ? $t('networking.sshGuard.knock.hide') : $t('networking.sshGuard.knock.reveal') }}
                </Button>

                <div v-if="knockRevealed" class="space-y-3 rounded-md border border-warning/40 bg-warning/5 p-3">
                  <p class="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <Lock class="size-3.5" aria-hidden="true" />
                    {{ $t('networking.sshGuard.knock.revealed') }}
                  </p>

                  <div>
                    <p class="mb-1 text-xs text-muted-foreground">{{ $t('networking.sshGuard.knock.sequenceLabel') }}</p>
                    <!-- Selectable text, not only a copy button: a browser can
                         refuse the clipboard, and an operator who is locked out
                         must still be able to read the value off the screen. -->
                    <code class="block break-words font-mono text-sm tabular text-foreground">{{ knockRevealed.ports.join(' ') }}</code>
                  </div>

                  <div v-if="knockRevealed.previous_ports?.length">
                    <p class="mb-1 text-xs text-muted-foreground">{{ $t('networking.sshGuard.knock.previousSequenceLabel') }}</p>
                    <code class="block break-words font-mono text-sm tabular text-foreground">{{ knockRevealed.previous_ports.join(' ') }}</code>
                  </div>

                  <!-- One server renderer feeds these blocks and the arm plan, so
                       the page and the plan cannot spell the knock two ways. The
                       knock client leads because it is the one to keep using; the
                       bash form covers a machine that does not have it. -->
                  <div class="space-y-2">
                    <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.knock.commandLabel') }}</p>
                    <div
                      v-for="entry in knockRevealed.commands"
                      :key="entry.id"
                      class="space-y-1.5 rounded border border-border bg-background/70 p-2.5"
                      :data-testid="`knock-command-${entry.id}`"
                    >
                      <div class="flex items-center justify-between gap-2">
                        <p class="text-xs font-medium text-foreground">
                          {{ entry.id === 'knock' ? $t('networking.sshGuard.knock.commandKnock') : $t('networking.sshGuard.knock.commandBash') }}
                        </p>
                        <CopyButton
                          :value="entry.command"
                          :label="$t('networking.sshGuard.knock.copyCommand')"
                          :aria-label="entry.id === 'knock' ? $t('networking.sshGuard.knock.copyKnockCommand') : $t('networking.sshGuard.knock.copyBashCommand')"
                        />
                      </div>
                      <!-- break-words, not break-all: lines wrap at the spaces between
                           ports, so a port is never split across a line end where its
                           tail would read as a port of its own. -->
                      <pre class="font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-foreground"><ShellText :text="entry.command" /></pre>
                      <p class="text-xs text-muted-foreground">
                        {{ entry.id === 'knock' ? $t('networking.sshGuard.knock.commandKnockHint') : $t('networking.sshGuard.knock.commandBashHint') }}
                      </p>
                      <ul v-if="entry.install?.length" class="space-y-2">
                        <li
                          v-for="step in entry.install"
                          :key="step.platform"
                          class="grid gap-0.5 text-xs"
                          :data-testid="`knock-install-${step.platform}`"
                        >
                          <div class="flex items-center justify-between gap-2">
                            <span class="text-muted-foreground">{{ step.platform }}</span>
                            <CopyButton
                              :value="step.command"
                              :aria-label="$t('networking.sshGuard.knock.copyInstallCommand', { platform: step.platform })"
                            />
                          </div>
                          <!-- A URL and a sha256 have no spaces to wrap at, and nothing in
                               them is a port, so these lines may break anywhere. -->
                          <code class="block font-mono break-all text-foreground">{{ step.command }}</code>
                        </li>
                      </ul>
                    </div>
                  </div>

                  <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.knock.sameSource') }}</p>
                  <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.knock.tunNote') }}</p>
                  <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.knock.payloadNote') }}</p>
                  <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.knock.historyNote') }}</p>
                </div>
              </div>

              <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.knock.agentNote') }}</p>
            </template>
          </template>
        </div>

        <DialogFooter>
          <Button variant="outline" @click="knockOpen = false">{{ $t('common.actions.close') }}</Button>
        </DialogFooter>
      </DialogScrollContent>
    </Dialog>

    <!-- Rotation. The dialog names the consequence (a second sequence beside
         the first, honoured for the window), files the plan through the
         step-up reveal, and then says what the operator has to do next, in
         order, because the rotation is not done when the plan is filed. -->
    <Dialog v-model:open="rotateOpen">
      <DialogScrollContent class="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{{ $t('networking.sshGuard.rotate.titleFor', { name: rotateNodeName }) }}</DialogTitle>
          <DialogDescription>{{ $t('networking.sshGuard.rotate.description') }}</DialogDescription>
        </DialogHeader>

        <div class="space-y-4">
          <p class="font-mono text-xs tabular text-muted-foreground">{{ rotateNodeId }}</p>

          <p v-if="!canAdmin" class="rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
            {{ $t('networking.sshGuard.knock.noScope') }}
          </p>

          <template v-else>
            <p v-if="rotateLoading" class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.table.reading') }}</p>

            <!-- Filed. The plan is on the approvals queue; three things remain. -->
            <div v-else-if="rotateFiled" class="space-y-3 rounded-md border border-success/40 bg-success/5 p-3" data-testid="rotate-filed">
              <p class="text-sm font-medium">{{ $t('networking.sshGuard.rotate.filedTitle', { id: shortId(rotateFiled.approvalId) }) }}</p>
              <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.rotate.filedIntro') }}</p>
              <ol class="list-decimal space-y-1.5 pl-5 text-sm">
                <li>{{ $t('networking.sshGuard.rotate.step1', { id: shortId(rotateFiled.approvalId) }) }}</li>
                <li>{{ rotateFiled.sshPort > 0 ? $t('networking.sshGuard.rotate.step2', { port: rotateFiled.sshPort }) : $t('networking.sshGuard.rotate.step2Keep') }}</li>
                <li>{{ $t('networking.sshGuard.rotate.step3') }}</li>
              </ol>
              <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.rotate.filedWindow', { window: rotateWindow }) }}</p>
              <ul v-if="rotateFiled.findings.length" class="space-y-1">
                <li
                  v-for="finding in sortFindings(rotateFiled.findings)"
                  :key="finding.code"
                  class="flex items-start gap-2 text-xs"
                >
                  <Badge class="mt-px shrink-0" :variant="finding.severity === 'block' ? 'destructive' : 'warning'">
                    {{ finding.severity }}
                  </Badge>
                  <span class="min-w-0">
                    <code class="font-mono">{{ finding.code }}</code>
                    <span class="ml-1 text-muted-foreground">{{ finding.message }}</span>
                  </span>
                </li>
              </ul>
              <RouterLink
                :to="{ path: '/approvals', query: { selected: rotateFiled.approvalId } }"
                class="inline-block font-mono text-xs text-primary underline-offset-4 hover:underline"
              >
                {{ $t('networking.sshGuard.rotate.openApproval') }} {{ shortId(rotateFiled.approvalId) }}
              </RouterLink>
            </div>

            <!-- Nothing to rotate from: the reason, and no form. -->
            <p
              v-else-if="!rotateOpenable(rotateEligible)"
              class="rounded-md border border-warning/40 bg-warning/5 p-3 text-sm text-warning-text"
              data-testid="rotate-reason"
            >
              {{ rotateReason(rotateEligible) }}
            </p>

            <template v-else>
              <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
                <dt class="text-muted-foreground">{{ $t('networking.sshGuard.knock.column') }}</dt>
                <dd>{{ knockCell(rotateTarget!).text }}</dd>
                <dt class="text-muted-foreground">{{ $t('networking.sshGuard.rotate.portLabel') }}</dt>
                <dd class="font-mono tabular">{{ rotateSshPort ? $t('networking.sshGuard.rotate.sshPort', { port: rotateSshPort }) : $t('networking.sshGuard.rotate.keepPort') }}</dd>
                <dt class="text-muted-foreground">{{ $t('networking.sshGuard.rotate.fallbackLabel') }}</dt>
                <dd>
                  {{ rotateFallback.kind === 'sources'
                    ? $t('networking.sshGuard.rotate.fallbackSources', { sources: rotateFallback.sources.join(', ') })
                    : $t('networking.sshGuard.rotate.fallbackTerminal') }}
                </dd>
              </dl>

              <p class="text-sm">{{ $t('networking.sshGuard.rotate.window', { window: rotateWindow }) }}</p>

              <p v-if="rotateUnknown" class="rounded-md border border-warning/40 bg-warning/5 p-3 text-sm text-warning-text">
                {{ $t('networking.sshGuard.rotate.unknownOpen') }}
              </p>
              <p v-else class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.rotate.stepUp') }}</p>

              <!-- Advanced: only for a node whose sequence Lattice never installed. -->
              <div v-if="rotateUnknown">
                <button
                  type="button"
                  class="reason-toggle inline-flex items-center gap-1 text-xs font-medium underline-offset-4 hover:underline"
                  :aria-expanded="rotateAdvancedOpen"
                  aria-controls="sshguard-rotate-advanced"
                  @click="rotateAdvancedOpen = !rotateAdvancedOpen"
                >
                  <ChevronDown :class="cn('size-3.5 transition-transform', rotateAdvancedOpen ? '' : '-rotate-90')" aria-hidden="true" />
                  {{ $t('networking.sshGuard.rotate.advanced') }}
                </button>
                <div v-if="rotateAdvancedOpen" id="sshguard-rotate-advanced" class="mt-2 space-y-2">
                  <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.rotate.advancedHint') }}</p>
                  <Label for="sshguard-rotate-previous">{{ $t('networking.sshGuard.rotate.previousPorts') }}</Label>
                  <Input
                    id="sshguard-rotate-previous"
                    v-model="rotatePrevious"
                    class="font-mono"
                    inputmode="numeric"
                    autocomplete="off"
                    spellcheck="false"
                    :placeholder="$t('networking.sshGuard.rotate.previousPortsPlaceholder')"
                    :disabled="rotateFiling"
                  />
                  <p v-if="!rotateEligible.ok && rotateEligible.code === 'previous_ports_invalid'" class="text-xs text-destructive">
                    {{ rotateReason(rotateEligible) }}
                  </p>
                </div>
              </div>

              <!-- Refused. The server's sentence and its findings, verbatim. -->
              <div v-if="rotateRefusal" class="space-y-2 rounded-md border border-destructive/40 bg-destructive/5 p-3" data-testid="rotate-refused">
                <p class="text-sm font-medium text-destructive">{{ $t('networking.sshGuard.rotate.refusedTitle') }}</p>
                <p class="text-xs text-foreground">{{ rotateRefusal.message }}</p>
                <ul v-if="rotateRefusal.findings.length" class="space-y-1">
                  <li
                    v-for="finding in rotateRefusal.findings"
                    :key="finding.code"
                    class="flex items-start gap-2 text-xs"
                  >
                    <Badge class="mt-px shrink-0" :variant="finding.severity === 'block' ? 'destructive' : 'warning'">
                      {{ finding.severity }}
                    </Badge>
                    <span class="min-w-0">
                      <code class="font-mono">{{ finding.code }}</code>
                      <span class="ml-1 text-muted-foreground">{{ finding.message }}</span>
                    </span>
                  </li>
                </ul>
                <p class="text-xs text-muted-foreground">{{ $t('networking.sshGuard.rotate.refusedHint') }}</p>
              </div>
            </template>
          </template>
        </div>

        <DialogFooter>
          <Button variant="outline" @click="rotateOpen = false">{{ $t('common.actions.close') }}</Button>
          <span v-if="canAdmin && !rotateFiled && rotateOpenable(rotateEligible)" :title="rotateReason(rotateEligible)">
            <Button :disabled="!rotateEligible.ok || rotateFiling || rotateLoading" data-testid="rotate-file" @click="fileRotation">
              <RefreshCw v-if="rotateFiling" class="size-4 animate-spin" aria-hidden="true" />
              {{ rotateFiling ? $t('networking.sshGuard.rotate.filing') : $t('networking.sshGuard.rotate.file') }}
            </Button>
          </span>
        </DialogFooter>
      </DialogScrollContent>
    </Dialog>

    <!-- Second factor for the reveal. Same ceremony as the task-script reveal,
         because it discloses the same class of thing. -->
    <Dialog v-model:open="knockStepUpOpen">
      <DialogScrollContent class="sm:max-w-md" @escape-key-down.prevent="knockStepUp.cancel">
        <DialogHeader>
          <DialogTitle>{{ $t('networking.sshGuard.knock.stepUp.title') }}</DialogTitle>
          <DialogDescription>{{ $t('networking.sshGuard.knock.stepUp.description') }}</DialogDescription>
        </DialogHeader>
        <form class="space-y-4" @submit.prevent="knockStepUp.submitTotp">
          <div class="grid gap-2">
            <Label for="knock-step-up-code">{{ $t('networking.sshGuard.knock.stepUp.code') }}</Label>
            <Input
              id="knock-step-up-code"
              v-model="knockStepUpCode"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="8"
              placeholder="123456"
            />
            <p v-if="knockStepUpError" class="text-xs text-destructive">{{ knockStepUpError }}</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" @click="knockStepUp.cancel">
              {{ $t('common.actions.cancel') }}
            </Button>
            <Button
              type="button"
              variant="outline"
              :disabled="!!knockStepUpPending || !knockStepUp.supportsPasskey"
              @click="knockStepUp.submitPasskey"
            >
              <RefreshCw v-if="knockStepUpPending === 'passkey'" class="size-4 animate-spin" aria-hidden="true" />
              <KeyRound v-else class="size-4" aria-hidden="true" />
              {{ $t('networking.sshGuard.knock.stepUp.passkey') }}
            </Button>
            <Button type="submit" :disabled="!!knockStepUpPending || !knockStepUpCode.trim()">
              <RefreshCw v-if="knockStepUpPending === 'totp'" class="size-4 animate-spin" aria-hidden="true" />
              <Lock v-else class="size-4" aria-hidden="true" />
              {{ $t('networking.sshGuard.knock.stepUp.submit') }}
            </Button>
          </DialogFooter>
        </form>
      </DialogScrollContent>
    </Dialog>

</template>

<style scoped>
/*
 * Motion and reveal, per the 1.x direction. Durations and easing are the
 * chassis tokens in app.css, which also zeroes them under
 * prefers-reduced-motion, so nothing here carries its own reduced-motion rule.
 */
.board-chip,
.board-row,
.row-action {
  transition-property: color, background-color, border-color, opacity;
  transition-duration: var(--duration-fast);
  transition-timing-function: var(--ease-out);
}

.advanced-chevron {
  transition: transform var(--duration-base) var(--ease-out);
}

/* The one-line failure reason is a button; it earns a focus ring, not a border. */
.reason-toggle {
  border-radius: var(--radius-sm);
  outline: none;
}
.reason-toggle:focus-visible {
  box-shadow: 0 0 0 2px var(--background), 0 0 0 4px var(--ring);
}

/*
 * Row actions show on hover and on keyboard focus within the row, and are
 * always shown on a coarse pointer, where there is no hover to reveal them.
 * They stay in the tab order at every width.
 */
.row-action {
  opacity: 0;
}
.group\/row:hover .row-action,
.group\/row:focus-within .row-action {
  opacity: 1;
}
@media (pointer: coarse) {
  .row-action {
    opacity: 1;
  }
}
</style>
