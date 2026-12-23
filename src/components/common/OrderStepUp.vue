<script setup lang="ts">
/**
 * The one second factor dialog in front of orders. lib/api/orders asks here
 * when the server answers step_up_required, and sends the order again with
 * what this returns; no page asks on its own. Mounted once, in App.vue, so
 * the dialog opens above whatever form the order came from and that form
 * stays as it was.
 */
import { onBeforeUnmount } from "vue";
import { useI18n } from "vue-i18n";
import { ShieldCheck } from "lucide-vue-next";

import { setOrderPrompt } from "@/lib/api";
import StepUpDialog from "@/components/common/StepUpDialog.vue";
import { useStepUp } from "@/composables/useStepUp";
import { useAuthStore } from "@/stores/auth";
import { useOrderStopsStore } from "@/stores/orderStops";

const { t } = useI18n();
const auth = useAuthStore();
const stops = useOrderStopsStore();
// Getters: this lives as long as the console, and the language can change.
const stepUp = useStepUp({
  get required() {
    return t("orders.check.notSent");
  },
  get failed() {
    return t("orders.check.failed");
  },
  get passkeyFailed() {
    return t("orders.check.passkeyFailed");
  },
});

setOrderPrompt({
  ask: () => {
    // lib/api/orders keeps the answer for the orders that follow. It asks only
    // when that one was refused, so a cached answer here is of no use.
    stepUp.invalidate();
    return stepUp.request();
  },
  notSent: () => t("orders.check.notSent"),
  refusedAgain: () => t("orders.check.refusedAgain"),
  stopped: () => {
    // A server without the switches has one of the two codes for its start option, and its own words for it.
    if (!stops.known) return "";
    void stops.read(true);
    return t("orders.stop.refused");
  },
});
onBeforeUnmount(() => setOrderPrompt(undefined));
</script>

<template>
  <StepUpDialog
    :step-up="stepUp"
    :title="$t('orders.check.title')"
    :description="$t('orders.check.description')"
    :submit-label="$t('orders.check.submit')"
    :submit-icon="ShieldCheck"
    :passcode="auth.principal?.totp_enabled !== false"
    test-id="order-check"
  />
</template>
