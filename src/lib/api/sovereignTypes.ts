import type { ApprovalView } from "./types";

export interface PortForwardingRule {
  id: string;
  protocol: "tcp" | "udp" | "both" | string;
  external_host?: string;
  external_port: number;
  internal_port: number;
  purpose?: string;
  comment?: string;
  source?: string;
  verified_at?: string;
  last_verify_ok?: boolean;
}

export interface ProviderBinding {
  driver: string;
  account_id?: string;
  instance_id: string;
}

export interface NodeReachabilitySpec {
  mode?: "direct" | "nat_port_mapped" | "nat_outbound_only" | "cgnat_cellular" | string;
  ingress_host?: string;
  port_forwardings?: PortForwardingRule[];
  provider_sync?: ProviderBinding | null;
  updated_at?: string;
}

export interface PlacementSpec {
  mode: "pinned" | "group_affinity" | "all_matching" | string;
  node_id?: string;
  group_id?: string;
  pillar_role?: string;
  match_labels?: Record<string, string>;
  replicas?: number;
  allow_nat_nodes?: boolean;
}

export interface SecretMountRef {
  secret_id: string;
  sha256_prefix?: string;
  target_env_key?: string;
  target_file?: string;
  file_mode?: string;
}

export interface DiskMount {
  mount_point: string;
  device?: string;
  fs_type?: string;
  role: "system" | "attached" | string;
  used_bytes: number;
  total_bytes: number;
  read_only?: boolean;
}

export interface HostUserSummary {
  username: string;
  uid: number;
  home?: string;
  shell?: string;
  groups?: string[];
  privileged?: boolean;
}

export interface NodeAssessmentCheck {
  id: string;
  category: "network" | "compute" | "storage" | "security" | string;
  status: "pass" | "warn" | "info" | string;
  title: string;
  detail?: string;
}

export interface NodeEnvironmentAssessment {
  score: number;
  grade: "S" | "A" | "B" | "C" | string;
  cpu_tier?: "high-perf" | "standard" | "burstable" | "arm-efficient" | string;
  cpu_bogomips?: number;
  cpu_mhz?: number;
  aes_hardware?: boolean;
  tcp_congestion?: string;
  default_qdisc?: string;
  mptcp_disabled?: boolean;
  ipv4_forwarding?: boolean;
  ipv6_available?: boolean;
  checks?: NodeAssessmentCheck[];
  evaluated_at?: string;
  next_evaluation_at?: string;
  interval_hours?: number;
}

export interface WorkloadInspectReport {
  protocol_version: string;
  workload_slug: string;
  node_id?: string;
  state: "ready" | "degraded" | "draining" | "stopped" | string;
  build_version?: string;
  build_commit?: string;
  pid?: number;
  uptime_seconds?: number;
  rss_bytes?: number;
  goroutines?: number;
  requests_total?: number;
  errors_total?: number;
  p95_latency_ms?: number;
  upstreams?: Record<string, string>;
  metrics?: Record<string, number>;
  meta?: Record<string, string>;
  last_error?: string;
  inspected_at?: string;
}

export type ServiceHealth = "running" | "failed" | "flapping" | "stopped" | "unknown";

/**
 * How what runs compares with what an operator signed (design 35, slice S3).
 * "gone": signed, and the machine's whole list no longer has it. "returned":
 * retired, and it runs. "unknown": signed, and the evidence is old, cut or
 * missing, which is never a difference.
 */
export type ServiceBalance = "ok" | "drifted" | "gone" | "returned" | "undeclared" | "unknown";

export type ServiceField = "supervisor" | "origin" | "enabled" | "exe" | "image" | "listen";

/** One field that differs from what was signed. The values are strings, and port lists for "listen". */
export interface ServiceDifference {
  field: ServiceField | (string & {});
  declared: string | string[] | null;
  observed: string | string[] | null;
}

/** The signature on a service. */
export interface ServiceDeclaration {
  name: string;
  note?: string;
  state: "declared" | "retired";
  version: number;
  signed_by: string;
  signed_at: string;
  /** What was signed. Left out for a session that may sign on the node and not read it. */
  snapshot?: ServiceSnapshot;
}

/** The values a signature covers. `listen` is null only where the console describes a service whose port list was cut; the server signs none. */
export interface ServiceSnapshot {
  supervisor: string;
  origin?: string;
  enabled?: string;
  exe?: string;
  image?: string;
  listen: string[] | null;
}

