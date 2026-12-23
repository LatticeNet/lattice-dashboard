/**
 * The SSH Guard board: what the coverage table and the batch sheet reason
 * about, beyond the per-node state machine in sshGuardModel.
 *
 * Three things live here. The coverage buckets, which turn the stage machine
 * plus the scope decision into the seven chips an operator filters by. The
 * evidence fold, which reads the node's own guard-reality report so the table
 * can say what sshd listens on and when that was seen, instead of what a plan
 * intended. And the batch rules: which nodes may share one plan sheet, and
 * how the per-node outcomes of that sheet add up.
 *
 * Pure functions only, like the sibling model: no i18n, no colours, no HTTP.
 */
import { withholds, type LevelFields } from "@/lib/nodeLevel";
import type {
  ApprovalView,
  GuardNodeReality,
  GuardRealitySummary,
  GuardSSHPosture,
  Node,
  SSHGuardKnockStateResponse,
  SSHGuardNodeStatus,
  SSHGuardRetirement,
} from "@/lib/api";

// Through the alias, not "./": the node test runner resolves only `@/`, and this
// module now pulls values from its sibling, not only types.
import {
  DEFAULT_CONFIRM_WINDOW_SEC,
  KNOCK_INSTALLED,
  STAGE_ORDER,
  armFailureText,
  armRejection,
  armSuperseded,
  isSSHGuardApproval,
  parseMgmtSources,
  revertDeadline,
  revertWindowPassed,
  type Finding,
  type GuardForm,
  type GuardStage,
  type KnockKnowledge,
  type NodeGuardState,
} from "@/views/networking/sshGuardModel";

// ── coverage ────────────────────────────────────────────────────────────────

export type ScopeState = "enrolled" | "excluded" | "undecided";

/**
 * The stage the board shows, which is the approval stage plus two things the
 * approvals cannot say. An applied arm whose confirmation window has closed:
 * the server still records "applied, no confirm", but the box reverted on its
 * own when its timer fired, so the row reads "reverted" rather than counting
 * down past zero. And a gate an operator gave up on purpose, which reads
 * "retired". Recomputed from the clock on every render.
 */
export type BoardStage = GuardStage | "reverted" | "retired";

/** A revert timer is running on the node now. */
export function timerRunning(state: NodeGuardState, now: number): boolean {
  return state.revertArmed && !revertWindowPassed(state, now);
}

/** The fleet with the retirements the status rows carry. */
export function withRetirements(states: readonly NodeGuardState[], status: ReadonlyMap<string, Pick<SSHGuardNodeStatus, "retired">>): NodeGuardState[] {
  return states.map((state) => {
    const retired = status.get(state.nodeId)?.retired;
    return retired ? { ...state, retired } : state;
  });
}

/**
 * Whether the row reads "retired", by the server's rule
 * (sshGuardNodeStatusFor): an arm filed after the retirement is the news,
 * unless it failed. The approvals are read more often than the status rows, so
 * a new arm shows before the server's row says that the retirement is over. A
 * running timer always shows: it is about to change the node.
 */
export function gateRetired(state: NodeGuardState, now: number): boolean {
  if (!state.retired || timerRunning(state, now)) return false;
  const laterArm = Date.parse(state.arm?.created_at ?? "") > Date.parse(state.retired.at);
  return !laterArm || state.stage === "armFailed";
}

/**
 * Whether there is a confirmed gate to retire: the arm that installed a
 * firewall was confirmed, also when its record or its confirm's was closed as
 * superseded later. Hardening alone installs no gate. A server without status
 * rows says nothing, and then nothing is offered.
 */
export function canRetireGate(status: Pick<SSHGuardNodeStatus, "stage" | "retired" | "knock" | "last_arm"> | undefined): boolean {
  if (!status || status.retired || status.stage === "retired") return false;
  const { knowledge, confirmed } = status.knock;
  if (knowledge === "installed_superseded" || (knowledge === "installed" && confirmed === true)) return true;
  return status.stage === "confirmed" && status.last_arm?.gates_firewall === true;
}

/**
 * What the row menu offers for the gate. The retirement the server reports
 * decides and not the stage: a later arm that only hardened sshd, or one still
 * on its way, is the row's stage while the gate stays given up, and the server
 * refuses to retire it twice.
 */
