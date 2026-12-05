<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { CalendarClock, RefreshCw } from "lucide-vue-next";

import type { MachineView } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { aggregateSpend, billingCategory, monthlyEquivCents, renewalDate } from "./inventoryCostModel";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

const props = defineProps<{
  machines: readonly MachineView[];
}>();

const emit = defineEmits<{ select: [machine: MachineView] }>();
const { t } = useI18n();

const HORIZON_DAYS = 365;

const monthTicks = computed(() => {
  const now = new Date();
  const ticks: Array<{ key: string; label: string; pct: number }> = [];
  for (let m = 0; m < 12; m++) {
    const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + m, 1));
    const diffDays = Math.max(0, (dt.getTime() - now.getTime()) / 86_400_000);
    if (diffDays <= HORIZON_DAYS) {
      ticks.push({
        key: dt.toISOString().slice(0, 7),
        label: dt.toISOString().slice(0, 7),
        pct: Math.min(96, (diffDays / HORIZON_DAYS) * 100),
      });
    }
  }
  return ticks;
});

const vendorBreakdown = computed(() => {
  const map = new Map<string, MachineView[]>();
  for (const m of props.machines) {
    if (billingCategory(m) !== "recurring") continue;
    const v = (m.vendor || t("fleet.inventory.group.unknownVendor")).trim();
    map.set(v, [...(map.get(v) ?? []), m]);
  }
  return [...map.entries()]
    .map(([vendor, items]) => {
      const spend = aggregateSpend(items);
      const weight = items.reduce((s, x) => s + monthlyEquivCents(x), 0);
      return { vendor, count: items.length, spend, weight };
    })
    .sort((a, b) => b.weight - a.weight);
});

const maxVendorWeight = computed(() => Math.max(1, ...vendorBreakdown.value.map((v) => v.weight)));

const ganttRows = computed(() => {
  return [...props.machines]
    .filter((m) => !!renewalDate(m))
    .sort((a, b) => (a.days_until_renewal ?? 9999) - (b.days_until_renewal ?? 9999))
    .map((m) => {
      const days = m.days_until_renewal ?? 0;
      const clamped = Math.max(-14, Math.min(HORIZON_DAYS, days));
      const leftPct = Math.max(1, Math.min(97, ((clamped + 14) / (HORIZON_DAYS + 14)) * 100));
      const tone =
        days < 0
          ? "bg-destructive text-destructive-foreground"
          : days <= 14
            ? "bg-warning text-slate-950"
            : m.auto_roll
              ? "bg-sky-500 text-slate-950"
              : "bg-emerald-500 text-slate-950";
      return {
        machine: m,
        name: m.label || m.node_name || m.node_id,
        date: renewalDate(m),
        days,
        leftPct,
        tone,
        priceText: m.price_cents ? formatMoney(m.price_cents, m.currency || "USD") : "",
      };
    });
});
</script>