/** Exactly what a signature would store now. Its hash is the row's `observed_hash`. */
export interface ServiceProposal extends ServiceSnapshot {
  /** Fields that cannot be seen now, because the service does not run: they keep the value signed before. */
  carried_over?: (ServiceField | (string & {}))[];
  /** Listeners that only the latest report has. They are not stored: `listen` has what two reports in a row have, or what is carried over. */
  seen_once?: string[];
  /** The signature that is there now, or the removal of the last one, which has no version. The revision never repeats for a service. */
  replaces?: { state: "declared" | "retired" | "undeclared"; version?: number; revision: number };
}

/**
 * Why a service cannot be compared or signed. Of these, `packaged_job`,
 * `not_found` and `starting` only stand in the way of a signature, and
 * `not_running` only of a place in a baseline. `starting` is wider than its
 * name: which ports the service has cannot be told yet, also because it was in
 * one report only, is stopping, or just opened or lost a port.
 */
export type ServiceReason =
  | "node_silent"
  | "source_silent"
  | "list_cut"
  | "listen_cut"
  | "field_missing"
  | "not_listed_now"
  | "no_units_listed"
  | "image_by_id"
  | "session_ended"
  | "starting"
  | "not_running"
  | "packaged_job"
  | "not_found"
  | "withheld";

/** One service to sign, with the hash of the values the operator was shown. */
export interface ServiceSignItem {
  id: string;
  observed_hash: string;
}

/** The answer for one ServiceSignItem. A 409 "changed" carries what a signature would store by now. */
export interface ServiceSignResult {
  id: string;
  status: number;
  error?: string;
  declaration?: ServiceDeclaration;
  observed_hash?: string;
  proposed?: ServiceProposal;
}

/** The baseline of one node, and what a signature would accept now. */
export interface ServiceBaseline {
  node_id: string;
  node_name: string;
  signed_by?: string;
  signed_at?: string;
  /** Left out when nothing can be signed; `reason` then says why. */
  hash?: string;
  reason?: ServiceReason | (string & {});
  /** How many services a signature would cover. */
  services: number;
  /** The ids of the retired services among them. */
  reactivates?: string[];
  /** The services it would not cover, because their ports are not known or because they do not run and were never signed. */
  left_out?: { id: string; reason: ServiceReason | (string & {}) }[];
}

/** An old workload record that no operator has decided on. Signing or retiring its service, removing the signature, or dismissing the record takes it off the list for good. */
export interface PendingWorkload {
  record_id: string;
  name: string;
  node_id: string;
  /** Only when exactly one service matches. */
  service_id?: string;
  reason: "needs_signature" | "not_running" | "no_match" | (string & {});
}

/** One service on one node, as GET /api/services reports it (design 35, slice S1). */
export interface FleetService {
  id: string;
  node_id: string;
  node_name: string;
  /** The supervisor's own name for it: the unit, the container or the process. */
  name: string;
  /** What the server's catalogue calls it; the name when the catalogue does not know it. */
  title: string;
  kind: string;
  category: string;
  /** Operating-system plumbing; left out unless the request asks for it. */
  system: boolean;
  supervisor: "systemd" | "systemd-user" | "compose" | "container" | "process" | (string & {});
  unit?: string;
  origin?: string;
  exe?: string;
  image?: string;
  compose_project?: string;
  /**
   * What an operator calls it on its node, unique there: a user unit and a
   * loose process carry their uid in front ("1000/sync.service", "0/croc").
   */
  local_name?: string;
  health: ServiceHealth;
  active?: string;
  sub?: string;
  result?: string;
  /** Rounded to two digits by the agent. */
  restarts?: number;
  since?: string;
  /** Processes of a loose process, or running containers of a service. */
  count?: number;
  /** Containers that exist; omitted when there is one. */
  replicas?: number;
  exit_code?: number;
  enabled?: string;
  /** "tcp/127.0.0.1:7001", "tcp/0.0.0.0:20000-20999", "tcp/[::]:22". */
  ports: string[];
  udp_high?: string[];
  /** The port lists were cut by the agent. */
  truncated?: boolean;
  exposure: "public" | "private" | "local" | "none" | "unknown";
  ownership: "observed" | "declared" | "retired";
  /** The old workload record that names this service. */
  workload_id?: string;
  /**
   * When the machine reported it. For a service that is gone, when the machine
   * sent the list that no longer has it. Left out when neither is known.
   */
  observed_at?: string;
  expires_at?: string;
  links: Array<{ rel: string; to: string }>;
  /** Left out, with the fields after it, by a server from before signing. */
  balance?: ServiceBalance;
  /** Why `balance` is "unknown". */
  balance_reason?: ServiceReason | (string & {});
  /** The compared fields that differ; only when `balance` is "drifted". */
  drift?: ServiceDifference[];
  declaration?: ServiceDeclaration;
  signable?: boolean;
  /** Why it cannot be signed. */
  signable_reason?: ServiceReason | (string & {});
  /** What a signature would store now, and its hash. Left out when it cannot be signed. */
  proposed?: ServiceProposal;
  observed_hash?: string;
  /** Latest 5-minute cgroup v2 resource sample (anon + swap memory, CPU %, optional non-zero I/O rate) from S5 servers. */
  usage?: ServiceUsage;
  /** Optional systemd /run trial state attached by S6 servers. */
  trial?: ServiceTrial;
}

