<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import {
  CheckCircle2,
  Cpu,
  HardDrive,
  Info,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Users,
} from "lucide-vue-next";

import { api, type Node, type NodeEnvironmentAssessment } from "@/lib/api";
import { formatBytes, formatRelativeTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { withholds } from "@/lib/nodeLevel";
import MetricBar from "@/components/common/MetricBar.vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const props = defineProps<{
  node: Node;
  canAdmin: boolean;
}>();

const emit = defineEmits<{ refreshed: [] }>();
const { t } = useI18n();

const refreshing = ref(false);
const localAssessment = ref<NodeEnvironmentAssessment | null>(null);
const selectedInterval = ref<number>(
  props.node.assessment?.interval_hours || props.node.assessment_interval_hours || 24,
);

const assessment = computed<NodeEnvironmentAssessment | null>(
  // Judged from facts the machine withholds, a grade would call it healthy or broken without knowing.
  () => (withholds(props.node, "host_facts") ? null : (localAssessment.value ?? props.node.assessment ?? null)),
);

const disks = computed(() => {
  const list = props.node.metrics?.disks ?? [];
  if (list.length > 0) return list;
  const total = props.node.metrics?.disk_total ?? 0;
  if (total > 0) {
    return [
      {
        mount_point: "/",
        role: "system",
        used_bytes: props.node.metrics?.disk_used ?? 0,
        total_bytes: total,
      },
    ];
  }
  return [];
});

const users = computed(() => props.node.host_facts?.users ?? []);

const gradeColor = computed(() => {
  const g = assessment.value?.grade ?? "A";
  if (g === "S") return "border-primary/40 bg-primary/10 text-primary";
  if (g === "A") return "border-success/40 bg-success/10 text-success";
  if (g === "B") return "border-warning/40 bg-warning/10 text-warning-text";
  return "border-destructive/40 bg-destructive/10 text-destructive";
});

async function runEvaluate(intervalOverride?: number) {
  if (!props.canAdmin) return;
  refreshing.value = true;
  try {
    const nextInterval = intervalOverride ?? selectedInterval.value;
    selectedInterval.value = nextInterval;
    localAssessment.value = await api.sovereign.nodeAssessment.refresh(props.node.id, nextInterval);
    toast.success(t("fleet.nodes.posture.refreshed"));
    emit("refreshed");
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
  } finally {
    refreshing.value = false;
  }
}
</script>