export function gateAction(status: Parameters<typeof canRetireGate>[0]): "watch" | "retire" | undefined {
  if (status?.retired) return "watch";
  return canRetireGate(status) ? "retire" : undefined;
}

/** The server counts the note in bytes. */
export const RETIRE_NOTE_MAX_BYTES = 500;

export function retireNoteError(note: string): "required" | "long" | undefined {
  const trimmed = note.trim();
  if (!trimmed) return "required";
  return new TextEncoder().encode(trimmed).length > RETIRE_NOTE_MAX_BYTES ? "long" : undefined;
}

export function boardStage(state: NodeGuardState, now: number): BoardStage {
  if (gateRetired(state, now)) return "retired";
  return revertWindowPassed(state, now) ? "reverted" : state.stage;
}

/**
 * The seven chips. The words are the row words: a chip and the badge under it
 * name one state with one word, so "Reverting 2" above the table means two
 * rows read "reverting" (or a confirm stage of it, listed in the chip's
 * title), and "Not armed 16" means sixteen rows read "not armed".
 */
export type CoverageFilter = "all" | "confirmed" | "reverting" | "armPending" | "open" | "failed" | "excluded";
export const COVERAGE_FILTERS: readonly CoverageFilter[] = ["all", "confirmed", "reverting", "armPending", "open", "failed", "excluded"];

export function isCoverageFilter(value: unknown): value is CoverageFilter {
  return typeof value === "string" && (COVERAGE_FILTERS as readonly string[]).includes(value);
}

/**
 * Which chip a node counts under. Every node lands in exactly one, so the
 * chips add up to the fleet.
 *
 * Exclusion wins only while nothing is live on the box. A node someone
 * excluded after it was confirmed is still hardened, and hiding it under
 * "excluded" would take a real firewall change off the board; a node excluded
 * while idle, after a failed arm or after a revert has nothing running and is
 * simply out.
 *
 * A reverted node counts as a failed arm: the arm was applied and did not
 * survive, which is what "failed" means on this board, and the operator's
 * next move (read why, arm again) is the same. A retired gate counts as not
 * armed: SSH Guard holds nothing on that node and an arm can be written for it.
 */
export function coverageBucket(stage: BoardStage, scope: ScopeState): Exclude<CoverageFilter, "all"> {
  if (stage === "confirmed") return "confirmed";
  const nothingLive = stage === "idle" || stage === "retired" || stage === "armFailed" || stage === "reverted";
  if (scope === "excluded" && nothingLive) return "excluded";
  if (stage === "armFailed" || stage === "reverted") return "failed";
  if (stage === "idle" || stage === "retired") return "open";
  if (stage === "armPending" || stage === "armApproved") return "armPending";
  return "reverting";
}

export function coverageCounts(
  states: readonly NodeGuardState[],
  scopeOf: (nodeId: string) => ScopeState,
  now: number,
): Record<CoverageFilter, number> {
  const counts: Record<CoverageFilter, number> = { all: states.length, confirmed: 0, reverting: 0, armPending: 0, open: 0, failed: 0, excluded: 0 };
  for (const state of states) counts[coverageBucket(boardStage(state, now), scopeOf(state.nodeId))] += 1;
  return counts;
}

export function filterByCoverage(
  states: readonly NodeGuardState[],
  filter: CoverageFilter,
  scopeOf: (nodeId: string) => ScopeState,
  now: number,
): NodeGuardState[] {
  if (filter === "all") return [...states];
  return states.filter((s) => coverageBucket(boardStage(s, now), scopeOf(s.nodeId)) === filter);
}

/** Nodes whose revert timer is still running: the urgent card's list. */
export function revertingNodes(states: readonly NodeGuardState[], now: number): NodeGuardState[] {
  return states.filter((s) => timerRunning(s, now));
}

/**
 * The table order. The board's one real question is which nodes are not
 * secure, so posture ranks first: password open, then partial, then not
 * reported, then the calm green rows. Within a posture the rollout order
 * applies with the board stage: a reverted node no longer leads as if it
 * were urgent; it sits with the failed arms, which is what it is. Ties break
 * by id, like the model's own order. Without a posture lookup (the fleet
 * before the status rows land) the order is the stage order alone.
 */
