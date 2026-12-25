// Server model views (secret-free) faithful to lattice-server. Expanded
// per-domain as screens are built; this covers identity, fleet, safe-ops.

import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@/lib/webauthn";
import type { OrderStepUp } from "./orders";
import type {
  DiskMount,
  HostUserSummary,
  NodeEnvironmentAssessment,
  NodeReachabilitySpec,
} from "./sovereignTypes";

export interface Principal {
  actor_id: string;
  username?: string;
  token_id?: string;
  scopes: string[];
  server_allowlist: string[];
  csrf_token: string;
  totp_enabled?: boolean;
  mfa_required?: boolean;
  totp_policy_required?: boolean;
  /** What an order from this session needs (lib/api/orders). Absent from a server that never asks. */
  order_step_up?: OrderStepUp;
}

export interface BuildInfo {
  server_version: string;
  server_commit: string;
  server_date: string;
  dashboard_ref?: string;
  dashboard_built?: string;
  task_execution_disabled?: boolean;
}

export interface LoginResponse {
  csrf_token?: string;
  actor_id?: string;
  totp_required?: boolean;
  challenge_id?: string;
  mfa_required?: boolean;
  totp_policy_required?: boolean;
}

/**
 * GET /api/login/totp: who the identity provider verified for the post-SSO
 * second factor this browser holds. Exactly one of email (verified only) and
 * subject is present.
 */
export interface PendingSecondFactor {
  provider: string;
  email?: string;
  subject?: string;
}

export interface TOTPEnrollResponse {
  secret: string;
  otpauth_uri: string;
  recovery_codes: string[];
}

/** A registered passkey, secret-free (public key stays server-side). */
export interface WebAuthnCredentialView {
  id: string;
  name: string;
  created_at: string;
  last_used_at?: string;
  backed_up: boolean;
  transports?: string[];
  aaguid?: string;
}

export interface WebAuthnRegisterBeginResponse {
  challenge_id: string;
  publicKey: PublicKeyCredentialCreationOptionsJSON;
}

export interface WebAuthnLoginBeginResponse {
  challenge_id: string;
  publicKey: PublicKeyCredentialRequestOptionsJSON;
}

export interface WebAuthnCredentialResponse {
  credential: WebAuthnCredentialView;
}

export interface WebAuthnCredentialsResponse {
  credentials: WebAuthnCredentialView[];
}

export interface SSOProvider {
  id: string;
  display_name: string;
}

export interface Metrics {
  cpu_percent?: number;
  load1?: number;
  load5?: number;
  load15?: number;
  memory_total?: number;
  memory_used?: number;
  swap_total?: number;
  swap_used?: number;
  disk_total?: number;
  disk_used?: number;
  disks?: DiskMount[];
  net_rx_bytes?: number;
  net_tx_bytes?: number;
  net_rx_speed?: number;
  net_tx_speed?: number;
  uptime_seconds?: number;
  collected_at?: string;
}

export interface HostFacts {
  hostname?: string;
  os?: string;
  platform?: string;
  platform_version?: string;
  kernel_version?: string;
  kernel?: string;
  arch?: string;
  cpu_cores?: number;
  cpu_model?: string;
  cpu_mhz?: number;
  cpu_bogomips?: number;
  cpu_flags?: string[];
  memory_total?: number;
  swap_total?: number;
  virtualization?: string;
  init_system?: string;
  flash_storage?: boolean;
  tcp_congestion?: string;
  default_qdisc?: string;
  mptcp_disabled?: boolean;
  ipv4_forwarding?: boolean;
  users?: HostUserSummary[];
  boot_time?: string;
}

export interface NodeGeo {
  country?: string;
  region?: string;
  city?: string;
  lat?: number;
  lon?: number;
  ip?: string;
  asn?: number;
  as_org?: string;
  provider?: string;
  source?: "operator" | "auto" | string;
  updated_at?: string;
}

// NodeInventory mirrors the operator-registered provenance/quality metadata on
// the node model. E.g. "98% pure, high quality" IP purity notes kept in the
// fleet inventory. Purely informational; nothing branches on it.
export interface NodeInventory {
  purity_percent?: number;
  quality?: string;
  notes?: string;
}

export interface AgentDebugPolicy {
  enabled: boolean;
  collect: boolean;
  updated_at?: string;
}

export interface AgentLaunchConfig {
  allow_exec?: boolean;
  allow_root_exec?: boolean;
  no_exec?: boolean;
  allow_terminal?: boolean;
  terminal_transport?: "poll" | "stream" | string;
  ssh_alerts?: boolean;
  singbox_discover?: boolean;
  singbox_bin?: string;
  updated_at?: string;
}

/**
 * One enrolment decision: may this capability act on this node.
 *
 * Three states, and the third one carries its weight. No record means nobody
 * has decided, and the capability's own default applies. "excluded" means
 * somebody looked and said no, and `reason` is why - a NAT box with no exposed
 * port is not waiting its turn, it is deliberately out until port forwarding
 * exists. `enforced` says whether the decision currently bites, so a capability
 * that is declared but not yet live cannot be mistaken for a guarantee.
 */
/** One declared capability. `enforced` says whether a decision about it
 *  currently bites; `mutates` is why it is opt-in (it changes the machine). */
export interface KnownCapability {
  id: string;
  enforced: boolean;
  mutates: boolean;
}

/**
 * One capability's effective answer for one node: what the gate would decide
 * right now, and where that answer came from.
 *
 * `source` matters. A node can be allowed with no explicit record at all,
 * because its own older configuration already says so - a machine with sing-box
 * discovery switched on is in scope for sing-box management without anyone
 * enrolling it. Showing that as "not decided" would read as blocked.
 */
/**
 * One capability's gate, and what it would do to this fleet.
 *
 * `allow_count` / `refuse_count` are resolved as if the gate were live, whether
 * or not it is. Enforcing a capability that cannot derive an answer refuses
 * every node with no explicit enrolment, which on a fresh table is the whole
 * fleet, so the number has to be visible before the switch rather than
 * discovered after it.
 */
export interface CapabilityImpact {
  capability: string;
  enforced: boolean;
  mutates: boolean;
  derived: boolean;
  allow_count: number;
  refuse_count: number;
  refused?: Array<{ node_id: string; name?: string; reason?: string }>;
}

export interface NodeCapabilityEffective {
  capability: string;
  enforced: boolean;
  mutates: boolean;
  allowed: boolean;
  source: "record" | "derived" | "default";
  reason?: string;
  state?: "enrolled" | "excluded";
  record_reason?: string;
  actor_id?: string;
  updated_at?: string;
}

export interface NodeCapability {
  node_id: string;
  capability: string;
  state: "enrolled" | "excluded";
  reason?: string;
  actor_id?: string;
  /** Absent until an operator enrolls or excludes the node. */
  updated_at?: string;
  enforced: boolean;
}

export interface AgentRuntimeConfig {
  allow_exec?: boolean;
  allow_root_exec?: boolean;
  no_exec?: boolean;
  allow_terminal?: boolean;
  terminal_transport?: "poll" | "stream" | string;
  task_sandbox?: string;
  task_sandbox_features?: string[];
  task_sandbox_warning?: string;
  ssh_alerts?: boolean;
  singbox_discover?: boolean;
  singbox_bin?: string;
  reported_at?: string;
}

/** The node status vocabulary the control plane derives; see `Node.status`. */
export type NodeStatus = "never_reported" | "online" | "degraded" | "offline" | "disabled";

export interface Node {
  id: string;
  display_name?: string;
  slug?: string;
  labels?: Record<string, string>;
  pillar_roles?: string[];
  reachability_spec?: NodeReachabilitySpec | null;
  lattice_identity_uuid?: string;
  name: string;
  comment?: string;
  tags?: string[];
  role?: string;
  inventory?: NodeInventory | null;
  public_ip?: string;
  public_ipv6?: string;
  internal_ip?: string;
  internal_ipv6?: string;
  agent_version?: string;
  online: boolean;
  /**
   * What the control plane actually knows about contact: "online" | "offline"
   * | "never". `online` cannot express the last one, so a node that has never
   * reported is indistinguishable from one that died. Derive display state
   * through `nodeHealth` in `@/lib/status` rather than reading either directly.
   */
  reachability?: "online" | "offline" | "never";
  /**
   * The one word the control plane derives for this node (lattice-server
   * node_status.go): never_reported, online, degraded, offline, disabled.
   * Every renderer reads it through `@/lib/nodeStatus`; `online` and
   * `reachability` stay for older servers and say less, never otherwise.
   */
  status?: NodeStatus;
  /** When the node entered `status`; absent when the server does not know. */
  status_since?: string;
  /** One sentence naming the evidence behind `status`. */
  status_reason?: string;
  /**
   * What the machine says about itself with every report (lib/nodeLevel); all
   * absent from an older server or agent. It sets this, the console cannot.
   */
  agent_level?: string;
  /** The items it does not report or accept, by the server's names. */
  agent_withheld?: string[];
  /** Orders were stopped by hand on the machine itself. */
  agent_frozen?: boolean;
  /** Of agent_withheld, what nobody has accepted yet. */
  agent_withheld_unaccepted?: string[];
  disabled?: boolean;
  agent_source_allowlist?: string[];
  token_last_used_at?: string;
  last_seen?: string;
  metrics?: Metrics;
  host_facts?: HostFacts;
  assessment?: NodeEnvironmentAssessment | null;
  assessment_interval_hours?: number;
  geo?: NodeGeo;
  agent_debug?: AgentDebugPolicy;
  agent_launch?: AgentLaunchConfig | null;
  agent_runtime?: AgentRuntimeConfig | null;
  /** The agent's account of its work loop (node-agent 0.3.10 and later); absent before. */
  loop_health?: AgentLoopHealth | null;
  ip_config?: NodeIPConfig | null;
  group_ids?: string[];
  /**
   * The monitor kinds this node's agent runs (design 29 M2a): the effective
   * list, so an agent older than M2a reads ["http", "tcp"]. Absent from a
   * server older than M2a, which is how the console knows not to offer the
   * M2a check fields.
   */
  probe_methods?: string[];
  /** Kinds the agent implements but this host refuses, each with a reason code ({"icmp": "icmp_not_permitted"}). */
  probe_refusals?: Record<string, string>;
  /** What the agent last reported about its beacon responder (design 29 M2b); absent for an agent that reports nothing. */
  beacon?: BeaconFacts | null;
}

/** One work loop step's outcome, by the agent's clock. */
export interface AgentLoopStep {
  last_ok_at?: string;
  last_error_at?: string;
  last_error?: string;
  consecutive_errors?: number;
}

/** A problem the server derived from loop health. */
export interface AgentLoopProblem {
  kind: "stalled" | "linechain_blocked" | "step_stale" | "results_dropped" | string;
  step?: string;
  /** This server's clock. */
  since: string;
  /** An English sentence; the console words the kind itself. */
  reason: string;
  /** It degrades the node's status. */
  degrades?: boolean;
  /** It opens agent.stalled. */
  pages?: boolean;
}

/**
 * Loop health as the agent sent it on its last beat. Every instant except
 * received_at and the problems' since is the agent's clock: the age of an
 * instant t is (collected_at - t) + (now - received_at), so a skewed node
 * still reads correctly.
 */
export interface AgentLoopHealth {
  started_at: string;
  cycle_started_at?: string;
  cycle_completed_at?: string;
  cycle_duration_ms?: number;
  step?: string;
  step_since?: string;
  linechain_blocked?: string;
  linechain_blocked_since?: string;
  steps?: Record<string, AgentLoopStep>;
  task_busy_since?: string;
  monitor_results_queued?: number;
  monitor_results_dropped?: number;
  watchdog?: boolean;
  collected_at: string;
  received_at: string;
  problems?: AgentLoopProblem[];
}

export type IncidentState = "pending" | "open" | "acknowledged" | "resolved";
export type IncidentSeverity = "info" | "warning" | "critical";

/** One problem on one subject (lattice-server incidents.go). */
export interface Incident {
  /** "pending:<key>" for a derived pending incident. */
  id: string;
  key: string;
  /** The open event type (lib/incidentSeverity). */
  kind: string;
  recovery_kind?: string;
  severity: IncidentSeverity | string;
  state: IncidentState | string;
  node_id?: string;
  node_name?: string;
  monitor_id?: string;
  subject?: string;
  title?: string;
  detail?: string;
  since?: string;
  first_opened_at?: string;
  opened_at?: string;
  resolved_at?: string;
  updated_at?: string;
  acked_by?: string;
  acked_at?: string;
  snoozed_by?: string;
  snoozed_until?: string;
  snoozed?: boolean;
  /** What the phone was last told: "open", "resolved", or nothing yet. */
  notified?: "open" | "resolved" | "";
  notified_at?: string;
  open_notified_at?: string;
  owed_open?: boolean;
  owed_recovery?: boolean;
  /** The message that the incident became critical has not gone out (criticalNoticeOwed). */
  owed_raise?: boolean;
  /** The last reason a message about it was held. */
  suppressed?: string;
  suppressed_at?: string;
  flaps?: number;
  flapping?: boolean;
  /** Rule id ("" for the no-rules broadcast) to when it was escalated. */
  escalated?: Record<string, string>;
  no_escalate?: boolean;
  /** The active maintenance window covering its node. */
  maintenance?: string;
  maintenance_id?: string;
  /** When a pending incident opens if its condition holds. */
  opens_at?: string;
  /**
   * What the incident is about on its node, who depends on it and what is
   * wrong with it. Left out by a server from before design 35 S2, for the
   * kinds that have no such subject, and for a caller who may not read it.
   * Read them through views/fleet/attentionModel only.
   */
  subject_kind?: "service" | "certificate" | "control" | (string & {});
  subject_id?: string;
  affects?: IncidentAffects;
  advice?: string;
  /** systemd's word for how the service ended, or "exit status N". */
  result?: string;
  /** Rounded to two digits by the agent. */
  restarts?: number;
  /** Whole days until the certificate expires; negative once it has. */
  days_left?: number;
}

/** Who depends on the subject of an incident. */
export interface IncidentAffects {
  status: "named" | "none" | "unknown" | (string & {});
  items: IncidentAffected[];
}

export interface IncidentAffected {
  kind: "hostname" | "service" | "capability" | (string & {});
  name: string;
  /** The entity it leads to: a service, a certificate, or a catalogue kind for a capability. */
  id: string;
}

export interface IncidentListResponse {
  incidents: Incident[];
  /** Active maintenance windows the caller may see. */
  windows: MaintenanceWindow[];
  /** Incidents survive a restart (the server runs the bolt hot store). */
  durable: boolean;
  now: string;
}

export interface IncidentListQuery {
  state?: string;
  node_id?: string;
  limit?: number;
}

export interface MaintenanceWindow {
  id: string;
  name: string;
  reason?: string;
  node_ids?: string[];
  group_ids?: string[];
  starts_at: string;
  ends_at: string;
  created_by?: string;
  created_at: string;
  updated_at: string;
}

export interface MaintenanceWindowInput {
  id?: string;
  name: string;
  reason?: string;
  node_ids?: string[];
  group_ids?: string[];
  /** Absent starts now (a new window) or keeps the start (an edit). */
  starts_at?: string;
  ends_at: string;
}

// NodeDeletePlanView mirrors the server's nodeDeleteSummary wire DTO returned by
// both POST /api/nodes/delete/plan (mutated=false, a dry-run preview) and
// POST /api/nodes/delete (mutated=true, the applied cascade). Every count is the
// number of dependent records the hard-delete touched (stripped or removed).
export interface NodeDeletePlanView {
  node_id: string;
  node_name: string;
  found: boolean;
  mutated: boolean;
  tasks_stripped: number;
  tasks_deleted: number;
  task_results: number;
  ddns_profiles: number;
  machine_profiles: number;
  nft_inputs: number;
  dns_deployments: number;
  net_policies: number;
  net_peer_rules_stripped: number;
  group_policy_rules_stripped: number;
  group_policy_scopes_stripped?: number;
  geo_routing_stripped: number;
  geo_routing_deleted: number;
  agent_update_policies: number;
  proxy_node_profiles: number;
  proxy_usage_snapshots: number;
  monitors_stripped: number;
  monitor_results: number;
  log_sources: number;
  groups: number;
  approvals: number;
  tunnels: number;
  guard_reality_snapshots: number;
  guard_bindings: number;
  managed_lines: number;
  line_chain_attempts_released: number;
  line_chain_definitions_deleted: number;
  line_chain_targets_drifted: number;
  line_chain_lease_conflicts: number;
  terminal_sessions: number;
  proxy_drift_cleared: number;
  log_store_purged: number;
  log_store_purge_errs: number;
}

// NodeIPConfig is the operator-owned, per-node override for how the agent
// determines its public IPs. An empty/absent mode means "no override".
export interface NodeIPConfig {
  mode?: "" | "auto" | "static" | "resolver" | "script";
  static_ipv4?: string;
  static_ipv6?: string;
  resolvers?: string[];
  script?: string;
  script_sha256?: string;
  updated_at?: string;
}

export interface NodeGeoView {
  id: string;
  name: string;
  tags?: string[];
  role?: string;
  online: boolean;
  /** The same derived status the node view carries; see `Node.status`. */
  status?: NodeStatus;
  status_since?: string;
  status_reason?: string;
  disabled?: boolean;
  public_ip?: string;
  public_ipv6?: string;
  internal_ip?: string;
  internal_ipv6?: string;
  wireguard_ip?: string;
  host_facts?: HostFacts;
  agent_runtime?: AgentRuntimeConfig | null;
  geo?: NodeGeo;
}

export interface NodeGeoInput {
  country?: string;
  region?: string;
  city?: string;
  lat?: number;
  lon?: number;
  asn?: number;
  as_org?: string;
  provider?: string;
}

