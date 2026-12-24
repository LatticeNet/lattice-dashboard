/**
 * Approvals event aggregation. Turns the flat approvals inbox into
 * operator-meaningful "events" that can be dispositioned in one batch.
 *
 * The server emits one approval row per (node, plugin, action), so a single
 * fleet-wide change lands as dozens of inbox entries (e.g. 20 nodes upgrading
 * 0.3.0 → 0.3.3). Reviewing those one by one forces the operator to re-verify
 * the same plan text N times. This module groups actionable approvals by the
 * identity of the underlying change. (writer, plugin, action prefix, version
 * transition). So one card represents one event.
 *
 * The grouping key is deliberately strict: no time-window fuzzy batching.
 * Two items belong to the same event iff they were written by the same actor,
 * for the same plugin, for the same action prefix (the part before ":"), and
 *. For agentupdate. The same current → target version transition parsed
 * from the plan text. Anything that differs in any of those dimensions is a
 * different event and gets its own card.
 *
 * Everything here is framework-free and side-effect-free except
 * `runWithConcurrency`, which only orchestrates the caller's worker.
 */

import { isOrderNotSent } from "@/lib/api/orders";
import { approvalActionPrefix, approvalKind } from "@/lib/approvalKind";
import { shortId } from "@/lib/format";

export { approvalActionPrefix };

/** Minimal structural shape the grouping logic needs. Compatible with ApprovalView. */
export interface ApprovalEventItem {
  id: string;
  node_id: string;
  plugin: string;
  action: string;
  /** The binding's method; it tells a line user add from a remove (lib/approvalKind.ts). */
  method?: string;
  /** Absent on listing rows; see ApprovalView.plan. */
  plan?: string;
  status: string;
  actor_id?: string;
  token_id?: string;
  token_name?: string;
  created_at?: string;
}

/** Version transition parsed from an agentupdate plan text. */
export interface VersionTransition {
  current: string;
  target: string;
}

export type ApprovalEventTitleKind = "fleet-upgrade" | "linemeta-sync" | "generic";

export interface ApprovalEventGroup<T extends ApprovalEventItem = ApprovalEventItem> {
  /** Stable identity: writer | plugin | actionPrefix | transition. */
  key: string;
  /** Normalized writer. Never empty ("unknown" fallback). */
  writer: string;
  /** Token attribution display label (`token_name` or shortened `token_id`) when proposed via bearer token. */
  tokenLabel?: string;
  plugin: string;
  actionPrefix: string;
  transition?: VersionTransition;
  /** Which i18n/humanizer path produced the title. */
  titleKind: ApprovalEventTitleKind;
  /** English rendering, used directly for the generic (data-derived) kind. */
  title: string;
  /** Items sorted by node label then id for deterministic display. */
  items: T[];
  /** created_at of the newest item. Drives card sorting and the age label. */
  newestCreatedAt: string;
  /** writer === SYSTEM_WRITER. The server itself proposed this change. */
  isSystem: boolean;
}

/** Writer value used by the Lattice server when it proposes its own plans. */
export const SYSTEM_WRITER = "lattice-server";

/** Normalized key/display value for approvals that carry no actor identity. */
export const UNKNOWN_WRITER = "unknown";

export const EVENT_NODE_PREVIEW_LIMIT = 6;

/**
 * Only items an operator can still act on belong in event cards. "approved"
 * is included because approved-not-applied work is still an open disposition;
 * historical statuses (applied / rejected / dismissed / failed) are not.
 * Stale filtering stays in the view (it needs the stale heuristics from the
 * API layer). Stale plans must be re-planned individually, not batch-approved.
 */
export function isApprovalEventGroupable(item: Pick<ApprovalEventItem, "status">): boolean {
  return item.status === "pending" || item.status === "approved";
}

/**
 * Normalized writer identity. The API calls the plan author `actor_id`; empty
 * or missing identities collapse into UNKNOWN_WRITER so they group together
 * instead of fanning out into single-item cards.
 */
export function approvalWriter(item: Pick<ApprovalEventItem, "actor_id">): string {
  const writer = (item.actor_id ?? "").trim();
  return writer || UNKNOWN_WRITER;
}

/**
 * Display name for the proposing bearer token (`token_name || shortId(token_id)`),
 * or `""` when the plan was proposed from an interactive operator session.
 */