export function orderForBoard(
  states: readonly NodeGuardState[],
  now: number,
  postureOf?: (nodeId: string) => SshPosture,
): NodeGuardState[] {
  const stageRank = (s: NodeGuardState) => {
    const stage = boardStage(s, now);
    if (stage === "reverted") return STAGE_ORDER.armFailed;
    return stage === "retired" ? STAGE_ORDER.idle : STAGE_ORDER[stage];
  };
  const postureRank = (s: NodeGuardState) => (postureOf ? POSTURE_ORDER[postureOf(s.nodeId)] : 0);
  return [...states].sort(
    (a, b) => postureRank(a) - postureRank(b) || stageRank(a) - stageRank(b) || a.nodeId.localeCompare(b.nodeId),
  );
}

/** The numbers the proof line states. */
export interface ProofCounts {
  total: number;
  confirmed: number;
  /** Rejected, dismissed, failed, or applied and then reverted unconfirmed. */
  failedArms: number;
  /** Revert timers still running. A closed window is a failed arm, not a timer. */
  reverting: number;
}

export function proofCounts(states: readonly NodeGuardState[], now: number): ProofCounts {
  let confirmed = 0;
  let failedArms = 0;
  let reverting = 0;
  for (const s of states) {
    const stage = boardStage(s, now);
    if (stage === "confirmed") confirmed += 1;
    if (stage === "armFailed" || stage === "reverted") failedArms += 1;
    if (timerRunning(s, now)) reverting += 1;
  }
  return { total: states.length, confirmed, failedArms, reverting };
}

// ── evidence from the guard-reality report ──────────────────────────────────

/**
 * The ports a shell daemon is bound to, read the way the server's lint reads
 * them: tcp only, sshd or dropbear by process name, loopback skipped because a
 * loopback binding guards nothing reachable. Mirroring the server matters:
 * this is the same list the plan's gate is derived from, so what the table
 * calls "SSHD NOW" is what an arm would act on.
 */
export function sshdPorts(reality: GuardNodeReality | undefined): number[] {
  const seen = new Set<number>();
  for (const l of reality?.listeners ?? []) {
    if (l.protocol !== "tcp" || !(l.port > 0)) continue;
    const name = (l.process ?? "").trim().toLowerCase();
    if (!name.startsWith("sshd") && !name.startsWith("dropbear")) continue;
    const address = l.address ?? "";
    if (address.startsWith("127.") || address === "::1") continue;
    seen.add(l.port);
  }
  return [...seen].sort((a, b) => a - b);
}

export type SshdNowKind =
  /** No snapshot, or a snapshot without listeners: nothing to say. */
  | "unknown"
  /** Snapshot present, no shell daemon bound on a reachable address. */
  | "none"
  /** Bound on the legacy port only. */
  | "legacy"
  /** Bound on one port that is not the legacy one. */
  | "only"
  /** Bound on more than one port. */
  | "several";

export interface SshdNow {
  kind: SshdNowKind;
  ports: number[];
  /** ":58394 only", ":22 + :58394", ":22". Empty for unknown and none. */
  text: string;
}

export function describeSshdNow(ports: number[] | undefined, legacyPort = 22): SshdNow {
  if (ports === undefined) return { kind: "unknown", ports: [], text: "" };
  if (ports.length === 0) return { kind: "none", ports: [], text: "" };
  const list = ports.map((p) => `:${p}`).join(" + ");
  if (ports.length === 1) {
    const only = ports[0] as number;
    return only === legacyPort
      ? { kind: "legacy", ports, text: list }
      : { kind: "only", ports, text: `${list} only` };
  }
  return { kind: "several", ports, text: list };
}

export interface RealityEvidence {
  /** unknown (never reported) | fresh | stale, from the server, never derived here. */
  /** "withheld": the machine does not report its firewall and ports by its own setting, and nothing older is shown for it. */
  status: "unknown" | "fresh" | "stale" | "withheld" | string;
  /** When the agent collected the snapshot. Absent until it has reported. */
  collectedAt?: string;
  /** When the snapshot stopped counting as fresh, from the server. */
  staleSince?: string;
  /** Undefined until the per-node detail has been read. */
  sshd?: SshdNow;
  /**
   * PasswordAuthentication as sshd -T printed it. Undefined until the detail
   * has been read, and undefined when the detail carries no sshd block: the
   * agent predates the field or could not prove it, and `sshdNote` says which.
   */
  password?: { enabled: boolean; observedAt: string };
  sshdNote?: string;
}

