/**
 * Pure model for the Placement lens on Nodes (`?placement=1`, design 35 S5):
 * query codecs, API query shaping, availability tracking across server upgrades,
 * capacity formatting, reachability badges, traffic/cost summaries, and the 18
 * deterministic exclusion reasons with a monospace fallback for future codes.
 *
 * Kept free of Vue components so `node --test` exercises every branch directly.
 */
import { shallowRef } from "vue";

import type { QueryParamCodec } from "@/composables/useQueryParam";
import { ApiError } from "@/lib/api/client";
import type {
  PlacementBasis,
  PlacementCost,
  PlacementNode,
  PlacementQuery,
  PlacementReachability,
  PlacementReachabilityToken,
  PlacementReport,
  PlacementTraffic,
  PlacementWindow,
} from "@/lib/api/types";
import { isRouteMissing } from "@/components/services/serviceRoutes";
import { fieldText } from "@/lib/formValue";
import { NO_VALUE, formatBytes, formatMoney } from "@/lib/format";

/* ------------------------------------------------------------------ */
/* Constants & enums                                                   */
/* ------------------------------------------------------------------ */

export const PLACEMENT_PARAM = "placement";
export const PLACEMENT_POLL_MS = 30_000;

export const PLACEMENT_WINDOWS = ["24h", "7d"] as const;
export const PLACEMENT_ARCHES = ["all", "amd64", "arm64"] as const;
export type PlacementArchFilter = (typeof PLACEMENT_ARCHES)[number] | (string & {});

export const PLACEMENT_REACHABILITY_TOKENS: readonly PlacementReachabilityToken[] = [
  "public_v4",
  "public_v6",
  "direct",
  "port_forward",
  "wireguard",
];

/**
 * All 18 exclusion reason codes from Design 35 S5 section 3 (plus `never_reported`
 * alongside `offline` in case a server spells it separately). Unknown future codes
 * fall back to displaying the raw monospace code.
 */
export const KNOWN_PLACEMENT_REASONS = [
  "disabled",
  "private_level",
  "observe_level",
  "frozen",
  "offline",
  "never_reported",
  "no_exec",
  "unsupported_os",
  "metrics_withheld",
  "metrics_missing",
  "arch_mismatch",
  "region_mismatch",
  "reachability_mismatch",
  "insufficient_memory",
  "insufficient_cpu",
  "insufficient_disk",
  "traffic_unknown",
  "insufficient_traffic",
] as const;

export type KnownPlacementReason = (typeof KNOWN_PLACEMENT_REASONS)[number];

const KNOWN_REASON_SET: ReadonlySet<string> = new Set(KNOWN_PLACEMENT_REASONS);
const REACHABILITY_SET: ReadonlySet<string> = new Set(PLACEMENT_REACHABILITY_TOKENS);

export function isKnownPlacementReason(code: string | undefined): code is KnownPlacementReason {
  return !!code && KNOWN_REASON_SET.has(code);
}

export function isPlacementWindow(value: unknown): value is PlacementWindow {
  return value === "24h" || value === "7d";
}

export function isPlacementReachabilityToken(value: unknown): value is PlacementReachabilityToken {
  return typeof value === "string" && REACHABILITY_SET.has(value);
}

/* ------------------------------------------------------------------ */
/* Server capability & permission fallback                             */
/* ------------------------------------------------------------------ */

const serverHasNoPlacement = shallowRef(false);
const placementRefusedTo = shallowRef<string>();

export function placementAbsent(actor: string | undefined): boolean {
  return serverHasNoPlacement.value || (!!actor && placementRefusedTo.value === actor);
}

export function placementUnavailableKind(actor: string | undefined): "missing" | "forbidden" | null {
  if (serverHasNoPlacement.value) return "missing";
  if (actor && placementRefusedTo.value === actor) return "forbidden";
  return null;
}

export function notePlacementError(error: unknown, actor: string | undefined): "missing" | "forbidden" | null {
  if (isRouteMissing(error) || (error instanceof ApiError && error.status === 404)) {
    serverHasNoPlacement.value = true;
    return "missing";
  }
  if (error instanceof ApiError && error.isForbidden) {
    if (actor) placementRefusedTo.value = actor;
    return "forbidden";
  }
  return null;
}

export function forgetNoPlacement(): void {
  serverHasNoPlacement.value = false;
  placementRefusedTo.value = undefined;
}

/* ------------------------------------------------------------------ */
/* URL codecs                                                          */
/* ------------------------------------------------------------------ */

export const placementModeCodec: QueryParamCodec<boolean> = {
  parse: (raw) => raw === "1" || raw === "true",
  format: (value) => (value ? "1" : undefined),
};