export interface NodeGeoResolveResult {
  node_id: string;
  ip?: string;
  status: "updated" | "skipped_existing" | "no_public_ip" | "resolver_disabled" | "lookup_failed" | "store_failed" | "not_found" | string;
  message?: string;
  node?: NodeGeoView;
  geo?: NodeGeo;
}

export interface NodeGeoResolveResponse {
  results: NodeGeoResolveResult[];
}

export interface EnrollTokenResponse {
  node_id: string;
  token: string;
  server_url: string;
  command: string;
  commands?: Record<string, string>;
  agent_launch?: AgentLaunchConfig;
}

/**
 * GET /api/tasks/counts: the queue's health as numbers, counted by the server
 * over the tasks the caller may read. queued, running and stalled count task
 * rows by status (each equals the total of GET /api/tasks?status=<same>);
 * failed_24h and finished_24h count runs (a root task with its reruns) whose
 * outcome settled in the 24 hours before generated_at. Servers before
 * alpha-0.2.2a101 answer 404.
 */
export interface TaskCounts {
  /** Rows stored as pending before the plugin task host fix; never delivered. */
  pending?: number;
  queued: number;
  running: number;
  stalled: number;
  failed_24h: number;
  finished_24h: number;
  total: number;
  generated_at: string;
}

export interface TaskView {
  id: string;
  actor_id?: string;
  token_id?: string;
  approval_id?: string;
  targets: string[];
  interpreter: string;
  script_sha256?: string;
  script_size_bytes?: number;
  timeout_sec?: number;
  output_limit?: number;
  // "expired" is derived by the server: the queue deadline passed, so the
  // task was withdrawn and will not be handed to its agent. Distinct from
  // "failed" on purpose - an offline node is not a script that went wrong.
  // "pending" is a row the plugin task host stored before its fix and never
  // delivered; the server lists, counts and cancels it like a queued one.
  status: "queued" | "leased" | "finished" | "failed" | "cancelled" | "expired" | "stalled" | "pending";
  leased_by?: string;
  rerun_of_task_id?: string;
  rerun_of_node_id?: string;
  created_at?: string;
  started_at?: string;
  finished_at?: string;
  // Lease progress, sent only for leased tasks by servers that count
  // attempts. The three scalars summarise a single-target task; target_states
  // carries the same per node for a fan-out. All optional so an older server
  // renders exactly as before.
  attempts?: number;
  max_attempts?: number;
  lease_age_seconds?: number;
  stalled_reason?: string;
  target_states?: Record<string, TaskTargetStateView>;
  /** How the task was queued; list rows from servers since 6a983ee. */
  origin?: TaskOrigin;
}

export type TaskOrigin = "approval" | "rerun" | "direct";

/** The list statuses GET /api/tasks accepts in `status`. */
export type TaskListStatus = TaskView["status"];

/** Query parameters GET /api/tasks honours; any of them selects the envelope. */
export interface TaskListParams {
  status?: TaskListStatus | TaskListStatus[];
  /** RFC 3339 with Z: rows whose last change is at or after it. */
  since?: string;
  node_id?: string;
  origin?: TaskOrigin | TaskOrigin[];
  /**
   * Rows queued by one approval. Sent only with `limit`, and the caller keeps
   * only rows whose approval_id matches: a server without the filter pages
   * every task instead of narrowing them.
   */
  approval_id?: string;
  limit?: number;
  offset?: number;
}

export interface TaskListResponse {
  tasks: TaskView[];
  total: number;
  limit: number;
  offset: number;
}

export interface TaskTargetStateView {
  status: "queued" | "leased" | "finished" | "failed" | "stalled";
  attempts?: number;
  max_attempts?: number;
  lease_age_seconds?: number;
  stalled_reason?: string;
}

export interface TaskScriptRevealResponse {
  ok: boolean;
  id: string;
  interpreter: string;
  script: string;
  script_sha256?: string;
  script_size_bytes?: number;
}

export interface TaskResult {
  /** Present on omit_output rows: the size of the body that was not sent. */
  stdout_bytes?: number;
  stderr_bytes?: number;
  /**
   * The first non-blank stderr line, sent with omit_output by servers that
   * have it, so a row can say why a run failed without the body.
   */
  stderr_head?: string;
  task_id: string;
  lease_id?: string;
  node_id: string;
  exit_code?: number;
  stdout?: string;
  stderr?: string;
  error?: string;
  started_at?: string;
  finished_at?: string;

  /**
   * How the agent was configured when this result was recorded, pinned by the
   * server at that moment. Absent for results predating the pin, and for nodes
   * that had never reported a posture - absence means unknown, not "root".
   */
  exec_context?: {
    sandbox?: string;
    non_root?: boolean;
    root_exec?: boolean;
    exec_disabled?: boolean;
    reported_at?: string;
  };
}

export interface TerminalSession {
  id: string;
  node_id: string;
  actor_id?: string;
  token_id?: string;
  shell?: string;
  cols?: number;
  rows?: number;
  status: "pending" | "open" | "closed" | "failed" | string;
  error?: string;
  bytes_in?: number;
  bytes_out?: number;
  created_at: string;
  opened_at?: string;
  closed_at?: string;
  last_seen?: string;
}

export interface TerminalEvent {
  seq: number;
  kind: "output" | string;
  data?: string;
  created_at: string;
}

export interface TerminalEventsResponse {
  session: TerminalSession;
  events: TerminalEvent[];
}

export type ApprovalStatus = "pending" | "approved" | "applied" | "rejected" | "dismissed" | "failed";

/**
 * Why an approved approval has not applied.
 *
 * The control plane derives this (lattice-server, server_approval_waiting.go)
 * and sends it only on approvals whose status is "approved"; every other
 * status already says what it is. The console cannot work it out for itself:
 * whether an apply task was ever queued is not on this wire at all, the node's
 * contact state lives behind another endpoint, and the capability gate and the
 * fleet kill switch have no client-visible projection. A wrong guess here is
 * worse than no explanation, so the server answers.
 *
 * `code` is an open set. A console that meets a code it does not know still
 * renders `reason`, which is the sentence the server wrote.
 */
export interface ApprovalWaitingView {
  code: string;
  /** One sentence in terms of the world: which machine, since when, which task. */
  reason: string;
  /** False for the two states that clear themselves: queued, and running now. */
  blocked: boolean;
  node_id?: string;
  node_name?: string;
  /** The same word the Nodes page shows for this machine. */
  node_status?: NodeStatus;
  node_status_since?: string;
  node_status_reason?: string;
  task_id?: string;
  task_status?: string;
  superseded_by?: string;
  /** The dismiss endpoint accepts this approval as it stands. */
  dismissible?: boolean;
}

export interface ApprovalView {
  id: string;
  node_id: string;
  plugin: string;
  action: string;
  /**
   * The reviewable plan text. Absent on listing rows unless the list was asked
   * for it (include=plan): on a fleet with a thousand applied approvals the
   * plan bodies were nearly all of the bytes. The per-id read
   * (api.approvals.get) and the decision responses always carry it.
   */
  plan?: string;
  /**
   * Hex SHA-256 of the plan text, present on every row. It is the value the
   * approve endpoint checks plan_sha256 against, so a decision can bind to a
   * plan the console never downloaded, and a changed plan shows as a changed
   * hash without the body.
   */
  plan_sha256?: string;
  /** The operation binding's service ("network/lines"), on the kinds that bind one. */
  service?: string;
  /**
   * The operation binding's method ("apply_add", "chain_remove_apply"), on
   * the kinds that bind one. It is what tells a line user add from a remove;
   * lib/approvalKind.ts titles the row by it.
   */
  method?: string;
  status: ApprovalStatus;
  reason?: string;
  stale?: boolean;
  stale_code?: string;
  actor_id?: string;
  token_id?: string;
  token_name?: string;
  approved_by?: string;
  created_at?: string;
  updated_at?: string;
  /**
   * Who rejected this approval and when. Present only when a person or token
   * said no. A rejected row without them was failed by its own task on the
   * node, or retired by the server; `reason` and `stale_code` say which.
   */
  rejected_by?: string;
  rejected_at?: string;
  /** Present only while status is "approved". See ApprovalWaitingView. */
  waiting?: ApprovalWaitingView;
}

export type Approval = ApprovalView;

/**
 * Status breakdown of the approvals a principal can see, from
 * GET /api/network/approvals?count=1. "stale" counts agent-update rows whose
 * plan no longer matches policy, whatever their status column says; "total"
 * counts every row, dismissed included. Keys are open: a newer control plane
 * may add one, and a missing key reads as zero.
 */
export interface ApprovalCounts {
  pending: number;
  approved: number;
  stale: number;
  applied: number;
  rejected: number;
  dismissed: number;
  total: number;
  [status: string]: number;
}

/**
 * A lint result from a plan pre-check. `block` refuses the plan unless the
 * operator explicitly accepts the risk, which the server audits.
 *
 * Shared by every surface that commits the node's single lattice_guard input
 * chain: SSH Guard, Network Guard, and Self-host DNS all compose the same
 * default-drop ruleset and so carry the same lockout risk.
 */
export interface GuardLintFinding {
  code: string;
  severity: "block" | "warn" | string;
  message: string;
}

/**
 * What the control plane knows about a node's knock sequence, without the
 * sequence. Safe to hold in the page and safe for an agent to read.
 */
export interface SSHGuardKnockStateResponse {
  ok: boolean;
  node_id: string;
  /**
   * `installed_superseded`: the arm that carried the sequence was approved
   * and dispatched, and its record was later retired as superseded because
   * nothing had carried the task result back at the time. The record was
   * retired, not the change on the node.
   */
  knowledge: SSHGuardKnockKnowledge;
  /** The server's own sentence for this state. Rendered verbatim. */
  note: string;
  /** Whether a reveal would return anything. */
  revealable: boolean;
  requires_step_up: boolean;
  interactive_only: boolean;
  approval_id?: string;
  applied_at?: string;
  /** Only on `installed` and `installed_superseded`: whether a confirm approval also applied. */
  confirmed?: boolean;
  /** Present when the plan could not be parsed. */
  plan_unreadable?: string;
  port_count?: number;
  seq_timeout_sec?: number;
  open_for?: string;
  ssh_port?: number;
  /**
   * Mid-rotation: the arm kept the previous sequence alive and no confirm
   * has retired it yet, so the knock the operator already holds still works.
   * Omitted otherwise.
   */
  previous_honoured?: boolean;
  /** The node's own report lists the inet lattice_knock table right now. Absent on a server that predates it. */
  gate_present?: boolean;
}

// ── SSH Guard status: posture first, approvals as history ───────────────────
//
// POST /api/sshguard/status. One row per node, driven by what the node
// reports about its own sshd rather than by how its last approval ended. The
// board reads the posture and the knock gate from here; the approvals it
// already polls stay the source for the stage machine and the history line.

/**
 * What the node's own sshd says about who can log in, derived by the server
 * from the facts the agent reports. `secured`: password authentication off,
 * root not permitted by password, and a key path in. `password_open`: sshd
 * accepts passwords. `partial`: passwords off but root may still log in with
 * one, or no key path is shown, so key-only cannot be claimed. `unknown`: the
 * node has not reported sshd facts.
 */
export type GuardSSHPosture = "secured" | "password_open" | "partial" | "unknown";

export interface SSHGuardPostureView {
  state: GuardSSHPosture;
  /** The facts show a key path in; `key_evidence` says which fact backed it. */
  key_access: boolean;
  key_evidence?: "authorized_keys" | "pubkey_authentication" | string;
  /** The server's own sentence for this posture. Rendered verbatim. */
  reason: string;
}

/** One approval as the status row carries it: history, not state. */
export interface SSHGuardApprovalRef {
  approval_id: string;
  status: string;
  /** pending | approved | applied | rejected | dismissed | superseded */
  outcome: string;
  reason?: string;
  created_at: string;
  updated_at: string;
  /** Arm only: the plan claims no confirm is needed (no firewall, key path shown). */
  durable?: boolean;
  gates_firewall?: boolean;
  knock?: boolean;
  confirm_window_sec?: number;
}

export type SSHGuardStatusStage =
  | "idle"
  | "arm_pending"
  | "arm_approved"
  | "arm_failed"
  | "awaiting_confirm"
  | "confirm_pending"
  | "confirm_approved"
  | "confirmed"
  /** A durable hardening-only arm applied: no timer, nothing to confirm. */
  | "hardened"
  | "reverted"
  /** The window closed unconfirmed, yet the node still reports the gate. */
  | "in_force"
  /** An operator gave the gate up on purpose, and no later arm replaced it. */
  | "retired"
  | string;

/** Who gave a node's gate up, when and why. */
export interface SSHGuardRetirement {
  note: string;
  by: string;
  at: string;
}

export interface SSHGuardNodeStatus {
  node_id: string;
  node_name?: string;
  enrolled: boolean;
  /** Decides the row. Derived from `sshd`, never from the approvals. */
  posture: SSHGuardPostureView;
  sshd?: Pick<GuardSSHDFacts, "password_authentication" | "pubkey_authentication" | "permit_root_login" | "ports" | "observed_at">;
  sshd_note?: string;
  reality_collected_at?: string;
  /** The node's report lists the inet lattice_knock table: the gate is on it right now. */
  knock_gate: boolean;
  stage: SSHGuardStatusStage;
  /** The stage records a past attempt on a node that is secured anyway. */
  stage_is_history: boolean;
  revert_armed: boolean;
  revert_deadline?: string;
  actionable_approval_id?: string;
  last_arm?: SSHGuardApprovalRef;
  last_confirm?: SSHGuardApprovalRef;
  /** Set while the retirement of the node's gate holds. */
  retired?: SSHGuardRetirement;
  knock: Pick<SSHGuardKnockStateResponse, "knowledge" | "revealable" | "requires_step_up" | "interactive_only" | "note" | "approval_id" | "confirmed">;
}

export interface SSHGuardStatusResponse {
  ok: boolean;
  /** Only when one node was asked for. */
  node?: SSHGuardNodeStatus;
  nodes: SSHGuardNodeStatus[];
}

export type SSHGuardKnockKnowledge = "installed" | "installed_superseded" | "planned" | "no_knock" | "unknown";

/**
 * One way to open the gate and log in. The server renders these with the same
 * function that writes the arm plan's "How to knock" section.
 */
export interface SSHGuardKnockCommand {
  /** "knock" for the packaged knock client, "bash" for the form that needs nothing installed. */
  id: string;
  /** How to get the tool the command runs; absent when it needs only bash. */
  install?: { platform: string; command: string }[];
  /** One line: the knock, then ssh, joined by &&. */
  command: string;
}

/**
 * The sequence itself. Returned once, to an interactive session that has
 * satisfied a second factor, and never written anywhere but the response.
 */
export interface SSHGuardKnockRevealResponse {
  ok: boolean;
  node_id: string;
  knowledge: string;
  approval_id: string;
  ports: number[];
  seq_timeout_sec: number;
  open_for: string;
  ssh_port: number;
  address: string;
  /** The knock client first, then the bash form; both identical to the arm plan's. */
  commands: SSHGuardKnockCommand[];
  /** The same sentence the state endpoint shows, so a sequence read out of a superseded record carries its caveat. */
  note: string;
  confirmed: boolean;
  /** What a rotation request hands back as rotate_from_sha256. Returned here and nowhere else. */
  sequence_sha256: string;
  /** Mid-rotation: the sequence before this one, still honoured until the confirm applies. */
  previous_ports?: number[];
}

/** @deprecated Use GuardLintFinding; the findings are not SSH-specific. */
export type SSHGuardFinding = GuardLintFinding;

/**
 * Fields the caller omits keep the server's verified defaults, so an ordinary
 * host needs only node_id and ssh_port.
 */
export interface SSHGuardPlanRequest {
  node_id: string;
  ssh_port?: number;
  keep_legacy_port?: boolean;
  mgmt_sources?: string[];
  enable_knock?: boolean;
  out_of_band_fallback?: boolean;
  confirm_window_sec?: number;
  accept_findings?: boolean;
  // Advanced. Each one overrides a verified default on the server rather than
  // merging with it, and each is omitted unless the operator set it.
  gate_ports?: number[];
  knock_ports?: number[];
  /** An nftables timeout literal the server accepts: 15m, 30m, 1h ... 24h. */
  knock_open_for?: string;
  knock_seq_timeout_sec?: number;
  login_grace_time_sec?: number;
  max_auth_tries?: number;
  /** sshd's own "start:rate:full" triple, or a bare "start". */
  max_startups?: string;
  permit_root_login?: string;
  // Rotation. Either field makes the arm keep the sequence the node runs
  // today alive beside the new one until the confirm applies.
  /** The digest the reveal returned as sequence_sha256; the server resolves the installed sequence itself. */
  rotate_from_sha256?: string;
  /** The advanced path, for a node whose sequence the control plane never installed. */
  previous_knock_ports?: number[];
}

/**
 * A Self-host DNS plan carries its lint findings alongside the approval, for
 * the same reason SSH Guard does: the plan replaces the node's whole
 * default-drop input chain, so the reviewer has to see what it would cut off.
 */
export interface DNSPlanResponse {
  approval: ApprovalView;
  findings?: GuardLintFinding[];
}

export interface SSHGuardPlanResponse {
  approval: ApprovalView;
  findings?: SSHGuardFinding[];
}

// ── guard reality ───────────────────────────────────────────────────────────
//
// What a node reports about its own firewall and listeners. The agent posts
// it; the server keeps the newest snapshot per node and serves it in two
// shapes: a fleet summary (counts and timestamps, one call) and a per-node
// detail carrying the listeners themselves. SSH Guard reads both: the summary
// says when a node was last observed, the detail says what sshd listens on.

