import { ApiError, http, type ChangeOptions, type RequestOptions } from "./client";
import { keepingOrderGrant, type OrdersLifted, type OrderStopped, type OrderStops, type OrderStopScope } from "./orders";
import { unwrapApproval, unwrapApprovalCounts } from "./approvalsEnvelope";
import { afterReferenceChange } from "@/lib/referenceChanges";
import type { RegistrationResponseJSON, AuthenticationResponseJSON } from "@/lib/webauthn";
import type { MetricsQuery, MetricsRange, SystemHealth } from "./systemTypes";
import type {
  ChangeSetRecord,
  CloudOverviewResponse,
  CorrelationTimelineResponse,
  DeclaredExpiryItem,
  DiscoveredDNSCandidate,
  ManagedDatabase,
  NodeEnvironmentAssessment,
  NodeReachabilitySpec,
  PublishedRoute,
  ServiceDeclaration,
  ServicePromoteProposalRequest,
  ServiceProposalResult,
  ServicePublishProposalRequest,
  ServiceReport,
  ServiceRevertProposalRequest,
  ServiceSignItem,
  ServiceSignResult,
  ServiceTrialProposalRequest,
  CleanupReport,
  SpendSummaryResponse,
  WorkloadUnit,
} from "./sovereignTypes";
import type { ServiceIndex, ServiceItem } from "./servicePageTypes";
import type { NamesImport, NamesReport } from "./namesTypes";
import type {
  AccountTokens,
  Incident,
  IncidentListQuery,
  IncidentListResponse,
  MaintenanceWindow,
  MaintenanceWindowInput,
  AgentArtifactImportView,
  AgentArtifactListing,
  AgentArtifactRequest,
  AgentArtifactView,
  AgentLaunchConfig,
  AgentMirrorPlanRequest,
  AgentMirrorPlanResponse,
  AgentMirrorsView,
  AgentReleaseInfo,
  AgentUpdatePolicy,
  AgentUpdatePolicyUpsertRequest,
  ApprovalCounts,
  ApprovalStatus,
  ApprovalView,
  AuditQueryResponse,
  AuditVerifyResponse,
  BuildInfo,
  DDNSUpsertRequest,
  DDNSView,
  DNSDeploymentBody,
  DNSDeploymentView,
  DNSPlanResponse,
  DNSMeasureCertResponse,
  DNSPublishResponse,
  EnrollTokenResponse,
  ExpiringResponse,
  GeoRouting,
  GeoRoutingPlanView,
  GeoRoutingUpsertRequest,
  GraphCostLine,
  GraphDriftRecord,
  GraphEdgeRecord,
  GraphEntityRecord,
  GraphFactRecord,
  GraphSummaryResponse,
  GroupPolicyPlanResult,
  GroupPolicyUpsertRequest,
  GroupPolicyView,
  GroupUsedByResponse,
  NetPolicyConvertResult,
  GroupSelector,
  GroupUpsertRequest,
  GroupView,
  GroupsListResponse,
  KVEntry,
  LogQueryResponse,
  LogSource,
  LogSourceStatsView,
  LogSourceUpsertRequest,
  LoginResponse,
  PendingSecondFactor,
  MachineLinkRevealResponse,
  MachineProfileInput,
  MachineVendorInput,
  MachineVendorView,
  MachineView,
  MonitorCreateInput,
  LatencyProbeConfig,
  LatencyProbePlan,
  CheckDefinitionList,
  CheckDefinitionPreview,
  CheckDefinitionSave,
  CheckDefinitionView,
  LatencyRollups,
  LatencySeries,
  LatencyWindow,
  MonitorResult,
  MonitorSettings,
  MonitorUpdateInput,
  MonitorView,
  MonitorWindow,
  BeaconPlanRequest,
  BeaconPlanResponse,
  BeaconRotateResponse,
  BeaconView,
  PathSeriesQuery,
  PathSeriesResponse,
  PathsResponse,
  NetPolicyGraph,
  NetPolicyMatrix,
  NodeNetworkView,
  NetPolicyUpsertRequest,
  NetPolicyView,
  Node,
  KnownCapability,
  NodeCapability,
  CapabilityImpact,
  NodeCapabilityEffective,
  NodeDeletePlanView,
  NodeGeoInput,
  NodeGeoResolveResponse,
  NodeGeoView,
  NodeInventory,
  NotifyCatalogueResponse,
  NotifyChannelTestResponse,
  NotifyChannelUpsertRequest,
  NotifyChannelView,
  NotifyDeliveriesQuery,
  NotifyDeliveriesResponse,
  WitnessPlanRequest,
  WitnessStatusResponse,
  NotifyRuleUpsertRequest,
  NotifyRuleView,
  NotifyTestRequest,
  NotifyWebhookDelivery,
  NotifyWebhookSecretResponse,
  NotifyWebhookUpsertRequest,
  NotifyWebhookView,
  OIDCProviderTestResult,
  OIDCProviderUpsertRequest,
  OIDCProviderView,
  PlacementQuery,
  PlacementReport,
  PluginInstallationView,
  PluginLifecycleStatus,
  PluginTrustView,
  PluginVerifyResponse,
  PluginView,
  Principal,
  ProxyUserView,
  LineChainView,
  PublishingRecordList,
  RenewalReminderFire,
  SSHGuardPlanRequest,
  SSHGuardPlanResponse,
  SSHGuardKnockStateResponse,
  SSHGuardKnockRevealResponse,
  SSHGuardStatusResponse,
  SSHGuardNodeStatus,
  SSOProvider,
  StaticObject,
  StepUpResponse,
  StorageAccess,
  StorageBinding,
  StorageBucket,
  StorageBucketInventoryEntry,
  StorageKind,
  StorageTokenCreateResponse,
  StorageTokenView,
  ShareRevealResponse,
  IdentityLinkStatus,
  SubscriptionShareCreateRequest,
  SubscriptionShareUpdateRequest,
  SubscriptionShareView,
  TOTPEnrollResponse,
  TaskCounts,
  TaskListParams,
  TaskListResponse,
  TaskResult,
  TaskScriptRevealResponse,
  TaskView,
  TerminalEventsResponse,
  TerminalSession,
  TokenCreateRequest,
  TokenCreateResponse,
  TokenView,
  EvidenceSettings,
  EvidenceSettingsResponse,
  TraceConnectionsResponse,
  TraceHopsResponse,
  TraceStatsResponse,
  TraceLinesResponse,
  TracePolicy,
  TracePolicyResponse,
  TracePolicyUpsertRequest,
  TracePruneRequest,
  TracePruneResponse,
  TraceSession,
  TraceSessionCreateRequest,
  TraceSessionDeleteResponse,
  TraceSessionsResponse,
  TunnelUpsertRequest,
  TunnelView,
  UserCreateRequest,
  UserUpdateRequest,
  UserView,
  WebAuthnCredentialResponse,
  WebAuthnCredentialsResponse,
  WebAuthnLoginBeginResponse,
  WebAuthnRegisterBeginResponse,
} from "./types";

export * from "./types";
export * from "./systemTypes";
export * from "./sovereignTypes";
export * from "./servicePageTypes";
export * from "./namesTypes";
export * from "./approvalsEnvelope";
export * from "./orders";
export { ApiError, setCsrfToken, getCsrfToken, setUnauthorizedListener } from "./client";

export const API_ERROR_APPROVAL_STALE = "approval_stale";
export const API_ERROR_AGENT_UPDATE_NOOP = "agent_update_noop";
export const APPROVAL_STALE_AGENT_UPDATE_POLICY_CHANGED = "agent_update_policy_changed";

type ApprovalFreshnessFields = Pick<ApprovalView, "plugin" | "status" | "stale" | "stale_code" | "reason">;

export function isStaleAgentUpdateApprovalView(approval?: ApprovalFreshnessFields): boolean {
  if (!approval || approval.plugin !== "agentupdate") return false;
  if (approval.stale || approval.stale_code === APPROVAL_STALE_AGENT_UPDATE_POLICY_CHANGED) return true;
  const reason = approval.reason?.toLowerCase() ?? "";
  return (
    reason.includes("re-plan") ||
    reason.includes("replan") ||
    (reason.includes("policy changed") && reason.includes("approval"))
  );
}

export function isActionablePendingApproval(approval?: ApprovalFreshnessFields): boolean {
  return approval?.status === "pending" && !isStaleAgentUpdateApprovalView(approval);
}

export function isApprovalStaleError(error: unknown): error is ApiError {
  if (error instanceof ApiError) {
    return (
      error.code === API_ERROR_APPROVAL_STALE ||
      (error.status === 409 && error.message.toLowerCase().includes("re-plan"))
    );
  }
  return error instanceof Error && error.message.toLowerCase().includes("re-plan");
}

export function isAgentUpdateNoopError(error: unknown): error is ApiError {
  if (!(error instanceof ApiError)) return false;
  if (error.code === API_ERROR_AGENT_UPDATE_NOOP) return true;
  // Compatibility with servers released before the stable machine code.
  return (
    error.status === 409 &&
    error.code === "bad_request" &&
    error.message.toLowerCase().includes("target version")
  );
}

/**
 * Not repeated after a second factor check (client.ts, ChangeOptions.once).
 * Signing in and out and the check itself would ask for themselves; turning the
 * authenticator off carries a code that works once; keystrokes
 * would arrive out of order; a plugin's call and a sign-in provider have a
 * dialog of their own that names what it is for.
 */