function nonNegativeNumberCodec(integer = false): QueryParamCodec<string> {
  return {
    parse: (raw) => {
      if (typeof raw !== "string") return "";
      const trimmed = raw.trim();
      if (!trimmed) return "";
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n < 0) return "";
      return integer ? String(Math.floor(n)) : String(n);
    },
    format: (value) => {
      const trimmed = fieldText(value);
      if (!trimmed) return undefined;
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n <= 0) return undefined;
      return integer ? String(Math.floor(n)) : String(n);
    },
  };
}

export const minMemMbCodec = nonNegativeNumberCodec(true);
export const minCpuCoresCodec = nonNegativeNumberCodec(false);
export const minDiskGbCodec = nonNegativeNumberCodec(false);
export const minTrafficGbCodec = nonNegativeNumberCodec(false);

export const placementArchCodec: QueryParamCodec<string> = {
  parse: (raw) => {
    if (typeof raw !== "string") return "all";
    const trimmed = raw.trim().toLowerCase();
    return trimmed && trimmed !== "all" ? trimmed : "all";
  },
  format: (value) => {
    const trimmed = fieldText(value).toLowerCase();
    return trimmed && trimmed !== "all" ? trimmed : undefined;
  },
};

export const placementRegionCodec: QueryParamCodec<string> = {
  parse: (raw) => (typeof raw === "string" ? raw : ""),
  format: (value) => {
    const trimmed = fieldText(value);
    return trimmed ? trimmed : undefined;
  },
};

export const placementReachabilityCodec: QueryParamCodec<PlacementReachabilityToken[]> = {
  parse: (raw) => {
    if (typeof raw !== "string") return [];
    const out: PlacementReachabilityToken[] = [];
    for (const part of raw.split(",")) {
      const token = part.trim();
      if (isPlacementReachabilityToken(token) && !out.includes(token)) out.push(token);
    }
    return out;
  },
  format: (value) => {
    const kept = PLACEMENT_REACHABILITY_TOKENS.filter((token) => value.includes(token));
    return kept.length ? kept.join(",") : undefined;
  },
};

export const placementWindowCodec: QueryParamCodec<PlacementWindow> = {
  parse: (raw) => (isPlacementWindow(raw) ? raw : "24h"),
  format: (value) => (value === "24h" ? undefined : value),
};

/* ------------------------------------------------------------------ */
/* Filter state -> API query                                           */
/* ------------------------------------------------------------------ */

export interface PlacementFilterInput {
  minMemMb: string | number;
  minCpuCores: string | number;
  minDiskGb: string | number;
  minTrafficGb: string | number;
  arch: string;
  region: string;
  reachability: readonly PlacementReachabilityToken[];
  window: PlacementWindow;
}

