import type {
  GraphCostLine,
  GraphCostSummaryRow,
  GraphDriftRecord,
  GraphEdgeRecord,
  GraphEntityRecord,
} from "@/lib/api/types";

export type GraphTab = "entities" | "edges" | "drift" | "costs";

export const GRAPH_TABS: readonly GraphTab[] = ["entities", "edges", "drift", "costs"] as const;

export function parseGraphTab(raw: unknown): GraphTab {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (typeof val === "string" && (GRAPH_TABS as readonly string[]).includes(val)) {
    return val as GraphTab;
  }
  return "entities";
}

export function currencyMinorDigits(currency: string, locale = "en-US"): number {
  const code = (currency || "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return 2;
  try {
    const resolved = new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
    }).resolvedOptions();
    return resolved.maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

export function formatMinorCurrency(amountMinor: number, currency: string, locale = "en-US"): string {
  const code = (currency || "").trim().toUpperCase();
  const digits = currencyMinorDigits(code, locale);
  const major = amountMinor / 10 ** digits;
  const formatted = major.toLocaleString(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return code ? `${code} ${formatted}` : formatted;
}

export function totalEntityCount(
  entityCounts: Record<string, number> | undefined,
  fallbackLength: number,
): number {
  if (!entityCounts) return fallbackLength;
  const values = Object.values(entityCounts);
  if (values.length === 0) return fallbackLength;
  return values.reduce((acc, n) => acc + (Number.isFinite(n) ? n : 0), 0);
}

export function distinctKinds(entities: GraphEntityRecord[]): string[] {
  const set = new Set<string>();
  for (const e of entities) {
    if (e.kind) set.add(e.kind);
  }
  return Array.from(set).sort();
}

export function distinctScopes(entities: GraphEntityRecord[]): string[] {
  const set = new Set<string>();
  for (const e of entities) {
    if (e.scope) set.add(e.scope);
  }
  return Array.from(set).sort();
}

export function filterGraphEntities(
  entities: GraphEntityRecord[],
  opts: { kind?: string; scope?: string; query?: string },
): GraphEntityRecord[] {
  const q = (opts.query ?? "").trim().toLowerCase();
  return entities.filter((e) => {
    if (opts.kind && e.kind !== opts.kind) return false;
    if (opts.scope && e.scope !== opts.scope) return false;
    if (!q) return true;
    if (e.id.toLowerCase().includes(q)) return true;
    if ((e.name ?? "").toLowerCase().includes(q)) return true;
    if ((e.scope ?? "").toLowerCase().includes(q)) return true;
    if (e.kind.toLowerCase().includes(q)) return true;
    if (e.labels) {
      for (const [k, v] of Object.entries(e.labels)) {
        if (k.toLowerCase().includes(q) || v.toLowerCase().includes(q)) return true;
      }
    }
    return false;
  });
}

export function filterGraphEdges(
  edges: GraphEdgeRecord[],
  opts: { rel?: string; query?: string },
): GraphEdgeRecord[] {
  const q = (opts.query ?? "").trim().toLowerCase();
  return edges.filter((ed) => {
    if (opts.rel && ed.rel !== opts.rel) return false;
    if (!q) return true;
    return (
      ed.from.toLowerCase().includes(q) ||
      ed.to.toLowerCase().includes(q) ||
      ed.rel.toLowerCase().includes(q)
    );
  });
}

export function summarizeCostsByCurrency(lines: GraphCostLine[]): GraphCostSummaryRow[] {
  let latestPeriod = "";
  for (const line of lines) {
    if (line.period && line.period > latestPeriod) latestPeriod = line.period;
  }
  const map = new Map<string, GraphCostSummaryRow>();
  for (const line of lines) {
    if (latestPeriod && line.period !== latestPeriod) continue;
    const code = (line.currency || "UNKNOWN").toUpperCase();
    const basis = line.basis || "declared";
    const key = `${code}|${basis}`;
    const cur = map.get(key) ?? {
      period: latestPeriod || undefined,
      currency: code,
      basis,
      total_minor: 0,
      line_count: 0,
    };
    cur.total_minor += line.amount_minor;
    cur.line_count += 1;
    map.set(key, cur);
  }
  return Array.from(map.values()).sort((a, b) =>
    a.currency !== b.currency
      ? a.currency.localeCompare(b.currency)
      : (a.basis ?? "").localeCompare(b.basis ?? ""),
  );
}

export function countDriftByReason(drifts: GraphDriftRecord[]): Record<string, number> {
  const out: Record<string, number> = { mismatch: 0, expired: 0, missing_observed: 0 };
  for (const d of drifts) {
    out[d.reason] = (out[d.reason] ?? 0) + 1;
  }
  return out;
}

export function formatJSONCompact(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