export type ServiceTrialStatus = "pending_approval" | "active" | "promoted" | "reverted" | "failed";
export type ServiceTrialMode = "unit" | "dropin";

export interface ServiceLocalCheck {
  kind: "http" | "tcp";
  port: number;
  path?: string;
  expect_status?: number;
}

export interface ServiceTrial {
  trial_id: string;
  approval_id: string;
  status: ServiceTrialStatus;
  mode: ServiceTrialMode;
  trial_sec: number;
  started_at?: string;
  expires_at?: string;
  local_check?: ServiceLocalCheck;
  revert_reason?: string;
}

export interface ServiceTrialProposalRequest {
  node_id: string;
  unit: string;
  mode: ServiceTrialMode;
  unit_content?: string;
  exec_start?: string;
  working_directory?: string;
  user?: string;
  environment?: Record<string, string>;
  memory_max_mb?: number;
  cpu_quota_pct?: number;
  cpu_weight?: number;
  io_max_mbps?: number;
  artifact_url?: string;
  artifact_sha256?: string;
  install_path?: string;
  enable?: boolean;
  local_check?: ServiceLocalCheck;
  trial_sec?: number;
  reason?: string;
}

export interface ServicePromoteProposalRequest {
  id: string;
  trial_id: string;
  name?: string;
  note?: string;
  reason?: string;
}

export interface ServiceRevertProposalRequest {
  id: string;
  trial_id: string;
  reason?: string;
}

export type ServicePublishFront = "nginx" | "caddy" | "cloudflared";
export type ServicePublishAccessMode = "public" | "cloudflare_access" | "bearer_header";
export type ServicePublishDnsMode = "auto" | "manual_diff";

export interface ServicePublishProposalRequest {
  service_id: string;
  hostname: string;
  front: ServicePublishFront;
  origin?: string;
  path_prefix?: string;
  access_mode: ServicePublishAccessMode;
  bearer_secret_ref?: string;
  dns_mode?: ServicePublishDnsMode;
  ddns_profile_id?: string;
  proxied?: boolean;
  health_path?: string;
  declare?: boolean;
  reason?: string;
}

export interface ServiceProposalResult {
  approval_id: string;
  trial_id?: string;
  status: string;
  plan_sha256: string;
  summary?: string;
  approval?: ApprovalView;
}

/** Observed 5-minute cgroup v2 resource sample attached to a service row (design 35 S5). */
export interface ServiceUsage {
  cpu_percent: number;
  mem_bytes: number;
  io_bps?: number;
  at: string;
}

/** How far one source of one node can be trusted right now. */
export interface ServiceCoverage {
  node_id: string;
  node_name: string;
  source: "units" | "containers";
  /** "partial" is a fresh source whose list was cut short; "withheld" one the machine does not report by its own setting. */
  status: "fresh" | "partial" | "stale" | "never" | "withheld";
  observed_at?: string;
  services: number;
}

/** Counts over the visible nodes. System parts are counted in `system` and nowhere else. */
export interface ServiceTotals extends Partial<SigningTotals> {
  services: number;
  running: number;
  failed: number;
  flapping: number;
  stopped: number;
  unknown: number;
  /** Running outside any unit or container. */
  loose: number;
  system: number;
}

/**
 * How the services compare with what was signed. The first four count every
 * signature, also on a part of the system. A service that is gone is in no
 * other number.
 */
export interface SigningTotals {
  declared: number;
  /** The part of `declared` that cannot be compared right now. */
  declared_unknown: number;
  drifted: number;
  gone: number;
  returned: number;
  undeclared: number;
}

export interface ServiceReport {
  services: FleetService[];
  coverage: ServiceCoverage[];
  totals: ServiceTotals;
  /** One for every node the caller reads. Left out, with `pending`, by a server from before signing. */
  baselines?: ServiceBaseline[];
  pending?: PendingWorkload[];
}

