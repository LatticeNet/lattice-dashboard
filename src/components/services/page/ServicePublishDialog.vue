<script setup lang="ts">
/**
 * Propose publishing a service on a domain with local ingress verification and
 * Cloudflare DNS (`POST /api/services/publish`, design 35, slice S7).
 *
 * Submits a pending `service.publish` plan and routes straight to
 * `/operations/approvals?open=<approval_id>` so the operator reviews the exact
 * ingress and DNS diff before anything opens externally.
 */
import { computed, ref, useId, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { RefreshCw } from "lucide-vue-next";

import {
  api,
  type FleetService,
  type ServicePublishAccessMode,
  type ServicePublishDnsMode,
  type ServicePublishFront,
} from "@/lib/api";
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

import {
  PUBLISH_ACCESS_MODES,
  PUBLISH_DNS_MODES,
  PUBLISH_FRONTS,
  buildPublishProposalPayload,
} from "../servicePublishModel";
import { approvalOpenTarget, resolveProposalApprovalId } from "../serviceTrialModel";

const props = defineProps<{
  open: boolean;
  service: FleetService | null;
  returnFocus?: () => HTMLElement | null;
}>();

const emit = defineEmits<{
  "update:open": [open: boolean];
  proposed: [approvalId: string];
}>();

const { t } = useI18n();
const router = useRouter();
const baseId = useId();

const hostname = ref("");
const front = ref<ServicePublishFront>("nginx");
const origin = ref("");
const accessMode = ref<ServicePublishAccessMode>("public");
const bearerSecretRef = ref("");
const dnsMode = ref<ServicePublishDnsMode>("auto");
const healthPath = ref("/");
const reason = ref("");

const pending = ref(false);
const failure = ref("");

watch(
  [() => props.open, () => props.service?.id],
  ([open]) => {
    if (!open) return;
    hostname.value = "";
    front.value = "nginx";
    origin.value = "";
    accessMode.value = "public";
    bearerSecretRef.value = "";
    dnsMode.value = "auto";
    healthPath.value = "/";
    reason.value = "";
    failure.value = "";
  },
  { immediate: true },
);

watch(front, (next) => {
  if (next === "cloudflared" && accessMode.value === "bearer_header") {
    accessMode.value = "cloudflare_access";
  }
});

const serviceLabel = computed(() => props.service?.title || props.service?.name || "");
const machineLabel = computed(() => props.service?.node_name || props.service?.node_id || "");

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
  const current = props.service;
  if (!current || pending.value) return;
  failure.value = "";

  const built = buildPublishProposalPayload({
    serviceId: current.id,
    hostname: hostname.value,
    front: front.value,
    origin: origin.value,
    accessMode: accessMode.value,
    bearerSecretRef: bearerSecretRef.value,
    dnsMode: dnsMode.value,
    healthPath: healthPath.value,
    reason: reason.value,
  });

  if (!built.ok) {
    failure.value = t(`servicePage.publish.dialog.errors.${built.error}`);
    return;
  }

  pending.value = true;
  try {
    const result = await api.services.proposePublish(built.payload);
    const approvalId = resolveProposalApprovalId(result);
    toast.success(t("servicePage.publish.dialog.toastProposed"));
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
  <Dialog :open="open && !!service" @update:open="setOpen">
    <DialogScrollContent
      v-if="service"
      class="w-[calc(100%-2rem)] max-sm:p-4 sm:max-w-xl"
      data-testid="service-publish-dialog"
      @close-auto-focus="onCloseAutoFocus"
    >
      <DialogHeader class="min-w-0 pe-6 text-left">
        <DialogTitle class="leading-snug [overflow-wrap:anywhere]">
          {{ t("servicePage.publish.dialog.title") }}
        </DialogTitle>
        <DialogDescription class="break-words">
          {{ t("servicePage.publish.dialog.description", { machine: machineLabel, service: serviceLabel }) }}
        </DialogDescription>
      </DialogHeader>

      <form class="min-w-0 space-y-4" novalidate @submit.prevent="submit">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div class="space-y-1.5">
            <label :for="`${baseId}-host`" class="block text-xs font-medium text-foreground">
              {{ t("servicePage.publish.dialog.hostnameLabel") }}
            </label>
            <Input
              :id="`${baseId}-host`"
              v-model="hostname"
              type="text"
              class="font-mono text-xs"
              :placeholder="t('servicePage.publish.dialog.hostnamePlaceholder')"
              data-testid="publish-hostname-input"
            />
          </div>

          <div class="space-y-1.5">
            <label :for="`${baseId}-origin`" class="block text-xs font-medium text-foreground">
              {{ t("servicePage.publish.dialog.originLabel") }}
            </label>
            <Input
              :id="`${baseId}-origin`"
              v-model="origin"
              type="text"
              class="font-mono text-xs"
              :placeholder="t('servicePage.publish.dialog.originPlaceholder')"
              data-testid="publish-origin-input"
            />
          </div>
        </div>

        <div class="space-y-1.5">
          <span class="block text-xs font-medium text-foreground">{{ t("servicePage.publish.dialog.frontLabel") }}</span>
          <div class="grid grid-cols-3 gap-1.5" role="group" :aria-label="t('servicePage.publish.dialog.frontLabel')">
            <button
              v-for="option in PUBLISH_FRONTS"
              :key="option"
              type="button"
              :aria-pressed="front === option"
              :data-publish-front="option"
              :class="
                cn(
                  'rounded-md border px-3 py-2 text-center font-mono text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11',
                  front === option
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'border-border bg-background text-muted-foreground hover:bg-muted/40 hover:text-foreground',
                )
              "
              @click="front = option"
            >
              {{ t(`servicePage.publish.dialog.fronts.${option}`) }}
            </button>
          </div>
        </div>

        <div class="space-y-1.5">
          <span class="block text-xs font-medium text-foreground">{{ t("servicePage.publish.dialog.accessLabel") }}</span>
          <div class="grid grid-cols-1 gap-1.5 sm:grid-cols-3" role="group" :aria-label="t('servicePage.publish.dialog.accessLabel')">
            <button
              v-for="option in PUBLISH_ACCESS_MODES"
              :key="option"
              type="button"
              :disabled="front === 'cloudflared' && option === 'bearer_header'"
              :aria-pressed="accessMode === option"
              :data-publish-access="option"
              :class="
                cn(
                  'rounded-md border px-2.5 py-2 text-center text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45 pointer-coarse:min-h-11',
                  accessMode === option
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'border-border bg-background text-muted-foreground hover:bg-muted/40 hover:text-foreground',
                )
              "
              @click="accessMode = option"
            >
              {{ t(`servicePage.publish.dialog.accessModes.${option}`) }}
            </button>
          </div>
        </div>

        <div v-if="accessMode === 'bearer_header'" class="space-y-1.5">
          <label :for="`${baseId}-bearer`" class="block text-xs font-medium text-foreground">
            {{ t("servicePage.publish.dialog.bearerSecretLabel") }}
          </label>
          <Input
            :id="`${baseId}-bearer`"
            v-model="bearerSecretRef"
            type="text"
            class="font-mono text-xs"
            :placeholder="t('servicePage.publish.dialog.bearerSecretPlaceholder')"
            data-testid="publish-bearer-secret-input"
          />
        </div>

        <div class="space-y-1.5">
          <span class="block text-xs font-medium text-foreground">{{ t("servicePage.publish.dialog.dnsModeLabel") }}</span>
          <div class="grid grid-cols-1 gap-1.5 sm:grid-cols-2" role="group" :aria-label="t('servicePage.publish.dialog.dnsModeLabel')">
            <button
              v-for="option in PUBLISH_DNS_MODES"
              :key="option"
              type="button"
              :aria-pressed="dnsMode === option"
              :data-publish-dns="option"
              :class="
                cn(
                  'rounded-md border px-3 py-2 text-left text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11',
                  dnsMode === option
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'border-border bg-background text-muted-foreground hover:bg-muted/40 hover:text-foreground',
                )
              "
              @click="dnsMode = option"
            >
              {{ t(`servicePage.publish.dialog.dnsModes.${option}`) }}
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div class="space-y-1.5">
            <label :for="`${baseId}-health`" class="block text-xs font-medium text-foreground">
              {{ t("servicePage.publish.dialog.healthPathLabel") }}
            </label>
            <Input
              :id="`${baseId}-health`"
              v-model="healthPath"
              type="text"
              class="font-mono text-xs"
              :placeholder="t('servicePage.publish.dialog.healthPathPlaceholder')"
              data-testid="publish-health-path-input"
            />
          </div>

          <div class="space-y-1.5">
            <label :for="`${baseId}-reason`" class="block text-xs font-medium text-foreground">
              {{ t("servicePage.publish.dialog.reasonLabel") }}
            </label>
            <Input
              :id="`${baseId}-reason`"
              v-model="reason"
              type="text"
              class="text-xs"
              :placeholder="t('servicePage.publish.dialog.reasonPlaceholder')"
              data-testid="publish-reason-input"
            />
          </div>
        </div>

        <p
          v-if="failure"
          role="alert"
          class="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive [overflow-wrap:anywhere]"
          data-testid="service-publish-dialog-error"
        >
          {{ failure }}
        </p>

        <DialogFooter class="sm:flex-wrap">
          <Button type="button" variant="outline" :disabled="pending" @click="setOpen(false)">
            {{ t("common.actions.cancel") }}
          </Button>
          <Button type="submit" :disabled="pending" data-testid="service-publish-submit">
            <RefreshCw v-if="pending" class="size-4 animate-spin" aria-hidden="true" />
            {{ t("servicePage.publish.dialog.submit") }}
          </Button>
        </DialogFooter>
      </form>
    </DialogScrollContent>
  </Dialog>
</template>
