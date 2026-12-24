/**
 * Pure validation and presentation logic for systemd `/run` service trials
 * (design 35, slice S6).
 *
 * Kept free of Vue and DOM APIs so `node --test` exercises every rule directly,
 * and every form value passes through `lib/formValue.ts` so numeric inputs never
 * throw on runtime number coercion.
 */
import type {
  FleetService,
  ServiceLocalCheck,
  ServiceProposalResult,
  ServiceTrial,
  ServiceTrialMode,
  ServiceTrialProposalRequest,
} from "@/lib/api";
import { fieldNumber, fieldText, hasFieldText } from "@/lib/formValue";
import { isGone, parseListener } from "./serviceRosterModel";

export const PROTECTED_TRIAL_UNITS = ["lattice-agent.service", "ssh.service", "sshd.service"] as const;
export const TRIAL_SEC_MIN = 30;
export const TRIAL_SEC_MAX = 600;
export const TRIAL_SEC_DEFAULT = 180;

export const TRIAL_MODES = ["dropin", "unit"] as const satisfies readonly ServiceTrialMode[];
export const TRIAL_CHECK_KINDS = ["none", "http", "tcp"] as const;
export type TrialCheckKind = (typeof TRIAL_CHECK_KINDS)[number];

const UNIT_NAME_RE = /^[a-zA-Z0-9_.@-]+\.service$/;
const PROTECTED_SET = new Set<string>(PROTECTED_TRIAL_UNITS);

export type TrialUnitError = "empty" | "protected" | "invalid";

export type TrialValidationError =
  | "missing_node"
  | "unit_empty"
  | "unit_protected"
  | "unit_invalid"
  | "missing_unit_spec"
  | "missing_dropin_spec"
  | "invalid_trial_sec"
  | "invalid_memory"
  | "invalid_cpu"
  | "invalid_check_port"
  | "invalid_check_path";

export interface TrialDraftInput {
  nodeId: unknown;
  unit: unknown;
  mode: ServiceTrialMode;
  execStart?: unknown;
  unitContent?: unknown;
  memoryMaxMb?: unknown;
  cpuQuotaPct?: unknown;
  trialSec?: unknown;
  checkKind: TrialCheckKind;
  checkPort?: unknown;
  checkPath?: unknown;
  reason?: unknown;
}

export function resolveServiceUnit(service: Pick<FleetService, "unit" | "local_name" | "name">): string {
  return (service.unit || service.local_name || service.name || "").trim();
}

export function validateTrialUnitName(rawUnit: unknown): TrialUnitError | null {
  const unit = fieldText(rawUnit);
  if (!unit) return "empty";
  if (PROTECTED_SET.has(unit)) return "protected";
  if (!UNIT_NAME_RE.test(unit)) return "invalid";
  return null;
}

/**
 * Only active Linux system-level `systemd` services outside the protected
 * control/SSH set can run `/run/systemd/system` trials.
 */
export function canTrialService(
  service?: Pick<FleetService, "supervisor" | "unit" | "local_name" | "name" | "balance"> | null,
): boolean {
  if (!service || service.supervisor !== "systemd" || isGone(service)) return false;
  return validateTrialUnitName(resolveServiceUnit(service)) === null;
}

/**
 * Render `ServiceTrialStrip` when `service.trial` is `pending_approval`,
 * `active`, `reverted`, or `failed` (once `promoted`, the permanent `/etc`
 * unit and signed declaration own the page).
 */
export function showsTrialStrip(trial?: ServiceTrial | null): trial is ServiceTrial {
  if (!trial) return false;
  return (
    trial.status === "pending_approval" ||
    trial.status === "active" ||
    trial.status === "reverted" ||
    trial.status === "failed"
  );
}

/** Whole seconds remaining until `expires_at` while `trial.status === "active"`. */
export function remainingTrialSeconds(
  trial: Pick<ServiceTrial, "status" | "expires_at">,
  nowMs: number,
): number | null {
  if (trial.status !== "active" || !trial.expires_at) return null;
  const expiresMs = Date.parse(trial.expires_at);
  if (!Number.isFinite(expiresMs)) return null;
  return Math.max(0, Math.ceil((expiresMs - nowMs) / 1000));
}

/** Remaining fraction (0..100) of the trial window for visual countdown feedback. */
export function trialRemainingPercent(
  trial: Pick<ServiceTrial, "status" | "trial_sec" | "started_at" | "expires_at">,
  nowMs: number,
): number | null {
  const leftSec = remainingTrialSeconds(trial, nowMs);
  if (leftSec === null) return null;
  const totalSec = trial.trial_sec > 0 ? trial.trial_sec : TRIAL_SEC_DEFAULT;
  return Math.min(100, Math.max(0, Math.round((leftSec / totalSec) * 100)));
}

export function formatLocalCheckTarget(check?: ServiceLocalCheck | null): string {
  if (!check || !Number.isFinite(check.port) || check.port < 1) return "";
  if (check.kind === "http") {
    const path = check.path?.startsWith("/") ? check.path : `/${check.path ?? ""}`;
    return `http://127.0.0.1:${check.port}${path}`;
  }
  return `tcp://127.0.0.1:${check.port}`;
}