export function approvalTokenLabel(item: { token_id?: string; token_name?: string }): string {
  const name = (item.token_name ?? "").trim();
  if (name) return name;
  const id = (item.token_id ?? "").trim();
  if (id) return shortId(id);
  return "";
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length < 2) return trimmed;
  const quote = trimmed[0];
  if ((quote === '"' || quote === "'") && trimmed[trimmed.length - 1] === quote) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Parse the YAML-ish agentupdate plan text. The server renders plans as flat
 * `key: value` lines (current_version / target_version / node_name); this
 * reads exactly those three keys and ignores everything else, so extra lines
 * (artifact URLs, checksums) never break grouping.
 */
export function parseAgentUpdatePlan(plan: string): {
  transition?: VersionTransition;
  nodeName?: string;
} {
  let current = "";
  let target = "";
  let nodeName = "";
  for (const line of plan.split("\n")) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.+?)\s*$/.exec(line);
    const key = match?.[1];
    const rawValue = match?.[2];
    if (!key || rawValue === undefined) continue;
    const value = unquote(rawValue);
    if (key === "current_version") current = value;
    else if (key === "target_version") target = value;
    else if (key === "node_name") nodeName = value;
  }
  return {
    transition: current && target ? { current, target } : undefined,
    nodeName: nodeName || undefined,
  };
}

/** Human-friendly node label: the plan's node_name when present, else the id. */
export function approvalNodeLabel(item: ApprovalEventItem): string {
  if (item.plugin === "agentupdate") {
    const nodeName = parseAgentUpdatePlan(item.plan ?? "").nodeName;
    if (nodeName) return nodeName;
  }
  return item.node_id || "global";
}

/** Title-case a machine action prefix: "apply-metadata" → "Apply Metadata". */
export function humanizeActionPrefix(prefix: string): string {
  const words = prefix.split(/[-_:\s]+/).filter(Boolean);
  if (words.length === 0) return "Approval event";
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}

/**
 * English card title. Known fleet events get a purpose-built name; everything
 * else falls back to the title-cased action prefix. The view renders the two
 * known kinds through i18n keys keyed by `titleKind`; this string is the
 * fallback and the testable reference rendering.
 */
export function approvalEventTitle(
  plugin: string,
  actionPrefix: string,
  transition?: VersionTransition,
): { titleKind: ApprovalEventTitleKind; title: string } {
  if (plugin === "agentupdate") {
    return {
      titleKind: "fleet-upgrade",
      title: transition ? `Fleet upgrade ${transition.current} → ${transition.target}` : "Fleet upgrade",
    };
  }
  if (plugin === "singbox-linemeta" && actionPrefix === "apply-metadata") {
    return { titleKind: "linemeta-sync", title: "Line metadata sync" };
  }
  return { titleKind: "generic", title: humanizeActionPrefix(actionPrefix) };
}

/**
 * Two kinds that share a plugin and prefix are still two events: the firewall
 * and NetGuard both file "nft · apply-ruleset", and a line user add and remove
 * differ only by method. The known kind joins the key so each gets its own
 * card under its own title.
 */
function groupKey(
  writer: string,
  plugin: string,
  actionPrefix: string,
  kind: string,
  transition?: VersionTransition,
  tokenIdentity?: string,
): string {
  const base = [writer, plugin, actionPrefix, kind, transition ? `${transition.current}→${transition.target}` : ""].join("|");
  return tokenIdentity ? `${base}|token:${tokenIdentity}` : base;
}

/**
 * Group actionable approvals into event cards, sorted newest first. Items
 * inside a card are sorted by node label for a scannable target list.
 */
export function groupApprovalsIntoEvents<T extends ApprovalEventItem>(items: readonly T[]): ApprovalEventGroup<T>[] {
  const groups = new Map<string, ApprovalEventGroup<T>>();
  for (const item of items) {
    if (!isApprovalEventGroupable(item)) continue;
    const writer = approvalWriter(item);
    const tokenIdentity = (item.token_id ?? "").trim() || (item.token_name ?? "").trim();
    const tokenLabel = approvalTokenLabel(item);
    const prefix = approvalActionPrefix(item.action);
    const transition = item.plugin === "agentupdate" ? parseAgentUpdatePlan(item.plan ?? "").transition : undefined;
    const key = groupKey(writer, item.plugin, prefix, approvalKind(item) ?? "", transition, tokenIdentity);
    let group = groups.get(key);
    if (!group) {
      const { titleKind, title } = approvalEventTitle(item.plugin, prefix, transition);
      group = {
        key,
        writer,
        ...(tokenLabel ? { tokenLabel } : {}),
        plugin: item.plugin,
        actionPrefix: prefix,
        transition,
        titleKind,
        title,
        items: [],
        newestCreatedAt: "",
        isSystem: writer === SYSTEM_WRITER && !tokenIdentity,
      };
      groups.set(key, group);
    }
    group.items.push(item);
    const created = item.created_at ?? "";
    if (created > group.newestCreatedAt) group.newestCreatedAt = created;
  }
  const out = [...groups.values()];
  for (const group of out) {
    group.items.sort((a, b) => {
      const byNode = approvalNodeLabel(a).localeCompare(approvalNodeLabel(b));
      return byNode !== 0 ? byNode : a.id.localeCompare(b.id);
    });
  }
  out.sort((a, b) => {
    const byAge = b.newestCreatedAt.localeCompare(a.newestCreatedAt);
    return byAge !== 0 ? byAge : a.key.localeCompare(b.key);
  });
  return out;
}

