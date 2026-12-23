<script setup lang="ts">
/**
 * The one second factor dialog in front of orders. lib/api/orders asks here
 * when the server answers step_up_required, and sends the order again with
 * what this returns; no page asks on its own. Mounted once, in App.vue, so
 * the dialog opens above whatever form the order came from and that form
 * stays as it was.
 */
import { onBeforeUnmount, ref } from "vue";
import { useI18n } from "vue-i18n";
import { ShieldCheck } from "lucide-vue-next";

import { api, beginCheck, serverBoundsOrders, setOrderPrompt } from "@/lib/api";
import { lacksSecondFactor, orderCheckDescription } from "@/lib/orderCheck";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogScrollContent, DialogTitle } from "@/components/ui/dialog";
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
}, { ofSession: true });

/** Open when the account has nothing to confirm with: the way to set it up, in place of a form it could only cancel. */
const noFactor = ref(false);

setOrderPrompt({
  ask: async () => {
    const check = beginCheck();
    const lacks = await lacksSecondFactor({
      principal: () => auth.principal,
      reread: auth.reread,
      passkeys: async () => (await api.security.webauthn.list()).credentials ?? [],
    });
    check.check();
    if (lacks) {
      noFactor.value = true;
      throw new Error(t("orders.check.noFactorNotSent"));
    }
    // lib/api/orders keeps the answer for the orders that follow. It asks only
    // when that one was refused, so a cached answer here is of no use.
    stepUp.invalidate();
    return stepUp.request();
  },
  notSent: () => t("orders.check.notSent"),
  left: () => t("orders.check.left"),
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
    :description="$t(orderCheckDescription(serverBoundsOrders(auth.principal)))"
    :submit-label="$t('orders.check.submit')"
    :submit-icon="ShieldCheck"
    :passcode="auth.principal?.totp_enabled !== false"
    test-id="order-check"
  />
  <Dialog v-model:open="noFactor">
    <DialogScrollContent class="w-[calc(100%-2rem)] sm:max-w-md" data-testid="order-check-no-factor">
      <DialogHeader class="pe-6">
        <DialogTitle>{{ $t("orders.noSecondFactor.title") }}</DialogTitle>
        <DialogDescription>{{ $t("orders.check.noFactor") }}</DialogDescription>
      </DialogHeader>
      <DialogFooter class="sm:flex-wrap">
        <Button type="button" variant="outline" @click="noFactor = false">{{ $t("common.actions.cancel") }}</Button>
        <Button as-child>
          <RouterLink :to="{ name: 'settings-security', hash: '#second-factor' }" @click="noFactor = false">{{ $t("orders.check.noFactorSetUp") }}</RouterLink>
        </Button>
      </DialogFooter>
    </DialogScrollContent>
  </Dialog>
</template>
