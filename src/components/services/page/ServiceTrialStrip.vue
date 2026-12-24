<script setup lang="ts">
/**
 * Live `/run` trial status strip on `ServiceView.vue` (design 35, slice S6).
 *
 * Rendered below `PageHeader` when `service.trial` is `pending_approval`,
 * `active`, `reverted`, or `failed`. While `active`, counts down live seconds
 * against `expires_at` (`nowMs`) and offers `[Promote to /etc]` and `[Revert now]`
 * proposals that route straight to the pending approval in `ApprovalsView`.
 */
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink, useRouter } from "vue-router";
import { CheckCircle2, Clock, ExternalLink, OctagonAlert, RefreshCw, RotateCcw } from "lucide-vue-next";

import { api, type ServiceTrial } from "@/lib/api";
import { shortId } from "@/lib/format";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import {
  approvalOpenTarget,
  formatLocalCheckTarget,
  remainingTrialSeconds,
  resolveProposalApprovalId,
  showsTrialStrip,
  trialRemainingPercent,
} from "../serviceTrialModel";

const props = defineProps<{
  serviceId: string;
  serviceName?: string;
  trial?: ServiceTrial | null;
  nowMs: number;
  canWrite: boolean;
}>();

const emit = defineEmits<{
  proposed: [approvalId: string];
}>();

const { t } = useI18n();
const router = useRouter();

const acting = ref<"promote" | "revert" | null>(null);
const actionError = ref("");

const visibleTrial = computed(() => (showsTrialStrip(props.trial) ? props.trial : null));
const leftSeconds = computed(() => (visibleTrial.value ? remainingTrialSeconds(visibleTrial.value, props.nowMs) : null));
const leftPercent = computed(() => (visibleTrial.value ? trialRemainingPercent(visibleTrial.value, props.nowMs) : null));
const checkTarget = computed(() => formatLocalCheckTarget(visibleTrial.value?.local_check));
const approvalHref = computed(() =>
  visibleTrial.value?.approval_id ? approvalOpenTarget(visibleTrial.value.approval_id) : "",
);

const statusVariant = computed<"warning" | "destructive" | "secondary" | "outline">(() => {
  switch (visibleTrial.value?.status) {
    case "active":
      return "warning";
    case "failed":
      return "destructive";
    case "reverted":
      return "secondary";
    default:
      return "outline";
  }
});

const containerTone = computed(() => {
  switch (visibleTrial.value?.status) {
    case "active":
      return "border-warning/40 bg-warning/5";
    case "failed":
      return "border-destructive/40 bg-destructive/5";
    default:
      return "border-border bg-muted/20";
  }
});