const ONCE = { once: true } as const;

/** Typed surface over the lattice-server JSON API, grouped by feature domain. */
export const api = {
  auth: {
    // A signal bypasses the GET cache: the session check after a 401 must ask
    // the server, not read a /api/me answer from 750 ms ago.
    me: (opts?: RequestOptions) => http.get<Principal>("/api/me", undefined, opts),
    login: (username: string, password: string) =>
      http.post<LoginResponse>("/api/login", { username, password }, ONCE),
    loginTotp: (challenge_id: string, code?: string, recovery_code?: string) =>
      http.post<LoginResponse>("/api/login/totp", { challenge_id, code, recovery_code }, ONCE),
    // Who the identity provider verified for the post-SSO second factor, read
    // through the challenge cookie the SSO callback set. 404 without a live
    // SSO challenge and 405 from a server older than the read; the sign-in
    // page treats any failure as nothing to say.
    pendingSecondFactor: () => http.get<PendingSecondFactor>("/api/login/totp"),
    // Leaving a post-SSO second-factor step: the server spends the challenge
    // its callback bound to this browser and clears the challenge cookie.
    cancelPendingSecondFactor: () => http.del<void>("/api/login/totp", ONCE),
    // Usernameless (discoverable) passkey login. begin returns the assertion
    // options; the browser produces a serialized assertion that finish verifies,
    // issuing the same session the password+TOTP path does.
    webauthnLoginBegin: () =>
      http.post<WebAuthnLoginBeginResponse>("/api/auth/webauthn/login/begin", {}, ONCE),
    webauthnLoginFinish: (challenge_id: string, credential: AuthenticationResponseJSON) =>
      http.post<LoginResponse>("/api/auth/webauthn/login/finish", { challenge_id, credential }, ONCE),
    // revoke_tokens only when asked: an older server refuses the field.
    changePassword: (current_password: string, new_password: string, revoke_tokens = false) =>
      http.post<AccountTokens | undefined>("/api/auth/password", { current_password, new_password, ...(revoke_tokens ? { revoke_tokens } : {}) }),
    totpEnroll: () => http.post<TOTPEnrollResponse>("/api/2fa/totp/enroll", {}),
    totpActivate: (code: string) => http.post<void>("/api/2fa/totp/activate", { code }),
    totpDisable: (code: string) => http.post<void>("/api/2fa/totp/disable", { code }, ONCE),
    logout: () => http.post<void>("/api/logout", undefined, ONCE),
    // The server returns {providers:[...]}; unwrap it so the declared
    // SSOProvider[] is true at runtime (the LoginView guards with
    // Array.isArray, so the raw envelope object would silently render no SSO
    // buttons). Tolerates a bare-array fallback too.
    ssoProviders: () =>
      http
        .get<{ providers?: SSOProvider[] } | SSOProvider[]>("/api/auth/oidc")
        .then((r) => (Array.isArray(r) ? r : (r?.providers ?? []))),
  },

  security: {
    // Whoever asked for the check, its answer also covers the next orders.
    stepUp: (code: string) => keepingOrderGrant(() => http.post<StepUpResponse>("/api/security/step-up", { code }, ONCE)),
    stepUpWebAuthnBegin: () =>
      http.post<WebAuthnLoginBeginResponse>("/api/security/step-up/webauthn/begin", {}, ONCE),
    stepUpWebAuthnFinish: (challenge_id: string, credential: AuthenticationResponseJSON) =>
      keepingOrderGrant(() => http.post<StepUpResponse>("/api/security/step-up/webauthn/finish", { challenge_id, credential }, ONCE)),
    // The switches that stop orders, for all machines or for one. Turning one
    // on is never held up by a second factor; turning it off is an order.
    orderStops: {
      get: (opts?: RequestOptions) => http.get<OrderStops>("/api/security/cutoff", undefined, opts),
      on: (scope: OrderStopScope, reason: string) => http.post<OrderStopped>("/api/security/cutoff", { ...scope, reason }, { origin: "session" }),
      // keep_waiting only for a server that counts the waiting tasks: an older one refuses the field.
      off: (scope: OrderStopScope, keep_waiting?: boolean) => http.del<OrdersLifted>("/api/security/cutoff", { ownRefusal: true }, { ...scope, ...(keep_waiting === undefined ? {} : { keep_waiting }) }),
    },
    // Passkey (WebAuthn) management for the current operator. Registering and
    // deleting a login-capable credential require a fresh step-up grant when the
    // account has TOTP enrolled (server-enforced); rename does not.
    webauthn: {
      list: () =>
        http.get<WebAuthnCredentialsResponse>("/api/security/webauthn/credentials"),
      registerBegin: (step_up_grant?: string) =>
        http.post<WebAuthnRegisterBeginResponse>(
          "/api/security/webauthn/register/begin",
          step_up_grant ? { step_up_grant } : {},
        ),
      registerFinish: (input: {
        challenge_id: string;
        name?: string;
        credential: RegistrationResponseJSON;
        step_up_grant?: string;
      }) =>
        http.post<WebAuthnCredentialResponse>("/api/security/webauthn/register/finish", input),
      rename: (id: string, name: string) =>
        http.post<WebAuthnCredentialResponse>("/api/security/webauthn/credentials/rename", {
          id,
          name,
        }),
      delete: (id: string, step_up_grant?: string) =>
        http.post<{ ok: boolean }>(
          "/api/security/webauthn/credentials/delete",
          step_up_grant ? { id, step_up_grant } : { id },
        ),
    },
  },

  // Fleet-wide capability policy: which gates are live, and what turning one
  // on would refuse right now.
  capabilities: {
    list: (opts?: RequestOptions) => http.get<{ capabilities: CapabilityImpact[] }>("/api/capabilities", undefined, opts),
    setEnforced: (capability: string, enforced: boolean) =>
      http.post<CapabilityImpact>("/api/capabilities", { capability, enforced }),
  },
  nodes: {
    list: (opts?: RequestOptions) => http.get<{ nodes: Node[] } | Node[]>("/api/nodes", undefined, opts),
    /** A node's long-term cpu, memory, disk, load, network and beat gap (node:read on it). */
    history: (node_id: string, range: MetricsRange, opts?: RequestOptions) =>
      http.get<MetricsQuery>("/api/nodes/history", { node_id, range }, opts),
    /**
     * Design 32 D4: what applies to the node. Each section is refused whole,
     * naming its scope, when this session lacks it; rules=true adds the
     * ruleset text to Show rules. 404 from a server that predates it.
     */
    network: (node_id: string, rules = false, opts?: RequestOptions) =>
      http.get<NodeNetworkView>("/api/nodes/network", rules ? { node_id, rules: 1 } : { node_id }, opts),
    enrollToken: (input: {
      node_id?: string;
      name: string;
      comment?: string;
      tags?: string[];
      role?: string;
      agent_source_allowlist?: string[];
      group_ids?: string[];
      agent_launch?: AgentLaunchConfig;
    }) => http.post<EnrollTokenResponse>("/api/nodes/enroll-token", input),
    reconfigureCommand: (input: { node_id: string; agent_launch?: AgentLaunchConfig }) =>
      http.post<{
        node_id: string;
        server_url: string;
        command: string;
        commands?: Record<string, string>;
        agent_launch?: AgentLaunchConfig;
        /** The pinned agent release the Linux command installs; absent on older servers. */
        agent_version?: string;
      }>("/api/nodes/reconfigure-command", input),
    rotateToken: (node_id: string) =>
      http.post<{ node_id: string; token: string }>("/api/nodes/rotate-token", { node_id }),
    disable: (node_id: string, disabled: boolean) =>
      http.post<void>("/api/nodes/disable", { node_id, disabled }),
    // Edit a node's operator-owned identity and agent source policy after enrollment.
    // Mirrors `disable`: POST + CSRF + typed-error handling via `http`.
    // Omitting agent_source_allowlist preserves the existing source policy;
    // omitting inventory preserves the stored inventory metadata.
    update: (input: {
      node_id: string;
      name?: string;
      role?: string;
      comment?: string;
      tags?: string[];
      agent_source_allowlist?: string[];
      inventory?: NodeInventory;
    }) =>
      http.post<{
        ok: boolean;
        name: string;
        role: string;
        comment?: string;
        tags: string[];
        agent_source_allowlist?: string[] | null;
        inventory?: NodeInventory | null;
      }>(
        "/api/nodes/update",
        input,
      ),
    // Suspected duplicate nodes (same machine enrolled twice): clustered by
    // wireguard key / public+internal IP pair / host fingerprint. Never public
    // IP alone (NAT hosts share it). Detection only; the operator decides.
    // Which capabilities an operator has allowed to act on which nodes.
    // Separate from role/tags/groups (what a node is) and from agent_runtime
    // (what the agent can do right now): a node can be perfectly capable and
    // still be one you have decided to leave alone.
    capabilities: (opts?: RequestOptions) =>
      http.get<{ capabilities: NodeCapability[]; known: KnownCapability[] }>("/api/nodes/capabilities", undefined, opts),
    // For one node: the effective answer per capability, including the ones
    // allowed by the node's own configuration rather than by an explicit
    // enrolment. That distinction is invisible in the record list above.
    nodeCapabilities: (node_id: string, opts?: RequestOptions) =>
      http.get<{ node_id: string; effective: NodeCapabilityEffective[] }>(
        `/api/nodes/capabilities?node_id=${encodeURIComponent(node_id)}`,
        undefined,
        opts,
      ),
    // An empty state clears the record, returning the node to the capability's
    // default. A reason is required to exclude.
    setCapability: (input: {
      node_id: string;
      capability: string;
      state: "enrolled" | "excluded" | "";
      reason?: string;
    }) => http.post<NodeCapability>("/api/nodes/capabilities", input),
    duplicates: (opts?: RequestOptions) =>
      http.get<{
        groups: Array<{ reason: string; confidence: string; signal: string; node_ids: string[] }>;
      }>("/api/nodes/duplicates", undefined, opts),
    // Dry-run preview of a hard-delete: returns the cascade counts (monitors,
    // ddns, groups, …) without mutating anything (mutated=false).
    deletePlan: (node_id: string) =>
      http.post<NodeDeletePlanView>("/api/nodes/delete/plan", { node_id }),
    /**
     * The measurement beacon (design 29 D3, D12). The read needs monitor:read
     * on the node and answers 404 from a server before M2b, which the node
     * page reads as "no beacon here", never as an error. A plan files a
     * pending node.beacon approval (409 with `findings` when a finding blocks
     * it); rotate moves the node's key to a new epoch and is audited.
     */
    beacon: {
      get: (node_id: string, opts?: RequestOptions) => http.get<BeaconView>("/api/nodes/beacon", { node_id }, opts),
      plan: (input: BeaconPlanRequest) => http.post<BeaconPlanResponse>("/api/nodes/beacon/plan", input),
      rotate: (node_id: string) => http.post<BeaconRotateResponse>("/api/nodes/beacon/rotate", { node_id }),
    },
    /** Accept what the machine withholds: `withheld` is the list the operator was shown. 409 when it withholds more by now. */
    acceptLevel: (node_id: string, withheld: string[]) => http.post<Node>("/api/nodes/agent-level/accept", { node_id, withheld }),
    // Hard-delete the node and cascade-clean every dependent record. Irreversible;
    // returns the applied cleanup counts (mutated=true).
    delete: (node_id: string) =>
      http.post<NodeDeletePlanView>("/api/nodes/delete", { node_id }),
    setDebug: (node_id: string, enabled: boolean, collect?: boolean) =>
      http.post<Node>("/api/nodes/debug", { node_id, enabled, collect }),
    geo: (opts?: RequestOptions) =>
      http.get<{ nodes: NodeGeoView[] } | NodeGeoView[]>("/api/nodes/geo", undefined, opts),
    updateGeo: (node_id: string, geo: NodeGeoInput) =>
      http.post<NodeGeoView>("/api/nodes/geo", { node_id, geo }),
    clearGeo: (node_id: string) =>
      http.post<NodeGeoView>("/api/nodes/geo", { node_id, clear: true }),
    resolveGeo: (input: { node_id?: string; all?: boolean; missing_only?: boolean; overwrite?: boolean }) =>
      http.post<NodeGeoResolveResponse>("/api/nodes/geo/resolve", input),
    // Set or clear the per-node public-IP discovery override. An empty mode
    // clears it (the node reverts to its agent's startup flags).
    ipConfig: (input: {
      node_id: string;
      mode: "" | "auto" | "static" | "resolver" | "script";
      static_ipv4?: string;
      static_ipv6?: string;
      resolvers?: string[];
      script?: string;
    }) => http.post<Node>("/api/nodes/ip-config", input),
  },

  tasks: {
    list: (opts?: RequestOptions) => http.get<{ tasks: TaskView[] } | TaskView[]>("/api/tasks", undefined, opts),
    /**
     * One page of the tasks the operator asked for, filtered on the server
     * (design 23, section 5). Any parameter selects the envelope, whose total
     * counts the filtered rows before paging.
     */
    query: (params: TaskListParams, opts?: RequestOptions) =>
      http.get<TaskListResponse>(
        "/api/tasks",
        {
          ...params,
          status: Array.isArray(params.status) ? params.status.join(",") : params.status,
          origin: Array.isArray(params.origin) ? params.origin.join(",") : params.origin,
        },
        opts,
      ),
    // The queue's health as numbers; home reads this instead of every task.
    counts: (opts?: RequestOptions) => http.get<TaskCounts>("/api/tasks/counts", undefined, opts),
    // One node's tasks, filtered by the server. The unfiltered list is fine for
    // a fleet-wide screen but grows with the fleet, and a node page only ever
    // wants its own rows.
    listForNode: (node_id: string, limit = 50, opts?: RequestOptions) =>
      http.get<{ tasks: TaskView[] } | TaskView[]>("/api/tasks", { node_id, limit }, opts),
    // omit_output asks the server for result rows without stdout/stderr
    // bodies (byte counts instead): the shape a poll wants. Full bodies are a
    // per-task fetch, not a fleet-wide subscription.
    results: (params?: { task_id?: string; node_id?: string; limit?: number; offset?: number; omit_output?: number }, opts?: RequestOptions) =>
      http.get<{ results: TaskResult[] } | TaskResult[]>("/api/task-results", params as Record<string, unknown>, opts),
    revealScript: (id: string, step_up_grant: string) =>
      http.post<TaskScriptRevealResponse>("/api/tasks/reveal-script", { id, step_up_grant }),
    create: (input: {
      targets: string[];
      interpreter: string;
      script: string;
      timeout_sec?: number;
      output_limit?: number;
      // Confines the task to nodes in scope for this capability. Narrows only:
      // it can never reach a node the operator could not already target.
      capability?: string;
    }) => http.post<TaskView>("/api/tasks", input),
    // Re-queue a stored task by id. The script body stays server-side (task
    // views only expose its SHA), so rerun is a server re-create, not a resubmit.
    rerun: (id: string) => http.post<TaskView>("/api/tasks/rerun", { id }),
    rerunNode: (id: string, node_id: string) =>
      http.post<TaskView>("/api/tasks/rerun-node", { id, node_id }),
    cancel: (id: string) => http.post<TaskView>("/api/tasks/cancel", { id }),
    delete: (id: string) => http.post<{ ok: boolean }>("/api/tasks/delete", { id }),
  },

  terminal: {
    list: (opts?: RequestOptions) =>
      http.get<{ sessions: TerminalSession[] }>("/api/terminal/sessions", undefined, opts),
    create: (input: { node_id: string; shell?: string; cols?: number; rows?: number }) =>
      http.post<TerminalSession>("/api/terminal/sessions", input),
    events: (session_id: string, cursor = 0) =>
      http.get<TerminalEventsResponse>(`/api/terminal/sessions/${encodeURIComponent(session_id)}/events`, {
        cursor,
      }),
    input: (session_id: string, data: string) =>
      http.post<TerminalSession>(`/api/terminal/sessions/${encodeURIComponent(session_id)}/input`, { data }, ONCE),
    resize: (session_id: string, cols: number, rows: number) =>
      http.post<TerminalSession>(`/api/terminal/sessions/${encodeURIComponent(session_id)}/resize`, { cols, rows }, ONCE),
    close: (session_id: string) =>
      http.post<TerminalSession>(`/api/terminal/sessions/${encodeURIComponent(session_id)}/close`, {}),
    // streamURL builds the same-origin WebSocket attach URL. The session cookie
    // rides the WS handshake (same origin). Only usable when the node's agent
    // runs in stream mode; otherwise the server closes with 1013.
    streamURL: (session_id: string) => {
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      return `${proto}//${window.location.host}/api/terminal/sessions/${encodeURIComponent(session_id)}/attach`;
    },
  },

  approvals: {
    /**
     * List approvals. Rows omit `plan` unless `include: "plan"` is passed and
     * always carry `plan_sha256`. With no params the server answers a bare
     * array; with any filter it answers an envelope with `total`, so a caller
     * paging history can tell how much is left. `status` takes a comma list
     * and is matched against the status column literally, so a derived flag
     * such as staleness cannot be asked for by status and stays a client-side
     * filter; `since` is inclusive on updated_at. Dismissed rows stay hidden
     * unless `include_dismissed` is set, even when `status` names them.
     */
    list: (params?: ApprovalListParams, opts?: RequestOptions) =>
      http.get<ApprovalListResponse | ApprovalView[]>(
        "/api/network/approvals",
        params && {
          ...params,
          status: Array.isArray(params.status) ? params.status.join(",") : params.status,
          include_dismissed: params.include_dismissed ? "true" : undefined,
        },
        opts,
      ),
    /**
     * Status counts only, no rows: what the Overview and the sidebar need,
     * at a few hundred bytes instead of the whole listing. `node_id`,
     * `plugin` and `since` (on updated_at) narrow the counts; `status` is the
     * breakdown, not a filter.
     */
    counts: (params?: Pick<ApprovalListParams, "node_id" | "plugin" | "since">, opts?: RequestOptions) =>
      http
        .get<{ counts: Partial<ApprovalCounts> }>("/api/network/approvals", { ...params, count: 1 }, opts)
        .then((r) => unwrapApprovalCounts(r)),
    /**
     * One approval with its plan. The listing never carries plan text unless
     * asked, so this is how the Plan Review panel and any digest computed
     * from bytes the operator has not seen get the record. The server lane
     * chose `?id=<id>` answering `{"approval": {...}}`; a bare record is
     * accepted too, so a control plane that answers `/approvals/<id>` with
     * the object itself needs no console change. A dismissed row is readable
     * by id without include_dismissed: the caller already holds the id.
     */
    get: (id: string, opts?: RequestOptions) =>
      http
        .get<{ approval: ApprovalView } | ApprovalView>("/api/network/approvals", { id }, opts)
        .then((r) => unwrapApproval(r)),
    approve: (approval_id: string, queue_apply: boolean, plan_sha256?: string, opts?: Pick<ChangeOptions, "origin">) =>
      http.post<void>("/api/network/approvals/approve", { approval_id, queue_apply, plan_sha256 }, opts),
    reject: (approval_id: string) =>
      http.post<ApprovalView>("/api/network/approvals/reject", {
        approval_id,
      }),
    dismiss: (approval_id: string) =>
      http.post<ApprovalView>("/api/network/approvals/dismiss", {
        approval_id,
      }),
  },

  monitors: {
    list: (opts?: RequestOptions) =>
      http.get<{ monitors: MonitorView[] } | MonitorView[]>("/api/monitors", undefined, opts),
    create: (input: MonitorCreateInput) => http.post<MonitorView>("/api/monitors", input),
    delete: (id: string) => http.post<{ ok: boolean }>("/api/monitors/delete", { id }),
    results: (monitor_id: string, opts?: RequestOptions) =>
      http.get<{ results: MonitorResult[] } | MonitorResult[]>(
        "/api/monitors/results",
        { monitor_id },
        opts,
      ),
    /** Design 29 D1: edits a check in place; 409 on a stale version or a generated check. */
    update: (input: MonitorUpdateInput) => http.post<MonitorView>("/api/monitors/update", input),
    /** Design 29 D5: the source by target matrix for one window. 404 from a server that predates it. */
    paths: (window: MonitorWindow, opts?: RequestOptions) => http.get<PathsResponse>("/api/monitors/paths", { window }, opts),
    /** One path's buckets, by (source, target node) or (monitor, source). */
    series: (query: PathSeriesQuery, opts?: RequestOptions) =>
      http.get<PathSeriesResponse>("/api/monitors/series", query as unknown as Record<string, unknown>, opts),
    settings: {
      get: (opts?: RequestOptions) => http.get<MonitorSettings>("/api/monitors/settings", undefined, opts),
      update: (input: { version: number; fine_retention_days: number }) => http.post<MonitorSettings>("/api/monitors/settings/update", input),
    },
    /** Design 32 D1: check definitions, one check with a source set and a target set. */
    definitions: {
      list: (opts?: RequestOptions) => http.get<CheckDefinitionList>("/api/monitors/definitions", undefined, opts),
      get: (id: string, opts?: RequestOptions) => http.get<CheckDefinitionView>("/api/monitors/definitions", { id }, opts),
      create: (input: CheckDefinitionSave) => afterReferenceChange("check", http.post<CheckDefinitionView>("/api/monitors/definitions", input)),
      /** 409 when someone saved since `version` was read. */
      update: (input: CheckDefinitionSave) => afterReferenceChange("check", http.post<CheckDefinitionView>("/api/monitors/definitions/update", input)),
      /** What a save of the same body would write and measure; writes nothing. */
      preview: (input: CheckDefinitionSave, opts?: RequestOptions) => http.post<CheckDefinitionPreview>("/api/monitors/definitions/preview", input, opts),
      /** Deletes the definition and every monitor named, with history; 409 when the list no longer matches. */
      delete: (input: { id: string; version: number; monitor_ids: string[] }) =>
        afterReferenceChange("check", http.post<{ ok: boolean; deleted: string[]; runs: number }>("/api/monitors/definitions/delete", input)),
      /** Deletes paused targets with their history; 409 for one still in the set. */
      forget: (input: { id: string; monitor_ids: string[] }) =>
        http.post<{ ok: boolean; forgotten: string[]; runs: number }>("/api/monitors/definitions/forget", input),
    },
    latency: {
      plan: (opts?: RequestOptions) => http.get<LatencyProbePlan>("/api/monitors/latency", undefined, opts),
      /** Answers the new plan; 409 when someone saved since `config.version` was read. */
      save: (config: LatencyProbeConfig) => http.put<LatencyProbePlan>("/api/monitors/latency", config),
      rollups: (opts?: RequestOptions) => http.get<LatencyRollups>("/api/monitors/latency/rollups", undefined, opts),
      series: (source: string, target: string, window: LatencyWindow, opts?: RequestOptions) =>
        http.get<LatencySeries>("/api/monitors/latency/series", { source, target, window }, opts),
    },
  },

  // Keepalive incidents (lattice-server incidents.go): pending, open,
  // acknowledged and recent resolved ones, plus the active maintenance windows.
  incidents: {
    list: (query?: IncidentListQuery, opts?: RequestOptions) =>
      http.get<IncidentListResponse>("/api/incidents", query as Record<string, unknown> | undefined, opts),
    ack: (id: string) => http.post<Incident>("/api/incidents/ack", { id }),
    // Undoes an acknowledgement while the incident is still open; 409 once it closed.
    unack: (id: string) => http.post<Incident>("/api/incidents/unack", { id }),
    // minutes 0 ends a snooze.
    snooze: (id: string, minutes: number) => http.post<Incident>("/api/incidents/snooze", { id, minutes }),
  },

  maintenance: {
    list: (opts?: RequestOptions) =>
      http.get<{ windows: MaintenanceWindow[]; now: string }>("/api/maintenance-windows", undefined, opts),
    upsert: (input: MaintenanceWindowInput) => http.post<MaintenanceWindow>("/api/maintenance-windows", input),
    delete: (id: string) => http.post<{ ok: boolean }>("/api/maintenance-windows/delete", { id }),
  },

  machines: {
    list: (opts?: RequestOptions) =>
      http.get<{ machines: MachineView[] } | MachineView[]>("/api/machines", undefined, opts),
    create: (input: MachineProfileInput) => http.post<MachineView>("/api/machines", input),
    update: (input: MachineProfileInput & { id: string }) =>
      http.post<MachineView>("/api/machines/update", input),
    delete: (id: string) => http.post<{ ok: boolean }>("/api/machines/delete", { id }),
    renew: (id: string, next_renewal?: string) =>
      http.post<MachineView>("/api/machines/renew", { id, next_renewal }),
    runReminders: (id?: string) =>
      http.post<{ fired: RenewalReminderFire[] }>("/api/machines/reminders/run", id ? { id } : {}),
    revealLink: (id: string, kind: "console" | "detail", step_up_grant: string) =>
      http.post<MachineLinkRevealResponse>("/api/machines/reveal-link", { id, kind, step_up_grant }),
  },

  // One sorted list of what runs out across machine renewals, VPN users,
  // shares and TLS certificates. A server older than the endpoint answers a
  // plain 404, which the console reads as "needs a newer server", never as
  // "nothing is due".
  expiring: {
    list: (within?: number, opts?: RequestOptions) =>
      http.get<ExpiringResponse>("/api/expiring", { within }, opts),
  },

  machineVendors: {
    list: (opts?: RequestOptions) =>
      http.get<{ vendors: MachineVendorView[] } | MachineVendorView[]>("/api/machine-vendors", undefined, opts),
    upsert: (input: MachineVendorInput) =>
      http.post<{ vendor: MachineVendorView }>("/api/machine-vendors", input),
    delete: (id: string) => http.post<{ ok: boolean }>("/api/machine-vendors/delete", { id }),
  },

  audit: {
    query: (params?: {
      action?: string;
      decision?: string;
      node_id?: string;
      actor_id?: string;
      token_id?: string;
      scope?: string;
      correlation_id?: string;
      q?: string;
      at_from?: string;
      at_to?: string;
      /** Action prefixes to drop inside the scan, at most 16. */
      exclude_action?: string;
      /** Decisions to drop inside the scan (allow, deny, observe, warn, dismiss). */
      exclude_decision?: string;
      limit?: number;
      offset?: number;
    }, opts?: RequestOptions) =>
      http.get<AuditQueryResponse>("/api/audit", params as Record<string, unknown>, opts),
    verify: () => http.get<AuditVerifyResponse>("/api/audit/verify"),
  },

  netpolicy: {
    list: (opts?: RequestOptions) =>
      http.get<{ policies: NetPolicyView[] }>("/api/netpolicy", undefined, opts),
    upsert: (input: NetPolicyUpsertRequest) => afterReferenceChange("outbound_policy", http.post<NetPolicyView>("/api/netpolicy", input)),
    delete: (target_node_id: string) =>
      afterReferenceChange("outbound_policy", http.post<{ ok: boolean }>("/api/netpolicy/delete", { target_node_id })),
    plan: (node_id: string) => http.post<ApprovalView>("/api/netpolicy/plan", { node_id }),
    /** Turn a node's manual policy into an outbound policy targeting it, with one reviewed plan. */
    convert: (target_node_id: string, input: { name?: string; priority?: number } = {}) =>
      afterReferenceChange("outbound_policy", http.post<NetPolicyConvertResult>("/api/netpolicy/convert", { target_node_id, ...input })),
    graph: (opts?: RequestOptions) =>
      http.get<NetPolicyGraph>("/api/netpolicy/graph", undefined, opts),
    matrix: (direction: "egress" | "ingress" = "egress", opts?: RequestOptions) =>
      http.get<NetPolicyMatrix>("/api/netpolicy/matrix", { direction }, opts),
  },

  groups: {
    list: (opts?: RequestOptions) => http.get<GroupsListResponse>("/api/groups", undefined, opts),
    upsert: (input: GroupUpsertRequest) => afterReferenceChange("group", http.post<GroupView>("/api/groups", input)),
    delete: (id: string) => http.post<{ ok: boolean }>("/api/groups/delete", { id }),
    reorder: (items: { id: string; parent_id?: string; order: number }[]) =>
      http.post<{ ok: boolean }>("/api/groups/reorder", { items }),
    members: (group_id: string, add: string[], remove: string[]) =>
      afterReferenceChange("group", http.post<GroupView>("/api/groups/members", { group_id, add, remove })),
    preview: (selector: GroupSelector) =>
      http.post<{ node_ids: string[]; count: number }>("/api/groups/preview", selector),
    seed: () => http.post<{ created: number; skipped: number }>("/api/groups/seed", {}),
    /** Every object that names the group, by the kinds this session may read. */
    usedBy: (id: string, opts?: RequestOptions) =>
      http.get<GroupUsedByResponse>("/api/groups/used-by", { id }, opts),
  },

  groupPolicy: {
    list: (opts?: RequestOptions) =>
      http.get<{ policies: GroupPolicyView[] }>("/api/group-policies", undefined, opts),
    /** 409 version_conflict when someone saved since `version` was read. */
    upsert: (input: GroupPolicyUpsertRequest) =>
      afterReferenceChange("outbound_policy", http.post<GroupPolicyView>("/api/group-policies", input)),
    delete: (id: string) => afterReferenceChange("outbound_policy", http.post<{ ok: boolean }>("/api/group-policies/delete", { id })),
    plan: () => http.post<GroupPolicyPlanResult>("/api/group-policies/plan", {}),
  },

  dns: {
    deployments: (opts?: RequestOptions) =>
      http.get<{ deployments: DNSDeploymentView[] }>("/api/dns/deployments", undefined, opts),
    discover: (opts?: RequestOptions) =>
      http.get<{ candidates: DiscoveredDNSCandidate[] }>("/api/dns/discover", undefined, opts),
    upsert: (input: DNSDeploymentBody) =>
      http.post<DNSDeploymentView>("/api/dns/deployments", input),
    delete: (id: string) => http.post<{ ok: boolean }>("/api/dns/deployments/delete", { id }),
    // acceptLockoutRisk overrides a blocking lint finding. The server refuses
    // the plan with 409 and the findings until it is set, and audits the
    // override when it is.
    plan: (id: string, acceptLockoutRisk = false) =>
      http.post<DNSPlanResponse>("/api/dns/plan", { id, accept_lockout_risk: acceptLockoutRisk }),
    publish: (id: string) => http.post<DNSPublishResponse>("/api/dns/publish", { id }),
    // Creates a tls check per named DoT or DoH listener of an external
    // engine, or links one already on that endpoint (design 32 S5c).
    measureCert: (id: string, ports: number[]) =>
      http.post<DNSMeasureCertResponse>("/api/dns/measure-cert", { id, ports }),
  },

  geoRouting: {
    list: (opts?: RequestOptions) =>
      http.get<{ geo_routings: GeoRouting[] }>("/api/geo-routing", undefined, opts),
    upsert: (input: GeoRoutingUpsertRequest) => http.post<GeoRouting>("/api/geo-routing", input),
    delete: (id: string) => http.post<{ ok: boolean }>("/api/geo-routing/delete", { id }),
    plan: (id: string) => http.post<GeoRoutingPlanView>("/api/geo-routing/plan", { id }),
  },

  // SSH Guard is two approvals, not one. `plan` arms the hardening together
  // with an automatic revert; `confirm` cancels that revert and is meant to be
  // pressed only after a fresh connection over the new path has produced a
  // shell. Neither call changes a node on its own: both mint an approval.
  sshGuard: {
    plan: (input: SSHGuardPlanRequest) =>
      http.post<SSHGuardPlanResponse>("/api/sshguard/plan", input as unknown as Record<string, unknown>),
    confirm: (node_id: string) =>
      http.post<{ approval: ApprovalView }>("/api/sshguard/confirm", { node_id }),
    // `knock` says whether the control plane knows a node's sequence and
    // carries no ports, so the page can stop being silent about it without
    // disclosing anything. `revealKnock` is the disclosure, and takes the same
    // step-up grant the task-script reveal does.
    knockState: (node_id: string) =>
      http.post<SSHGuardKnockStateResponse>("/api/sshguard/knock", { node_id }),
    revealKnock: (node_id: string, step_up_grant: string) =>
      http.post<SSHGuardKnockRevealResponse>("/api/sshguard/knock/reveal", { node_id, step_up_grant }),
    // `status` is the board's per-node truth: the posture the server derives
    // from the node's own sshd facts, whether the knock gate is on the node,
    // and the approvals folded in as history. One call for the fleet.
    status: (node_ids?: string[], opts?: RequestOptions) =>
      http.post<SSHGuardStatusResponse>("/api/sshguard/status", node_ids?.length ? { node_ids } : {}, opts),
    // Bookkeeping only: neither sends anything to the node. A retired gate no
    // longer raises control.lost, and a later arm ends the retirement.
    retire: (node_id: string, note: string) =>
      http.post<{ ok: boolean; node: SSHGuardNodeStatus }>("/api/sshguard/retire", { node_id, note }),
    unretire: (node_id: string) => http.post<{ ok: boolean; node: SSHGuardNodeStatus }>("/api/sshguard/unretire", { node_id }),
  },

  ddns: {
    list: (opts?: RequestOptions) => http.get<DDNSView[]>("/api/ddns", undefined, opts),
    // One endpoint serves both: an id in the body edits that profile, no id
    // creates one. `create` stays as the explicit no-id spelling.
    save: (input: DDNSUpsertRequest) => http.post<DDNSView>("/api/ddns", input),
    create: (input: DDNSUpsertRequest) => http.post<DDNSView>("/api/ddns", input),
    delete: (id: string) => http.post<{ ok: boolean }>("/api/ddns/delete", { id }),
    run: (id: string) => http.post<DDNSView>("/api/ddns/run", { id }),
  },

  tunnels: {
    list: (opts?: RequestOptions) => http.get<TunnelView[]>("/api/tunnels", undefined, opts),
    create: (input: TunnelUpsertRequest) => http.post<TunnelView>("/api/tunnels", input),
    delete: (id: string) => http.post<{ ok: boolean }>("/api/tunnels/delete", { id }),
    plan: (id: string) => http.post<ApprovalView>("/api/tunnels/plan", { id }),
  },

  plugins: {
    list: (opts?: RequestOptions) => http.get<PluginView[]>("/api/plugins", undefined, opts),
    contributions: (signal?: AbortSignal) =>
      http.get<PluginView[]>("/api/plugin-contributions", undefined, { signal }),
    trust: (signal?: AbortSignal) =>
      http.get<PluginTrustView>("/api/plugin-trust", undefined, { signal }),
    lifecycle: (opts?: RequestOptions) =>
      http.get<PluginInstallationView[]>("/api/plugins/lifecycle", undefined, opts),
    setLifecycle: (id: string, status: PluginLifecycleStatus) =>
      http.post<PluginInstallationView>("/api/plugins/lifecycle", { id, status }),
    verify: (manifest: unknown, artifact_base64: string) =>
      http.post<PluginVerifyResponse>("/api/plugins/verify", { manifest, artifact_base64 }),
    // Dashboard→plugin gateway (design-10). Calls a plugin's declared interface
    // method through the capability/scope-gated server endpoint and returns the
    // raw JSON the method produced. The server validates that the plugin is
    // active and declares (service, method) and checks the interface's scopes.
    call: <T = unknown>(
      id: string,
      service: string,
      method: string,
      payload?: unknown,
      signal?: AbortSignal,
    ) => http.post<T>("/api/plugins/call", { id, service, method, payload }, { ...ONCE, signal }),
  },

  kv: {
    list: (bucket?: string, opts?: RequestOptions) =>
      http.get<KVEntry[]>("/api/kv", bucket ? { bucket } : undefined, opts),
    put: (input: { bucket?: string; key: string; value: string }) =>
      http.post<KVEntry>("/api/kv", input),
  },

  static: {
    list: (bucket?: string, opts?: RequestOptions) =>
      http.get<StaticObject[]>("/api/static", bucket ? { bucket } : undefined, opts),
    put: (input: { bucket?: string; path: string; content: string; content_type: string }) =>
      http.post<StaticObject>("/api/static", input),
  },

  storage: {
    // `inventory` is optional so the console still renders against a server
    // that predates bucket enumeration; the store page falls back to
    // projecting the registered records when it is absent.
    buckets: (kind: StorageKind, opts?: RequestOptions) =>
      http.get<{ buckets: StorageBucket[]; inventory?: StorageBucketInventoryEntry[] }>(
        "/api/storage/buckets",
        { kind },
        opts,
      ),
    upsertBucket: (
      kind: StorageKind,
      input: {
        name: string;
        display_name?: string;
        description?: string;
        index_document?: string;
        not_found_document?: string;
      },
    ) => http.post<StorageBucket>(`/api/storage/buckets?kind=${encodeURIComponent(kind)}`, input),
    bindings: (kind: StorageKind) =>
      http.get<{ bindings: StorageBinding[] }>("/api/storage/bindings", { kind }),
    upsertBinding: (
      kind: StorageKind,
      input: {
        id?: string;
        bucket: string;
        hostname: string;
        path_prefix?: string;
        enabled?: boolean;
      },
    ) => http.post<StorageBinding>(`/api/storage/bindings?kind=${encodeURIComponent(kind)}`, input),
    deleteBinding: (kind: StorageKind, id: string) =>
      http.post<{ ok: boolean }>("/api/storage/bindings/delete", { kind, id }),
    tokens: (kind: StorageKind, opts?: RequestOptions) =>
      http.get<{ tokens: StorageTokenView[] }>("/api/storage/tokens", { kind }, opts),
    createToken: (
      kind: StorageKind,
      input: { name: string; access: StorageAccess; buckets?: string[] },
    ) =>
      http.post<StorageTokenCreateResponse>(
        `/api/storage/tokens?kind=${encodeURIComponent(kind)}`,
        input,
      ),
    revokeToken: (kind: StorageKind, token_id: string) =>
      http.post<StorageTokenView>("/api/storage/tokens/revoke", { kind, token_id }),
  },

  publishing: {
    /**
     * Every published route the caller may see, across origins. The server
     * filters per origin on that origin's own read scope, so this cannot show a
     * route the per-origin API would have refused to list.
     */
    records: (opts?: RequestOptions) =>
      http.get<PublishingRecordList>("/api/publishing/records", undefined, opts),
  },

  logs: {
    sources: (opts?: RequestOptions) =>
      http.get<{ sources: LogSource[] }>("/api/logs/sources", undefined, opts),
    upsertSource: (input: LogSourceUpsertRequest) =>
      http.post<LogSource>("/api/logs/sources", input),
    deleteSource: (id: string) =>
      http.post<{ ok: boolean }>("/api/logs/sources/delete", { id }),
    purgeSource: (id: string) =>
      http.post<{ ok: boolean }>("/api/logs/sources/purge", { id }),
    query: (params: {
      source_id: string;
      q?: string;
      since?: string;
      until?: string;
      limit?: number;
      before_seq?: number;
    }, opts?: RequestOptions) => http.get<LogQueryResponse>("/api/logs/query", params as Record<string, unknown>, opts),
    stats: (source_id?: string, opts?: RequestOptions) =>
      http.get<{ stats: LogSourceStatsView[] }>(
        "/api/logs/stats",
        source_id ? { source_id } : undefined,
        opts,
      ),
  },

  // sing-box connection trace. Reads take log:read, writes take log:admin, and
  // every node-scoped endpoint is additionally filtered by the caller's node
  // whitelist on the server.
  //
  // Each read takes an optional AbortSignal, and the live tail must pass one:
  // the client holds a 750ms GET cache keyed on the path, so a 2s poll that
  // omits the signal would be served the same page it already has and a
  // running capture would look frozen.
  trace: {
    connections: (params: Record<string, string | number>, opts?: RequestOptions) =>
      http.get<TraceConnectionsResponse>("/api/trace/connections", params, opts),
    sessions: (opts?: RequestOptions) =>
      http.get<TraceSessionsResponse>("/api/trace/sessions", undefined, opts),
    startSession: (input: TraceSessionCreateRequest) =>
      http.post<TraceSession>("/api/trace/sessions", input),
    stopSession: (id: string) => http.post<TraceSession>("/api/trace/sessions/stop", { id }),
    deleteSession: (id: string) =>
      http.post<TraceSessionDeleteResponse>("/api/trace/sessions/delete", { id }),
    prune: (input: TracePruneRequest) =>
      http.post<TracePruneResponse>("/api/trace/prune", input),
    lines: (
      params: { session_id: string; after_seq?: number; limit?: number },
      opts?: RequestOptions,
    ) => http.get<TraceLinesResponse>("/api/trace/lines", params as Record<string, unknown>, opts),
    policy: (node_id?: string, opts?: RequestOptions) =>
      http.get<TracePolicyResponse>("/api/trace/policy", node_id ? { node_id } : undefined, opts),
    setPolicy: (input: TracePolicyUpsertRequest) =>
      http.post<TracePolicy>("/api/trace/policy", input),
    hops: (
      params: { node_id: string; core_generation: number; log_id: number; started_at?: string },
      opts?: RequestOptions,
    ) => http.get<TraceHopsResponse>("/api/trace/hops", params as Record<string, unknown>, opts),
    stats: (opts?: RequestOptions) => http.get<TraceStatsResponse>("/api/trace/stats", undefined, opts),
  },

  // The local evidence budgets (design 26, R1). log:read reads them; only a
  // full administrator (scope *, no node restriction) saves, naming the
  // version it read (409 when someone saved since). Servers up to
  // alpha-0.2.2a117 do not have this route, so callers read it only once the
  // policy list shows a newer server (it carries raw_effective).
  evidence: {
    settings: (opts?: RequestOptions) =>
      http.get<EvidenceSettingsResponse>("/api/evidence/settings", undefined, opts),
    setSettings: (input: EvidenceSettings) =>
      http.post<EvidenceSettingsResponse>("/api/evidence/settings", input),
  },

  notify: {
    channels: (opts?: RequestOptions) =>
      http.get<NotifyChannelView[]>("/api/notify/channels", undefined, opts),
    upsertChannel: (input: NotifyChannelUpsertRequest) =>
      http.post<NotifyChannelView>("/api/notify/channels", input),
    deleteChannel: (id: string) =>
      http.post<{ ok: boolean }>("/api/notify/channels/delete", { id }),
    test: (input: NotifyTestRequest) =>
      http.post<{ ok: boolean; channel: string }>("/api/notify/test", input),
    // Tests a stored channel server-side: no config leaves the server, and a
    // failed send still answers 200 with ok false and the classified reason.
    testChannel: (id: string) =>
      http.post<NotifyChannelTestResponse>("/api/notify/channels/test", { id }),
    // The Sent log: the notification outbox, newest first.
    deliveries: (query: NotifyDeliveriesQuery, opts?: RequestOptions) =>
      http.get<NotifyDeliveriesResponse>("/api/notify/deliveries", query as Record<string, unknown>, opts),
    // The presentation catalogue: each event type's category, severity and
    // glyph. Servers before slice P answer 404; the console then uses its own
    // mirror (notifyCatalogueModel).
    catalogue: (opts?: RequestOptions) =>
      http.get<NotifyCatalogueResponse>("/api/notify/catalogue", undefined, opts),
    // The control-plane witness: what each witness node last relayed, read
    // against the plans that configured it.
    witness: (opts?: RequestOptions) =>
      http.get<WitnessStatusResponse>("/api/notify/witness", undefined, opts),
    // Files a witness plan (configure or remove); nothing changes on the node
    // until the approval is decided.
    planWitness: (input: WitnessPlanRequest) =>
      http.post<{ approval: ApprovalView }>("/api/notify/witness/plan", input),
    webhooks: (opts?: RequestOptions) =>
      http.get<{ webhooks: NotifyWebhookView[] }>("/api/notify/webhooks", undefined, opts),
    // Create returns the plaintext secret; edit returns the plain view. The
    // caller decides which by whether it passed an id, exactly as the server does.
    upsertWebhook: (input: NotifyWebhookUpsertRequest) =>
      http.post<NotifyWebhookSecretResponse>("/api/notify/webhooks", input),
    deleteWebhook: (id: string) =>
      http.post<{ ok: boolean }>("/api/notify/webhooks/delete", { id }),
    rotateWebhookSecret: (id: string) =>
      http.post<NotifyWebhookSecretResponse>("/api/notify/webhooks/rotate", { id }),
    webhookDeliveries: (id: string, opts?: RequestOptions) =>
      http.get<{ deliveries: NotifyWebhookDelivery[] }>(
        "/api/notify/webhooks/deliveries",
        { id },
        opts,
      ),
    // Fires the webhook through the identical path the public endpoint uses, so
    // the operator proves the whole chain (event, rule, channel) rather than a
    // shortcut past it. No secret needed: the caller is already authenticated.
    testWebhook: (id: string, data?: Record<string, string>) =>
      http.post<NotifyWebhookDelivery>("/api/notify/webhooks/test", { id, data }),
    rules: (opts?: RequestOptions) =>
      http.get<{ rules: NotifyRuleView[] }>("/api/notify/rules", undefined, opts),
    upsertRule: (input: NotifyRuleUpsertRequest) =>
      http.post<NotifyRuleView>("/api/notify/rules", input),
    deleteRule: (id: string) =>
      http.post<{ ok: boolean }>("/api/notify/rules/delete", { id }),
  },

  agentUpdates: {
    list: (opts?: RequestOptions) =>
      http.get<{ policies: AgentUpdatePolicy[] }>("/api/nodes/agent-updates", undefined, opts),
    releases: (opts?: RequestOptions) =>
      http.get<AgentReleaseInfo>("/api/nodes/agent-updates/releases", undefined, opts),
    upsert: (input: AgentUpdatePolicyUpsertRequest) =>
      http.post<AgentUpdatePolicy>("/api/nodes/agent-updates", input),
    delete: (node_id: string) =>
      http.post<{ ok: boolean }>("/api/nodes/agent-updates/delete", { node_id }),
    plan: (node_id: string, force?: boolean) =>
      http.post<ApprovalView>("/api/nodes/agent-updates/plan", { node_id, force }),
    artifacts: (opts?: RequestOptions) =>
      http.get<AgentArtifactListing>("/api/nodes/agent-updates/artifacts", undefined, opts),
    // 200 once the release bytes verify; stored=false with a note when the
    // store was full and only the digest and chunk manifest were recorded.
    importArtifact: (input: AgentArtifactRequest) =>
      http.post<AgentArtifactImportView>("/api/nodes/agent-updates/artifacts/import", input),
    deleteArtifact: (input: AgentArtifactRequest) =>
      http.post<{ deleted: boolean; sha256: string }>(
        "/api/nodes/agent-updates/artifacts/delete",
        input,
      ),
    // Design 31 S5: the mirror registry, every readable node's source order,
    // the open registry plans and what the last downloads say per mirror.
    mirrors: (opts?: RequestOptions) =>
      http.get<AgentMirrorsView>("/api/nodes/agent-updates/mirrors", undefined, opts),
    // Files an agent.mirrors plan; the registry changes only when its
    // approval is approved. Fleet agent admins only (403 for a principal
    // confined to some nodes).
    planMirror: (input: AgentMirrorPlanRequest) =>
      http.post<AgentMirrorPlanResponse>("/api/nodes/agent-updates/mirrors/plan", input),
  },

  oidc: {
    providers: (opts?: RequestOptions) =>
      http.get<{ providers: OIDCProviderView[] }>("/api/auth/oidc/providers", undefined, opts),
    upsertProvider: (input: OIDCProviderUpsertRequest) =>
      http.post<OIDCProviderView>("/api/auth/oidc/providers", input, ONCE),
    deleteProvider: (id: string) =>
      http.post<{ status: string }>("/api/auth/oidc/providers/delete", { id }),
    testProvider: (issuer: string) =>
      http.post<OIDCProviderTestResult>("/api/auth/oidc/providers/test", { issuer }),
  },

  users: {
    list: (opts?: RequestOptions) => http.get<{ users: UserView[] }>("/api/users", undefined, opts),
    create: (input: UserCreateRequest) => http.post<UserView>("/api/users", input),
    update: (input: UserUpdateRequest) => http.post<UserView & AccountTokens>("/api/users/update", input),
    delete: (id: string) => http.post<{ ok: boolean }>("/api/users/delete", { id }),
  },

  tokens: {
    list: (opts?: RequestOptions) => http.get<TokenView[]>("/api/tokens", undefined, opts),
    create: (input: TokenCreateRequest) =>
      http.post<TokenCreateResponse>("/api/tokens", input),
    revoke: (token_id: string) => http.post<TokenView>("/api/tokens/revoke", { token_id }),
    delete: (token_id: string) => http.post<{ ok: boolean }>("/api/tokens/delete", { token_id }),
  },

  proxy: {
    // Every proxy user the server has, read with proxy:read. The share API
    // accepts any non-empty proxy_user_id, and a share bound to a user that
    // does not exist serves the same empty 404 as an unknown path, so this list
    // is what lets the console offer a choice and mark a dangling share.
    users: (opts?: RequestOptions) =>
      http.get<{ users: ProxyUserView[] }>("/api/proxy/users", undefined, opts),
    // Every relay line's downstream route whose two ends this session may
    // read (proxy:read). Monitoring's Topology draws them relay to exit.
    lineChains: (opts?: RequestOptions) =>
      http.get<{ chains: LineChainView[] | null }>("/api/network/lines/chains", undefined, opts),
    topologyEdges: (opts?: RequestOptions) =>
      http.get<{ edges: { from_node_id: string; to_node_id: string; line_count: number; kind: string }[] }>("/api/network/lines/topology", undefined, opts),
  },

  subscriptionShares: {
    list: (opts?: RequestOptions) =>
      http.get<SubscriptionShareView[]>("/api/subscription-shares", undefined, opts),
    create: (body: SubscriptionShareCreateRequest) =>
      http.post<SubscriptionShareView>("/api/subscription-shares", body),
    // Changes a share without minting a new URL. Expiry used to be settable
    // only at creation, so extending a share meant deleting it and handing out
    // a new link -- the one thing a share exists to avoid. Rotation stays a
    // separate action because it does invalidate the URL.
    update: (id: string, body: SubscriptionShareUpdateRequest) =>
      http.patch<SubscriptionShareView>(
        `/api/subscription-shares/${encodeURIComponent(id)}`,
        body,
      ),
    // Rotation invalidates the old URL immediately and drops the cached output
    // for that share. The answer is the share without its token, like every
    // share view; the new URL comes from reveal, after step-up.
    rotate: (id: string) =>
      http.post<SubscriptionShareView>(
        `/api/subscription-shares/${encodeURIComponent(id)}/rotate`,
        {},
      ),
    refresh: (id: string) =>
      http.post<unknown>(`/api/subscription-shares/${encodeURIComponent(id)}/refresh`, {}),
    remove: (id: string) => http.del<void>(`/api/subscription-shares/${encodeURIComponent(id)}`),
    // The token, through the one reveal gate: 403 step_up_required without a
    // grant, then the share's path and URL with one. Each reveal is audited.
    reveal: (id: string, stepUpGrant: string) =>
      http.post<ShareRevealResponse>(
        `/api/subscription-shares/${encodeURIComponent(id)}/reveal`,
        { step_up_grant: stepUpGrant },
      ),
  },

  // An identity's subscription link. vpn-core's Users page owns editing it;
  // Publishing reads its status for the read-only rows it projects.
  vpnLinks: {
    get: (identityId: string, opts?: RequestOptions) =>
      http.get<IdentityLinkStatus>(`/api/vpn/users/${encodeURIComponent(identityId)}/link`, undefined, opts),
  },

  // The control plane's own health and history (metrics.db). Full
  // administrator only; 503 when the server keeps no history.
  system: {
    health: (range: MetricsRange, opts?: RequestOptions) =>
      http.get<SystemHealth>("/api/system/health", { range }, opts),
    series: (owner: string, series: string[], range: MetricsRange, points?: number, opts?: RequestOptions) =>
      http.get<MetricsQuery>("/api/system/series", { owner, series: series.join(","), range, points }, opts),
  },

  // Universal asset, relation, fact, drift, and multi-currency cost read
  // projection (Design 34, graph.db).
  graph: {
    summary: (period?: string, opts?: RequestOptions) =>
      http.get<GraphSummaryResponse>("/api/graph/summary", period ? { period } : undefined, opts),
    entities: (
      params?: { kind?: string; scope?: string; id_prefix?: string; limit?: number },
      opts?: RequestOptions,
    ) => http.get<{ entities: GraphEntityRecord[] }>("/api/graph/entities", params, opts),
    edges: (
      params?: { from?: string; to?: string; rel?: string; limit?: number },
      opts?: RequestOptions,
    ) => http.get<{ edges: GraphEdgeRecord[] }>("/api/graph/edges", params, opts),
    facts: (
      params?: { entity?: string; key?: string; limit?: number },
      opts?: RequestOptions,
    ) => http.get<{ facts: GraphFactRecord[] }>("/api/graph/facts", params, opts),
    drift: (entity?: string, opts?: RequestOptions) =>
      http.get<{ drift: GraphDriftRecord[] }>("/api/graph/drift", entity ? { entity } : undefined, opts),
    costs: (
      params?: { entity?: string; period?: string; currency?: string; limit?: number },
      opts?: RequestOptions,
    ) => http.get<{ costs: GraphCostLine[] }>("/api/graph/costs", params, opts),
  },

  services: {
    /** Without `system`, operating-system parts are left out and only counted. */
    list: (params?: { node_id?: string; system?: 1 }, opts?: RequestOptions) =>
      http.get<ServiceReport>("/api/services", params, opts),
    /** One service with everything its page prints. 404 for one that is neither listed nor signed, and on a server from before design 35 S4 (serviceRoutes tells the two apart). */
    item: (id: string, opts?: RequestOptions) => http.get<ServiceItem>("/api/services/item", { id }, opts),
    /** 5-minute resource series for one service (design 35 S5). */
    usage: (id: string, range?: MetricsRange, opts?: RequestOptions) =>
      http.get<MetricsQuery>("/api/services/usage", { id, range }, opts),
    /** Every service this account can see, in the few fields the palette searches. 404 on a server from before design 35 S4. */
    index: (opts?: RequestOptions) => http.get<ServiceIndex>("/api/services/index", undefined, opts),
    /** The report without its rows, for a page that prints counts: the totals are over every service whatever `supervisor` asks for. */
    totals: (opts?: RequestOptions) => http.get<ServiceReport>("/api/services", { supervisor: "none" }, opts),
    /** One result per item. When every item is refused the call fails with their common status, and the error's body has the results. */
    declare: (body: { items: ServiceSignItem[]; note?: string }) => http.post<{ results: ServiceSignResult[] }>("/api/services/declare", body),
    retire: (body: { id: string; note: string }) => http.post<{ id: string; declaration: ServiceDeclaration }>("/api/services/retire", body),
    undeclare: (id: string) => http.post<{ ok: boolean }>("/api/services/undeclare", { id }),
    /** Takes an old workload record off `pending` for good. 404 when somebody decided on it before. */
    dismissRecord: (recordId: string) => http.post<{ ok: boolean }>("/api/services/undeclare", { record_id: recordId }),
    baseline: {
      sign: (body: { node_id: string; hash: string }) => http.post<{ node_id: string; services: number; signed: number }>("/api/services/baseline", body),
      remove: (nodeId: string) => http.del<{ ok: boolean }>(`/api/services/baseline?node_id=${encodeURIComponent(nodeId)}`),
    },
    /** What looks left over on the nodes the caller reads. 404 on a server from before design 35 S2. */
    cleanup: (opts?: RequestOptions) => http.get<CleanupReport>("/api/cleanup", undefined, opts),
    /** Propose a time-limited systemd /run trial for operator approval (design 35 S6). */
    proposeTrial: (payload: ServiceTrialProposalRequest) =>
      http.post<ServiceProposalResult>("/api/services/trial", payload),
    /** Propose promoting an active /run trial into permanent /etc configuration (design 35 S6). */
    proposePromote: (payload: ServicePromoteProposalRequest) =>
      http.post<ServiceProposalResult>("/api/services/promote", payload),
    /** Propose reverting an active /run trial immediately (design 35 S6). */
    proposeRevert: (payload: ServiceRevertProposalRequest) =>
      http.post<ServiceProposalResult>("/api/services/revert", payload),
    /** Propose publishing a service on a domain with local ingress and Cloudflare DNS (design 35 S7). */
    proposePublish: (payload: ServicePublishProposalRequest) =>
      http.post<ServiceProposalResult>("/api/services/publish", payload),
  },

  names: {
    /** Every name of the zones the Cloudflare token can read. 404 on a server from before it, 403 for an account that reads some machines only. */
    list: (opts?: RequestOptions) => http.get<NamesReport>("/api/names", undefined, opts),
    /** Asks for a read of Cloudflare and does not wait for it. 409 without a token that can be used, 429 with Retry-After while it is too early. */
    readNow: () => http.post<{ import: NamesImport }>("/api/names/read"),
  },

  placement: {
    /** Ranked machines for a workload (design 35 S5). 404 on a server from before S5, 403 without node:read. */
    list: (query?: PlacementQuery, opts?: RequestOptions) => {
      const params: Record<string, unknown> = {};
      if (query) {
        if (query.min_mem_mb !== undefined && Number.isFinite(query.min_mem_mb) && query.min_mem_mb > 0) {
          params.min_mem_mb = Math.floor(query.min_mem_mb);
        }
        if (query.min_cpu_cores !== undefined && Number.isFinite(query.min_cpu_cores) && query.min_cpu_cores > 0) {
          params.min_cpu_cores = query.min_cpu_cores;
        }
        if (query.min_disk_gb !== undefined && Number.isFinite(query.min_disk_gb) && query.min_disk_gb > 0) {
          params.min_disk_gb = query.min_disk_gb;
        }
        if (query.min_traffic_gb !== undefined && Number.isFinite(query.min_traffic_gb) && query.min_traffic_gb > 0) {
          params.min_traffic_gb = query.min_traffic_gb;
        }
        if (query.arch && query.arch !== "all") params.arch = query.arch;
        if (query.region?.trim()) params.region = query.region.trim();
        if (Array.isArray(query.reachability)) {
          const joined = query.reachability.filter(Boolean).join(",");
          if (joined) params.reachability = joined;
        } else if (typeof query.reachability === "string" && query.reachability.trim()) {
          params.reachability = query.reachability.trim();
        }
        if (query.window) params.window = query.window;
      }
      return http.get<PlacementReport>("/api/placement", params, opts);
    },
  },

  cloud: {
    overview: (opts?: RequestOptions) =>
      http.get<CloudOverviewResponse>("/api/cloud/overview", undefined, opts),
    workloads: {
      list: (opts?: RequestOptions) =>
        http.get<WorkloadUnit[]>("/api/cloud/workloads", undefined, opts),
      upsert: (body: Partial<WorkloadUnit> & { name: string }) =>
        http.post<WorkloadUnit>("/api/cloud/workloads", body),
      remove: (id: string) =>
        http.post<{ ok: boolean }>("/api/cloud/workloads/delete", { id }),
    },
    databases: {
      list: (opts?: RequestOptions) =>
        http.get<ManagedDatabase[]>("/api/cloud/databases", undefined, opts),
      upsert: (body: Partial<ManagedDatabase> & { name: string; engine: string; node_id: string }) =>
        http.post<ManagedDatabase>("/api/cloud/databases", body),
      remove: (id: string) =>
        http.post<{ ok: boolean }>("/api/cloud/databases/delete", { id }),
    },
    routes: {
      list: (opts?: RequestOptions) =>
        http.get<PublishedRoute[]>("/api/cloud/routes", undefined, opts),
      upsert: (body: Partial<PublishedRoute> & { hostname: string; origin_ref: string }) =>
        http.post<PublishedRoute>("/api/cloud/routes", body),
      remove: (id: string) =>
        http.post<{ ok: boolean }>("/api/cloud/routes/delete", { id }),
    },
  },

  sovereign: {
    spendSummary: (opts?: RequestOptions) =>
      http.get<SpendSummaryResponse>("/api/inventory/spend-summary", undefined, opts),
    declaredExpiries: {
      list: (opts?: RequestOptions) =>
        http.get<DeclaredExpiryItem[]>("/api/inventory/declared-expiries", undefined, opts),
      upsert: (body: Partial<DeclaredExpiryItem> & { name: string; expires_at: string }) =>
        http.post<DeclaredExpiryItem>("/api/inventory/declared-expiries", body),
      remove: (id: string) =>
        http.post<{ ok: boolean }>("/api/inventory/declared-expiries/delete", { id }),
    },
    rekeyNodes: (dryRun = false) =>
      http.post<{
        ok?: boolean;
        dry_run?: boolean;
        malformed_node_ids?: string[] | null;
        malformed_nodes_count?: number;
        remapped?: Record<string, string>;
        aliases?: Record<string, string>;
      }>("/api/nodes/rekey", dryRun ? { dry_run: true } : { all_malformed: true }),
    nodeAssessment: {
      get: (node_id: string, opts?: RequestOptions) =>
        http.get<NodeEnvironmentAssessment>("/api/nodes/assessment", { node_id }, opts),
      refresh: (node_id: string, interval_hours?: number) =>
        http.post<NodeEnvironmentAssessment>("/api/nodes/assessment", { node_id, interval_hours }),
    },
    nodeReachability: {
      get: (node_id: string, opts?: RequestOptions) =>
        http.get<{ node_id: string; reachability?: NodeReachabilitySpec }>("/api/nodes/reachability", { node_id }, opts),
      update: (node_id: string, reachability: NodeReachabilitySpec) =>
        http.post<{ ok: boolean; node_id: string; reachability: NodeReachabilitySpec }>("/api/nodes/reachability", {
          node_id,
          reachability,
        }),
    },
    changeSets: {
      list: (opts?: RequestOptions) =>
        http.get<ChangeSetRecord[]>("/api/changesets", undefined, opts),
    },
    correlation: (id: string, opts?: RequestOptions) =>
      http.get<CorrelationTimelineResponse>(`/api/correlations/${encodeURIComponent(id)}`, undefined, opts),
    consoleRelease: (opts?: RequestOptions) =>
      http.get<{
        server_version?: string;
        server_commit?: string;
        dashboard_ref?: string;
        dashboard_built?: string;
        live_release?: { release_id?: string; swapped_at?: string };
      }>("/api/system/console-release", undefined, opts),
    // Rescans the plugin directory, serves bundles that changed there without a
    // restart, and restarts the active runtimes.
    reloadPlugins: () =>
      http.post<{
        ok: boolean;
        active_plugins?: string[];
        restarted?: number;
        changes?: { id: string; from?: string; to: string; outcome: "added" | "upgraded" | "kept"; reason?: string }[];
        rejected?: { bundle: string; reason: string }[];
      }>("/api/plugins/reload", {}),
  },

  health: () => http.get<{ status: string }>("/api/health"),
  version: (opts?: RequestOptions) => http.get<BuildInfo>("/api/version", undefined, opts),
};