/**
 * Fold the fleet summary and, when it has been read, the per-node detail
 * onto one node. The summary alone can say when a node was observed; only
 * the detail can say what it was observed doing.
 */
export function foldReality(
  nodeId: string,
  summaries: ReadonlyMap<string, GuardRealitySummary>,
  details: ReadonlyMap<string, GuardNodeReality>,
  withheld = false,
): RealityEvidence {
  const summary = summaries.get(nodeId);
  if (withheld || summary?.snapshot_status === "withheld") return { status: "withheld" };
  const detail = details.get(nodeId);
  const out: RealityEvidence = { status: summary?.snapshot_status ?? "unknown" };
  if (summary?.collected_at) out.collectedAt = summary.collected_at;
  else if (detail?.collected_at) out.collectedAt = detail.collected_at;
  if (summary?.stale_after) out.staleSince = summary.stale_after;
  if (detail) {
    out.sshd = describeSshdNow(sshdPorts(detail));
    if (detail.sshd) out.password = { enabled: detail.sshd.password_authentication, observedAt: detail.sshd.observed_at };
    if (detail.sshd_note) out.sshdNote = detail.sshd_note;
  }
  return out;
}

/**
 * Which per-node details are worth another request.
 *
 * The listeners live only on the detail endpoint, and reading 33 details on
 * every poll is 33 requests a minute for a fleet that changes a few times a
 * day. The summary carries `collected_at`, so a detail is re-read only when
 * the summary says the snapshot it holds is newer than the one cached.
 */
export function realityDetailsToFetch(
  summaries: readonly GuardRealitySummary[],
  cachedCollectedAt: ReadonlyMap<string, string>,
): string[] {
  const out: string[] = [];
  for (const s of summaries) {
    if (!s.collected_at) continue;
    if (cachedCollectedAt.get(s.node_id) === s.collected_at) continue;
    out.push(s.node_id);
  }
  return out;
}

/** The newest observation across the fleet, for the proof line. */
export function newestObservation(summaries: readonly GuardRealitySummary[]): string | undefined {
  let best: string | undefined;
  for (const s of summaries) {
    if (s.collected_at && (!best || s.collected_at > best)) best = s.collected_at;
  }
  return best;
}

// ── knock knowledge from the server ─────────────────────────────────────────

/**
 * One string per node that changes whenever any of its SSH Guard approvals
 * does. The server's knock answer is a function of the node's whole arm and
 * confirm history, not only the newest row, so the print covers every row:
 * a cleanup that retires a three-week-old arm as superseded changes what the
 * server says without touching the newest approval.
 */
export function knockFingerprints(approvals: readonly ApprovalView[]): Map<string, string> {
  const parts = new Map<string, string[]>();
  for (const a of approvals) {
    if (!isSSHGuardApproval(a)) continue;
    const list = parts.get(a.node_id) ?? [];
    list.push(`${a.id}:${a.status}:${a.stale_code ?? ""}:${a.updated_at ?? ""}`);
    parts.set(a.node_id, list);
  }
  return new Map([...parts].map(([nodeId, list]) => [nodeId, list.sort().join("|")]));
}

/**
 * Which nodes are worth asking the server about. One request per node on
 * first load, then only for a node whose approvals moved: the approvals poll
 * every fifteen seconds and a fleet of thirty-three must not cost
 * thirty-three requests each time. A node with no approvals prints as the
 * empty string and is asked once, because "never planned" is an answer the
 * server states in its own words.
 */
export function knockStatesToFetch(
  nodeIds: readonly string[],
  fingerprints: ReadonlyMap<string, string>,
  asked: ReadonlyMap<string, string>,
): string[] {
  return nodeIds.filter((id) => asked.get(id) !== (fingerprints.get(id) ?? ""));
}

/** One pass's answer for a node, tagged with the fingerprint it was asked against. */
export interface KnockAnswer<T> {
  print: string;
  answer: T | undefined;
}