export interface GuardListener {
  /** tcp | udp */
  protocol: string;
  port: number;
  address?: string;
  process?: string;
}

export interface GuardInterface {
  name: string;
  addresses?: string[];
}

/**
 * What `sshd -T` printed on the node, read by the agent. Absent from the
 * snapshot when the agent predates the field or could not prove it.
 */
export interface GuardSSHDFacts {
  password_authentication: boolean;
  pubkey_authentication: boolean;
  /** The literal value sshd prints: yes, no, prohibit-password, without-password, forced-commands-only. */
  permit_root_login: string;
  max_auth_tries?: number;
  ports: number[];
  listen_addresses?: string[];
  observed_at: string;
}

export interface GuardNodeReality {
  node_id: string;
  listeners?: GuardListener[];
  interfaces?: GuardInterface[];
  managed_sha?: string;
  /** nft tables outside the managed one, as "family name" ("inet lattice_knock"). */
  foreign_tables?: string[];
  nft_version?: string;
  sshd?: GuardSSHDFacts;
  /** Why a current agent could not report sshd facts. */
  sshd_note?: string;
  collected_at: string;
}

/** One row of GET /api/netguard/reality. Timestamps are absent until the node has reported. */
export interface GuardRealitySummary {
  node_id: string;
  node_name?: string;
  /** unknown (never reported) | fresh | stale | withheld (the node does not report it by its own setting) */
  snapshot_status: "unknown" | "fresh" | "stale" | "withheld" | string;
  /** unknown | in_sync | drift | withheld */
  drift_state: string;
  managed: boolean;
  has_binding: boolean;
  collected_at?: string;
  received_at?: string;
  stale_after?: string;
  managed_sha?: string;
  applied_table_sha?: string;
  last_applied_at?: string;
  last_error?: string;
  listener_count?: number;
  interface_count?: number;
  foreign_table_count?: number;
}

export interface GuardRealityListResponse {
  nodes: GuardRealitySummary[];
  next_cursor?: string;
}

/** GET /api/netguard/reality?node_id=: the snapshot itself, or nulls when the node never reported. */
export interface GuardRealityDetail {
  node_id: string;
  snapshot_status: "unknown" | "fresh" | "stale" | string;
  reality: GuardNodeReality | null;
  received_at: string | null;
  stale_after: string | null;
}

export interface GuardRealityDetailResponse {
  node: GuardRealityDetail;
}

export interface AuditEvent {
  id: string;
  at: string;
  actor_id?: string;
  token_id?: string;
  node_id?: string;
  action: string;
  scope?: string;
  decision: "allow" | "deny" | "observe" | string;
  reason?: string;
  correlation_id?: string;
  metadata?: Record<string, unknown>;
}

export interface AuditQueryResponse {
  events: AuditEvent[];
  total: number;
  limit: number;
  offset: number;
  /**
   * How many events the server walked to count `total`. It stops at a cap
   * (200,000), so on a large log `total` counts only the newest `scanned`.
   */
  scanned?: number;
  /** False when the scan stopped at the cap: `total` is then a lower bound. */
  complete?: boolean;
}

export interface AuditAnchorCheckpoint {
  count: number;
  head: string;
}

export interface AuditVerifyResponse {
  enabled: boolean;
  ok?: boolean;
  count?: number;
  head?: string;
  anchored?: boolean;
  anchor_count?: number;
  anchor_head?: string;
  anchor_pending?: AuditAnchorCheckpoint;
  error?: string;
}

/**
 * `tls` opens a TLS session to host:port and reports the certificate's days
 * to expiry; the probe fails once fewer than `threshold_days` remain, so the
 * result log turns red before the certificate lapses rather than after.
 */
export type MonitorType = "tcp" | "http" | "icmp" | "tls" | "beacon" | "dns";

export interface MonitorView {
  id: string;
  name: string;
  type: MonitorType | string;
  target: string;
  interval_sec: number;
  timeout_sec: number;
  /** Only on `tls` monitors: how many days before expiry the probe starts failing. */
  threshold_days?: number;
  /**
   * The node the target is resolved from (icmp, tcp; design 29 M2a); `target`
   * is then the resolution in force now. Fixed once saved.
   */
  target_node?: string;
  /** icmp: echoes per run, 1 to 10; absent or zero reads as 5. */
  packets?: number;
  /** http: the passing statuses, canonical ("200-299,301"); absent reads as 200-399. */
  expect_status?: string;
  /** http: request headers. A secret one carries its name, `secret` and `set`, never its value. */
  headers?: MonitorHeader[];
  /** The origin the secret headers are bound to (scheme://host:port), set by the server. */
  secrets_origin?: string;
  /**
   * dns (design 32 S5a): the name asked, canonical (lower case, no trailing
   * dot); the target is the resolver endpoint (https://host/path, tls://,
   * udp:// or tcp://host).
   */
  dns_name?: string;
  /** dns: A, AAAA, CNAME, TXT, MX or NS; absent reads as A. */
  dns_type?: string;
  /** dns: values every one of which must be in the answer, canonical; absent means any answer of the type passes. */
  dns_expect?: string[];
  /** dns: NXDOMAIN for a name that must not resolve; absent reads as NOERROR. */
  dns_expect_rcode?: string;
  assign_all?: boolean;
  node_ids?: string[];
  enabled: boolean;
  created_at?: string;
  updated_at?: string;
  /**
   * Each assigned node's newest result that this session may see, sorted by
   * node id; empty when the monitor has none. The server sends it with every
   * list, so a monitor's state needs no read of its history.
   */
  latest?: MonitorLatest[];
  /**
   * Set on a monitor the control plane generates ("latency": one per latency
   * probe target). It is changed through its configuration, never deleted on
   * its own; absent on a monitor an operator made.
   */
  managed_by?: string;
  /**
   * The check definition the monitor was expanded from (design 32 D1),
   * absent for any other owner. Its fields are the definition's; it is
   * edited and deleted through the definition.
   */
  check_definition_id?: string;
  /**
   * The optimistic version an edit names (POST /api/monitors/update, design
   * 29 D1). Absent from a server that predates editing, which is how the
   * console knows not to offer it.
   */
  version?: number;
  /** Sources of this check that are paused one by one; they keep their history. */
  paused_node_ids?: string[];
  /**
   * `down` pages when a source fails `alert_after` times in a row (absent reads as down); `off` never pages;
   * `down_and_degraded` (design 29 D13) pages as `down` does and adds path.degraded and path.recovered.
   */
  alert?: MonitorAlertPolicy | string;
  /** Failed runs in a row before `down` pages, 1 to 20; absent or zero reads as 2. */
  alert_after?: number;
  /** The degraded rule's thresholds (design 29 D13); absent, null or a zero field reads as the default. */
  degraded?: MonitorDegradedRule | null;
}

export type MonitorAlertPolicy = "off" | "down" | "down_and_degraded";

/**
 * The degraded rule's four thresholds (lattice-sdk model.MonitorDegradedRule,
 * design 29 D13). A field absent or zero reads as its default: 2 percent,
 * 2 times the 7-day loss, 2 times the 7-day p50, and 30 ms above it.
 */
export interface MonitorDegradedRule {
  loss_percent?: number;
  loss_factor?: number;
  latency_factor?: number;
  latency_margin_ms?: number;
}

/** One request header of an http check (lattice-sdk MonitorHeader). Reads drop a secret's value and set `set`. */
export interface MonitorHeader {
  name: string;
  value?: string;
  secret?: boolean;
  set?: boolean;
}

/** One header operation of an edit, applied in order; a header no operation names is kept. */
export interface MonitorHeaderEdit {
  name: string;
  op: "keep" | "set" | "delete";
  value?: string;
  secret?: boolean;
}

/** The fields POST /api/monitors/update may change (design 29 D1); 409 on a stale version or a generated check. */
export interface MonitorUpdateInput {
  id: string;
  version: number;
  name?: string;
  type?: MonitorType;
  target?: string;
  interval_sec?: number;
  timeout_sec?: number;
  threshold_days?: number;
  packets?: number;
  expect_status?: string;
  /** Header operations; absent leaves the headers as they are. */
  headers?: MonitorHeaderEdit[];
  /** dns: the question and judgement; dns_expect replaces the stored values whole, so [] clears them. */
  dns_name?: string;
  dns_type?: string;
  dns_expect?: string[];
  dns_expect_rcode?: string;
  assign_all?: boolean;
  node_ids?: string[];
  paused_node_ids?: string[];
  alert?: MonitorAlertPolicy;
  alert_after?: number;
  /** Absent keeps the stored rule; an object replaces it whole, so `{}` resets it to the defaults (design 29 D13). */
  degraded?: MonitorDegradedRule;
  enabled?: boolean;
}

/* ---- Check definitions (design 32 D1, D5; lattice-sdk model/check_definitions.go) ---- */

/** A definition's method: a monitor kind, or auto, the control plane's choice per pair (node targets only, design 32 R1). */
export type CheckMethod = MonitorType | "auto";

/** What an operator writes for a check definition. */
export interface CheckDefinitionSpec {
  name: string;
  type: CheckMethod;
  /** The nodes that run it; a tls check runs on the control plane and takes none. */
  sources: TargetSelector;
  /** Target nodes, for tcp, icmp and beacon. */
  targets: TargetSelector;
  /** External targets: URLs for http, host:port for tcp and tls, IPv4 for icmp, resolver endpoints for dns. */
  addresses?: string[];
  interval_sec: number;
  timeout_sec: number;
  packets?: number;
  threshold_days?: number;
  expect_status?: string;
  alert?: MonitorAlertPolicy | string;
  alert_after?: number;
  degraded?: MonitorDegradedRule | null;
  enabled: boolean;
  /** Source to target pairs the check never measures although both ends are in its sets ("Stop measuring this pair"). */
  excluded_pairs?: LatencyPair[];
  /** dns: the question and judgement every expanded monitor carries, as on a MonitorView. */
  dns_name?: string;
  dns_type?: string;
  dns_expect?: string[];
  dns_expect_rcode?: string;
}

export interface CheckDefinition extends CheckDefinitionSpec {
  id: string;
  /** A secret header carries its name, `secret` and `set`, never its value. */
  headers?: MonitorHeader[];
  /** The origins the secret headers were saved for. */
  secrets_origins?: string[];
  version: number;
  created_at: string;
  updated_at: string;
  updated_by?: string;
}

/** What a definition holds now: paths in the set, and targets that left it, kept paused with their runs. */
export interface CheckDefinitionSummary {
  monitors: number;
  paths: number;
  paused_targets: number;
  paused_runs: number;
}

/** One expanded monitor; `in_set` false marks a paused target. */
export interface CheckDefinitionMonitor {
  monitor_id: string;
  method: string;
  target: string;
  target_node?: string;
  in_set: boolean;
  enabled: boolean;
  sources: string[];
  runs: number;
}

export interface CheckDefinitionView extends CheckDefinition {
  summary: CheckDefinitionSummary;
  /** On a read of one definition and after a save. */
  monitors?: CheckDefinitionMonitor[];
}

/**
 * The path set, listed as the built-in check named Fleet mesh. Deprecated
 * (design 32 R1): a migrated server sends `migrated` with the definitions it
 * became, which the list holds as ordinary checks.
 */
export interface CheckFleetMesh {
  name: string;
  enabled: boolean;
  stored: boolean;
  version: number;
  method: string;
  sources: number;
  targets: number;
  paths: number;
  paused_targets: number;
  migrated?: boolean;
  definitions?: string[];
}

export interface CheckDefinitionList {
  definitions: CheckDefinitionView[];
  /** Always sent by a server that has definitions; absent only from the console's own empty answer. */
  fleet_mesh?: CheckFleetMesh;
}

/** The body of a create (no id), an edit (id and version) and a dry run of either. Headers are operations. */
export interface CheckDefinitionSave extends CheckDefinitionSpec {
  id?: string;
  version?: number;
  headers?: MonitorHeaderEdit[];
}

export interface CheckPreviewTarget {
  monitor_id: string;
  /** What the method dials now; empty when nothing can be dialled, and `reason` says why. */
  target: string;
  target_node?: string;
  reason?: string;
  /** The detail behind the reason (a latency endpoint note: udp_only, no_tcp_line, ...). */
  note?: string;
}

export interface CheckPreviewPair {
  /** Empty for a tls check, whose source is the control plane. */
  source: string;
  monitor_id: string;
  /** Why the pair would read unknown (a path reason, including packet_budget); absent when it is measured. */
  reason?: string;
}

/** The server's dry run: exactly what a save of the same body writes and measures. */
export interface CheckDefinitionPreview {
  sources: string[];
  targets: CheckPreviewTarget[];
  pairs: CheckPreviewPair[];
  paths: number;
  measured: number;
  writes: { created: string[]; updated: string[]; paused: string[]; deleted: string[] };
  notes?: Record<string, string>;
  /** Other definitions whose paths the save would pause or resume: the packet budget is shared. */
  also_changes?: string[];
}

/* ---- Paths (design 29 D5): one source probing one target with one method ---- */

export type MonitorWindow = "1h" | "6h" | "24h" | "3d" | "7d" | "14d";
/** `degraded` only from a server that judges it (design 29 D13), which says so with `degraded_at` on the matrix. */
export type PathState = "up" | "degraded" | "down" | "unknown";

/** The loss arm's evidence (lattice-sdk model.PathLossEvidence): shares 0 to 1, and the probes of the hour. */
export interface PathLossEvidence {
  value: number;
  baseline: number;
  trigger: number;
  sent: number;
  lost: number;
}

/** The latency arm's evidence (model.PathLatencyEvidence): the 15-minute p50 and the successful runs in it. */
export interface PathLatencyEvidence {
  p50_ms: number;
  runs: number;
  baseline_ms: number;
  trigger_ms: number;
}

/** Why and since when a path reads degraded (model.PathDegradation); present only while it does. */
export interface PathDegradation {
  /** The first of the two evaluations that entered. */
  since: string;
  /** The last evaluation that found the condition; the evidence is from it. */
  evaluated_at: string;
  /** Absent while the condition holds; the path leaves ten minutes after it. */
  clearing_since?: string | null;
  loss?: PathLossEvidence | null;
  latency?: PathLatencyEvidence | null;
}

export interface PathSourceView {
  node_id: string;
  name: string;
  region?: string;
}

export interface PathTargetView {
  node_id: string;
  name: string;
  region?: string;
  country?: string;
}

export interface PathView {
  /** Source node id; empty for a check the control plane runs (tls). */
  source: string;
  /** The node the target was resolved from, when it is one; empty otherwise. */
  target_node?: string;
  /** The resolved target as the source dials it. */
  target: string;
  monitor_id: string;
  /**
   * Deprecated (design 32 R1): marks the cells of the definitions migrated
   * from the path set, sent for one release. Key a path by its pair instead.
   */
  managed: boolean;
  /** The check definition the cell's monitor was expanded from; absent for a single check. */
  check_definition_id?: string;
  method: string;
  state: PathState | string;
  /** Why the path is unknown, a code; for a degraded path degraded_loss, degraded_latency or degraded_loss_latency; empty when up or down. */
  reason?: string;
  /** Present only while the state is degraded (design 29 D13). */
  degraded?: PathDegradation | null;
  /** Unmeasured figures are null, so a gap reads apart from a zero. */
  p50_ms?: number | null;
  p95_ms?: number | null;
  jitter_ms?: number | null;
  /** Failure share of the runs heard in the window, 0 to 1. */
  loss?: number | null;
  samples: number;
  expected: number;
  /** The same window one period earlier; null when that window heard nothing. */
  prev?: { p50_ms?: number | null; loss?: number | null } | null;
  last_at?: string | null;
}

export interface PathsResponse {
  window: MonitorWindow | string;
  observed_at?: string;
  sources: PathSourceView[];
  targets: PathTargetView[];
  paths: PathView[];
  /**
   * When the degraded evaluator last ran (design 29 D13): null before its first
   * run after a start, and the key absent on a server that does not judge
   * degraded, which is how the console tells the two apart.
   */
  degraded_at?: string | null;
  /** The nodes this session may read whose beacon needs a change plan; always present (often empty) from a server with the monitoring follow-ups. */
  beacon_replans?: BeaconReplan[] | null;
}

/** One bucket of a path series. `n` 0 with `expected` above 0 is a bucket with no data. */
export interface PathBucket {
  /** RFC 3339 (unix seconds are read too). */
  t: number | string;
  n: number;
  expected: number;
  fail: number;
  min_ms?: number | null;
  p50_ms?: number | null;
  p95_ms?: number | null;
  max_ms?: number | null;
  jitter_ms?: number | null;
  loss?: number | null;
  /** Probes sent and lost (every echo of a multi-packet run, one per tcp or http run); zero in buckets written before M2a. */
  sent?: number;
  lost?: number;
  method?: string;
}

export interface PathSeriesResponse {
  /** The check that answered on a node pair: a definition id or a single check's monitor id (design 32 R1). */
  check?: string;
  window: MonitorWindow | string;
  step_seconds: number;
  from: number | string;
  to: number | string;
  method_changes?: { t: number | string; method: string }[];
  buckets: PathBucket[];
  /** The 7-day baseline the path's degraded state is judged on (design 29 D13); null for a tls check, absent before M3. */
  baseline?: PathBaseline | null;
  /** The previous period's p50, present only when asked with compare=previous. */
  previous?: PathPreviousSeries | null;
}

/** model.PathBaseline: the window, the hours with runs in it, the base figures and the triggers. */
export interface PathBaseline {
  from: string;
  to: string;
  hours: number;
  /** Hours at least 24: the path is judged. */
  ready: boolean;
  p50_ms?: number | null;
  loss?: number | null;
  trigger_p50_ms?: number | null;
  trigger_loss?: number | null;
  /** The thresholds in force, defaults filled in. */
  rule?: MonitorDegradedRule | null;
}