/**
 * First `limit` distinct node labels of the group plus the count of the
 * remainder ("+N more"). Duplicate nodes (re-planned approvals) show once.
 */
export function groupNodePreview(
  group: ApprovalEventGroup,
  limit = EVENT_NODE_PREVIEW_LIMIT,
): { nodes: string[]; extra: number } {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const item of group.items) {
    const id = item.node_id || "global";
    if (seen.has(id)) continue;
    seen.add(id);
    labels.push(approvalNodeLabel(item));
  }
  return { nodes: labels.slice(0, limit), extra: Math.max(0, labels.length - limit) };
}

export interface BatchPartition<T> {
  succeeded: T[];
  failed: Array<{ item: T; error: string }>;
}

/**
 * Split an order-aligned PromiseSettledResult list (as returned by
 * runWithConcurrency) back into the items that succeeded and the items that
 * failed with a human-readable message. Failures keep their original item so
 * the caller can leave exactly those pending in the UI.
 */
export function partitionBatchResults<T>(
  items: readonly T[],
  results: readonly PromiseSettledResult<unknown>[],
): BatchPartition<T> {
  const succeeded: T[] = [];
  const failed: Array<{ item: T; error: string }> = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i] as T;
    const result = results[i];
    if (!result || result.status === "rejected") {
      const reason = result?.status === "rejected" ? result.reason : undefined;
      failed.push({ item, error: reason instanceof Error ? reason.message : String(reason ?? "failed") });
    } else {
      succeeded.push(item);
    }
  }
  return { succeeded, failed };
}

/** The sentence of a batch the operator stopped at the second factor dialog, or "". */
export function notSentReason(results: readonly PromiseSettledResult<unknown>[]): string {
  for (const result of results) if (result.status === "rejected" && isOrderNotSent(result.reason)) return result.reason.message;
  return "";
}

/**
 * Run `worker` over `items` with at most `limit` in flight, preserving input
 * order in the settled-results array. Individual rejections are captured, not
 * thrown. A batch disposition must always run to completion so the operator
 * sees the full success/failure split instead of a halt at the first error.
 *
 * `stopOn` names the one kind of failure that ends the batch: the operator
 * closed the second factor dialog, and must not be asked again by every item
 * that is left. Those get the same reason without being sent.
 */
export async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<unknown>,
  onProgress?: (done: number, total: number) => void,
  stopOn?: (reason: unknown) => boolean,
): Promise<PromiseSettledResult<unknown>[]> {
  let stopped: { reason: unknown } | undefined;
  const results: PromiseSettledResult<unknown>[] = new Array(items.length);
  let cursor = 0;
  let done = 0;
  const lanes = Math.max(1, Math.min(limit, items.length));

  async function lane(): Promise<void> {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      const item = items[index] as T;
      try {
        if (stopped) throw stopped.reason;
        results[index] = { status: "fulfilled", value: await worker(item, index) };
      } catch (reason) {
        if (stopOn?.(reason)) stopped ??= { reason };
        results[index] = { status: "rejected", reason };
      }
      done += 1;
      onProgress?.(done, items.length);
    }
  }

  await Promise.all(Array.from({ length: lanes }, () => lane()));
  return results;
}

// ── Why an approved approval has not applied ─────────────────────────────────
//
// "Approved" is the one status that says nothing about what happens next. The
// operator reading Pending 0 above a non-empty inbox concluded, reasonably,
// that the work was done, when in fact one change had been approved against a
// machine that stopped reporting weeks earlier and would sit there forever.
//
// The control plane derives the reason and sends it as ApprovalView.waiting
// (see the type for why the console must not guess it). This module turns that
// answer into the three things a screen needs: a short label, a tone, and the
// counts that let the page say how many items are in each condition.