<template>
  <div class="grid grid-cols-1 gap-4 xl:grid-cols-3">
    <!-- Provider Monthly Spend Composition -->
    <section class="space-y-3 rounded-lg border border-border bg-card p-4">
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-sm font-semibold">{{ $t("fleet.inventory.gantt.vendorSpendTitle") }}</h3>
        <span class="text-xs text-muted-foreground">{{ $t("fleet.inventory.gantt.monthlyNormalized") }}</span>
      </div>
      <div v-if="vendorBreakdown.length === 0" class="py-6 text-center text-xs text-muted-foreground">
        {{ $t("fleet.inventory.gantt.noSpend") }}
      </div>
      <div v-else class="space-y-2.5">
        <div v-for="v in vendorBreakdown" :key="v.vendor" class="space-y-1 text-xs">
          <div class="flex items-center justify-between gap-2">
            <span class="truncate font-medium text-foreground">{{ v.vendor }} ({{ v.count }})</span>
            <span class="shrink-0 font-mono tabular text-muted-foreground">
              {{ v.spend.map((s) => formatMoney(Math.round(s.monthly), s.currency) + "/mo").join(" · ") }}
            </span>
          </div>
          <div class="h-2 w-full overflow-hidden rounded-full bg-muted">
            <div
              class="h-full rounded-full bg-primary transition-all"
              :style="{ width: `${Math.max(6, Math.round((v.weight / maxVendorWeight) * 100))}%` }"
            />
          </div>
        </div>
      </div>
    </section>

    <!-- 12-Month Renewal Gantt Timeline -->
    <section class="space-y-3 rounded-lg border border-border bg-card p-4 xl:col-span-2">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 class="flex items-center gap-1.5 text-sm font-semibold">
            <CalendarClock class="size-4 text-primary" aria-hidden="true" />
            {{ $t("fleet.inventory.gantt.timelineTitle") }}
          </h3>
          <p class="text-xs text-muted-foreground">{{ $t("fleet.inventory.gantt.timelineSubtitle") }}</p>
        </div>
        <div class="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
          <span class="inline-flex items-center gap-1"><span class="size-2 rounded-full bg-destructive" />{{ $t("fleet.inventory.renewalGroup.overdue") }}</span>
          <span class="inline-flex items-center gap-1"><span class="size-2 rounded-full bg-warning" />&le;14d</span>
          <span class="inline-flex items-center gap-1"><span class="size-2 rounded-full bg-sky-500" />{{ $t("fleet.inventory.sheet.autoRoll") }}</span>
          <span class="inline-flex items-center gap-1"><span class="size-2 rounded-full bg-emerald-500" />Manual</span>
        </div>
      </div>

      <div v-if="ganttRows.length === 0" class="py-8 text-center text-xs text-muted-foreground">
        {{ $t("fleet.inventory.gantt.noRenewals") }}
      </div>
      <div v-else class="space-y-1.5">
        <!-- Month Axis -->
        <div class="relative hidden h-5 border-b border-border/70 font-mono text-[10px] text-muted-foreground sm:block">
          <span
            v-for="tick in monthTicks.filter((_, idx) => idx % 2 === 0)"
            :key="tick.key"
            class="absolute -translate-x-1/2"
            :style="{ left: `${tick.pct}%` }"
          >
            {{ tick.label }}
          </span>
        </div>

        <div class="max-h-96 divide-y divide-border/50 overflow-y-auto pr-1">
          <button
            v-for="row in ganttRows"
            :key="row.machine.id || row.machine.node_id"
            type="button"
            class="grid w-full grid-cols-1 items-center gap-2 py-2 text-left text-xs transition-colors hover:bg-muted/30 sm:grid-cols-[11rem_minmax(0,1fr)_8.5rem]"
            @click="emit('select', row.machine)"
          >
            <div class="flex min-w-0 items-center gap-1.5">
              <span class="truncate font-medium text-foreground">{{ row.name }}</span>
              <RefreshCw v-if="row.machine.auto_roll" class="size-3 shrink-0 text-sky-400" aria-hidden="true" />
            </div>

            <!-- Horizontal Gantt Track -->
            <div class="relative h-5 rounded bg-muted/40">
              <div
                class="absolute inset-y-0 w-px bg-foreground/25"
                :style="{ left: `${(14 / (365 + 14)) * 100}%` }"
                title="Today"
              />
              <span
                :class="cn('absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold shadow-xs', row.tone)"
                :style="{ left: `${row.leftPct}%` }"
              >
                {{ row.days < 0 ? `${row.days}d` : row.days === 0 ? "0d" : `+${row.days}d` }}
              </span>
            </div>

            <div class="flex items-center justify-between gap-1 font-mono text-[11px] tabular text-muted-foreground sm:justify-end">
              <span>{{ row.date }}</span>
              <Badge v-if="row.priceText" variant="outline" class="px-1 py-0 text-[10px]">{{ row.priceText }}</Badge>
            </div>
          </button>
        </div>
      </div>
    </section>
  </div>
</template>