/** Normalize list endpoints that may return either a bare array or {key:[]}. */
/** Query parameters GET /api/network/approvals honours. See api.approvals.list. */
export interface ApprovalListParams {
  /** One status or a comma list; "stale" is accepted as a pseudo-status. */
  status?: ApprovalStatus | "stale" | string | Array<ApprovalStatus | "stale" | string>;
  plugin?: string;
  node_id?: string;
  /** RFC 3339 instant; rows updated at or after it. */
  since?: string;
  limit?: number;
  offset?: number;
  /** "plan" asks for the plan text on every row. */
  include?: "plan";
  include_dismissed?: boolean;
}

/** The envelope the server answers when any list parameter is present. */
export type ApprovalListResponse = {
  approvals: ApprovalView[];
  total?: number;
  limit?: number;
  offset?: number;
};

// The second overload exists for envelopes that carry more than lists, such as
// the approvals listing's `total`; the first keeps inference for every caller
// whose envelope is nothing but arrays.
export function unwrap<T>(res: T[] | Record<string, T[]>, key: string): T[];
export function unwrap<T>(res: T[] | { [key: string]: unknown }, key: string): T[];
export function unwrap<T>(res: T[] | Record<string, unknown>, key: string): T[] {
  if (Array.isArray(res)) return res;
  const v = (res as Record<string, unknown>)[key];
  return Array.isArray(v) ? v : [];
}
