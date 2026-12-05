import assert from "node:assert/strict";
import test from "node:test";

import type { Node } from "../../lib/api/types.ts";
import { formatSpendEntries, summarizeSubstrateCapacity } from "../pulseModel.ts";

function makeNode(id: string, overrides: Partial<Node> = {}): Node {
  return {
    id,
    name: id,
    online: true,
    status: "online",
    ...overrides,
  } as Node;
}

test("summarizeSubstrateCapacity aggregates capacity across active nodes and live metrics only from reporting nodes", () => {
  const nodes: Node[] = [
    makeNode("node_1", {
      host_facts: { cpu_cores: 4, memory_total: 8_000_000_000 } as Node["host_facts"],
      metrics: {
        collected_at: "2026-12-05T06:00:00Z",
        cpu_percent: 20,
        memory_used: 4_000_000_000,
        memory_total: 8_000_000_000,
        disk_used: 90_000_000_000,
        disk_total: 100_000_000_000,
        net_rx_speed: 1024,
        net_tx_speed: 2048,
        net_rx_bytes: 50_000,
        net_tx_bytes: 80_000,
      } as Node["metrics"],
    }),
    makeNode("node_2", {
      status: "offline",
      online: false,
      host_facts: { cpu_cores: 2, memory_total: 4_000_000_000 } as Node["host_facts"],
      metrics: {
        collected_at: "2026-12-01T00:00:00Z",
        cpu_percent: 95,
        memory_used: 3_500_000_000,
        memory_total: 4_000_000_000,
        disk_used: 48_000_000_000,
        disk_total: 50_000_000_000,
        net_rx_speed: 999_999,
        net_tx_speed: 999_999,
      } as Node["metrics"],
    }),
    makeNode("node_disabled", {
      disabled: true,
      status: "disabled",
      online: false,
      host_facts: { cpu_cores: 16, memory_total: 64_000_000_000 } as Node["host_facts"],
    }),
  ];

  const summary = summarizeSubstrateCapacity(nodes);
  assert.equal(summary.totalNodes, 3);
  assert.equal(summary.onlineNodes, 1);
  assert.equal(summary.offlineNodes, 1);
  assert.equal(summary.disabledNodes, 1);
  assert.equal(summary.totalCpuCores, 6);
  assert.equal(summary.avgCpuPercent, 20);
  assert.equal(summary.totalMemBytes, 12_000_000_000);
  assert.equal(summary.usedMemBytes, 4_000_000_000);
  assert.equal(summary.totalDiskBytes, 150_000_000_000);
  assert.equal(summary.usedDiskBytes, 90_000_000_000);
  assert.equal(summary.highDiskNodes, 1);
  assert.equal(summary.rxBytesPerSec, 1024);
  assert.equal(summary.txBytesPerSec, 2048);
});

test("formatSpendEntries normalizes currency typos, merges duplicates, and sorts by currency code", () => {
  assert.deepEqual(formatSpendEntries(undefined), []);
  assert.deepEqual(formatSpendEntries({ USD: 0, CNY: -10 }), []);
  assert.deepEqual(formatSpendEntries({ USD: 35374, CHY: 10000, CNY: 77992 }), ["CNY 879.92", "USD 353.74"]);
});