async function submitAction(kind: "promote" | "revert"): Promise<void> {
  const trial = visibleTrial.value;
  if (!trial || acting.value || !props.canWrite) return;
  acting.value = kind;
  actionError.value = "";
  try {
    const result =
      kind === "promote"
        ? await api.services.proposePromote({
            id: props.serviceId,
            trial_id: trial.trial_id,
            ...(props.serviceName ? { name: props.serviceName } : {}),
          })
        : await api.services.proposeRevert({
            id: props.serviceId,
            trial_id: trial.trial_id,
          });
    const approvalId = resolveProposalApprovalId(result);
    toast.success(
      t(kind === "promote" ? "servicePage.trial.strip.toastPromoteQueued" : "servicePage.trial.strip.toastRevertQueued"),
    );
    if (approvalId) {
      emit("proposed", approvalId);
      await router.push(approvalOpenTarget(approvalId));
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    actionError.value = msg;
    toast.error(msg);
  } finally {
    acting.value = null;
  }
}
</script>

<template>
  <section
    v-if="visibleTrial"
    role="status"
    :class="cn('space-y-2 rounded-md border px-3 py-2.5 text-sm', containerTone)"
    :data-trial-status="visibleTrial.status"
    data-testid="service-trial-strip"
  >
    <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
        <Badge :variant="statusVariant" data-testid="service-trial-status">
          <Clock v-if="visibleTrial.status === 'active' || visibleTrial.status === 'pending_approval'" class="size-3" aria-hidden="true" />
          <OctagonAlert v-else-if="visibleTrial.status === 'failed'" class="size-3" aria-hidden="true" />
          <RotateCcw v-else class="size-3" aria-hidden="true" />
          {{ t(`servicePage.trial.strip.status.${visibleTrial.status}`) }}
        </Badge>

        <code class="rounded-sm border border-border bg-background/80 px-1.5 py-0.5 font-mono text-xs text-foreground" data-testid="service-trial-mode">
          {{ visibleTrial.mode === "unit" ? t("servicePage.trial.strip.modeUnit") : t("servicePage.trial.strip.modeDropin") }}
        </code>

        <span
          v-if="visibleTrial.status === 'active' && leftSeconds !== null"
          class="font-mono text-xs font-semibold tabular text-foreground"
          data-testid="service-trial-countdown"
        >
          {{
            leftSeconds > 0
              ? t("servicePage.trial.strip.remainingSec", { sec: leftSeconds })
              : t("servicePage.trial.strip.revertingNow")
          }}
        </span>
        <span v-else-if="visibleTrial.trial_sec > 0" class="font-mono text-xs tabular text-muted-foreground">
          {{ t("servicePage.trial.strip.windowSec", { sec: visibleTrial.trial_sec }) }}
        </span>

        <span v-if="checkTarget" class="font-mono text-xs text-muted-foreground" data-testid="service-trial-check">
          {{ t("servicePage.trial.strip.localCheck", { target: checkTarget }) }}
        </span>

        <span v-if="visibleTrial.revert_reason" class="text-xs text-muted-foreground [overflow-wrap:anywhere]" data-testid="service-trial-revert-reason">
          {{ t("servicePage.trial.strip.revertReason", { reason: visibleTrial.revert_reason }) }}
        </span>

        <RouterLink
          v-if="approvalHref"
          :to="approvalHref"
          class="inline-flex items-center gap-1 font-mono text-xs text-foreground underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
          data-testid="service-trial-approval-link"
        >
          <span>{{ t("servicePage.trial.strip.approvalLink", { id: shortId(visibleTrial.approval_id, 12) }) }}</span>
          <ExternalLink class="size-3 shrink-0" aria-hidden="true" />
        </RouterLink>
      </div>

      <div
        v-if="visibleTrial.status === 'active' && canWrite"
        class="flex flex-wrap items-center gap-2"
        data-testid="service-trial-actions"
      >
        <Button
          size="sm"
          type="button"
          :disabled="!!acting || (leftSeconds !== null && leftSeconds <= 0)"
          data-testid="service-trial-promote"
          @click="submitAction('promote')"
        >
          <RefreshCw v-if="acting === 'promote'" class="size-3.5 animate-spin" aria-hidden="true" />
          <CheckCircle2 v-else class="size-3.5" aria-hidden="true" />
          {{ t("servicePage.trial.strip.promote") }}
        </Button>
        <Button
          variant="outline"
          size="sm"
          type="button"
          :disabled="!!acting"
          data-testid="service-trial-revert"
          @click="submitAction('revert')"
        >
          <RefreshCw v-if="acting === 'revert'" class="size-3.5 animate-spin" aria-hidden="true" />
          <RotateCcw v-else class="size-3.5" aria-hidden="true" />
          {{ t("servicePage.trial.strip.revert") }}
        </Button>
      </div>
    </div>

    <div
      v-if="visibleTrial.status === 'active' && leftPercent !== null"
      class="h-1 w-full overflow-hidden rounded-sm bg-muted"
      aria-hidden="true"
    >
      <div class="h-full bg-warning transition-[width]" :style="{ width: `${leftPercent}%` }" />
    </div>

    <p v-if="actionError" role="alert" class="text-xs text-destructive [overflow-wrap:anywhere]" data-testid="service-trial-error">
      {{ actionError }}
    </p>
  </section>
</template>