export function approvalOpenTarget(approvalId: string): string {
  return `/operations/approvals?open=${encodeURIComponent(approvalId.trim())}`;
}

export function resolveProposalApprovalId(result: ServiceProposalResult): string {
  return fieldText(result.approval_id) || fieldText(result.approval?.id);
}

/** Convert placement's `min_cpu_cores` filter (e.g. `1.5` vCPU) to systemd `CPUQuota=` percent (`150`). */
export function placementCpuQuotaPct(minCpuCores: unknown): number | undefined {
  const cores = fieldNumber(minCpuCores);
  if (cores === undefined || cores <= 0) return undefined;
  return Math.max(1, Math.round(cores * 100));
}

export function placementMemoryMaxMb(minMemMb: unknown): number | undefined {
  const mb = fieldNumber(minMemMb);
  if (mb === undefined || mb <= 0) return undefined;
  return Math.max(1, Math.floor(mb));
}

export function defaultLoopbackPort(service?: Pick<FleetService, "ports"> | null): number | undefined {
  for (const raw of service?.ports ?? []) {
    const parsed = parseListener(raw);
    if (parsed && parsed.proto === "tcp" && parsed.first >= 1 && parsed.first <= 65535) {
      return parsed.first;
    }
  }
  return undefined;
}

function positiveIntOrError(raw: unknown): { value?: number; invalid: boolean } {
  if (!hasFieldText(raw)) return { invalid: false };
  const n = fieldNumber(raw);
  if (n === undefined || !Number.isInteger(n) || n < 1) return { invalid: true };
  return { value: n, invalid: false };
}

export function buildTrialProposalPayload(
  draft: TrialDraftInput,
): { ok: true; payload: ServiceTrialProposalRequest } | { ok: false; error: TrialValidationError } {
  const nodeId = fieldText(draft.nodeId);
  if (!nodeId) return { ok: false, error: "missing_node" };

  const unitErr = validateTrialUnitName(draft.unit);
  if (unitErr === "empty") return { ok: false, error: "unit_empty" };
  if (unitErr === "protected") return { ok: false, error: "unit_protected" };
  if (unitErr === "invalid") return { ok: false, error: "unit_invalid" };
  const unit = fieldText(draft.unit);

  const mode: ServiceTrialMode = draft.mode === "unit" ? "unit" : "dropin";
  const execStart = fieldText(draft.execStart);
  const unitContent = fieldText(draft.unitContent);

  const mem = positiveIntOrError(draft.memoryMaxMb);
  if (mem.invalid) return { ok: false, error: "invalid_memory" };

  const cpu = positiveIntOrError(draft.cpuQuotaPct);
  if (cpu.invalid) return { ok: false, error: "invalid_cpu" };

  let trialSec = TRIAL_SEC_DEFAULT;
  if (hasFieldText(draft.trialSec)) {
    const parsedSec = fieldNumber(draft.trialSec);
    if (
      parsedSec === undefined ||
      !Number.isInteger(parsedSec) ||
      parsedSec < TRIAL_SEC_MIN ||
      parsedSec > TRIAL_SEC_MAX
    ) {
      return { ok: false, error: "invalid_trial_sec" };
    }
    trialSec = parsedSec;
  }

  if (mode === "unit" && !unitContent && !execStart) {
    return { ok: false, error: "missing_unit_spec" };
  }
  if (mode === "dropin" && !execStart && !unitContent && mem.value === undefined && cpu.value === undefined) {
    return { ok: false, error: "missing_dropin_spec" };
  }

  let localCheck: ServiceLocalCheck | undefined;
  if (draft.checkKind === "http" || draft.checkKind === "tcp") {
    const port = fieldNumber(draft.checkPort);
    if (port === undefined || !Number.isInteger(port) || port < 1 || port > 65535) {
      return { ok: false, error: "invalid_check_port" };
    }
    if (draft.checkKind === "http") {
      const rawPath = fieldText(draft.checkPath);
      const path = rawPath || "/";
      if (!path.startsWith("/") || /\s/.test(path)) {
        return { ok: false, error: "invalid_check_path" };
      }
      localCheck = { kind: "http", port, path };
    } else {
      localCheck = { kind: "tcp", port };
    }
  }

  const reason = fieldText(draft.reason);
  const payload: ServiceTrialProposalRequest = {
    node_id: nodeId,
    unit,
    mode,
    trial_sec: trialSec,
    ...(execStart ? { exec_start: execStart } : {}),
    ...(unitContent ? { unit_content: unitContent } : {}),
    ...(mem.value !== undefined ? { memory_max_mb: mem.value } : {}),
    ...(cpu.value !== undefined ? { cpu_quota_pct: cpu.value } : {}),
    ...(localCheck ? { local_check: localCheck } : {}),
    ...(reason ? { reason } : {}),
  };

  return { ok: true, payload };
}
