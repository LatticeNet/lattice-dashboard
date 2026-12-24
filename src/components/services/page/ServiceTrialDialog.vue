<script setup lang="ts">
/**
 * Propose a systemd `/run` trial deployment or drop-in override (design 35,
 * slice S6: `POST /api/services/trial`).
 *
 * Used from `ServiceView.vue` (`Trial update...`, pre-filling the service's
 * unit and loopback port) and from `NodesPlacementView.vue` (`[Propose trial]`,
 * pre-filling the target `node_id` and active `min_mem_mb`/`min_cpu_cores`
 * limits). All fields read through `@/lib/formValue` (`fieldText`/`fieldNumber`)
 * so `type="number"` inputs never throw when Vue hands back a number.
 */
import { computed, ref, useId, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { RefreshCw } from "lucide-vue-next";

import { api, type ServiceTrialMode } from "@/lib/api";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogScrollContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

import {
  TRIAL_CHECK_KINDS,
  TRIAL_MODES,
  TRIAL_SEC_DEFAULT,
  TRIAL_SEC_MAX,
  TRIAL_SEC_MIN,
  approvalOpenTarget,
  buildTrialProposalPayload,
  resolveProposalApprovalId,
  type TrialCheckKind,
} from "../serviceTrialModel";

const props = defineProps<{
  open: boolean;
  nodeId: string;
  nodeName?: string;
  initialUnit?: string;
  lockUnit?: boolean;
  initialMode?: ServiceTrialMode;
  initialMemoryMaxMb?: number;
  initialCpuQuotaPct?: number;
  initialCheckPort?: number;
  returnFocus?: () => HTMLElement | null;
}>();

const emit = defineEmits<{
  "update:open": [open: boolean];
  proposed: [approvalId: string];
}>();

const { t } = useI18n();
const router = useRouter();
const baseId = useId();

const unit = ref<string | number>("");
const mode = ref<ServiceTrialMode>("dropin");
const memoryMaxMb = ref<string | number>("");
const cpuQuotaPct = ref<string | number>("");
const execStart = ref<string | number>("");
const unitContent = ref<string>("");
const trialSec = ref<string | number>(TRIAL_SEC_DEFAULT);
const checkKind = ref<TrialCheckKind>("none");
const checkPort = ref<string | number>("");
const checkPath = ref<string | number>("/healthz");
const reason = ref<string>("");

const pending = ref(false);
const failure = ref("");

watch(
  [() => props.open, () => props.nodeId, () => props.initialUnit],
  ([open]) => {
    if (!open) return;
    unit.value = props.initialUnit ?? "";
    mode.value = props.initialMode ?? (props.initialUnit ? "dropin" : "unit");
    memoryMaxMb.value = props.initialMemoryMaxMb !== undefined ? props.initialMemoryMaxMb : "";
    cpuQuotaPct.value = props.initialCpuQuotaPct !== undefined ? props.initialCpuQuotaPct : "";
    execStart.value = "";
    unitContent.value = "";
    trialSec.value = TRIAL_SEC_DEFAULT;
    if (props.initialCheckPort && props.initialCheckPort > 0) {
      checkKind.value = "tcp";
      checkPort.value = props.initialCheckPort;
    } else {
      checkKind.value = "none";
      checkPort.value = "";
    }
    checkPath.value = "/healthz";
    reason.value = "";
    failure.value = "";
  },
  { immediate: true },
);

const machineLabel = computed(() => props.nodeName || props.nodeId);
const modeSummary = computed(() =>
  mode.value === "unit" ? t("servicePage.trial.strip.modeUnit") : t("servicePage.trial.strip.modeDropin"),
);

function setOpen(next: boolean): void {
  if (!next && pending.value) return;
  emit("update:open", next);
}

function onCloseAutoFocus(event: Event): void {
  const target = props.returnFocus?.();
  if (!target?.isConnected) return;
  event.preventDefault();
  target.focus();
}

async function submit(): Promise<void> {
  if (pending.value) return;
  failure.value = "";

  const built = buildTrialProposalPayload({
    nodeId: props.nodeId,
    unit: unit.value,
    mode: mode.value,
    execStart: execStart.value,
    unitContent: unitContent.value,
    memoryMaxMb: memoryMaxMb.value,
    cpuQuotaPct: cpuQuotaPct.value,
    trialSec: trialSec.value,
    checkKind: checkKind.value,
    checkPort: checkPort.value,
    checkPath: checkPath.value,
    reason: reason.value,
  });

  if (!built.ok) {
    failure.value = t(`servicePage.trial.dialog.errors.${built.error}`);
    return;
  }

  pending.value = true;
  try {
    const result = await api.services.proposeTrial(built.payload);
    const approvalId = resolveProposalApprovalId(result);
    toast.success(t("servicePage.trial.dialog.toastProposed"));
    emit("update:open", false);
    if (approvalId) {
      emit("proposed", approvalId);
      await router.push(approvalOpenTarget(approvalId));
    }
  } catch (error) {
    failure.value = error instanceof Error ? error.message : String(error);
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <Dialog :open="open && !!nodeId" @update:open="setOpen">
    <DialogScrollContent
      v-if="nodeId"
      class="w-[calc(100%-2rem)] max-sm:p-4 sm:max-w-xl"
      data-testid="service-trial-dialog"
      @close-auto-focus="onCloseAutoFocus"
    >
      <DialogHeader class="min-w-0 pe-6 text-left">
        <DialogTitle class="leading-snug [overflow-wrap:anywhere]">
          {{ t("servicePage.trial.dialog.title") }}
        </DialogTitle>
        <DialogDescription class="break-words">
          {{ t("servicePage.trial.dialog.description", { mode: modeSummary, machine: machineLabel }) }}
        </DialogDescription>
      </DialogHeader>

      <form class="min-w-0 space-y-4" novalidate @submit.prevent="submit">
        <div class="space-y-1.5">
          <label :for="`${baseId}-unit`" class="block text-xs font-medium text-foreground">
            {{ t("servicePage.trial.dialog.unitLabel") }}
          </label>
          <Input
            :id="`${baseId}-unit`"
            v-model="unit"
            type="text"
            :readonly="lockUnit || undefined"
            class="font-mono text-xs"
            :placeholder="t('servicePage.trial.dialog.unitPlaceholder')"
            data-testid="trial-unit-input"
          />
        </div>

        <div class="space-y-1.5">
          <span class="block text-xs font-medium text-foreground">{{ t("servicePage.trial.dialog.modeLabel") }}</span>
          <div
            class="grid grid-cols-1 gap-1.5 sm:grid-cols-2"
            role="group"
            :aria-label="t('servicePage.trial.dialog.modeLabel')"
          >
            <button
              v-for="option in TRIAL_MODES"
              :key="option"
              type="button"
              :aria-pressed="mode === option"
              :data-trial-mode="option"
              :class="
                cn(
                  'rounded-md border px-3 py-2 text-left text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11',
                  mode === option
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'border-border bg-background text-muted-foreground hover:bg-muted/40 hover:text-foreground',
                )
              "
              @click="mode = option"
            >
              {{ t(option === "dropin" ? "servicePage.trial.dialog.modeDropin" : "servicePage.trial.dialog.modeUnit") }}
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div class="space-y-1.5">
            <label :for="`${baseId}-mem`" class="block text-xs font-medium text-foreground">
              {{ t("servicePage.trial.dialog.memoryMaxLabel") }}
            </label>
            <Input
              :id="`${baseId}-mem`"
              v-model="memoryMaxMb"
              type="number"
              min="1"
              step="1"
              inputmode="numeric"
              class="font-mono text-xs tabular"
              :placeholder="t('servicePage.trial.dialog.memoryMaxPlaceholder')"
              data-testid="trial-memory-input"
            />
          </div>

          <div class="space-y-1.5">
            <label :for="`${baseId}-cpu`" class="block text-xs font-medium text-foreground">
              {{ t("servicePage.trial.dialog.cpuQuotaLabel") }}
            </label>
            <Input
              :id="`${baseId}-cpu`"
              v-model="cpuQuotaPct"
              type="number"
              min="1"
              step="1"
              inputmode="numeric"
              class="font-mono text-xs tabular"
              :placeholder="t('servicePage.trial.dialog.cpuQuotaPlaceholder')"
              data-testid="trial-cpu-input"
            />
          </div>

          <div class="space-y-1.5">
            <label :for="`${baseId}-sec`" class="block text-xs font-medium text-foreground">
              {{ t("servicePage.trial.dialog.trialSecLabel") }}
            </label>
            <Input
              :id="`${baseId}-sec`"
              v-model="trialSec"
              type="number"
              :min="TRIAL_SEC_MIN"
              :max="TRIAL_SEC_MAX"
              step="1"
              inputmode="numeric"
              class="font-mono text-xs tabular"
              data-testid="trial-sec-input"
            />
          </div>
        </div>
        <p class="-mt-2 text-xs text-muted-foreground">{{ t("servicePage.trial.dialog.trialSecHint") }}</p>

        <div class="space-y-1.5">
          <label :for="`${baseId}-exec`" class="block text-xs font-medium text-foreground">
            {{ t("servicePage.trial.dialog.execStartLabel") }}
          </label>
          <Input
            :id="`${baseId}-exec`"
            v-model="execStart"
            type="text"
            class="font-mono text-xs"
            :placeholder="t('servicePage.trial.dialog.execStartPlaceholder')"
            data-testid="trial-exec-input"
          />
        </div>

        <div class="space-y-1.5">
          <label :for="`${baseId}-content`" class="block text-xs font-medium text-foreground">
            {{ t("servicePage.trial.dialog.unitContentLabel") }}
          </label>
          <Textarea
            :id="`${baseId}-content`"
            v-model="unitContent"
            rows="4"
            class="min-h-24 font-mono text-xs"
            :placeholder="t('servicePage.trial.dialog.unitContentPlaceholder')"
            data-testid="trial-content-input"
          />
        </div>

        <div class="space-y-2 rounded-md border border-border bg-muted/20 p-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-xs font-medium text-foreground">{{ t("servicePage.trial.dialog.localCheckLabel") }}</span>
            <div class="inline-flex items-center rounded-md border border-input bg-background p-0.5" role="group">
              <button
                v-for="kind in TRIAL_CHECK_KINDS"
                :key="kind"
                type="button"
                :aria-pressed="checkKind === kind"
                :data-check-kind="kind"
                :class="
                  cn(
                    'rounded px-2 py-1 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11',
                    checkKind === kind ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )
                "
                @click="checkKind = kind"
              >
                {{
                  t(
                    kind === "none"
                      ? "servicePage.trial.dialog.checkNone"
                      : kind === "http"
                        ? "servicePage.trial.dialog.checkHttp"
                        : "servicePage.trial.dialog.checkTcp",
                  )
                }}
              </button>
            </div>
          </div>

          <div v-if="checkKind !== 'none'" class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div class="space-y-1">
              <label :for="`${baseId}-port`" class="block text-xs text-muted-foreground">
                {{ t("servicePage.trial.dialog.checkPortLabel") }}
              </label>
              <Input
                :id="`${baseId}-port`"
                v-model="checkPort"
                type="number"
                min="1"
                max="65535"
                inputmode="numeric"
                class="h-8 font-mono text-xs tabular"
                :placeholder="t('servicePage.trial.dialog.checkPortPlaceholder')"
                data-testid="trial-check-port-input"
              />
            </div>

            <div v-if="checkKind === 'http'" class="space-y-1">
              <label :for="`${baseId}-path`" class="block text-xs text-muted-foreground">
                {{ t("servicePage.trial.dialog.checkPathLabel") }}
              </label>
              <Input
                :id="`${baseId}-path`"
                v-model="checkPath"
                type="text"
                class="h-8 font-mono text-xs"
                :placeholder="t('servicePage.trial.dialog.checkPathPlaceholder')"
                data-testid="trial-check-path-input"
              />
            </div>
          </div>
        </div>

        <div class="space-y-1.5">
          <label :for="`${baseId}-reason`" class="block text-xs font-medium text-foreground">
            {{ t("servicePage.trial.dialog.reasonLabel") }}
          </label>
          <Input
            :id="`${baseId}-reason`"
            v-model="reason"
            type="text"
            class="text-xs"
            :placeholder="t('servicePage.trial.dialog.reasonPlaceholder')"
            data-testid="trial-reason-input"
          />
        </div>

        <p
          v-if="failure"
          role="alert"
          class="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive [overflow-wrap:anywhere]"
          data-testid="service-trial-dialog-error"
        >
          {{ failure }}
        </p>

        <DialogFooter class="sm:flex-wrap">
          <Button type="button" variant="outline" :disabled="pending" @click="setOpen(false)">
            {{ t("common.actions.cancel") }}
          </Button>
          <Button type="submit" :disabled="pending" data-testid="service-trial-submit">
            <RefreshCw v-if="pending" class="size-4 animate-spin" aria-hidden="true" />
            {{ t("servicePage.trial.dialog.submit") }}
          </Button>
        </DialogFooter>
      </form>
    </DialogScrollContent>
  </Dialog>
</template>