/** The report of a server that keeps signatures; signingOf (serviceBalanceModel) tells the two apart. */
export interface SigningReport extends ServiceReport {
  totals: ServiceTotals & SigningTotals;
  baselines: ServiceBaseline[];
}

/** Something that looks left over on a node (GET /api/cleanup). Never a message. */
export interface CleanupItem {
  kind: "certificate" | "container" | "process" | (string & {});
  node_id: string;
  node_name: string;
  id: string;
  name: string;
  /** When it expired or exited; left out for a process. */
  since?: string;
  detail: string;
}

export interface CleanupReport {
  items: CleanupItem[];
}

export interface DiscoveredDNSCandidate {
  node_id: string;
  node_name: string;
  public_ip?: string;
  engine_process: string;
  detected_listeners: Array<{ protocol: string; port: number }>;
  already_registered: boolean;
  deployment_id?: string;
}

export interface WorkloadUnit {
  id: string;
  name: string;
  slug: string;
  kind: string;
  origin?: "declared" | "adopted" | string;
  driver_plugin_id?: string;
  service_unit_name?: string;
  inspect_endpoint?: string;
  upstreams?: string[];
  placement: PlacementSpec;
  artifact_url?: string;
  image?: string;
  digest_sha256?: string;
  schedule?: string;
  run_user?: string;
  memory_max_mb?: number;
  cpu_quota_percent?: number;
  listen_port?: number;
  listen_proto?: string;
  env_vars?: Record<string, string>;
  secret_refs?: SecretMountRef[];
  health_check_url?: string;
  grace_seconds?: number;
  enabled: boolean;
  version: number;
  last_plan_sha?: string;
  last_applied_at?: string;
  last_error?: string;
  last_inspect?: WorkloadInspectReport | null;
  created_at: string;
  updated_at: string;
}

export interface ManagedDatabase {
  id: string;
  name: string;
  slug: string;
  engine: "sqlite_litestream" | "postgres_single" | string;
  node_id: string;
  wire_guard_network_id?: string;
  allowed_group_ids?: string[];
  listen_port?: number;
  data_dir: string;
  backup_bucket: string;
  backup_prefix: string;
  backup_interval_minutes: number;
  secret_refs?: SecretMountRef[];
  last_backup_at?: string;
  last_backup_sha256?: string;
  last_backup_bytes?: number;
  status: string;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface PublishedRoute {
  id: string;
  name: string;
  hostname: string;
  path_prefix?: string;
  origin_kind: string;
  origin_ref: string;
  ingress_mode: "unified_edge" | "direct" | string;
  placement: PlacementSpec;
  auth_policy?: string;
  auto_reconcile_dns: boolean;
  auto_tls: boolean;
  enabled: boolean;
  last_synced_dns?: string;
  cert_not_after?: string;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface CloudOverviewResponse {
  compute: {
    total_nodes: number;
    online_nodes: number;
    nat_nodes: number;
    total_cpu_cores: number;
    total_mem_bytes: number;
    total_disk_bytes: number;
  };
  services: {
    workloads: number;
    databases: number;
    published_routes: number;
    wg_networks: number;
    wg_external_peers: number;
  };
}

export interface SpendSummaryResponse {
  monthly_cents_by_currency: Record<string, number>;
  annual_cents_by_currency: Record<string, number>;
  annual_by_vendor: Record<string, Record<string, number>>;
  free_count?: number;
  unconfigured_count?: number;
}

export interface DeclaredExpiryItem {
  id: string;
  name: string;
  category: string;
  vendor?: string;
  expires_at?: string;
  auto_renew_enabled?: boolean;
  evidence_url?: string;
  notes?: string;
  created_at: string;
  updated_at: string;
}

export interface ChangeSetRecord {
  id: string;
  name: string;
  description?: string;
  correlation_id?: string;
  kind: string;
  targets: string[] | null;
  privilege: string;
  interpreter?: string;
  script?: string;
  artifact_sha256?: string;
  artifact_url?: string;
  install_path?: string;
  secret_refs?: SecretMountRef[];
  rollback_mode: string;
  rollback_script?: string;
  timeout_sec?: number;
  canary_count?: number;
  wave_size?: number;
  plan_sha256: string;
  status: string;
  current_wave?: number;
  approval_id?: string;
  actor_id: string;
  approved_by?: string;
  halt_reason?: string;
  created_at: string;
  updated_at: string;
  completed_at?: string;
}

export interface CorrelationTimelineResponse {
  correlation_id: string;
  changesets: ChangeSetRecord[] | null;
  approvals: unknown[] | null;
  tasks: unknown[] | null;
  audit_events: unknown[] | null;
}