/**
 * Fold one pass's answers into what the board already holds. The approvals
 * and the fleet arrive separately, so two passes overlap on first load; each
 * merges into the map as it stands when its answers land, and neither may
 * start from a copy taken when it began or the later one drops the earlier
 * one's rows.
 *
 * Two passes can also ask about the same node against different fingerprints
 * (an operator re-arms right after a rejection, or two approval polls land
 * close together). `asked` already holds the newer print before either
 * request leaves, so an answer tagged with an older print is dropped whichever
 * order the two land in: the map would otherwise show the retired answer, and
 * no later poll would re-ask about it because the print already matches.
 * An answer of `undefined` is a refusal, and clears the row so it falls back
 * to its plan.
 */
export function mergeKnockAnswers<T>(
  current: ReadonlyMap<string, T>,
  answers: ReadonlyMap<string, KnockAnswer<T>>,
  asked: ReadonlyMap<string, string>,
): Map<string, T> {
  const next = new Map(current);
  for (const [nodeId, { print, answer }] of answers) {
    if (asked.get(nodeId) !== print) continue;
    if (answer === undefined) next.delete(nodeId);
    else next.set(nodeId, answer);
  }
  return next;
}

// ── time on screen ──────────────────────────────────────────────────────────

// The Upcoming panel's proof line prints ages the same way, so the helper
// lives with the other formatters now.
export { formatAge } from "@/lib/format";

/** "07:41", "1:02:03". Past deadlines read 00:00 rather than counting up. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

// ── batch ───────────────────────────────────────────────────────────────────

/**
 * The control-plane host, as far as the console can tell.
 *
 * Nothing in the node record marks it, so this uses the one fact both sides
 * share: the address the browser reached the console on. A node whose
 * reported address is that host is the machine serving this page, and a batch
 * that hardens it alongside others has no operator left to confirm the rest
 * if it goes wrong. This only matches when the console is reached by an
 * address the node reports (an IP, or a hostname the agent reports as its
 * address); a console reached through a DNS name that no node reports
 * matches nothing, and the refusal then rests on the operator ordering the
 * fleet by hand, as the design says they do. A server-side marker would make
 * this exact and is the right fix.
 */
export type ControlPlaneCandidate = Pick<Node, "id"> & Partial<Pick<Node, "public_ip" | "public_ipv6" | "internal_ip">>;

export function controlPlaneNodeIds(nodes: readonly ControlPlaneCandidate[], originHost: string): Set<string> {
  const host = normalizeHost(originHost);
  const out = new Set<string>();
  if (!host) return out;
  for (const n of nodes) {
    const candidates = [n.public_ip, n.public_ipv6, n.internal_ip].map((v) => normalizeHost(v ?? ""));
    if (candidates.includes(host)) out.add(n.id);
  }
  return out;
}

/** Lower-cased, port and IPv6 brackets stripped, so "[::1]:5273" and "::1" agree. */
function normalizeHost(value: string): string {
  let v = value.trim().toLowerCase();
  if (!v) return "";
  if (v.startsWith("[")) {
    const end = v.indexOf("]");
    return end > 0 ? v.slice(1, end) : v;
  }
  // A single colon is host:port; more than one is a bare IPv6 literal.
  const colons = v.split(":").length - 1;
  if (colons === 1) v = v.slice(0, v.indexOf(":"));
  return v;
}

export type BatchRefusal = "empty" | "control_plane_in_batch";

/**
 * Whether a set of nodes may share one plan sheet. The control-plane host may
 * be armed, on its own, after everything else has been confirmed; it may not
 * be one member of a larger batch.
 */
export function batchRefusal(nodeIds: readonly string[], controlPlane: ReadonlySet<string>): BatchRefusal | undefined {
  if (nodeIds.length === 0) return "empty";
  if (nodeIds.length > 1 && nodeIds.some((id) => controlPlane.has(id))) return "control_plane_in_batch";
  return undefined;
}

export type BatchOutcome =
  | { kind: "filed"; approvalId: string; findings: Finding[] }
  | { kind: "blocked"; findings: Finding[] }
  | { kind: "failed"; error: string };

export interface BatchMember {
  nodeId: string;
  name: string;
  outcome?: BatchOutcome;
}

export interface BatchSummary {
  filed: number;
  blocked: number;
  failed: number;
  pending: number;
}

export function summarizeBatch(members: readonly BatchMember[]): BatchSummary {
  const out: BatchSummary = { filed: 0, blocked: 0, failed: 0, pending: 0 };
  for (const m of members) {
    if (!m.outcome) out.pending += 1;
    else out[m.outcome.kind] += 1;
  }
  return out;
}