/** model.PathPreviousSeries: one p50 per bucket of the series, one span earlier; null where nothing succeeded. */
export interface PathPreviousSeries {
  from: number | string;
  to: number | string;
  offset_seconds: number;
  step_seconds: number;
  p50_ms: (number | null)[];
}

export interface PathSeriesQuery {
  source: string;
  target_node?: string;
  monitor?: string;
  /** With a target node: which check on the pair answers, a definition id or a monitor id; absent, the first. */
  check?: string;
  window: MonitorWindow;
  /** Adds the previous period's p50 (design 29 D13); any other value is refused. */
  compare?: "previous";
}

/** Monitoring history retention (design 29 D4). */
export interface MonitorSettings {
  version: number;
  fine_retention_days: number;
  fine_min_days: number;
  fine_max_days: number;
  coarse_retention_days: number;
  raw_rows_per_path: number;
  paths: number;
  measured_bytes: number;
  projected_bytes: number;
  updated_at?: string;
  updated_by?: string;
}

/* ---- Latency probes (lattice-sdk model/latency.go) ---- */

export type LatencyWindow = "1h" | "24h" | "7d";

export interface LatencyPair {
  source: string;
  target: string;
}

/** The operator's latency probe configuration. A save sends it whole with the version it was read at. */
export interface LatencyProbeConfig {
  /** Off pauses every generated probe and keeps the history. */
  enabled: boolean;
  interval_sec: number;
  timeout_sec: number;
  /** Nodes that run the probes. */
  sources: string[];
  /** Probe every node whose country is set and is not CN. */
  auto_targets: boolean;
  include_targets?: string[];
  exclude_targets?: string[];
  disabled_pairs?: LatencyPair[];
  /** The kind every source probes with (design 29 M2a): "" or "tcp", "icmp", "auto"; empty reads as tcp. */
  method?: string;
  /** Per-source pins over `method`, by source node id. */
  source_methods?: Record<string, string>;
  /** What the generated paths page (design 29 D13): absent or empty reads as off. */
  alert?: MonitorAlertPolicy | string;
  /** Failed runs in a row before a generated path pages down, 1 to 20; absent or zero reads as 2. */
  alert_after?: number;
  /** The degraded rule's thresholds for every generated path; absent reads as the defaults. */
  degraded?: MonitorDegradedRule | null;
  version: number;
  updated_at?: string;
  updated_by?: string;
  /** Set once the path set became check definitions (design 32 R1): it is read only, and they are what to edit. */
  migrated?: { at: string; definitions: string[] } | null;
}

export type LatencyRegion = "outside_mainland" | "mainland" | "unknown";
export type LatencyTargetState = "probed" | "not_probeable" | "paused" | "none";

export interface LatencyProbeNode {
  node_id: string;
  name: string;
  country?: string;
  region: LatencyRegion | string;
  source: boolean;
  target: LatencyTargetState | string;
  /** auto, included, excluded, mainland, region_unknown, auto_off, node_disabled, config_off, pairs_off, no_source. */
  target_reason?: string;
  /** host:port the sources dial. */
  endpoint?: string;
  protocol?: string;
  line_name?: string;
  /** last_known, no_public_address, udp_only, no_tcp_line, no_inventory. */
  endpoint_note?: string;
  monitor_id?: string;
  /** The public IPv4 icmp sources send echoes to; empty when the node has none. */
  icmp_target?: string;
  /** The generated icmp check, while it exists. */
  icmp_monitor_id?: string;
  /** The advertised endpoint beacon sources send to; empty while the node has no applied, enabled beacon (design 29 M2b). */
  beacon_target?: string;
  /** The generated beacon check, while it exists. */
  beacon_monitor_id?: string;
}

export interface LatencyProbePairState {
  source: string;
  target: string;
  /** The operator's switch for the pair. */
  enabled: boolean;
  /** Whether the source runs the probe now. */
  active: boolean;
  monitor_id?: string;
  /** The kind the pair probes with, or would (design 29 M2a). */
  method?: string;
  /** Why an enabled pair is not active because of its source or method (agent_too_old, icmp_not_permitted, not_probeable). */
  reason?: string;
}

export interface LatencyProbePlan {
  config: LatencyProbeConfig;
  /** False while no operator has saved and the defaults hold. */
  stored: boolean;
  default_source_name: string;
  nodes: LatencyProbeNode[];
  pairs: LatencyProbePairState[];
  /** Configured source ids that cannot probe: unknown_node or node_disabled. */
  source_notes?: Record<string, string>;
}

/** One pair over one window or one bucket. Unknown stays absent, never zero. */
export interface LatencyStats {
  samples: number;
  failures: number;
  /** Probes the interval would have produced; expected minus samples is unknown. */
  expected: number;
  p50_ms?: number;
  p95_ms?: number;
  /** Failure share of the probes heard, 0 to 1. */
  loss?: number;
}

export interface LatencyPairRollup {
  source: string;
  target: string;
  monitor_id: string;
  windows: Partial<Record<LatencyWindow, LatencyStats>>;
  latest?: MonitorResult;
}

export interface LatencyRollups {
  generated_at: string;
  interval_sec: number;
  pairs: LatencyPairRollup[];
}

export interface LatencyBucket extends LatencyStats {
  at: string;
}

export interface LatencySeries {
  source: string;
  target: string;
  monitor_id: string;
  window: LatencyWindow;
  bucket_sec: number;
  from: string;
  to: string;
  buckets: LatencyBucket[];
}

export interface MonitorResult {
  monitor_id: string;
  /** Empty on a `tls` result: the server dials those itself, no agent does. */
  node_id: string;
  at: string;
  success: boolean;
  latency_ms?: number;
  error?: string;
  /** `tls`, and `dns` over DoH or DoT: the leaf certificate expiry the probe read, set whenever the handshake completed. */
  cert_not_after?: string;
  /** When the server received it. Well after `at`, the result waited in an agent's buffer. */
  received_at?: string;
  /** A multi-packet run (icmp): echoes sent and lost, and the RTT of each echo that came back, in send order. */
  sent?: number;
  lost?: number;
  rtts_ms?: number[];
  /** Set when the run measured nothing (icmp_not_permitted, destination_refused, agent_too_old): neither up nor down. */
  reason?: string;
  /** dns: the response code's mnemonic (NOERROR, SERVFAIL) and at most 16 answers of the asked type, canonical. */
  dns_rcode?: string;
  dns_answers?: string[];
}

/** One node's newest result for a monitor, and the run it ends. */
export interface MonitorLatest {
  /** Empty on a `tls` monitor: the server dials those itself. */
  node_id: string;
  at: string;
  success: boolean;
  latency_ms?: number;
  error?: string;
  cert_not_after?: string;
  received_at?: string;
  /** Failures in a row ending with this result; 0 after a success. */
  fail_streak: number;
  /** When the current run of passes or failures began. */
  since: string;
  sent?: number;
  lost?: number;
  rtts_ms?: number[];
  /** Set when the newest run measured nothing; the fields above are then the last real outcome. */
  reason?: string;
  reason_at?: string;
  /** dns: what the newest run got back. */
  dns_rcode?: string;
  dns_answers?: string[];
}

export interface MonitorCreateInput {
  name: string;
  type: MonitorType;
  /** Absent when `target_node` is set: the server resolves it. */
  target?: string;
  /** icmp and tcp (design 29 M2a). */
  target_node?: string;
  interval_sec?: number;
  timeout_sec?: number;
  /** `tls` only. */
  threshold_days?: number;
  /** icmp only. */
  packets?: number;
  /** http only. */
  expect_status?: string;
  headers?: MonitorHeader[];
  /** dns only. */
  dns_name?: string;
  dns_type?: string;
  dns_expect?: string[];
  dns_expect_rcode?: string;
  assign_all?: boolean;
  node_ids?: string[];
  alert?: MonitorAlertPolicy;
  alert_after?: number;
  /** Sent only when it differs from the defaults (design 29 D13). */
  degraded?: MonitorDegradedRule;
}

/* ---- The measurement beacon (design 29 D3, wire contract D12; lattice-sdk model/beacon.go) ---- */

/** The limits a node.beacon plan fixes and its hash covers. */
export interface BeaconLimits {
  source_rate_per_second: number;
  min_interval_sec: number;
  packets_per_second_max: number;
}

/** What a node.beacon plan sets. */
export interface BeaconSettings {
  enabled: boolean;
  /** UDP listen port: random in 40000 to 59999 unless the operator chose one from 1024 to 65535. */
  port?: number;
  /** The IPv4 address the agent binds, never the wildcard. */
  bind?: string;
  /** The advertised address:port sources send to, an IPv4 literal. */
  endpoint?: string;
  limits: BeaconLimits;
}

export type BeaconPlanAction = "enable" | "disable" | "change";

/** The body of POST /api/nodes/beacon/plan. A zero or empty field takes the default (enable) or keeps the current value (change). */
export interface BeaconPlanRequest {
  node_id: string;
  action: BeaconPlanAction;
  port?: number;
  bind?: string;
  endpoint?: string;
}

/** One source of a plan's approved set, with the /32s a NetGuard companion admits for it. */
export interface BeaconPlanSource {
  node_id: string;
  name: string;
  source_id: number;
  allow?: string[];
}

/** The NetGuard companion a plan carries when NetGuard manages the node. */
export interface BeaconNetGuardPlan {
  port: number;
  allow: string[];
  notrack: boolean;
  binding_version: number;
  ruleset_sha256: string;
  ruleset: string;
}

export type BeaconExposure = "netguard" | "internet";

/** The document a node.beacon approval carries as its plan, as indented JSON. */
export interface BeaconPlan {
  kind: string;
  node_id: string;
  node_name: string;
  action: BeaconPlanAction | string;
  beacon: BeaconSettings;
  previous?: BeaconSettings | null;
  sources: BeaconPlanSource[] | null;
  exposure: BeaconExposure | string;
  netguard?: BeaconNetGuardPlan | null;
  base_version: number;
}

/** A plan lint result: `block` refuses the plan (409), `warn` is shown and kept. */
export interface BeaconFinding {
  code: string;
  severity: "block" | "warn" | string;
  message: string;
}

export interface BeaconPlanResponse {
  approval: ApprovalView;
  plan: BeaconPlan;
  findings: BeaconFinding[] | null;
}

export interface BeaconRotateResponse {
  node_id: string;
  epoch: number;
}

export type BeaconState = "off" | "pending" | "listening" | "refused_by_node" | "not_listening" | "agent_too_old";
export type BeaconReachState = "pending" | "reachable" | "filtered" | "not_listening" | "no_source";

/** The verdict of the check one source runs after a plan applies. */
export interface BeaconReachability {
  state?: BeaconReachState | string;
  source?: string;
  monitor_id?: string;
  checked_at?: string;
}

/** An agent's report about its responder: off, listening, bind_failed, circuit_open or refused. */
export interface BeaconFacts {
  responder: boolean;
  /** refused_by_node when the agent runs with -no-beacon. */
  refusal?: string;
  state?: "off" | "listening" | "bind_failed" | "circuit_open" | "refused" | string;
  bind?: string;
  port?: number;
  epoch?: number;
  sources?: number;
  last_auth_at?: string;
  error?: string;
}

/** One source of a beacon: approved by the applied plan, using the beacon now, or both. */
export interface BeaconSourceView {
  node_id: string;
  name: string;
  source_id: number;
  approved: boolean;
  current: boolean;
  /** firewall_pending or beacon_source_pending for a current source the plan did not approve. */
  reason?: string;
}

/**
 * A node's beacon needs a change plan (lattice-sdk model.BeaconReplan): the
 * sources that use it now differ from the ones its applied plan approved in
 * a way only an approved plan settles. Nothing re-plans on its own. `request`
 * is the body of the POST /api/nodes/beacon/plan that files it: a change that
 * keeps the port, bind address and endpoint and re-plans the source set (and,
 * under NetGuard, the allow set) from the sources current when it is filed.
 */
export interface BeaconReplan {
  node_id: string;
  name: string;
  /** firewall_pending when NetGuard manages the node, else beacon_source_pending. */
  reason: string;
  /** Sources using the beacon now that the applied plan did not approve, as node ids; only those this session may read. */
  added: string[] | null;
  /** Under NetGuard, approved sources that no longer use the beacon and that NetGuard still admits. */
  removed: string[] | null;
  /** An open node.beacon approval for the node, which may already settle the difference. */
  pending_approval_id?: string;
  request: BeaconPlanRequest;
}

/** GET /api/nodes/beacon?node_id=. It never carries a key. */
export interface BeaconView {
  node_id: string;
  state: BeaconState | string;
  reason?: string;
  applied?: BeaconSettings | null;
  applied_approval_id?: string;
  applied_at?: string;
  epoch?: number;
  rotated_at?: string;
  last_auth_at?: string;
  agent?: BeaconFacts | null;
  reachability?: BeaconReachability;
  exposure?: BeaconExposure | string;
  firewall_pending?: boolean;
  sources: BeaconSourceView[] | null;
  pending_approval_id?: string;
  suggested_port?: number;
  version: number;
  /** Present while the beacon needs a change plan (a server with the monitoring follow-ups; absent before). */
  replan?: BeaconReplan | null;
}

export type RenewalCycle = "" | "monthly" | "quarterly" | "semiannual" | "annual" | "custom_days";

