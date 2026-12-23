<script setup lang="ts">
/**
 * A switch that was to stop orders and did not simply go on. It stands on
 * every page until the operator tries again or closes it, or a later read
 * shows the switch on: a message that goes away by itself could be missed.
 */
import { OctagonAlert } from "lucide-vue-next";

import { Button } from "@/components/ui/button";
import { useOrderStopsStore } from "@/stores/orderStops";
import { useStopFailureText } from "./useStopFailureText";

const stops = useOrderStopsStore();
const text = useStopFailureText();

function again(): void {
  const failure = stops.failure;
  if (failure) stops.ask(failure.scope, failure.name);
}
</script>

<template>
  <div
    v-if="stops.failure && !stops.asking"
    role="alert"
    data-testid="order-stop-failure"
    class="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-sm"
  >
    <OctagonAlert class="size-4 shrink-0 text-destructive" aria-hidden="true" />
    <span class="min-w-0 flex-1 break-words">{{ text }}</span>
    <span class="flex shrink-0 gap-2">
      <Button type="button" variant="outline" size="sm" class="pointer-coarse:min-h-11" @click="again">{{ $t("common.actions.retry") }}</Button>
      <Button type="button" variant="ghost" size="sm" class="pointer-coarse:min-h-11" @click="stops.dismiss">{{ $t("orders.stop.dismiss") }}</Button>
    </span>
  </div>
</template>
