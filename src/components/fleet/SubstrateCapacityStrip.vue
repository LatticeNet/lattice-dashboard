<script setup lang="ts">
/**
 * SubstrateCapacityStrip: compact hardware & live throughput summary ribbon for
 * `/nodes`. Aggregates the visible (or full) fleet slice into CPU cores/load,
 * memory footprint, storage footprint (highlighting high-disk nodes), and live
 * RX/TX throughput without breaking the MetricStrip four-segment budget.
 */
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { ArrowDownUp, Cpu, HardDrive, MemoryStick } from "lucide-vue-next";

import type { Node } from "@/lib/api/types";
import { formatBytes, formatBytesPerSec } from "@/lib/format";
import { summarizeSubstrateCapacity } from "@/layout/pulseModel";
import MetricStrip, { type Metric } from "@/components/common/MetricStrip.vue";

const props = defineProps<{
  nodes: readonly Node[];
  filtered?: boolean;
}>();

const { t } = useI18n();

const cap = computed(() => summarizeSubstrateCapacity(props.nodes));

const metrics = computed<Metric[]>(() => {
  const c = cap.value;
  const memPct = c.totalMemBytes > 0 ? Math.round((c.usedMemBytes / c.totalMemBytes) * 100) : undefined;
  const diskPct = c.totalDiskBytes > 0 ? Math.round((c.usedDiskBytes / c.totalDiskBytes) * 100) : undefined;

  return [
    {
      key: "cores",
      icon: Cpu,
      label: props.filtered ? t("fleet.nodes.ribbon.computeFiltered") : t("fleet.nodes.ribbon.compute"),
      value: `${c.totalCpuCores} vCPU`,
      hint:
        c.avgCpuPercent !== undefined
          ? t("fleet.nodes.ribbon.avgCpu", { pct: c.avgCpuPercent, online: c.onlineNodes + c.degradedNodes })
          : t("fleet.nodes.ribbon.reportingCount", { n: c.onlineNodes + c.degradedNodes }),
    },
    {
      key: "memory",
      icon: MemoryStick,
      label: t("fleet.nodes.ribbon.memory"),
      value: formatBytes(c.totalMemBytes),
      hint:
        memPct !== undefined
          ? `${formatBytes(c.usedMemBytes)} (${memPct}%)`
          : undefined,
    },
    {
      key: "storage",
      icon: HardDrive,
      label: t("fleet.nodes.ribbon.storage"),
      value: formatBytes(c.totalDiskBytes),
      hint:
        c.highDiskNodes > 0
          ? t("fleet.nodes.ribbon.highDisk", { n: c.highDiskNodes })
          : diskPct !== undefined
            ? `${formatBytes(c.usedDiskBytes)} (${diskPct}%)`
            : undefined,
      tone: c.highDiskNodes > 0 ? "warning" : "default",
    },
    {
      key: "throughput",
      icon: ArrowDownUp,
      label: t("fleet.nodes.ribbon.throughput"),
      value: `↑${formatBytesPerSec(c.txBytesPerSec)} · ↓${formatBytesPerSec(c.rxBytesPerSec)}`,
      hint: `${formatBytes(c.txTotalBytes)} / ${formatBytes(c.rxTotalBytes)}`,
    },
  ];
});
</script>

<template>
  <MetricStrip v-if="nodes.length > 0" :metrics="metrics" :columns="4" data-testid="substrate-capacity-strip" />
</template>