/** Members a file pass should still send: never one that already has an approval. */
export function membersToFile(members: readonly BatchMember[], retryBlocked: boolean): BatchMember[] {
  return members.filter((m) => !m.outcome || (retryBlocked && m.outcome.kind === "blocked"));
}

// ── posture: what the row's badge says ──────────────────────────────────────

/**
 * The row's primary word is the node's SSH posture, not the last arm's
 * disposition. An arm that reverted or was refused is history; a node whose
 * own sshd says password login is off, root cannot log in by password and a
 * key path is present is secure whatever happened to the plan, and must
 * read so.
 *
 * The server derives the posture from the facts the agent reports and serves
 * it on the status row. A server from before that endpoint serves nothing,
 * and then the detail's own sshd block stands in, read the same way the
 * server reads it: password on is `password_open`; password off with root
 * still permitted by password, or with no key path shown, is `partial`;
 * password off, root not by password and public-key auth on is `secured`.
 * The console cannot see authorized_keys, so pubkey auth being on is the key
 * evidence in the fallback, as it is on the server today. No facts at all is
 * `unknown`, never a guess.
 */
/** "withheld" beside the four: the machine does not report it by its own setting, so nothing is claimed for it. */
export type SshPosture = GuardSSHPosture | "withheld";
export const SSH_POSTURES: readonly SshPosture[] = ["secured", "password_open", "partial", "unknown", "withheld"];

export function isSshPosture(value: unknown): value is SshPosture {
  return typeof value === "string" && (SSH_POSTURES as readonly string[]).includes(value);
}

export function sshPosture(
  status: Pick<SSHGuardNodeStatus, "posture"> | undefined,
  detail: Pick<GuardNodeReality, "sshd"> | undefined,
): SshPosture {
  const served = status?.posture?.state;
  if (isSshPosture(served)) return served;
  const facts = detail?.sshd;
  if (!facts) return "unknown";
  if (facts.password_authentication) return "password_open";
  const rootByPassword = (facts.permit_root_login ?? "").trim().toLowerCase() === "yes";
  if (rootByPassword || !facts.pubkey_authentication) return "partial";
  return "secured";
}

/**
 * Whether the node runs the knock gate. Three sources agree on one fact and
 * are read in order of authority: the status row, the knock state's
 * `gate_present` (both the server's reading of the node's report), then the
 * snapshot's own table list, where the agent names every nft table outside
 * the managed one as "family name".
 */
export const KNOCK_TABLE = "inet lattice_knock";

export function knockGate(
  status: Pick<SSHGuardNodeStatus, "knock_gate"> | undefined,
  knock: Pick<SSHGuardKnockStateResponse, "gate_present"> | undefined,
  detail: Pick<GuardNodeReality, "foreign_tables"> | undefined,
): boolean {
  if (typeof status?.knock_gate === "boolean") return status.knock_gate;
  if (typeof knock?.gate_present === "boolean") return knock.gate_present;
  return (detail?.foreign_tables ?? []).some((t) => t.trim().toLowerCase() === KNOCK_TABLE);
}

/** Whether the machine keeps its firewall and ports to itself: by its own list, or by what the server says of its snapshot. */
export function realityWithheld(node: LevelFields | undefined, summary: Pick<GuardRealitySummary, "snapshot_status"> | undefined): boolean {
  return withholds(node, "guard_reality") || summary?.snapshot_status === "withheld";
}

/** What a row says of a machine now. */
export interface RowPosture {
  posture: SshPosture;
  gate: boolean;
  /** The server's own sentence for the posture, when it gave one. */
  reason?: string;
}

/**
 * The row's primary word and its knock gate together, because withheld comes
 * before both: a status or a detail from before the machine stopped reporting
 * them is no reading, whoever still serves it.
 */
export function rowPosture(
  withheld: boolean,
  status: Pick<SSHGuardNodeStatus, "posture" | "knock_gate"> | undefined,
  knock: Pick<SSHGuardKnockStateResponse, "gate_present"> | undefined,
  detail: Pick<GuardNodeReality, "sshd" | "foreign_tables"> | undefined,
): RowPosture {
  const posture = withheld ? "withheld" : sshPosture(status, detail);
  if (posture === "withheld") return { posture, gate: false };
  const row: RowPosture = { posture, gate: knockGate(status, knock, detail) };
  if (status?.posture?.reason) row.reason = status.posture.reason;
  return row;
}

