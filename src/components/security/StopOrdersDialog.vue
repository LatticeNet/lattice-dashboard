<script setup lang="ts">
/**
 * One confirmation in front of the switch that stops orders, for all machines
 * or one. It asks for no second factor, because it has to be quick, and it
 * says both halves: what stops and what goes on. Opened from the Security
 * page, a machine's page and the command palette through the store, so it is
 * mounted once, in the shell.
 */
import { computed, ref, useId, watch } from "vue";
import { useI18n } from "vue-i18n";

import { ApiError, api } from "@/lib/api";
import { toast } from "@/lib/toast";
import ConfirmDialog from "@/components/common/ConfirmDialog.vue";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOrderStopsStore } from "@/stores/orderStops";
import { endedParts, holdOn } from "./orderStopModel";

/** The server cuts a reason at this length. */
const MAX_REASON = 200;

const { t } = useI18n();
const stops = useOrderStopsStore();
const reason = ref("");
const pending = ref(false);
const reasonId = useId();

// The dialog closes with an animation; its words stay until the next opening.
const shown = ref(stops.asking);
watch(
  () => stops.asking,
  (next) => {
    if (!next) return;
    shown.value = next;
    reason.value = "";
  },
);
const forNode = computed(() => shown.value?.scope.scope === "node");
const name = computed(() => shown.value?.name ?? "");
const impact = computed(() =>
  (forNode.value ? ["tasks", "terminals", "approvals", "settings"] : ["tasks", "terminals", "approvals", "settings", "sessions", "tokens"]).map((key) => t(`orders.stop.stops.${key}`)),
);
const goesOn = computed(() => ["services", "reports", "signIn"].map((key) => t(`orders.stop.goesOn.${key}`)));

async function confirm(): Promise<void> {
  const target = shown.value;
  if (!target || pending.value) return;
  pending.value = true;
  try {
    const answer = await api.security.orderStops.on(target.scope, reason.value.trim());
    stops.take(answer);
    stops.asking = null;
    const ended = endedParts(answer).map((part) => t(`orders.stop.ended.${part.key}`, { n: part.n }, part.n));
    toast.success(forNode.value ? t("orders.stop.doneNode", { name: name.value }) : t("orders.stop.done"), ended.length ? { description: ended.join(" ") } : undefined);
  } catch (error) {
    // The switch may be on although the answer is an error: the server turns
    // it on first and then writes it down. So the state is read, not guessed.
    await stops.read(true);
    const on = holdOn(stops.stops, target.scope.scope === "node" ? target.scope.node_id : undefined);
    if (on && !stops.failed && error instanceof ApiError && error.status >= 500) {
      stops.asking = null;
      toast.error(t("orders.stop.notSaved"));
    } else {
      toast.error(t("orders.stop.failed", { reason: error instanceof Error ? error.message : "" }));
    }
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <ConfirmDialog
    :open="!!stops.asking"
    :title="forNode ? $t('orders.stop.confirmTitleNode', { name }) : $t('orders.stop.confirmTitle')"
    :description="forNode ? $t('orders.stop.confirmDescriptionNode') : $t('orders.stop.confirmDescription')"
    :impact="impact"
    :impact-title="$t('orders.stop.stopsTitle')"
    :confirm-label="forNode ? $t('orders.stop.stopNode') : $t('orders.stop.stopAll')"
    :pending="pending"
    data-testid="stop-orders-dialog"
    @update:open="(open) => { if (!open) stops.asking = null; }"
    @confirm="confirm"
  >
    <section class="space-y-1.5 text-sm">
      <h3 class="text-xs font-medium">{{ $t("orders.stop.goesOnTitle") }}</h3>
      <ul class="space-y-1 rounded-md border border-border bg-muted/20 px-3 py-2">
        <li v-for="line in goesOn" :key="line" class="flex gap-2">
          <span aria-hidden="true" class="text-muted-foreground">&#8226;</span>
          <span class="min-w-0 break-words">{{ line }}</span>
        </li>
      </ul>
    </section>
    <form class="grid gap-1.5" @submit.prevent="confirm">
      <Label :for="reasonId">{{ $t("orders.stop.reason") }}</Label>
      <Input :id="reasonId" v-model="reason" :maxlength="MAX_REASON" autocomplete="off" :placeholder="$t('orders.stop.reasonPlaceholder')" data-testid="stop-orders-reason" />
    </form>
  </ConfirmDialog>
</template>