<template>
  <div class="space-y-6">
    <!-- Environment & Architecture Auto-Assessment -->
    <Card v-if="assessment">
      <CardHeader class="flex flex-row flex-wrap items-start justify-between gap-3">
        <div class="space-y-1">
          <CardTitle class="flex items-center gap-2 text-base">
            <ShieldCheck class="size-4 text-primary" aria-hidden="true" />
            {{ $t("fleet.nodes.posture.title") }}
          </CardTitle>
          <CardDescription>{{ $t("fleet.nodes.posture.subtitle") }}</CardDescription>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <span :class="cn('inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-xs font-semibold tabular', gradeColor)">
            {{ assessment.grade }} · {{ assessment.score }}/100
          </span>
          <select
            v-if="canAdmin"
            :value="selectedInterval"
            :aria-label="$t('fleet.nodes.posture.intervalLabel')"
            class="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
            @change="runEvaluate(Number(($event.target as HTMLSelectElement).value))"
          >
            <option :value="6">{{ $t("fleet.nodes.posture.everyHours", { n: 6 }) }}</option>
            <option :value="12">{{ $t("fleet.nodes.posture.everyHours", { n: 12 }) }}</option>
            <option :value="24">{{ $t("fleet.nodes.posture.everyHours", { n: 24 }) }}</option>
            <option :value="168">{{ $t("fleet.nodes.posture.everyDays", { n: 7 }) }}</option>
          </select>
          <Button v-if="canAdmin" size="sm" variant="outline" :disabled="refreshing" @click="runEvaluate()">
            <RefreshCw :class="cn('size-3.5', refreshing && 'animate-spin')" aria-hidden="true" />
            {{ $t("fleet.nodes.posture.evaluateNow") }}
          </Button>
        </div>
      </CardHeader>
      <CardContent class="space-y-4">
        <div class="flex flex-wrap items-center gap-2 text-xs">
          <Badge v-if="assessment.cpu_tier" variant="secondary" class="gap-1 font-mono">
            <Cpu class="size-3" aria-hidden="true" />
            {{ $t(`fleet.nodes.posture.cpuTier.${assessment.cpu_tier}`) }}
          </Badge>
          <Badge v-if="assessment.tcp_congestion" variant="outline" class="font-mono">
            TCP: {{ assessment.tcp_congestion }}<template v-if="assessment.default_qdisc"> + {{ assessment.default_qdisc }}</template>
          </Badge>
          <Badge v-if="assessment.aes_hardware" variant="outline" class="font-mono">AES-HW</Badge>
          <Badge v-if="assessment.ipv6_available" variant="outline" class="font-mono">IPv6</Badge>
          <span v-if="assessment.evaluated_at" class="ms-auto text-muted-foreground">
            {{ $t("fleet.nodes.posture.evaluatedAt", { time: formatRelativeTime(assessment.evaluated_at) }) }}
          </span>
        </div>

        <ul v-if="assessment.checks?.length" class="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <li
            v-for="chk in assessment.checks"
            :key="chk.id"
            class="flex items-start gap-2 rounded-md border border-border/70 bg-muted/15 px-3 py-2 text-xs"
          >
            <CheckCircle2 v-if="chk.status === 'pass'" class="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />
            <ShieldAlert v-else-if="chk.status === 'warn'" class="mt-0.5 size-3.5 shrink-0 text-warning-text" aria-hidden="true" />
            <Info v-else class="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div class="min-w-0">
              <p class="font-medium text-foreground">{{ chk.title }}</p>
              <p v-if="chk.detail" class="mt-0.5 text-muted-foreground">{{ chk.detail }}</p>
            </div>
          </li>
        </ul>
      </CardContent>
    </Card>

    <!-- Multi-Disk Block Storage Breakdown -->
    <Card v-if="disks.length > 0">
      <CardHeader>
        <CardTitle class="flex items-center gap-2 text-base">
          <HardDrive class="size-4 text-muted-foreground" aria-hidden="true" />
          {{ $t("fleet.nodes.posture.disksTitle") }}
          <Badge variant="secondary">{{ disks.length }}</Badge>
        </CardTitle>
        <CardDescription>{{ $t("fleet.nodes.posture.disksSubtitle") }}</CardDescription>
      </CardHeader>
      <CardContent class="space-y-3">
        <div
          v-for="d in disks"
          :key="d.mount_point"
          class="space-y-1.5 rounded-md border border-border/70 bg-muted/15 p-3"
        >
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div class="flex items-center gap-2">
              <span class="font-mono font-semibold text-foreground">{{ d.mount_point }}</span>
              <Badge :variant="d.role === 'system' ? 'secondary' : 'outline'" class="text-[10px]">
                {{ d.role === "system" ? $t("fleet.nodes.posture.diskSystem") : $t("fleet.nodes.posture.diskAttached") }}
              </Badge>
              <span v-if="d.fs_type || d.device" class="font-mono text-muted-foreground">
                {{ [d.device, d.fs_type].filter(Boolean).join(" · ") }}
              </span>
            </div>
            <span class="font-mono tabular text-muted-foreground">
              {{ formatBytes(d.used_bytes) }} / {{ formatBytes(d.total_bytes) }}
            </span>
          </div>
          <MetricBar
            :label="d.mount_point"
            tone="disk"
            :used="d.used_bytes"
            :total="d.total_bytes"
          />
        </div>
      </CardContent>
    </Card>

    <!-- Local Interactive System Accounts -->
    <Card v-if="users.length > 0">
      <CardHeader>
        <CardTitle class="flex items-center gap-2 text-base">
          <Users class="size-4 text-muted-foreground" aria-hidden="true" />
          {{ $t("fleet.nodes.posture.usersTitle") }}
          <Badge variant="secondary">{{ users.length }}</Badge>
        </CardTitle>
        <CardDescription>{{ $t("fleet.nodes.posture.usersSubtitle") }}</CardDescription>
      </CardHeader>
      <CardContent>
        <div class="divide-y divide-border rounded-md border border-border text-xs">
          <div
            v-for="u in users"
            :key="`${u.uid}-${u.username}`"
            class="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
          >
            <div class="flex items-center gap-2">
              <span class="font-mono font-medium text-foreground">{{ u.username }}</span>
              <span class="font-mono text-muted-foreground">uid={{ u.uid }}</span>
              <Badge v-if="u.privileged" variant="outline" class="border-warning/40 bg-warning/10 text-[10px] text-warning-text">
                {{ $t("fleet.nodes.posture.privileged") }}
              </Badge>
            </div>
            <div class="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground">
              <span v-if="u.groups?.length">{{ u.groups.join(",") }}</span>
              <span v-if="u.shell">{{ u.shell }}</span>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  </div>
</template>
