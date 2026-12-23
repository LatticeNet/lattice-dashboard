<script setup lang="ts">
/**
 * Orders are stopped for all machines: said on every page, with the way to
 * the switch, and not closable, because the reason a button is off has to be
 * on the page the button is on. Reads the switches for the whole console and
 * holds the one confirmation dialog.
 */
import { computed } from "vue";
import { OctagonPause } from "lucide-vue-next";

import { useAsyncData } from "@/composables/useAsyncData";
import { formatRelativeTime } from "@/lib/format";
import { useAuthStore } from "@/stores/auth";
import { useOrderStopsStore } from "@/stores/orderStops";
import StopFailureNotice from "./StopFailureNotice.vue";
import StopOrdersDialog from "./StopOrdersDialog.vue";
import { stopReason } from "./orderStopModel";

const stops = useOrderStopsStore();
const auth = useAuthStore();
useAsyncData(() => stops.read(), { pollInterval: 30_000 });
const reason = computed(() => (stops.fleet ? stopReason(stops.fleet) : ""));
/** An account that must first set up its second factor stays on the page that does it. */
const linked = computed(() => !auth.principal?.mfa_required);
</script>

<template>
  <div
    v-if="stops.fleet"
    role="status"
    data-testid="order-stop-banner"
    class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-warning/40 bg-warning/15 px-4 py-2 text-sm text-warning-text"
  >
    <OctagonPause class="size-4 shrink-0" aria-hidden="true" />
    <span class="font-semibold">{{ $t("orders.stop.bannerTitle") }}</span>
    <span class="min-w-0 break-words text-foreground">{{ reason ? $t("orders.stop.bannerReason", { reason, when: formatRelativeTime(stops.fleet.at) }) : $t("orders.stop.bannerSince", { when: formatRelativeTime(stops.fleet.at) }) }}</span>
    <RouterLink
      v-if="linked"
      :to="{ name: 'settings-security', hash: '#stop-orders' }"
      class="font-medium text-foreground underline underline-offset-2 hover:no-underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
    >{{ $t("orders.stop.bannerLink") }}</RouterLink>
  </div>
  <StopFailureNotice v-if="stops.known" />
  <StopOrdersDialog v-if="stops.known" />
</template>