/** The codes the control plane sends today. The set is open; see below. */
export const APPROVAL_WAIT_CODES = [
  "task_failed",
  "task_running",
  "task_finished",
  "plan_superseded",
  "node_unknown",
  "node_disabled",
  "node_never_reported",
  "node_offline",
  "capability_excluded",
  "task_execution_disabled",
  "not_queued",
  "task_queued",
] as const;

export type ApprovalWaitCode = (typeof APPROVAL_WAIT_CODES)[number];

/**
 * What a code the console does not recognise is called. A newer control plane
 * may answer with a reason this build has never heard of, and the honest thing
 * is to say so and still print the server's sentence, rather than drop the
 * explanation or invent a label for it.
 */
export const APPROVAL_WAIT_UNKNOWN = "unknown";

const KNOWN_WAIT_CODES = new Set<string>(APPROVAL_WAIT_CODES);

export function approvalWaitCode(code: string | undefined): ApprovalWaitCode | typeof APPROVAL_WAIT_UNKNOWN {
  const value = (code ?? "").trim();
  return KNOWN_WAIT_CODES.has(value) ? (value as ApprovalWaitCode) : APPROVAL_WAIT_UNKNOWN;
}

/** i18n key of the short label for a code, under `operations.approvals.waiting.codes`. */
export function approvalWaitLabelKey(code: string | undefined): string {
  return `operations.approvals.waiting.codes.${approvalWaitCode(code)}`;
}

/** i18n key of the one-clause way out, under `operations.approvals.waiting.ways`. */
export function approvalWaitWayKey(code: string | undefined): string {
  return `operations.approvals.waiting.ways.${approvalWaitCode(code)}`;
}

export type ApprovalWaitTone = "muted" | "warning" | "destructive";

/**
 * How loudly the condition should read.
 *
 * A failed apply is the only one that reports something already went wrong, so
 * it is the only destructive one. A blocked item is a warning: nothing broke,
 * but nothing will happen either. An item that is queued or running is neither;
 * it clears itself and colouring it would train operators to ignore the colour.
 */
export function approvalWaitTone(waiting: Pick<ApprovalWaitFields, "code" | "blocked">): ApprovalWaitTone {
  if (!waiting.blocked) return "muted";
  return approvalWaitCode(waiting.code) === "task_failed" ? "destructive" : "warning";
}

/** The part of ApprovalWaitingView this module reads. */
export interface ApprovalWaitFields {
  code: string;
  reason: string;
  blocked: boolean;
  dismissible?: boolean;
}

/** The part of ApprovalView this module reads. Compatible with ApprovalView. */
export interface ApprovalInboxItem {
  status: string;
  waiting?: ApprovalWaitFields;
}

/**
 * Approved, and it will not proceed on its own. This is the number the page
 * exists to surface: an operator who has cleared their queue still has these.
 */
export function isApprovalStuck(item: ApprovalInboxItem): boolean {
  return item.status === "approved" && item.waiting?.blocked === true;
}

/** Approved and on its way: queued for the node, or applying right now. */
export function isApprovalMoving(item: ApprovalInboxItem): boolean {
  return item.status === "approved" && item.waiting !== undefined && !item.waiting.blocked;
}

export interface ApprovalInboxCounts {
  /** Every approval the token can see, decided or not. */
  total: number;
  /** Pending and actionable: waiting on a person. */
  needsReview: number;
  /** Approved and moving: waiting on a machine, and it clears itself. */
  moving: number;
  /** Approved and blocked: waiting on nothing, and it never clears itself. */
  stuck: number;
  /**
   * Approved with no explanation attached. A control plane that predates the
   * waiting field produces these, and the page must say it does not know
   * rather than count them as fine.
   */
  unexplained: number;
}

/**
 * One pass for every number the header prints. Pending is passed in because
 * "actionable pending" needs the stale heuristics that live in the API layer,
 * and duplicating them here is how two surfaces start disagreeing.
 */
export function countApprovalInbox<T extends ApprovalInboxItem>(
  items: readonly T[],
  isNeedsReview: (item: T) => boolean,
): ApprovalInboxCounts {
  const counts: ApprovalInboxCounts = { total: items.length, needsReview: 0, moving: 0, stuck: 0, unexplained: 0 };
  for (const item of items) {
    if (isNeedsReview(item)) counts.needsReview += 1;
    if (isApprovalStuck(item)) counts.stuck += 1;
    else if (isApprovalMoving(item)) counts.moving += 1;
    else if (item.status === "approved") counts.unexplained += 1;
  }
  return counts;
}