function positiveFloat(raw: unknown): number | undefined {
  const trimmed = fieldText(raw);
  if (!trimmed) return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function positiveInt(raw: unknown): number | undefined {
  const n = positiveFloat(raw);
  return n !== undefined ? Math.floor(n) : undefined;
}

export function buildPlacementQuery(filters: PlacementFilterInput): PlacementQuery {
  const query: PlacementQuery = { window: filters.window };
  const mem = positiveInt(filters.minMemMb);
  if (mem !== undefined && mem > 0) query.min_mem_mb = mem;
  const cpu = positiveFloat(filters.minCpuCores);
  if (cpu !== undefined) query.min_cpu_cores = cpu;
  const disk = positiveFloat(filters.minDiskGb);
  if (disk !== undefined) query.min_disk_gb = disk;
  const traffic = positiveFloat(filters.minTrafficGb);
  if (traffic !== undefined) query.min_traffic_gb = traffic;
  const arch = fieldText(filters.arch).toLowerCase();
  if (arch && arch !== "all") query.arch = arch;
  const region = fieldText(filters.region);
  if (region) query.region = region;
  const reach = PLACEMENT_REACHABILITY_TOKENS.filter((token) => filters.reachability.includes(token));
  if (reach.length > 0) query.reachability = reach.join(",");
  return query;
}

export function hasActivePlacementFilters(filters: PlacementFilterInput): boolean {
  return Boolean(
    positiveInt(filters.minMemMb) ||
      positiveFloat(filters.minCpuCores) ||
      positiveFloat(filters.minDiskGb) ||
      positiveFloat(filters.minTrafficGb) ||
      (fieldText(filters.arch) && fieldText(filters.arch).toLowerCase() !== "all") ||
      fieldText(filters.region) ||
      filters.reachability.length > 0,
  );
}

/* ------------------------------------------------------------------ */
/* Partition & presentation helpers                                    */
/* ------------------------------------------------------------------ */

export interface PlacementGroups {
  eligible: PlacementNode[];
  excluded: PlacementNode[];
}

/**
 * Preserves exact server rank order within each section: eligible first
 * (`excluded: false`), excluded second (`excluded: true`).
 */
export function partitionPlacementNodes(report: PlacementReport | undefined): PlacementGroups {
  const eligible: PlacementNode[] = [];
  const excluded: PlacementNode[] = [];
  for (const node of report?.nodes ?? []) {
    if (node.excluded) excluded.push(node);
    else eligible.push(node);
  }
  return { eligible, excluded };
}

export function formatCores(cores: number | undefined): string {
  if (cores === undefined || !Number.isFinite(cores)) return NO_VALUE;
  const clamped = Math.max(0, cores);
  if (Math.abs(clamped - Math.round(clamped)) < 0.05) return String(Math.round(clamped));
  return clamped.toFixed(1);
}

export function freeRatioPercent(free: number | undefined, total: number | undefined): number | undefined {
  if (free === undefined || total === undefined || !Number.isFinite(free) || !Number.isFinite(total) || total <= 0) {
    return undefined;
  }
  return Math.min(100, Math.max(0, Math.round((free / total) * 100)));
}

export type KnownPlacementBasis = "sustained_24h" | "sustained_7d" | "instant";

export function normalizeBasis(basis: PlacementBasis | undefined): KnownPlacementBasis {
  if (basis === "sustained_7d") return "sustained_7d";
  if (basis === "sustained_24h") return "sustained_24h";
  return "instant";
}

/**
 * Summarize fleet-wide basis from the report's eligible nodes (and `reportWindow`
 * when the eligible list is empty) so a stale 24h response is never mislabelled 7d.
 */
export function dominantBasis(
  nodes: readonly PlacementNode[],
  reportWindow: PlacementWindow,
): KnownPlacementBasis {
  if (nodes.some((n) => n.basis === "sustained_7d")) return "sustained_7d";
  if (nodes.some((n) => n.basis === "sustained_24h")) return "sustained_24h";
  if (nodes.length > 0) return "instant";
  return reportWindow === "7d" ? "sustained_7d" : "sustained_24h";
}

export function activeReachabilityTokens(reach: PlacementReachability | undefined): PlacementReachabilityToken[] {
  if (!reach) return [];
  const out: PlacementReachabilityToken[] = [];
  if (reach.mode === "direct") out.push("direct");
  if (reach.public_v4) out.push("public_v4");
  if (reach.public_v6) out.push("public_v6");
  if (reach.port_forward) out.push("port_forward");
  if (reach.wireguard) out.push("wireguard");
  return out;
}

export type TrafficCellView =
  | { kind: "ok"; leftText: string; limitText?: string; resetDay?: number }
  | { kind: "not_entered" }
  | { kind: "refused"; scope?: string }
  | { kind: "unknown"; reason?: string };

export function describePlacementTraffic(traffic: PlacementTraffic | undefined): TrafficCellView {
  if (!traffic) return { kind: "unknown" };
  if (traffic.state === "ok" && traffic.left_bytes !== undefined) {
    return {
      kind: "ok",
      leftText: formatBytes(traffic.left_bytes),
      limitText: traffic.limit_bytes && traffic.limit_bytes > 0 ? formatBytes(traffic.limit_bytes) : undefined,
      resetDay: traffic.reset_day,
    };
  }
  if (traffic.state === "refused") return { kind: "refused", scope: traffic.scope };
  if (traffic.state === "none") return { kind: "not_entered" };
  return { kind: "unknown", reason: traffic.reason };
}

export type CostCellView =
  | { kind: "ok"; monthlyText: string; nextRenewal?: string }
  | { kind: "free" }
  | { kind: "one_time" }
  | { kind: "not_entered" }
  | { kind: "refused"; scope?: string }
  | { kind: "unknown"; reason?: string };

export function describePlacementCost(cost: PlacementCost | undefined): CostCellView {
  if (!cost) return { kind: "unknown" };
  if (cost.state === "ok" && cost.monthly_cents !== undefined) {
    return {
      kind: "ok",
      monthlyText: formatMoney(cost.monthly_cents, cost.currency),
      nextRenewal: cost.next_renewal || undefined,
    };
  }
  if (cost.state === "refused") return { kind: "refused", scope: cost.scope };
  if (cost.state === "none") {
    if (cost.reason === "free") return { kind: "free" };
    if (cost.reason === "one_time") return { kind: "one_time" };
    return { kind: "not_entered" };
  }
  return { kind: "unknown", reason: cost.reason };
}

export function formatCalendarDay(isoDay: string | undefined, locale?: string): string | undefined {
  if (!isoDay) return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDay);
  if (!match) return undefined;
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" });
}

/**
 * Normalize a node's exclusion reasons into primary + additional codes without duplicates.
 */
export function nodeExclusionReasons(node: Pick<PlacementNode, "reason" | "reasons">): {
  primary: string;
  extra: string[];
} {
  const all: string[] = [];
  if (node.reason) all.push(node.reason);
  for (const r of node.reasons ?? []) {
    if (r && !all.includes(r)) all.push(r);
  }
  const [primary = "unknown", ...extra] = all;
  return { primary, extra };
}