/** The finding first: the order the table and the posture chips use. */
export const POSTURE_ORDER: Record<SshPosture, number> = { password_open: 0, partial: 1, unknown: 2, withheld: 3, secured: 4 };

/**
 * The posture chips, in the table's order with "all" first. This is the
 * triage entry point: an operator asking which nodes are not secure clicks
 * "password open" and gets exactly those rows, whatever became of their
 * arms. The arm-history chips beside it answer a different question (what is
 * still in motion), and the two filters compose.
 */
export type PostureFilter = "all" | SshPosture;
export const POSTURE_FILTERS: readonly PostureFilter[] = ["all", "password_open", "partial", "unknown", "withheld", "secured"];

export function isPostureFilter(value: unknown): value is PostureFilter {
  return typeof value === "string" && (POSTURE_FILTERS as readonly string[]).includes(value);
}

export function filterByPosture<T extends Pick<NodeGuardState, "nodeId">>(
  states: readonly T[],
  filter: PostureFilter,
  postureOf: (nodeId: string) => SshPosture,
): T[] {
  if (filter === "all") return [...states];
  return states.filter((s) => postureOf(s.nodeId) === filter);
}

/** How many rows read each posture, for the proof line. */
export function postureCounts(postures: Iterable<SshPosture>): Record<SshPosture, number> {
  const out: Record<SshPosture, number> = { secured: 0, password_open: 0, partial: 0, unknown: 0, withheld: 0 };
  for (const p of postures) out[p] += 1;
  return out;
}

/**
 * The badge variant per posture. `secured` is a calm positive: the outline
 * badge in the success colour, not the filled one, because thirty green
 * pills is noise and one amber one is the thing to see. `password_open` and
 * `partial` are findings and read as warnings. `unknown` is muted: the node
 * has not said, and the board does not fill in for it. No posture ever maps
 * to the destructive badge; that badge was the bug.
 */
export type PostureTone = "secured" | "warning" | "muted";

export function postureTone(posture: SshPosture): PostureTone {
  if (posture === "secured") return "secured";
  if (posture === "password_open" || posture === "partial") return "warning";
  return "muted";
}

// ── arm history: the secondary line under the badge ────────────────────────

/**
 * What became of the last arm, as one line of plain history under the
 * posture badge. Never a colour: a reverted or refused arm says something
 * about the plan's paperwork, not about whether the box is safe, and the
 * badge above already says that.
 *
 * `live` covers every stage where something is still in motion (an arm or
 * confirm awaiting approval, a revert timer running) and keeps the stage
 * word so the operator's next move is still on the row; `done` is a
 * confirmed arm; `none` is a node nothing was ever planned for, or whose gate
 * was given up since.
 */
export type ArmHistory =
  | { kind: "none" }
  | { kind: "done" }
  /** A durable hardening-only arm applied: permanent, nothing to confirm. */
  | { kind: "hardened" }
  | { kind: "live"; stage: Exclude<GuardStage, "idle" | "confirmed" | "armFailed"> }
  /** The window closed with no confirm; the box undid the arm at `at`. */
  | { kind: "reverted"; at: number }
  /** A person refused the plan; it never reached the box. */
  | { kind: "rejected"; at: string; by?: string }
  /** The server retired the record when a newer plan took over. */
  | { kind: "superseded"; at: string }
  /** The box could not apply it; `line` is the line the task died on. */
  | { kind: "failed"; line: string; full: string }
  /** Rejected on the wire with no reason recorded. */
  | { kind: "failedNoReason" };

export function armHistory(state: NodeGuardState, now: number): ArmHistory {
  const stage = boardStage(state, now);
  if (stage === "retired" || stage === "idle") return { kind: "none" };
  if (stage === "confirmed") return state.durable ? { kind: "hardened" } : { kind: "done" };
  if (stage === "reverted") return { kind: "reverted", at: revertDeadline(state)!.at };
  if (stage !== "armFailed") return { kind: "live", stage };
  const rejection = armRejection(state);
  if (rejection) return rejection.by ? { kind: "rejected", at: rejection.at, by: rejection.by } : { kind: "rejected", at: rejection.at };
  const superseded = armSuperseded(state);
  if (superseded) return { kind: "superseded", at: superseded.at };
  const failure = armFailureText(state);
  if (failure) return { kind: "failed", line: failure.line, full: failure.full };
  return { kind: "failedNoReason" };
}

