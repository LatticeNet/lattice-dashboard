/**
 * Pure aggregation model for the Sovereign Pulse Bar & Substrate Capacity Ribbon.
 *
 * Computes fleet-wide CPU cores, memory capacity/usage, storage capacity/usage,
 * live aggregate RX/TX bandwidth (bytes/sec), cumulative transfer since boot,
 * and normalized monthly spend parts across currencies. Kept framework-free so
 * `node --test` verifies every edge case directly.
 */
import type { Node } from "@/lib/api/types";
import { hasMetricSample, isReporting } from "@/lib/nodeStatus";
import { canonicalCurrency } from "@/lib/currency";
import { formatMoney } from "@/lib/format";

export interface SubstrateCapacitySummary {
  totalNodes: number;
  onlineNodes: number;
  offlineNodes: number;
  degradedNodes: number;
  disabledNodes: number;
  totalCpuCores: number;
  avgCpuPercent: number | undefined;
  totalMemBytes: number;
  usedMemBytes: number;
  totalDiskBytes: number;
  usedDiskBytes: number;
  highDiskNodes: number;
  rxBytesPerSec: number;
  txBytesPerSec: number;
  rxTotalBytes: number;
  txTotalBytes: number;
}

/** Disk usage threshold (percent) above which a reporting node counts as high disk pressure. */
export const HIGH_DISK_PERCENT = 85;

/**
 * Aggregate hardware, utilization, and live throughput across a list of nodes
 * (either the whole fleet or a filtered slice on `/nodes`).
 *
 * Total CPU cores, total memory, and total disk include every non-disabled node
 * with host facts or metric totals so capacity does not fluctuate on transient
 * missed beats; live CPU average and RX/TX rates sum only reporting nodes with
 * valid samples so stale numbers never masquerade as live traffic.
 */
export function summarizeSubstrateCapacity(nodes: readonly Node[]): SubstrateCapacitySummary {
  const out: SubstrateCapacitySummary = {
    totalNodes: nodes.length,
    onlineNodes: 0,
    offlineNodes: 0,
    degradedNodes: 0,
    disabledNodes: 0,
    totalCpuCores: 0,
    avgCpuPercent: undefined,
    totalMemBytes: 0,
    usedMemBytes: 0,
    totalDiskBytes: 0,
    usedDiskBytes: 0,
    highDiskNodes: 0,
    rxBytesPerSec: 0,
    txBytesPerSec: 0,
    rxTotalBytes: 0,
    txTotalBytes: 0,
  };

  let cpuSum = 0;
  let cpuCount = 0;

  for (const node of nodes) {
    if (node.disabled || node.status === "disabled") {
      out.disabledNodes += 1;
      continue;
    }
    const reporting = isReporting(node);
    if (node.status === "degraded") {
      out.degradedNodes += 1;
    } else if (reporting) {
      out.onlineNodes += 1;
    } else {
      out.offlineNodes += 1;
    }

    const cores = node.host_facts?.cpu_cores ?? 0;
    if (cores > 0) out.totalCpuCores += cores;

    const memTotal = node.metrics?.memory_total ?? node.host_facts?.memory_total ?? 0;
    if (memTotal > 0) out.totalMemBytes += memTotal;

    const diskTotal = node.metrics?.disk_total ?? 0;
    if (diskTotal > 0) out.totalDiskBytes += diskTotal;

    if (!reporting || !hasMetricSample(node.metrics)) continue;

    const m = node.metrics;
    if (typeof m?.cpu_percent === "number" && Number.isFinite(m.cpu_percent)) {
      cpuSum += Math.min(100, Math.max(0, m.cpu_percent));
      cpuCount += 1;
    }
    if (typeof m?.memory_used === "number" && m.memory_used > 0) {
      out.usedMemBytes += m.memory_used;
    }
    if (typeof m?.disk_used === "number" && m.disk_used > 0) {
      out.usedDiskBytes += m.disk_used;
      if (diskTotal > 0 && (m.disk_used / diskTotal) * 100 >= HIGH_DISK_PERCENT) {
        out.highDiskNodes += 1;
      }
    }
    if (typeof m?.net_rx_speed === "number" && m.net_rx_speed > 0) {
      out.rxBytesPerSec += m.net_rx_speed;
    }
    if (typeof m?.net_tx_speed === "number" && m.net_tx_speed > 0) {
      out.txBytesPerSec += m.net_tx_speed;
    }
    if (typeof m?.net_rx_bytes === "number" && m.net_rx_bytes > 0) {
      out.rxTotalBytes += m.net_rx_bytes;
    }
    if (typeof m?.net_tx_bytes === "number" && m.net_tx_bytes > 0) {
      out.txTotalBytes += m.net_tx_bytes;
    }
  }

  if (cpuCount > 0) {
    out.avgCpuPercent = Math.round(cpuSum / cpuCount);
  }
  return out;
}

/**
 * Format a `monthly_cents_by_currency` map into deterministic, canonical money
 * strings (e.g. `["CNY 879.92", "USD 353.74"]`). Zero or negative entries are omitted.
 */
export function formatSpendEntries(monthlyByCurrency: Readonly<Record<string, number>> | undefined): string[] {
  if (!monthlyByCurrency) return [];
  const merged = new Map<string, number>();
  for (const [rawCur, cents] of Object.entries(monthlyByCurrency)) {
    if (typeof cents !== "number" || !Number.isFinite(cents) || cents <= 0) continue;
    const cur = canonicalCurrency(rawCur) || "USD";
    merged.set(cur, (merged.get(cur) ?? 0) + cents);
  }
  return [...merged.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([cur, cents]) => formatMoney(cents, cur));
}