export interface MachineView {
  id?: string;
  node_id: string;
  node_name?: string;
  label?: string;
  online: boolean;
  host_facts?: HostFacts;
  vendor?: string;
  vendor_profile?: MachineVendorView;
  region?: string;
  has_console_url?: boolean;
  has_detail_url?: boolean;
  notes?: string;
  billing_mode?: "" | "recurring" | "free" | "one_time" | string;
  price_cents?: number;
  currency?: string;
  purchased_at?: string;
  renewal_cycle?: RenewalCycle | string;
  cycle_days?: number;
  next_renewal?: string;
  days_until_renewal?: number;
  auto_roll?: boolean;
  remind_days_before?: number[];
  reminders_enabled?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface MachineVendorView {
  id: string;
  name: string;
  url?: string;
  logo_url?: string;
  description?: string;
  created_at?: string;
  updated_at?: string;
}

export interface MachineProfileInput {
  id?: string;
  node_id: string;
  label?: string;
  vendor?: string;
  console_url?: string;
  detail_url?: string;
  clear_console_url?: boolean;
  clear_detail_url?: boolean;
  region?: string;
  notes?: string;
  billing_mode?: "" | "recurring" | "free" | "one_time" | string;
  price_cents?: number;
  currency?: string;
  purchased_at?: string | null;
  renewal_cycle?: RenewalCycle | string;
  cycle_days?: number;
  next_renewal?: string | null;
  auto_roll?: boolean;
  remind_days_before?: number[];
  reminders_enabled?: boolean;
}

export interface MachineVendorInput {
  id?: string;
  name: string;
  url?: string;
  logo_url?: string;
  description?: string;
}

export interface MachineLinkRevealResponse {
  ok: boolean;
  id: string;
  kind: "console" | "detail";
  url: string;
}

export interface RenewalReminderFire {
  machine_id: string;
  node_id: string;
  node_name?: string;
  offset_days: number;
  next_renewal: string;
}

/** What `GET /api/expiring` lists: everything with a date that runs out. */
export type ExpiringKind = "machine_renewal" | "vpn_user" | "share" | "tls_certificate";

/**
 * `overdue` is past its date and renewed by hand, `due` is within seven days,
 * `upcoming` is further out, and `auto` is an auto-roll machine whose date
 * moves by itself (it is charged, so it is never overdue).
 */
export type ExpiringState = "overdue" | "due" | "upcoming" | "auto";

export interface ExpiringItem {
  kind: ExpiringKind | string;
  id: string;
  title: string;
  /**
   * Data only, never words: `<vendor> · <region>` for a machine, the user's
   * name for a VPN user (left out when it equals the title), the Sub-Store
   * record's display name for a share, the target `host:port` for TLS. The
   * console adds the localised kind and quota phrase.
   */
  subtitle?: string;
  due_at: string;
  /** Whole UTC days from today to `due_at`; negative once past. */
  days: number;
  state: ExpiringState | string;
  /** 0 and "" when the object has no price. */
  cost_cents: number;
  currency: string;
  /** Machine renewals only. */
  reminder?: { enabled: boolean; next_offset_days?: number };
  /** A console route that opens the object. */
  href?: string;
  /** VPN users with a quota: bytes used and the quota, so the console writes the phrase. */
  used_bytes?: number;
  quota_bytes?: number;
}

export interface ExpiringTotal {
  currency: string;
  cost_cents: number;
  count: number;
}

export interface ExpiringResponse {
  generated_at: string;
  within_days: number;
  items: ExpiringItem[];
  totals: ExpiringTotal[];
  /**
   * Kinds this session cannot read at all. Names only, never counts: a count
   * of unreadable rows would tell a confined session how big the fleet is.
   */
  hidden_kinds?: string[];
  /** Sent by servers built against the first draft of the contract; ignored. */
  hidden?: number;
}

export interface StepUpResponse {
  ok: boolean;
  grant: string;
  expires_at: string;
  /** Until when the same answer covers orders; absent from a server that never asks before one. */
  order_expires_at?: string;
}

// ─────────────────────────────────────────────────────────────────────────────


// ─────────────────────────────────────────────────────────────────────────────
// Networking: Network Guard (nft), Network Policy (+graph), Self-host DNS,
// Geo-Routing, DDNS, Tunnels, WireGuard. Most mutations go through plan→approve.
// ─────────────────────────────────────────────────────────────────────────────

export type NetRuleAction = "allow" | "deny";
export type NetRuleDirection = "egress" | "ingress";
export type NetRuleProtocol = "tcp" | "udp" | "any";
export type NetEndpointKind = "node" | "cidr" | "domain" | "any" | "group" | "zone";

export interface NetEndpoint {
  kind: NetEndpointKind;
  node_id?: string;
  cidr?: string;
  domain?: string;
  group_id?: string;
  zone_id?: string;
}

export interface NetRule {
  id: string;
  comment?: string;
  action: NetRuleAction;
  direction: NetRuleDirection;
  protocol: NetRuleProtocol;
  ports?: number[];
  remote: NetEndpoint;
  disabled?: boolean;
}

export interface NetPolicyView {
  id: string;
  target_node_id: string;
  target_node_name?: string;
  rules: NetRule[];
  enabled: boolean;
  /** Built from outbound policies by the group plan rather than authored on its own. */
  group_derived?: boolean;
  last_plan_sha?: string;
  last_applied_at?: string;
  last_error?: string;
  updated_at: string;
}

export interface NetPolicyUpsertRequest {
  id?: string;
  target_node_id: string;
  rules: NetRule[];
  enabled: boolean;
}

// --- Grouping (iter-063) ---

export interface GroupSelector {
  match_tags_any?: string[];
  match_roles?: string[];
  match_country?: string[];
  match_continent?: string[];
}

export interface Group {
  id: string;
  name: string;
  slug: string;
  description?: string;
  color: string;
  icon?: string;
  parent_id?: string;
  order: number;
  members?: string[];
  selector?: GroupSelector | null;
  /** Operator-designated leader; must be an explicit member (server-validated). */
  leader_id?: string;
  system?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface GroupRollup {
  total: number;
  online: number;
  offline: number;
  disabled: number;
}

export interface GroupView extends Group {
  resolved_members: string[];
  rollup: GroupRollup;
}

export interface GroupsListResponse {
  groups: GroupView[];
  ungrouped: { resolved_members: string[]; rollup: GroupRollup };
}

export interface GroupUpsertRequest {
  id?: string;
  name: string;
  slug: string;
  description?: string;
  color?: string;
  icon?: string;
  parent_id?: string;
  order?: number;
  members?: string[];
  selector?: GroupSelector | null;
  /** Group leader node id; must be one of `members` (server rejects otherwise). */
  leader_id?: string;
}

export interface GroupNetRule {
  id: string;
  comment?: string;
  action: NetRuleAction;
  direction: NetRuleDirection;
  protocol: NetRuleProtocol;
  ports?: number[];
  remote: NetEndpoint;
  disabled?: boolean;
}

/**
 * A target selector (design 32 D5, lattice-sdk model.TargetSelector): explicit
 * nodes, node groups, the whole fleet, and nodes to leave out. Stored as
 * written, resolved by the server when used.
 */
export interface TargetSelector {
  nodes?: string[];
  groups?: string[];
  all?: boolean;
  exclude?: string[];
}

export interface GroupNetPolicy {
  id: string;
  /** The operator's label; a policy without one is named by its target. */
  name?: string;
  /** Older form of the target, kept as an alias: read as {groups: [scope_group_id]}. */
  scope_group_id: string;
  /** The target, when the policy was written with a selector. */
  scope?: TargetSelector;
  rules: GroupNetRule[];
  enabled: boolean;
  priority: number;
  /** Counts the policy's saves; absent from a server before design 32 R6. */
  version?: number;
  created_at?: string;
  updated_at?: string;
}

export interface GroupPolicyView extends GroupNetPolicy {
  scope_group_name?: string;
  group_rule_count: number;
  /** The effective target: the stored scope, or the one-group selector scope_group_id stands for. */
  target: TargetSelector;
  /** The target resolved now, limited to nodes this session may read. */
  target_node_ids: string[];
  /** The name, or a description of the target. */
  label: string;
  /** For a session confined to some nodes: named or excluded nodes left out of target, scope and label. */
  hidden_target_nodes?: number;
}

/**
 * An outbound policy write. Send `scope`; `scope_group_id` alone is the older
 * form for a one-group target and must agree with `scope` when both are sent.
 */
export interface GroupPolicyUpsertRequest {
  id?: string;
  name?: string;
  scope?: TargetSelector;
  scope_group_id?: string;
  rules: GroupNetRule[];
  enabled: boolean;
  priority: number;
  /** The version the editor read; a stale one answers 409 version_conflict. */
  version?: number;
}

export interface NetPolicyConvertResult {
  group_policy: GroupPolicyView;
  /** The reviewed plan; null when the converted policy is disabled. */
  approval: ApprovalView | null;
}

/** One object that names a node group (GET /api/groups/used-by). */
export type GroupUseKind = "outbound_policy" | "check" | "security_group_binding" | "mesh_rule";

export interface GroupUse {
  kind: GroupUseKind;
  id: string;
  label: string;
  /** "target": the group is what the object applies to; "remote": a rule points at it. */
  role: string;
}

export interface GroupUsedByResponse {
  group_id: string;
  used_by: GroupUse[];
  /** Uses of kinds this session cannot read. */
  hidden: number;
}

export interface GroupPolicyPlanResult {
  affected: { node_id: string; approval_id: string; plan_sha: string }[];
  conflicts: { node_id: string; reason: string }[];
  orphaned: string[];
  selector_impacts?: {
    group_id: string;
    group_name: string;
    uses: string[];
    policy_ids: string[];
    selector?: GroupSelector;
    explicit_member_ids: string[];
    selector_member_ids: string[];
    resolved_member_ids: string[];
  }[];
}

export interface MatrixGroup {
  id: string;
  name: string;
  slug: string;
  color: string;
}

export interface MatrixCell {
  from: string;
  to: string;
  action: "allow" | "deny";
  protocols?: string[];
  ports?: number[];
  rule_count: number;
  mixed: boolean;
}

/** The members one policy leaves out of a matrix row (design 32 S3b). */
export interface MatrixExclusion {
  /** The row's source group; absent in the fleet row. */
  from?: string;
  policy_id: string;
  label: string;
  nodes: { id: string; name?: string }[];
  /** Excluded nodes this session may not read, counted. */
  hidden?: number;
}

/** Policies that target the whole fleet: sent only when one exists. */
export interface MatrixFleetRow {
  cells: MatrixCell[];
  external: number;
  exclusions: MatrixExclusion[];
}

export interface NetPolicyMatrix {
  direction: "egress" | "ingress";
  groups: MatrixGroup[];
  cells: MatrixCell[];
  external: { from: string; rule_count: number }[];
  /** Absent from a server before design 32 S3b. */
  exclusions?: MatrixExclusion[];
  fleet?: MatrixFleetRow;
}

// Design 32 D4: GET /api/nodes/network, what applies to one node.

export type NodeNetworkSectionState = "ok" | "refused";

export interface NodeNetworkSection {
  state: NodeNetworkSectionState;
  /** The scope this session lacks on the node, when refused. */
  scope?: string;
  reason?: string;
}

export interface NodeNetworkRef {
  id: string;
  name?: string;
}

export interface NodeNetworkSecurityGroup {
  id: string;
  name?: string;
  rules: number;
  /** The node group a derived binding comes through (S4); sent only to a caller holding group:read. */
  via?: NodeNetworkRef;
  /** "inactive" for a derived group on a node NetGuard does not manage: a group binding never adopts a node. */
  state?: "inactive";
  reason?: string;
}

export interface NodeNetworkPort {
  source: "selfdns" | "beacon";
  label?: string;
  protocols: string[];
  port: number;
  exposure?: string;
  sources?: number;
}

export interface NodeNetworkInbound extends NodeNetworkSection {
  firewall?: "netguard" | "legacy" | "none";
  binding?: "managed" | "observe" | "none";
  binding_version?: number;
  zones?: NodeNetworkRef[];
  security_groups?: NodeNetworkSecurityGroup[];
  derived_security_groups?: NodeNetworkSecurityGroup[];
  extra_ports?: NodeNetworkPort[];
  legacy_ingress?: { rules: number; state: "applies_legacy" | "ignored_netguard" };
  drift_state?: string;
}

export type NodeNetworkPolicyState = "applies" | "disabled" | "excluded" | "blocked" | "empty";

export interface NodeNetworkPolicy {
  id: string;
  name?: string;
  label: string;
  priority: number;
  enabled: boolean;
  reach: "named" | "group" | "fleet" | "excluded";
  via_groups?: NodeNetworkRef[];
  state: NodeNetworkPolicyState;
  rules: number;
  allow: number;
  deny: number;
  hidden_target_nodes?: number;
}

export interface NodeNetworkNodePolicy {
  enabled: boolean;
  rules: number;
  last_applied_at?: string;
}

export interface NodeNetworkOutbound extends NodeNetworkSection {
  source?: "policies" | "manual" | "orphan" | "none";
  default_drop?: boolean;
  policies?: NodeNetworkPolicy[];
  manual?: NodeNetworkNodePolicy;
  orphan?: NodeNetworkNodePolicy;
}

export interface NodeNetworkAccess extends NodeNetworkSection {
  enrolled?: boolean;
  posture?: string;
  knock_required?: boolean;
  stage?: string;
  stage_is_history?: boolean;
  revert_armed?: boolean;
}

export interface NodeNetworkMesh extends NodeNetworkSection {
  address?: string;
  listen_port?: number;
  endpoint?: string;
  public_key?: boolean;
  ready?: boolean;
  missing?: string[];
  peers?: number;
  /** The scope the peer count needs on every mesh member, when it was refused. */
  peers_refused?: string;
  last_applied?: { approval_id?: string; applied_at: string };
  not_reported?: string[];
}

export interface NodeNetworkGroups extends NodeNetworkSection {
  items?: { id: string; name: string; slug?: string; color?: string }[];
}

export type NodeNetworkOwnerKind = "netguard" | "beacon" | "selfdns" | "legacy_firewall" | "outbound_policy" | "manual_policy" | "sshguard";

export interface NodeNetworkOwner {
  kind: NodeNetworkOwnerKind;
  state: "writes" | "contributes" | "observes" | "refused" | "idle" | "orphan";
}

export interface NodeNetworkRuleset {
  state: "ok" | "none" | "refused" | "error";
  composer?: string;
  sha256?: string;
  /** Only when asked for with rules=1. */
  ruleset?: string;
  scope?: string;
  reason?: string;
}

export interface NodeNetworkTable extends NodeNetworkSection {
  table: string;
  owners?: NodeNetworkOwner[];
  last_writer?: { kind: string; approval_id?: string; applied_at: string };
  compile_now?: NodeNetworkRuleset;
  last_applied?: NodeNetworkRuleset;
  replan_pending?: boolean;
  drift_state?: string;
  /** "knock": the SSH Guard table, whose rules are the knock sequence. */
  rules_withheld?: string;
}

export interface NodeNetworkView {
  node_id: string;
  node_name?: string;
  generated_at: string;
  inbound: NodeNetworkInbound;
  outbound: NodeNetworkOutbound;
  access: NodeNetworkAccess;
  mesh: NodeNetworkMesh;
  groups: NodeNetworkGroups;
  tables: NodeNetworkTable[];
}

export interface NetGraphNode {
  id: string;
  name: string;
  online: boolean;
  geo?: NodeGeo;
}

export interface NetGraphEdge {
  from: string;
  to: string;
  action: string;
  protocol: string;
  ports?: number[];
  direction: string;
  rule_id: string;
}

export interface NetGraphExternal {
  target_node_id: string;
  action: string;
  remote: string;
  protocol: string;
  ports?: number[];
  direction: string;
  rule_id: string;
}

export interface NetPolicyGraph {
  nodes: NetGraphNode[];
  edges: NetGraphEdge[] | null;
  externals: NetGraphExternal[] | null;
}

export type DNSZoneMode = "forward" | "static" | "block";
export type DNSExposure = "mesh" | "public";

/**
 * `coredns` is a daemon Lattice installs and configures through a plan.
 * `external` is one it only observes: a resolver the operator already runs,
 * registered so the console lists it, reads its listeners from the node's
 * guard reality and watches its certificate. An external record can never be
 * planned or published; the server refuses both.
 */
export type DNSEngine = "coredns" | "external";

/**
 * One socket the observed daemon holds. Protocol and port are the operator's
 * claim; `process` is what the node's guard reality reported on that socket
 * when the claim was recorded, and is empty when nothing was listening there.
 */
export interface DNSListener {
  port: number;
  protocol: string;
  /** Process name behind the socket, e.g. `dnsproxy`. Server-recorded, never operator-entered. */
  process?: string;
}

/**
 * The read-time comparison of a recorded listener set with the node's latest
 * guard reality. The server computes it on every read and never acts on it:
 * `findings` are finished sentences, and `status` is `drift` when any listener
 * disagrees, `unknown` when the node has never reported or its report is
 * stale, `ok` otherwise.
 */
export interface DNSDriftView {
  status: "ok" | "drift" | "unknown" | string;
  findings: string[];
  reality_collected_at?: string;
}

export interface DNSRecord {
  name: string;
  type: string;
  value: string;
  ttl?: number;
}

export interface DNSZone {
  suffix: string;
  mode: DNSZoneMode | string;
  upstreams?: string[];
  records?: DNSRecord[];
}

export interface DNSDeploymentView {
  id: string;
  name: string;
  node_id: string;
  node_name?: string;
  engine: DNSEngine | string;
  listen_port: number;
  enable_udp: boolean;
  enable_tcp: boolean;
  exposure: DNSExposure | string;
  zones: DNSZone[];
  /** Public exposure with a forward zone and no allowed clients, stored before the server refused it. */
  open_resolver?: boolean;
  /** `coredns` only: the client networks it answers, rendered as an acl; everyone else gets REFUSED. */
  allowed_clients?: string[];
  hostname?: string;
  /** `external` only: the daemon's sockets, each stamped with the process reality reported. */
  listeners?: DNSListener[];
  /** `external` only: when the daemon's certificate expires, operator-entered. */
  cert_not_after?: string;
  /** `external` only: what the node's latest reality disagrees with. */
  drift?: DNSDriftView;
  /** `external` only: the linked tls checks this session may read (design 32 S5c). */
  cert_checks?: DNSCertCheckView[];
  /** `external` only: the expiry to show, measured by a linked check or typed. */
  cert_expiry?: DNSCertExpiryView;
  publish_ipv4: boolean;
  publish_ipv6: boolean;
  record_ttl?: number;
  ddns_profile_id?: string;
  has_credential: boolean;
  status: string;
  engine_version?: string;
  last_ipv4?: string;
  last_ipv6?: string;
  last_applied_at?: string;
  last_error?: string;
  last_published_at?: string;
  last_publish_error?: string;
  disabled?: boolean;
  created_at: string;
  updated_at: string;
}

/** A tls check linked to an external engine; the measured fields come from its newest handshake. */
export interface DNSCertCheckView {
  monitor_id: string;
  name: string;
  target: string;
  threshold_days: number;
  enabled: boolean;
  cert_not_after?: string;
  measured_at?: string;
}

/**
 * The certificate expiry an external engine's sheet shows: the soonest one an
 * enabled linked check measured, or the date the operator typed.
 */
export interface DNSCertExpiryView {
  not_after: string;
  source: "measured" | "typed" | string;
  monitor_id?: string;
}

export interface DNSMeasureCertResponse {
  deployment: DNSDeploymentView;
  /** The checks this measure created. */
  created: string[];
  /** The checks already on those endpoints that it linked instead. */
  linked: string[];
}

export interface DNSDeploymentBody {
  id?: string;
  name: string;
  node_id: string;
  engine?: DNSEngine | string;
  listen_port?: number;
  enable_udp?: boolean;
  enable_tcp?: boolean;
  exposure?: DNSExposure | string;
  zones: DNSZone[];
  /** `coredns` only: at most 64 CIDRs with no host bits; required for public exposure with a forward zone. */
  allowed_clients?: string[];
  hostname?: string;
  /** `external` only: the sockets the observed daemon owns. At least one is required. */
  listeners?: DNSListener[];
  /** `external` only. */
  cert_not_after?: string;
  publish_ipv4?: boolean;
  publish_ipv6?: boolean;
  record_ttl?: number;
  cf_api_token?: string;
  ddns_profile_id?: string;
  disabled?: boolean;
}

export interface DNSPublishResponse {
  ok: boolean;
  ipv4: string;
  ipv6: string;
  deployment: DNSDeploymentView;
}

export type GeoRoutingStrategy = "geoip" | "all-healthy";

export interface GeoRouting {
  id: string;
  name: string;
  hostname: string;
  node_ids: string[];
  dns_node_ids: string[];
  ttl?: number;
  strategy: GeoRoutingStrategy | string;
  geoip_db_path?: string;
  publish_ns?: boolean;
  ddns_profile_id?: string;
  last_rendered_sha?: string;
  status?: string;
  last_applied_at?: string;
  last_delegated_at?: string;
  last_error?: string;
  created_at: string;
  updated_at: string;
}

export interface GeoRoutingUpsertRequest {
  id?: string;
  name: string;
  hostname: string;
  strategy?: GeoRoutingStrategy | string;
  node_ids: string[];
  dns_node_ids: string[];
  ttl?: number;
  geoip_db_path?: string;
  publish_ns?: boolean;
  ddns_profile_id?: string;
}

export interface GeoRoutingPlanView {
  geo_routing_id: string;
  hostname: string;
  strategy: string;
  config: string;
  sha256: string;
  warnings?: string[];
  continent_choice?: Record<string, string>;
}

export type DDNSProvider = "cloudflare" | "webhook";

export interface DDNSView {
  id: string;
  name: string;
  node_id: string;
  provider: DDNSProvider | string;
  domains: string[];
  enable_ipv4: boolean;
  enable_ipv6: boolean;
  max_retries: number;
  ttl: number;
  /** Seconds between attempts for this profile; 0 means the server default. */
  interval_seconds?: number;
  /** "default" (or absent, for a profile saved before comments), "custom" or "none". */
  comment_mode?: string;
  /** The custom comment template; kept while another mode is selected. */
  record_comment?: string;
  /** "address" (or absent, for a profile saved before record types) or "cname". */
  record_type?: string;
  /** The hostname a cname profile points to; kept while the address type is selected. */
  cname_target?: string;
  has_credential: boolean;
  webhook_url?: string;
  webhook_method?: string;
  last_ipv4?: string;
  last_ipv6?: string;
  /** The CNAME target the server last confirmed in DNS. */
  last_target?: string;
  last_run_at?: string;
  last_error?: string;
  created_at: string;
  updated_at: string;
  /** Only on a save's answer: what will stop or mislead the profile, which the save did not refuse. */
  warnings?: string[];
}

export interface DDNSUpsertRequest {
  /** Present to edit an existing profile; omit to create one. */
  id?: string;
  /** Seconds between attempts; omit for the server default. */
  interval_seconds?: number;
  name: string;
  node_id: string;
  provider: DDNSProvider | string;
  domains: string[];
  enable_ipv4?: boolean;
  enable_ipv6?: boolean;
  max_retries?: number;
  ttl?: number;
  cf_api_token?: string;
  comment_mode?: string;
  record_comment?: string;
  record_type?: string;
  cname_target?: string;
  webhook_url?: string;
  webhook_method?: string;
  webhook_body?: string;
  webhook_headers?: string;
}

export interface TunnelIngress {
  hostname: string;
  service: string;
  path?: string;
}

export interface TunnelView {
  id: string;
  name: string;
  node_id: string;
  tunnel_id: string;
  credentials_file?: string;
  ingress: TunnelIngress[];
  created_at: string;
  updated_at: string;
}

export interface TunnelUpsertRequest {
  name: string;
  node_id: string;
  tunnel_id: string;
  credentials_file?: string;
  ingress: TunnelIngress[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Platform: Plugins, Publishing, Store (KV and Static), Evidence, Notifications, Agent Updates.
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// Plugin UI contributions. The host supports generic declarative views and v2
// sandbox bundles; it never imports plugin-specific dashboard components.
// ─────────────────────────────────────────────────────────────────────────────

export interface PluginNavContribution {
  /** Safe section id. "plugins" aliases to the built-in Platform section; unknown ids create plugin sections. */
  section: string;
  /** Optional display label for custom plugin-created sections. */
  section_title?: string;
  title: string;
  /** Route slug; matches ^[a-z0-9][a-z0-9/_-]{0,64}$. */
  route: string;
  /** Allow-listed lucide icon name; "" / unknown ⇒ default / skipped. */
  icon?: string;
  /** Required scopes; empty/undefined ⇒ visible to any authenticated user. */
  scopes?: string[];
}

export interface PluginViewSource {
  /** Interface service id, namespaced by its owning plugin. */
  interface: string;
  method: string;
}

export interface PluginViewColumn {
  key: string;
  label: string;
  /** Allow-listed render hint: "" | "copy-secret" | "bytes" | "relative-time" | "badge" | "code". */
  render?: string;
}

export interface PluginViewFormField {
  key: string;
  label?: string;
  /** Allow-listed field kind: "text" | "int" | "select". */
  kind: string;
  options?: string[];
}

export interface PluginViewAction {
  label: string;
  interface: string;
  method: string;
  form?: PluginViewFormField[];
  scopes?: string[];
}

export interface PluginViewContribution {
  /** Route slug; matches ^[a-z0-9][a-z0-9/_-]{0,64}$. */
  route: string;
  title: string;
  /** Allow-listed view kind: v1 primitives plus v2 "sandbox". */
  kind: string;
  source?: PluginViewSource;
  columns?: PluginViewColumn[];
  actions?: PluginViewAction[];
}

export interface PluginManifestUI {
  nav?: PluginNavContribution[];
  views?: PluginViewContribution[];
}

export interface PluginInterfaceContract {
  service: string;
  methods: Array<string | PluginInterfaceMethod>;
  scopes?: string[];
}

export interface PluginInterfaceMethod {
  name: string;
  effect: "read" | "write" | "plan" | string;
  scopes?: string[];
  operator_target_fields?: string[];
}

export interface PluginUIRuntime {
  mode: "sandbox" | string;
  entry_url: string;
  bridge_version: string;
  asset_digest: string;
}

/**
 * Read-only projection of the server's plugin TrustPolicy (TASK-0012).
 * Names only. Never key material. The server emits this object always, with
 * `non_official: false` in the normal case, so absence means "server too old",
 * never "nothing to report".
 */
export interface PluginTrustView {
  non_official: boolean;
  publishers: string[];
  allow_unsigned_host_risk: boolean;
}

export interface PluginView {
  id: string;
  name: string;
  type: string;
  version?: string;
  publisher?: string;
  capabilities: string[];
  /** Lifecycle status: "verified"|"installed"|"active"|"disabled"|"". */
  status?: string;
  /** Convenience flag mirroring (status === "active"). */
  active?: boolean;
  /** UI contributions. Present ONLY when the plugin is active (server nils it otherwise). */
  ui?: PluginManifestUI;
  interfaces?: PluginInterfaceContract[];
  /**
   * The server's gateway deadline in milliseconds, by service and method, for
   * each callable method whose deadline is not the 15 s default. Contributions
   * view only; the plugin bridge waits this long (plus a grace) for the call.
   */
  call_timeouts_ms?: Record<string, Record<string, number>>;
  /** Derived active-only metadata; never includes server filesystem paths. */
  ui_runtime?: PluginUIRuntime;
}

export interface PluginRuntimeStatus {
  plugin_id: string;
  state: "armed" | "stopped" | "failed" | string;
  runner?: string;
  message?: string;
  started_at?: string;
  stopped_at?: string;
  updated_at: string;
}

export type PluginLifecycleStatus = "verified" | "installed" | "active" | "disabled";

export interface PluginInstallationView {
  id: string;
  name: string;
  type: string;
  version?: string;
  entrypoint?: string;
  publisher?: string;
  capabilities: string[];
  artifact_sha256?: string;
  available: boolean;
  status: PluginLifecycleStatus | string;
  runtime?: PluginRuntimeStatus;
  verified_at?: string;
  installed_at?: string;
  activated_at?: string;
  disabled_at?: string;
  created_at: string;
  updated_at: string;
}

export interface PluginManifest {
  id: string;
  name: string;
  type: string;
  capabilities: string[];
  version?: string;
  entrypoint?: string;
  publisher?: string;
  digest_sha256?: string;
  signature_ed25519?: string;
}

export interface PluginVerifyResponse {
  trusted: boolean;
  manifest: PluginManifest;
  artifact_sha256: string;
  capabilities: { name: string; risk: "read" | "write" | "host" | string }[];
}

export interface KVEntry {
  bucket: string;
  key: string;
  value: string;
  updated_at: string;
}

export interface StaticObject {
  bucket: string;
  path: string;
  content: string;
  content_type: string;
  size: number;
  updated_at: string;
}

export type StorageKind = "kv" | "static";

/**
 * One bucket that actually exists, as opposed to one an operator registered.
 *
 * `StorageBucket` is the registered record. A bucket a plugin wrote into
 * without registering has no such record, which is how a console that listed
 * only registered buckets showed nothing while the store held Sub-Store's
 * whole database. `entries` is what the bucket holds, `registered` says
 * whether a bucket record exists, and `reserved` marks a bucket whose name is
 * visible but whose contents the server refuses to serve.
 */
export interface StorageBucketInventoryEntry {
  name: string;
  kind: StorageKind | string;
  entries: number;
  registered: boolean;
  reserved: boolean;
}
export type StorageAccess = "admin" | "read" | "write";

/**
 * A publishing origin says where a published route's bytes come from. The route
 * itself, the host and path it answers on, is the same shape for all of them.
 */
export type PublishingOrigin = "kv" | "static" | "plugin";

/** One published route: a URL the server answers on, and the rules for reading it. */
export interface PublishingRecord {
  id: string;
  origin: PublishingOrigin | string;
  /** The origin's target: a bucket name for kv and static, a share id for plugin. */
  bucket: string;
  hostname: string;
  /** True when the route answers on every hostname rather than one. */
  any_host: boolean;
  path_prefix?: string;
  enabled: boolean;
  expires_at?: string;
  /** Reserved routes cannot be moved or deleted: something outside this server depends on the URL. */
  reserved: boolean;
  share_id?: string;
  /** Set instead of share_id on a read-only row projected from an identity's link; the identity is where it is edited. */
  identity_id?: string;
  /** The scope that gates editing this route, so a control can be disabled rather than 403. */
  admin_scope: string;
}

export interface PublishingRecordList {
  records: PublishingRecord[];
  /**
   * The origins the caller was allowed to look at. An empty records list with a
   * shorter origins list is a permission boundary, not an empty product.
   */
  origins: string[];
}

export interface StorageBucket {
  id: string;
  kind: StorageKind | string;
  name: string;
  display_name?: string;
  description?: string;
  index_document?: string;
  not_found_document?: string;
  created_at: string;
  updated_at: string;
}

export interface StorageBinding {
  id: string;
  kind: StorageKind | string;
  bucket: string;
  hostname: string;
  path_prefix?: string;
  enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface StorageTokenView {
  id: string;
  name: string;
  kind: StorageKind | string;
  access: StorageAccess | string;
  buckets?: string[];
  revoked_at?: string;
  last_used_at?: string;
  created_at: string;
  updated_at: string;
}

export interface StorageTokenCreateResponse extends StorageTokenView {
  token: string;
}

export interface LogSource {
  id: string;
  name: string;
  node_id: string;
  path: string;
  enabled: boolean;
  max_line_bytes: number;
  max_batch_lines: number;
  created_at: string;
  updated_at: string;
  /** Minted and repaired by the server (agent debug, sing-box); it refuses edits and deletes. */
  managed?: boolean;
}

export interface LogSourceUpsertRequest {
  id?: string;
  name: string;
  node_id: string;
  path: string;
  enabled?: boolean;
  max_line_bytes?: number;
  max_batch_lines?: number;
}

export interface LogLine {
  source_id: string;
  node_id: string;
  path: string;
  seq: number;
  offset: number;
  at: string;
  line: string;
  truncated?: boolean;
}

export interface LogQueryResponse {
  lines: LogLine[];
  truncated: boolean;
  next_before_seq?: number;
}

export interface LogSourceStatsView {
  source_id: string;
  node_id: string;
  name: string;
  path: string;
  enabled: boolean;
  lines: number;
  bytes: number;
  first_at?: string;
  last_at?: string;
  last_ingest_at?: string;
  rot_id?: string;
}

export type NotifyKind = "telegram" | "bark" | "discord" | "webhook";

/** How a channel's deliveries are going, decided by the server. */
export type NotifyHealthState = "unknown" | "ok" | "degraded" | "failing";

/**
 * Server-classified failure kinds. The transport error never reaches the
 * console: it embeds the channel credential, and the upstream body is text
 * the remote side chose.
 */
export type NotifyFailureKind =
  | "network"
  | "timeout"
  | "upstream_4xx"
  | "upstream_5xx"
  | "rate_limited"
  | "config_invalid"
  | "unknown";

/** A channel's delivery health, joined in by the server at read time. */
export interface NotifyChannelHealth {
  state: NotifyHealthState | string;
  last_attempt_at?: string;
  last_ok_at?: string;
  last_failure_at?: string;
  last_failure_kind?: NotifyFailureKind | string;
  last_status_code?: number;
  consecutive_failures: number;
  failing_since?: string;
  /** When a critical message this channel failed was last handed to its fallback, and to which channel. */
  last_fallback_at?: string;
  last_fallback_channel_id?: string;
  /** How many critical messages it has handed to its fallback. */
  fallbacks?: number;
}

export interface NotifyChannelView {
  id: string;
  name: string;
  kind: NotifyKind | string;
  config_keys: string[];
  enabled: boolean;
  created_at: string;
  updated_at: string;
  /** Absent from a server older than the outbox. */
  health?: NotifyChannelHealth;
  /** Takes the critical messages this channel fails, at their first failed attempt. */
  fallback_channel_id?: string;
  /** The events a channel's fallback carries, as the server decides them; absent on older servers. */
  critical_event_types?: string[];
}

/** The receipt of one send. */
export interface NotifyAttempt {
  at: string;
  ok: boolean;
  kind?: NotifyFailureKind | string;
  status?: number;
  duration_ms: number;
}

export type NotifyDeliveryOutcome = "planned" | "sent" | "failed" | "no_route" | "suppressed";
export type NotifyDeliveryRole = "primary" | "fallback" | "test";
export type NotifyDeliverySource = "server" | "plugin" | "webhook" | "operator";

/** One message to one channel, from the server's notification outbox. */
export interface NotifyDelivery {
  id: string;
  event_id: string;
  event_type: string;
  source: NotifyDeliverySource | string;
  source_id?: string;
  /** The inbound webhook's own delivery record, for a webhook source. */
  source_ref?: string;
  /*
   * Presentation, computed by the server from event_type at read time
   * (notify_catalogue.go, design-notify-abstraction 13.1). A server before
   * slice P sends none of them; notifyCatalogueModel fills them in then.
   */
  category?: string;
  severity?: NotifySeverity | string;
  recovery?: boolean;
  /** A lucide icon name in kebab case. */
  icon?: string;
  rule_id?: string;
  rule_name?: string;
  channel_id?: string;
  channel_name?: string;
  channel_kind?: string;
  role?: NotifyDeliveryRole | string;
  /** Names of the channels whose failure a fallback delivery stands in for. */
  fallback_for?: string;
  /** The one delivery a channel's critical fallback stands in for; a rule's fallback leaves it empty. */
  fallback_of?: string;
  outcome: NotifyDeliveryOutcome | string;
  /** A fixed server string; the console composes its own words where it can. */
  reason?: string;
  attempts?: NotifyAttempt[];
  next_attempt_at?: string;
  redriven?: boolean;
  title?: string;
  body?: string;
  /** The message was cut to the server's bound (512 byte title, 4 KB body); the channel received this text. */
  truncated?: boolean;
  created_at: string;
  settled_at?: string;
  /** A not-routed row folds later repeats of the same event within the hour: how many, and the latest. */
  repeats?: number;
  last_seen_at?: string;
  /** An incident escalation re-sent at this Bark level. */
  bark_level?: string;
  /** The rule's quiet hours hold it until then. */
  held_until?: string;
  /** The incidents an incident message reports. */
  incident_ids?: string[];
}

export interface NotifyDeliveriesQuery {
  outcome?: string;
  channel_id?: string;
  event_type?: string;
  q?: string;
  limit?: number;
}

export interface NotifyDeliveriesResponse {
  deliveries: NotifyDelivery[];
  /** Rows the outbox holds in all. */
  stored: number;
  /** Whether the history survives a restart (only on the bolt hot store). */
  durable: boolean;
  max: number;
  floor: number;
}

/** The closed severity set of design-notify-abstraction section 3. */
export type NotifySeverity = "info" | "notice" | "warning" | "critical";

/** One event type's presentation (GET /api/notify/catalogue). */
export interface NotifyCatalogueEntry {
  type: string;
  category: string;
  severity: NotifySeverity | string;
  recovery: boolean;
  /** A lucide icon name in kebab case. */
  icon: string;
  /** One English line; the console's fallback label. */
  description: string;
}

/** An entry that covers a family of types, such as plugin.<id>.message; it names the family, not one type. */
export interface NotifyCataloguePattern extends Omit<NotifyCatalogueEntry, "type"> {
  pattern: string;
  type?: string;
}

export interface NotifyCatalogueCategory {
  id: string;
  label: string;
}

/** The presentation catalogue (design-notify-abstraction 13.1); servers before slice P answer 404. */
export interface NotifyCatalogueResponse {
  categories: NotifyCatalogueCategory[];
  types: NotifyCatalogueEntry[];
  patterns: NotifyCataloguePattern[];
  /** Operator-defined inbound webhook types, each with the webhooks entry's fields. */
  webhook_types: NotifyCatalogueEntry[];
}

export interface NotifyChannelTestResponse {
  ok: boolean;
  delivery: NotifyDelivery;
  health: NotifyChannelHealth;
}

export interface NotifyChannelUpsertRequest {
  id?: string;
  name: string;
  kind: NotifyKind | string;
  config: Record<string, string>;
  enabled?: boolean;
  /** Absent keeps the stored fallback, "" clears it. */
  fallback_channel_id?: string;
}

// ── Control-plane witness ────────────────────────────────────────────────────

export type WitnessPhase = "starting" | "watching" | "failing" | "down" | "network_down" | "unknown";

/** The witness's own status file, relayed by the node's agent on its heartbeat. */
export interface WitnessReport {
  version: number;
  config_sha256?: string;
  started_at?: string;
  phase: WitnessPhase | string;
  health_url?: string;
  reference_count?: number;
  interval_seconds?: number;
  hold_seconds?: number;
  last_check_at?: string;
  last_check_ok: boolean;
  last_check_detail?: string;
  last_ok_at?: string;
  failing_since?: string;
  consecutive_failures?: number;
  network_down_since?: string;
  alerted: boolean;
  alerted_at?: string;
  down_since?: string;
  last_push_at?: string;
  last_push_kind?: "down" | "recovery" | string;
  last_push_ok: boolean;
  last_push_error?: string;
  pushes?: number;
  /** The node's clock when its agent read the status file; same clock as the times above. */
  relayed_at?: string;
}

/** A witness plan as the status reads it. */
export interface WitnessApprovalView {
  approval_id: string;
  action: "configure" | "remove" | string;
  status: string;
  reason?: string;
  config_sha256?: string;
  channel_id?: string;
  channel_name?: string;
  key_sha256_prefix?: string;
  created_at: string;
  updated_at?: string;
  /** The URL the plan's config tells the witness to watch: the server's default unless the operator set another. */
  health_url?: string;
}

export interface WitnessNodeView {
  node_id: string;
  node_name: string;
  capable: boolean;
  configured?: WitnessApprovalView;
  pending?: WitnessApprovalView;
  last_failed?: WitnessApprovalView;
  report?: WitnessReport;
  reported_at?: string;
  report_fresh: boolean;
  /**
   * The witness stopped updating its status (its last check is older than
   * three intervals, by the node's own clock) while the agent still relays
   * it: nothing is watching the control plane from this node.
   */
  check_stale: boolean;
  config_matches: boolean;
}

export interface WitnessStatusResponse {
  /** The address a witness watches by default: this server's public URL plus /readyz. A plan may name another (WitnessApprovalView.health_url). */
  health_url?: string;
  /** Why there is no health URL (the server has no public URL). */
  health_url_error?: string;
  nodes: WitnessNodeView[];
  capable_nodes: { node_id: string; node_name: string; online: boolean }[];
  defaults: {
    reference_urls: string[];
    interval_seconds: number;
    hold_seconds: number;
    recover_seconds: number;
    bark_level: string;
    bark_levels: string[];
    key_file: string;
    config_file: string;
    unit: string;
  };
}

export interface WitnessPlanRequest {
  node_id: string;
  remove?: boolean;
  channel_id?: string;
  bark_url?: string;
  reference_urls?: string[];
  bark_level?: string;
  interval_seconds?: number;
  hold_seconds?: number;
  recover_seconds?: number;
  /** Replaces the server's public /readyz: https, the path /readyz exactly, nothing more. Sent only when set. */
  health_url?: string;
}

export interface NotifyTestRequest {
  channel: NotifyKind | string;
  config: Record<string, string>;
  title?: string;
  body?: string;
}

export interface NotifyRuleView {
  id: string;
  name: string;
  event_types?: string[];
  channel_ids?: string[];
  title_template?: string;
  body_template?: string;
  enabled: boolean;
  created_at: string;
  updated_at: string;
  /** Receives the rule's message when every channel above failed it for good. */
  fallback_channel_id?: string;
  /** Effective escalation of unacknowledged critical incidents (defaults included). */
  escalation_off?: boolean;
  escalate_after_minutes?: number;
  escalation_bark_level?: string;
  /** Null when the rule has no quiet hours (the default). */
  quiet_hours?: NotifyQuietHours | null;
}

/** A daily window in a time zone, "HH:MM"; an end not after the start runs past midnight. */
export interface NotifyQuietHours {
  start: string;
  end: string;
  time_zone: string;
}

/**
 * An inbound webhook: an operator-authored entry point that turns an HTTP POST
 * from an outside caller into a notification event the existing rules route.
 *
 * There is no `secret` field here on purpose. The server stores a one-way hash,
 * so the plaintext exists only in the response to create and to rotate
 * (NotifyWebhookSecretResponse). A secret the operator loses is rotated, never
 * recovered, which is the same contract as an access token.
 */
export interface NotifyWebhookView {
  id: string;
  name: string;
  event_type: string;
  title_template: string;
  body_template?: string;
  enabled: boolean;
  /** Server-relative endpoint; join it to the current origin to get the URL. */
  path: string;
  last_used_at?: string;
  created_at: string;
  updated_at: string;
}

/** Create when `id` is absent; edit when present. An edit never rotates the secret. */
export interface NotifyWebhookUpsertRequest {
  id?: string;
  name: string;
  event_type: string;
  title_template: string;
  body_template?: string;
  enabled?: boolean;
}

/** The one and only look at a plaintext secret, from create and from rotate. */
export interface NotifyWebhookSecretResponse extends NotifyWebhookView {
  secret: string;
}

export type NotifyWebhookOutcome =
  | "accepted"
  | "no_route"
  | "rejected"
  | "failed"
  | "partial";

/**
 * One attempt against one webhook. The server keeps a bounded ring per webhook;
 * the durable security record is the audit stream, not this.
 */
export interface NotifyWebhookDelivery {
  id: string;
  webhook_id: string;
  event_type?: string;
  outcome: NotifyWebhookOutcome | string;
  reason?: string;
  title?: string;
  body?: string;
  source_ip?: string;
  fields: number;
  bytes: number;
  channels: number;
  delivered: number;
  test?: boolean;
  created_at: string;
}

export interface NotifyRuleUpsertRequest {
  id?: string;
  name: string;
  event_types?: string[];
  channel_ids?: string[];
  title_template?: string;
  body_template?: string;
  enabled?: boolean;
  /** Absent keeps the rule's fallback, "" clears it, an id sets it. */
  fallback_channel_id?: string;
  escalation_off?: boolean;
  escalate_after_minutes?: number;
  escalation_bark_level?: string;
  /** Absent keeps the rule's quiet hours, null turns them off. */
  quiet_hours?: NotifyQuietHours | null;
}

export interface AgentUpdatePolicy {
  node_id: string;
  enabled: boolean;
  auto_plan: boolean;
  target_version: string;
  binary_url: string;
  sha256: string;
  install_path: string;
  service_name: string;
  last_planned_version?: string;
  last_planned_at?: string;
  last_applied_version?: string;
  last_applied_at?: string;
  last_error?: string;
  /** What the node's last reported update download did; absent until a task result carried a fetch summary. */
  last_fetch?: AgentUpdateFetch | null;
  created_at: string;
  updated_at: string;
}

/**
 * The parsed "lattice-agent-fetch v1" line an agent update script prints on
 * every exit path (design 31, lattice-sdk model.AgentUpdateFetch). It comes
 * from the node: display it, decide nothing on it.
 */
export interface AgentUpdateFetch {
  /** The approval whose task printed the line. */
  approval_id: string;
  target_version?: string;
  /** When the control plane received the task result. */
  at?: string;
  /** In the order the script made them; absent when no fetch ran. */
  fetches?: AgentUpdateFetchAttempt[] | null;
  /** The script's exit status; 0 with stage "done" is an installed binary. */
  exit_code: number;
  /** prepare, fetch, verify, unpack, install or done; accept any other. */
  stage: string;
}

export interface AgentUpdateFetchAttempt {
  /** The source's place in the first pass, from 1; absent on a second-pass fetch. */
  source?: number;
  second_pass?: boolean;
  /** cp, cp.gz, up, or m.<mirror id> for a registry mirror (design 31 S5); accept any other. */
  kind: string;
  /** curl's or wget's exit status, or 124 when timeout stopped wget. */
  exit_code: number;
  /** What this fetch added to its file; on a plan with a chunk manifest, what survived the check after it. */
  bytes: number;
  /** Absent when the node had no usable clock. */
  seconds?: number;
  /**
   * The chunks this fetch wrote that failed the plan's chunk manifest; absent
   * when none did. The script cut the download back to the first of them and
   * never gave this source the second pass.
   */
  bad_chunks?: number;
}

export interface AgentUpdatePolicyUpsertRequest {
  node_id: string;
  enabled: boolean;
  auto_plan: boolean;
  target_version: string;
  /** Empty binary_url + sha256 asks the server to resolve the official GitHub release.
   * Explicit binary_url must be HTTPS with no query string, userinfo, or fragment
   * because it is rendered into the reviewed approval plan.
   */
  binary_url?: string;
  sha256?: string;
  install_path?: string;
  service_name?: string;
}

export interface AgentReleaseInfo {
  repo: string;
  channel?: string;
  latest_tag: string;
  latest_version: string;
  release_url: string;
  artifacts: string[];
  sha256: Record<string, string>;
  candidates?: AgentReleaseCandidate[];
  fetched_at: string;
}

/**
 * One agent binary the control plane holds and can serve to nodes itself, so a
 * node upgrading it does not need egress to the release host. The digest is the
 * same pin the plan carries and the node re-verifies after downloading.
 */
export interface AgentArtifactView {
  version: string;
  os: string;
  arch: string;
  sha256: string;
  size_bytes: number;
  stored_bytes: number;
  updated_at: string;
}

export interface AgentArtifactListing {
  artifacts: AgentArtifactView[];
  stored_bytes: number;
  limit_bytes: number;
  /**
   * False when the server has no plain HTTPS public URL to hand nodes. Stored
   * binaries stay stored and plans quietly keep using the release host, so the
   * console has to say this rather than show a full shelf doing nothing.
   */
  serving_enabled: boolean;
}

export interface AgentArtifactRequest {
  version: string;
  os?: string;
  arch: string;
}

/**
 * What an import answers once the release bytes verify (design 31 S5). With
 * stored false the store was full: the control plane recorded the digest and
 * the chunk manifest, so mirrors and plans can use the version, but it does
 * not serve the bytes itself, and `note` says so. A server from before S5
 * sends neither field, and its import always stored the bytes.
 */
export interface AgentArtifactImportView extends AgentArtifactView {
  stored?: boolean;
  note?: string;
}

// ── Agent download mirrors (design 31 S5, lattice-sdk model/agent_mirrors.go) ──
// A registry change is an approval with plugin and action "agent.mirrors" and
// node_id "" (fleet-wide).

export type AgentMirrorAction = "create" | "change" | "delete";

/**
 * One registry entry: an HTTPS server holding release binaries at
 * <base_url>/<version>/<os>/<arch>/<sha256>. The server stamps the times;
 * everything else is what an approved plan wrote.
 */
export interface AgentMirror {
  /** Lowercase letters, digits and hyphens, at most 31, starting with a letter or digit. */
  id: string;
  name?: string;
  base_url: string;
  /** Node ids and static group ids that try this mirror before the control plane. */
  prefer_for?: string[];
  /** After the control plane for every node it is not preferred for. */
  global?: boolean;
  /** Smaller first within the preferred and the global group; ties go by id. */
  priority: number;
  /** A disabled entry is kept but never listed in a plan. */
  enabled: boolean;
  created_at?: string;
  updated_at?: string;
}

/**
 * One node's source order as the registry makes it, for a version the
 * control plane holds: labels "mirror:<id>", "control-plane" and "upstream",
 * in the order a plan would list them.
 */
export interface AgentMirrorOrder {
  node_id: string;
  name?: string;
  sources: string[];
}

/**
 * What the nodes' last update downloads say about one mirror: how many
 * fetches in them came from it (a node whose second pass went back to the
 * same mirror counts twice), and how many of those fetches wrote a chunk
 * that failed the manifest. Node-reported, for display; it never feeds the
 * order.
 */
export interface AgentMirrorHealth {
  mirror: string;
  fetches: number;
  chunk_failures: number;
}

/** GET /api/nodes/agent-updates/mirrors (node:read). */
export interface AgentMirrorsView {
  mirrors: AgentMirror[];
  revision: number;
  /** The order of every node the caller may read. */
  order: AgentMirrorOrder[];
  /** Ids of open agent.mirrors approvals. */
  pending: string[];
  health: AgentMirrorHealth[];
}

/** Create and change carry the whole entry; delete names it by mirror.id alone. */
export interface AgentMirrorPlanRequest {
  action: AgentMirrorAction;
  mirror: Partial<AgentMirror> & { id: string };
}

/** One node whose order a plan changes, as AgentMirrorOrder labels. */
export interface AgentMirrorOrderChange {
  node_id: string;
  name?: string;
  before: string[];
  after: string[];
}

/**
 * The document an agent.mirrors approval carries as its plan text, pretty
 * printed. The registry changes only when that approval is approved, and a
 * plan made against an older revision is refused as stale.
 */
export interface AgentMirrorPlan {
  kind: "agent.mirrors";
  action: AgentMirrorAction;
  /** The entry as the plan leaves it; for a delete, the entry removed. */
  mirror: AgentMirror;
  /** The entry before a change or a delete. */
  previous?: AgentMirror;
  /** "field: before -> after", where "-" means absent. */
  diff: string[];
  base_revision: number;
  changes: AgentMirrorOrderChange[];
}

export interface AgentMirrorPlanResponse {
  approval: ApprovalView;
  plan: AgentMirrorPlan;
}

export interface AgentReleaseCandidate {
  tag_name: string;
  version: string;
  channel: "stable" | "alpha" | "beta" | "rc" | "prerelease" | string;
  prerelease: boolean;
  latest_for_channel: boolean;
  release_url: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Settings: SSO/OIDC providers, Access Tokens (PATs). Secrets write-only;
// PAT plaintext is one-time-revealed on create.
// ─────────────────────────────────────────────────────────────────────────────

export interface OIDCProviderView {
  id: string;
  display_name: string;
  issuer: string;
  client_id: string;
  has_secret: boolean;
  scopes?: string[];
  allowed_domains?: string[];
  enabled: boolean;
  /** A sign-in through this provider stands in for the local TOTP code. Absent from servers that predate it. */
  skip_local_totp?: boolean;
}

export interface OIDCProviderUpsertRequest {
  id?: string;
  display_name?: string;
  issuer: string;
  client_id: string;
  client_secret?: string;
  scopes?: string[];
  allowed_domains?: string[];
  enabled?: boolean;
  /** Always sent: the server stores false when it is left out. */
  skip_local_totp: boolean;
  /** A fresh step-up grant; the server requires one only to turn skip_local_totp on. */
  step_up_grant?: string;
}

// Result of the "test connection" discovery probe for an OIDC issuer.
export interface OIDCProviderTestResult {
  ok: boolean;
  issuer: string;
  authorization_endpoint?: string;
  token_endpoint?: string;
  error?: string;
}

// Operator user (secret-free projection; the server never returns the password
// hash). username is the login id and. For SSO. Must equal the operator's
// verified IdP email.
export interface UserView {
  id: string;
  username: string;
  scopes: string[];
  /** Nodes this account may reach. Empty means every node. */
  server_allowlist?: string[];
  totp_enabled: boolean;
  has_password: boolean;
  created_at: string;
}

export interface UserCreateRequest {
  username: string;
  scopes: string[];
  server_allowlist?: string[]; // omit or empty for every node
  password?: string; // omit for an SSO-only account (no password login)
}

export interface UserUpdateRequest {
  id: string;
  scopes: string[];
  /**
   * Omit to leave the confinement untouched. Send [] to widen the account back
   * to every node. The server tells the two apart, so a scope edit or password
   * reset that carries no allowlist cannot silently un-confine the account.
   */
  server_allowlist?: string[];
  password?: string; // omit/blank to keep the existing password
  /** Also revoke every API token of the account. Sent only to a server that knows it. */
  revoke_tokens?: boolean;
}

export interface TokenView {
  id: string;
  name: string;
  actor_id: string;
  scopes: string[];
  server_allowlist: string[];
  created_at: string;
  revoked_at?: string;
  /** "automation" (cannot approve or run anything), "break_glass" or absent. */
  tier?: string;
  expires_at?: string;
  // The rest is absent from a server that does not bound tokens.
  /** Works until somebody revokes it. */
  no_expiry?: boolean;
  /** Addresses and prefixes the token is accepted from; empty for any. */
  allowed_networks?: string[];
  last_used_at?: string;
  last_used_address?: string;
}

export interface TokenCreateRequest {
  name: string;
  scopes: string[];
  server_allowlist?: string[];
  tier?: "automation";
  /** 1 to 2160; needed above the automation tier. Sent only to a server that asks for it. */
  ttl_hours?: number;
  allowed_networks?: string[];
}

/** What an account change says about the account's API tokens; absent from an older server. */
export interface AccountTokens {
  /** Those that still work. */
  tokens?: TokenView[];
  tokens_revoked?: number;
}

export interface TokenCreateResponse {
  id: string;
  token: string;
  view: TokenView;
}

// ── proxy users ─────────────────────────────────────────────────────────────

/**
 * A proxy user as GET /api/proxy/users lists it. Field names mirror
 * proxyUserView in the server's server_proxy.go; the has_* flags say whether a
 * credential exists and never what it is. This is the record a core.proxy_user
 * share renders from, and the console reads the list only to offer those
 * records as share targets and to check that the one a share names exists.
 * The vpn-core plugin's Users page manages a different record (VpnUser), so
 * this list is not that page's.
 */
/**
 * One relay line's downstream route (lattice-server server_linechain.go,
 * GET /api/network/lines/chains, proxy:read). The line on `source_node_id`
 * forwards to the line `current.target_line_uuid` on `current.target_node_id`,
 * its exit. A row the principal cannot read both ends of is left out by the
 * server. `status` is planned, applying, applied_unobserved, converged,
 * drifted or failed; `current` is null while the first route is only planned.
 */
export interface LineChainView {
  source_line_uuid: string;
  source_node_id: string;
  status: string;
  current: {
    target_line_uuid?: string;
    target_node_id?: string;
    artifact_digest: string;
    status: string;
  } | null;
  attempt: {
    operation: string;
    candidate_target_line_uuid?: string;
    approval_id: string;
    candidate_artifact_digest?: string;
    status: string;
    error_code?: string;
    error?: string;
  } | null;
  observed_outbound_tag?: string;
  observed_downstream_line_uuid?: string;
  last_error?: string;
}

export interface ProxyUserView {
  id: string;
  name: string;
  enabled: boolean;
  has_uuid: boolean;
  has_password: boolean;
  inbound_ids?: string[];
  traffic_limit_bytes?: number;
  /**
   * Go time.Time under omitempty, which keeps the zero instant: an unset expiry
   * arrives as year 0001. Guard with `isZeroTime` from `@/lib/format` before
   * rendering it as a date.
   */
  expires_at?: string;
  used_bytes: number;
  last_seen_at?: string;
  status: string;
  created_at: string;
  updated_at: string;
}

// ── subscription shares ─────────────────────────────────────────────────────

/**
 * Where a share gets its content. Exactly one of the two shapes is valid and
 * the server refuses the mixed forms, so the UI models it as a discriminated
 * union rather than four optional strings.
 */
export type ShareSource =
  | { kind: "core.proxy_user"; proxy_user_id: string }
  | { kind: "plugin"; plugin_id: string; subscription_id: string };

/**
 * A share as list, create, update and rotate answer it: route facts, never
 * the token. The share URL is a credential for whatever the share publishes,
 * and the operator's rule (2026-10-02) is that a credential reaches a person
 * only after step-up: the token comes from POST .../<id>/reveal
 * (ShareRevealResponse) with a step-up grant. A server from before that rule
 * still sends `token`; nothing here reads it.
 */
export interface SubscriptionShareView {
  id: string;
  slug: string;
  /** Empty or absent from wave 3 on; never read. */
  token?: string;
  source: ShareSource;
  default_format?: string;
  enabled: boolean;
  created_at: string;
  updated_at: string;
  rotated_at?: string;
  expires_at?: string;
  /** The refresh period the link advertises to clients (Profile-Update-Interval), in hours: its own or the default. */
  update_interval_hours?: number;
  /** Created with the explicit flag for a record that reads the identity-less vpn-core export: it hands out every user's credentials. */
  publishes_fleet_credentials?: boolean;
  /**
   * The fleet-feed guard re-run at this read, for an unflagged Sub-Store
   * share: "fleet" when its record now reads the identity-less vpn-core
   * export (edited after the share was made), "unknown" when the server
   * cannot read the record list to check. Absent when clean or flagged.
   */
  fleet_feed_now?: "fleet" | "unknown";
  /** The link's plugin render budget, present once it has rendered since the server started. */
  render_budget?: ShareRenderBudget;
}

/** The body beside a 400 fleet_feed_flag_required: which case refused the share. */
export interface FleetFeedRefusalBody {
  fleet_feed?: "fleet" | "unknown";
  /** The record that reads the export, for "fleet". */
  via?: string;
}

/**
 * A share's plugin render budget. While it is exhausted, a fetch that needs a
 * new render answers the decoy until the budget refills at `per_hour`.
 */
export interface ShareRenderBudget {
  remaining: number;
  burst: number;
  per_hour: number;
  exhausted: boolean;
  /** Renders refused since the server started. */
  refused: number;
  last_refused_at?: string;
}

/** POST /api/subscription-shares/<id>/reveal and POST /api/vpn/users/<id>/link/reveal, after step-up. */
export interface ShareRevealResponse {
  kind: "share" | "identity";
  id: string;
  slug: string;
  token: string;
  /** /sub/<slug>/<token> */
  path: string;
  /** The full URL when the server knows its public address. */
  url?: string;
}

export interface SubscriptionShareCreateRequest {
  slug: string;
  source: ShareSource;
  default_format?: string;
  expires_at?: string;
  /** 0 or absent advertises the default (2 hours); otherwise 1 to 168. */
  update_interval_hours?: number;
  /** Required for a Sub-Store record that reads the identity-less vpn-core export (400 fleet_feed_flag_required otherwise). */
  publishes_fleet_credentials?: boolean;
}

/**
 * Every field is optional and omitting one leaves it alone, which is why
 * clearing an expiry needs its own flag rather than an empty `expires_at`:
 * the server treats "not mentioned" and "remove it" as different requests, and
 * conflating them would make any edit silently un-expire the share.
 */
export interface SubscriptionShareUpdateRequest {
  expires_at?: string;
  clear_expiry?: boolean;
  default_format?: string;
  enabled?: boolean;
  /** 0 returns to the default (2 hours); otherwise 1 to 168. */
  update_interval_hours?: number;
}

/* ------------------------------------------------------------------ */
/* Identity subscription links (lattice-server identity_link_api.go)   */
/* ------------------------------------------------------------------ */

/** The link as every identity view carries it: route facts, never the token. */
export interface IdentityLinkSummary {
  slug: string;
  enabled: boolean;
  issued_at: string;
  rotated_at?: string;
  expires_at?: string;
  update_interval_hours: number;
}

export interface IdentityLinkLine {
  line_hash_id: string;
  node_id?: string;
  node_name?: string;
  line_name?: string;
  protocol?: string;
  reason?: string;
  fix?: string;
  detail?: string;
}

/** GET /api/vpn/users/<id>/link: what the link serves now, never the token. */
export interface IdentityLinkStatus {
  identity_id: string;
  issued: boolean;
  link?: IdentityLinkSummary;
  answer: "nodes" | "placeholder" | "decoy" | string;
  answer_reason: string;
  placeholder?: string;
  subscription_userinfo?: string;
  included: IdentityLinkLine[];
  excluded: IdentityLinkLine[];
  formats: { native: string[]; converted: string[]; convert_available: boolean; fallback?: string };
  /** The last fetch since the server started; memory only on the server. */
  last_fetch?: { at: string; ua_class: string; answer: string };
}

/* ------------------------------------------------------------------ */
/* sing-box connection trace                                           */
/*                                                                     */
/* Wire shapes for /api/trace/*. Field names mirror the Go json tags in */
/* lattice-sdk/model/trace.go exactly; the Go side uses `omitzero` on   */
/* every time.Time, so an absent timestamp is an absent field rather    */
/* than a year-1 instant, and optional here means "was never known".    */
/* ------------------------------------------------------------------ */

/** Verbosity of a sing-box log subscription. Not the node's own log.level. */
export type TraceLevel = "info" | "debug" | "trace";

/** What a capture session selects. An empty field means no constraint. */
export interface TraceFilter {
  user_ids?: string[];
  line_uuids?: string[];
  node_ids?: string[];
  /** Case-insensitive substrings matched against the destination host. */
  dst_patterns?: string[];
}

/**
 * Per-node collection policy: the always-on floor.
 *
 * `raw`, `raw_effective` and `collector` arrive from servers newer than
 * alpha-0.2.2a117 (design 26, R1). An older server sends none of them, and
 * the console then renders as it did before readiness existed; read every one
 * defensively.
 */
export interface TracePolicy {
  node_id: string;
  enabled: boolean;
  level: TraceLevel;
  /** 0 means the agent's own default (design 26 R1); older servers stored 500. */
  budget_lines_per_sec: number;
  clash_api_addr?: string;
  secret_path?: string;
  updated_at?: string;
  /**
   * Raw sing-box lines, switched separately from records. Absent on a policy
   * written before the switch existed: raw lines then follow `enabled`.
   */
  raw?: { enabled: boolean };
  /** Whether raw lines flow under this policy: records on and raw on (or unset). */
  raw_effective?: boolean;
  /** The collector's readiness; absent until a report or a server inference exists. */
  collector?: TraceCollectorView;
}

/**
 * The readiness of a node's sing-box trace collector. The agent sends the
 * first five; `agent_too_old` is inferred by the server from the agent
 * version. A string the console does not know is shown as unknown, never as
 * ready.
 */
export type TraceCollectorState =
  | "off"
  | "ready"
  | "no_clash_api"
  | "secret_unreadable"
  | "stream_failing"
  | "agent_too_old";

/** GET /api/trace/policy `collector`: the agent's report, or the server's inference. */
export interface TraceCollectorView {
  /** A TraceCollectorState, typed loosely so an unknown value survives to the screen. */
  state: string;
  since?: string;
  level?: string;
  clash_api_addr?: string;
  /** "policy" or "config": where the Clash API address came from. */
  addr_source?: string;
  /** One bounded line saying why the state is not ready. */
  detail?: string;
  raw_lines?: boolean;
  lines_per_sec?: number;
  budget_lines_per_sec?: number;
  /** Connections the agent's line budget refused to observe, cumulative since `counters_since`. */
  shed_connections?: number;
  unparsed?: number;
  counters_since?: string;
  /** "agent" or "server". */
  reported_by: string;
  /** Agent clock at the beat that carried this report. */
  collected_at?: string;
  /** Server clock when that beat arrived. */
  received_at?: string;
  /** The node went offline, or no beat arrived for 90 s. */
  stale?: boolean;
  /** The policy or a capture changed after this report. */
  pending?: boolean;
}

export interface TraceSession {
  id: string;
  name: string;
  filter: TraceFilter;
  level: TraceLevel;
  started_at: string;
  expires_at: string;
  ended_at?: string;
  state: string;
  started_by: string;
  correlation_id?: string;
  lines: number;
  records: number;
  /** Lines the agent discarded under budget. Displayed, never hidden. */
  dropped: number;
}

/** One sing-box connection as assembled on the node. */
export interface ConnRecord {
  node_id: string;
  line_uuid?: string;
  line_hash_id?: string;
  inbound_tag?: string;
  inbound_type?: string;

  user_name?: string;
  user_id?: string;
  user_kind?: string;

  log_id: number;
  network?: string;
  src_ip?: string;
  src_port?: number;
  dst_host?: string;
  dst_ip?: string;
  dst_port?: number;

  sniffed_protocol?: string;
  sniffed_domain?: string;
  rule_index?: number;
  rule_text?: string;
  outbound_tag?: string;
  outbound_type?: string;
  chain_edge_uuid?: string;

  started_at: string;
  ended_at?: string;
  duration_ms?: number;
  /** True for a snapshot of a connection that is still running. */
  open?: boolean;

  upload?: number;
  download?: number;
  /** False means the counters were never sampled. It does not mean zero. */
  bytes_known?: boolean;

  close_reason?: string;
  close_error?: string;
  stalled_at?: string;

  core_generation?: number;
  session_ids?: string[];
  hop_path_id?: string;
}

/** One raw sing-box log line kept because a session asked for it. */
export interface TraceLine {
  session_id: string;
  node_id: string;
  seq: number;
  at: string;
  level: string;
  log_id?: number;
  tag?: string;
  message: string;
  raw?: string;
}

/** Identifies one ConnRecord. The log id alone is not unique. */
export interface ConnRecordKey {
  node_id: string;
  core_generation: number;
  log_id: number;
}

/** A connection stitched across machines. */
export interface HopPath {
  id: string;
  confidence: string;
  record_keys: ConnRecordKey[];
  /** Populated only when confidence is ambiguous. */
  candidates?: ConnRecordKey[];
}

export interface TraceConnectionsResponse {
  records: ConnRecord[];
  next_cursor?: string;
  /**
   * How many records the store holds for every node this caller may see,
   * before the operator's own filter narrowed anything. An empty `records`
   * with this at 0 means nothing was ever collected; an empty `records` with
   * this above 0 means the filter matched nothing. Optional because a server
   * that predates the field answers the query without it, and the console
   * must not read a missing field as "nothing collected".
   */
  collected_total?: number;
  /** Start time of the newest record the store holds, absent when it holds none. */
  collected_newest_at?: string;
}

export interface TraceSessionsResponse {
  sessions: TraceSession[];
}

export interface TraceSessionCreateRequest {
  name: string;
  filter: TraceFilter;
  level: TraceLevel;
  ttl_seconds: number;
}

export interface TraceLinesResponse {
  lines: TraceLine[];
  next_seq?: number;
}

export interface TraceSessionDeleteResponse {
  ok: boolean;
  lines_deleted: number;
  records_deleted: number;
}

export interface TracePruneRequest {
  before?: string;
  node_ids?: string[];
  session_ids?: string[];
  close_reasons?: string[];
  dst?: string;
  all?: boolean;
  clear_rollups?: boolean;
}

export interface TracePruneResponse {
  ok: boolean;
  records_deleted: number;
  lines_deleted: number;
  rollups_deleted: number;
}

export interface TracePolicyResponse {
  policies: TracePolicy[];
}

export interface TracePolicyUpsertRequest {
  node_id: string;
  enabled?: boolean;
  level?: TraceLevel;
  budget_lines_per_sec?: number;
  /**
   * Only for servers that report `raw_effective`: alpha-0.2.2a117 decodes
   * this request strictly and answers 400 to a body carrying `raw`.
   */
  raw?: { enabled: boolean };
}

/**
 * The local evidence budgets on the control plane (design 26, R1). Sizes in
 * bytes, durations in seconds.
 */
export interface EvidenceSettings {
  trace_db_max_bytes: number;
  record_ttl_seconds: number;
  line_ttl_seconds: number;
  rollup_5m_ttl_seconds: number;
  raw_source_max_bytes: number;
  /** Counts saves; a save names the version it was read at, and 409 means it moved. */
  version: number;
  updated_at?: string;
  updated_by?: string;
}

export type EvidenceSettingsField = Exclude<keyof EvidenceSettings, "version" | "updated_at" | "updated_by">;

/** GET and POST /api/evidence/settings. */
export interface EvidenceSettingsResponse {
  settings: EvidenceSettings;
  /** False while the server runs on its defaults (and the environment), true once saved. */
  stored: boolean;
  /** Environment variables the stored settings override. */
  env_ignored?: string[];
  /** Inclusive [min, max] per field, as the server checks them. */
  bounds?: Partial<Record<EvidenceSettingsField, [number, number]>>;
}

export interface TraceHopsResponse {
  path: HopPath;
  records: ConnRecord[];
}

/**
 * GET /api/trace/stats. An operator who sees every node gets the whole store;
 * anyone narrower gets `scoped: true` with only the schema and cipher fields,
 * because fleet-wide counts would describe activity outside their allowlist.
 */
export interface TraceStatsResponse {
  scoped?: boolean;
  schema_version?: number;
  records?: number;
  open_records?: number;
  lines?: number;
  oldest_record_at?: string;
  newest_record_at?: string;
  size_bytes?: number;
  max_bytes?: number;
  cipher_enabled?: boolean;
}

/** Universal fact-graph read projection records (Design 34, /api/graph/*). */
export interface GraphEntityRecord {
  id: string;
  kind: string;
  name?: string;
  scope?: string;
  labels?: Record<string, string>;
  declared?: unknown;
  origin: string;
  source: string;
  observed_at: string;
  expires_at?: string;
}

export interface GraphEdgeRecord {
  from: string;
  to: string;
  rel: string;
  seq?: number;
  attrs?: Record<string, string>;
  origin: string;
  source: string;
  observed_at: string;
  expires_at?: string;
}

export interface GraphFactRecord {
  entity: string;
  key: string;
  origin: string;
  source: string;
  status: "fresh" | "unknown";
  value?: unknown;
  observed_at: string;
  expires_at?: string;
}

export interface GraphDriftRecord {
  entity: string;
  key: string;
  reason: "mismatch" | "expired" | "missing_observed";
  declared_value?: unknown;
  observed_value?: unknown;
  observed_at?: string;
  expires_at?: string;
}

export interface GraphCostLine {
  entity: string;
  period: string;
  amount_minor: number;
  currency: string;
  basis: string;
  source: string;
  updated_at: string;
}

export interface GraphCostSummaryRow {
  period?: string;
  currency: string;
  basis?: string;
  total_minor: number;
  line_count: number;
}

export interface GraphSummaryResponse {
  entity_counts: Record<string, number>;
  edge_count: number;
  fresh_facts: number;
  unknown_facts: number;
  drift_count: number;
  cost_period?: string;
  cost_totals?: GraphCostSummaryRow[];
}

/* ------------------------------------------------------------------ */
/* Placement (Design 35 S5, GET /api/placement)                       */
/* ------------------------------------------------------------------ */

export type PlacementWindow = "24h" | "7d";

export type PlacementBasis = "sustained_24h" | "sustained_7d" | "instant" | (string & {});

export type PlacementReachabilityToken = "public_v4" | "public_v6" | "direct" | "port_forward" | "wireguard";

export type PlacementReason =
  | "disabled"
  | "private_level"
  | "observe_level"
  | "frozen"
  | "offline"
  | "never_reported"
  | "no_exec"
  | "unsupported_os"
  | "metrics_withheld"
  | "metrics_missing"
  | "arch_mismatch"
  | "region_mismatch"
  | "reachability_mismatch"
  | "insufficient_memory"
  | "insufficient_cpu"
  | "insufficient_disk"
  | "traffic_unknown"
  | "insufficient_traffic"
  | (string & {});

export interface PlacementReachability {
  mode?: "direct" | "nat_port_mapped" | "nat_outbound_only" | "cgnat_cellular" | (string & {});
  public_v4: boolean;
  public_v6: boolean;
  port_forward: boolean;
  wireguard: boolean;
}

export interface PlacementTraffic {
  state: "ok" | "none" | "refused" | "not_known" | (string & {});
  limit_bytes?: number;
  left_bytes?: number;
  used_bytes?: number;
  reset_day?: number;
  reason?: string;
  scope?: string;
}

export interface PlacementCost {
  state: "ok" | "none" | "refused" | "not_known" | (string & {});
  monthly_cents?: number;
  currency?: string;
  next_renewal?: string;
  reason?: string;
  scope?: string;
}

export interface PlacementNode {
  node_id: string;
  name: string;
  excluded: boolean;
  reason?: PlacementReason;
  reasons?: PlacementReason[];
  basis: PlacementBasis;
  arch?: string;
  region?: string;
  cpu_cores: number;
  free_cpu_cores: number;
  mem_total_bytes: number;
  free_mem_bytes: number;
  disk_total_bytes?: number;
  free_disk_bytes: number;
  reachability: PlacementReachability;
  traffic: PlacementTraffic;
  cost: PlacementCost;
}

export interface PlacementReport {
  as_of: string;
  window: PlacementWindow | (string & {});
  nodes: PlacementNode[];
}

export interface PlacementQuery {
  min_mem_mb?: number;
  min_cpu_cores?: number;
  min_disk_gb?: number;
  min_traffic_gb?: number;
  arch?: string;
  region?: string;
  reachability?: string | readonly PlacementReachabilityToken[];
  window?: PlacementWindow;
}