/** The lines under the badge: the retirement while the server reports one, and what became of the last arm when that is news beside it. */
export function rowHistory(state: NodeGuardState, now: number): { retired?: SSHGuardRetirement; arm: ArmHistory } {
  return { retired: state.retired, arm: armHistory(state, now) };
}

// ── the reveal affordance ───────────────────────────────────────────────────

/**
 * Which control the row offers for the knock sequence.
 *
 * `reveal`: the node runs the gate (the snapshot shows lattice_knock), so
 * an operator locked out of it needs the sequence, and the row says so in
 * words with a button that runs the step-up reveal. Shown for every gated
 * node, including one whose sequence the control plane does not hold: the
 * dialog then says that in the server's words, which beats a row that hides
 * the question. `icon`: the control plane holds a sequence but the snapshot
 * shows no gate (planned, or a gate the agent has not reported yet), so the
 * quiet key button stays. `none`: nothing to reveal.
 */
export type RevealAffordance = "reveal" | "icon" | "none";

export function revealAffordance(gate: boolean, knowledge: KnockKnowledge): RevealAffordance {
  if (gate) return "reveal";
  return KNOCK_INSTALLED.has(knowledge) ? "icon" : "none";
}

// ── what an arm commits the operator to ─────────────────────────────────────

/**
 * Whether the plan installs a firewall, read the way the server's lint reads
 * it: a profile with neither a management source nor a knock policy renders
 * no nft table at all and only edits sshd. That split decides half the
 * ceremony: the knock firewall can lock the operator out, so it always arms
 * a revert and needs the confirm within the window.
 */
export function installsFirewall(form: Pick<GuardForm, "enableKnock" | "mgmtSources">): boolean {
  return form.enableKnock || parseMgmtSources(form.mgmtSources).values.length > 0;
}

/**
 * What the sheet may say about the arm it is about to file.
 *
 * `firewall`: the plan installs the knock firewall; confirm within the
 * window or the node undoes it.
 *
 * `durable`: no firewall, and the server attested a key path in on every
 * member (posture.key_access on its status row). The server's plan then
 * carries `durable: true` and its apply skips the revert timer, after
 * checking the host for an authorized key itself; if that check fails the
 * timer is armed after all and the row says so, which is why the window is
 * still asked for.
 *
 * `hardening`: no firewall, but the server has not attested a key path on
 * every member: a server from before the status endpoint attests nothing,
 * and one that does may say no. Such a server arms the revert timer before
 * the first change on every arm, so the sheet keeps the confirm instruction
 * and the window. The durability claim is the server's to make, never the
 * console's mirror of a lint that may not have shipped.
 */
export type ArmCommitmentKind = "firewall" | "durable" | "hardening";

export interface ArmCommitment {
  kind: ArmCommitmentKind;
  /** True when the plan installs the knock firewall. */
  firewall: boolean;
  /** The confirm window the arm would run with. On a durable arm, the fallback window. */
  windowSec: number;
  /** Members without a server-attested key path. Empty when durable or firewall. */
  unattested: string[];
}

/** One member of the sheet, with what the server's status row says about its key path. */
export interface ArmMember {
  nodeId: string;
  /** `posture.key_access` from the status row; undefined when the server served none. */
  keyAccess: boolean | undefined;
}

export function armCommitment(
  form: Pick<GuardForm, "enableKnock" | "mgmtSources" | "confirmWindowSec">,
  members: readonly ArmMember[],
): ArmCommitment {
  const firewall = installsFirewall(form);
  const windowSec = form.confirmWindowSec > 0 ? form.confirmWindowSec : DEFAULT_CONFIRM_WINDOW_SEC;
  if (firewall) return { kind: "firewall", firewall, windowSec, unattested: [] };
  const unattested = members.filter((m) => m.keyAccess !== true).map((m) => m.nodeId);
  if (members.length > 0 && unattested.length === 0) return { kind: "durable", firewall, windowSec, unattested };
  return { kind: "hardening", firewall, windowSec, unattested };
}