// ── Why an agent update plan went stale ─────────────────────────────────────

/**
 * The fields lattice-server names when it decides an agent update plan no
 * longer matches the node's policy (agentUpdatePayloadChangeSummary), in the
 * order it lists them. The server compares the whole resolved payload, and
 * the summary names every field of it but the node id, which cannot differ:
 * resume_download since S1 of design 31, the compressed digest and both
 * sizes since S3, and since S5 the ordered download sources and the digest
 * of the chunk manifest a plan that lists a mirror carries.
 */
export const AGENT_UPDATE_STALE_FIELDS = [
  "current_version",
  "target_version",
  "binary_source",
  "binary_url",
  "fallback_url",
  "sha256",
  "install_path",
  "service_name",
  "resume_download",
  "compressed_sha256",
  "compressed_size",
  "binary_size",
  "sources",
  "chunk_manifest",
] as const;
export type AgentUpdateStaleField = (typeof AGENT_UPDATE_STALE_FIELDS)[number];

/**
 * How a stale field's value reads. The sizes are byte counts the server
 * prints as 0 when a plan pins none (a plan made before compression), and
 * resume_download is a Go bool. sources is the comma-joined order labels
 * (mirror:r2,control-plane,upstream), an entry that changed in place ending
 * with "*"; chunk_manifest is a 16-hex digest prefix with "...". Either is
 * empty when the plan has none.
 */
export function agentUpdateStaleValueKind(field: AgentUpdateStaleField): "bytes" | "flag" | "sources" | "text" {
  if (field === "compressed_size" || field === "binary_size") return "bytes";
  if (field === "resume_download") return "flag";
  if (field === "sources") return "sources";
  return "text";
}

export type AgentUpdateStaleCause = "policyMissing" | "policyDisabled" | "nodeMissing" | "payloadInvalid" | "payloadChanged";

export interface AgentUpdateStaleDetail {
  /** Each field whose planned value the policy no longer resolves to. */
  changes: Array<{ field: AgentUpdateStaleField; planned: string; current: string }>;
  /** A cause the server names instead of field changes. */
  causes: AgentUpdateStaleCause[];
  /** What the server said that fits neither, verbatim, so nothing it said is dropped. */
  other: string[];
}

const STALE_LEADS = ["agent update policy changed since this approval was planned", "agent update approval is stale"];
const STALE_TAIL = "re-plan before approving";
const STALE_CAUSES: Array<[RegExp, AgentUpdateStaleCause]> = [
  [/^policy ".*" not found$/, "policyMissing"],
  [/^policy ".*" is disabled$/, "policyDisabled"],
  [/^node ".*" not found$/, "nodeMissing"],
  [/^approval payload is invalid$/, "payloadInvalid"],
  [/^resolved update payload changed$/, "payloadChanged"],
];

/**
 * Read the server's English stale reason into parts the console can say in
 * the reader's language. The server writes "<lead>; changed fields:
 * target_version planned=0.3.8 current=0.3.9; re-plan before approving" (or
 * a named cause in place of the fields; older servers wrote "agent update
 * approval is stale; target_version planned=..."). Segments that match none
 * of the known shapes are kept verbatim in `other`.
 */
export function describeAgentUpdateStale(reason: string): AgentUpdateStaleDetail {
  const detail: AgentUpdateStaleDetail = { changes: [], causes: [], other: [] };
  for (const raw of reason.split(";")) {
    let segment = raw.trim();
    if (!segment || STALE_LEADS.includes(segment) || segment === STALE_TAIL) continue;
    segment = segment.replace(/^changed fields:\s*/, "");
    const change = /^([a-z_0-9]+) planned=(\S*) current=(\S*)$/.exec(segment);
    const field = change?.[1] as AgentUpdateStaleField | undefined;
    if (change && field && (AGENT_UPDATE_STALE_FIELDS as readonly string[]).includes(field)) {
      detail.changes.push({ field, planned: change[2] ?? "", current: change[3] ?? "" });
      continue;
    }
    const cause = STALE_CAUSES.find(([pattern]) => pattern.test(segment))?.[1];
    if (cause) detail.causes.push(cause);
    else detail.other.push(segment);
  }
  return detail;
}
