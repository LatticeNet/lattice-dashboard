<script setup lang="ts">
/**
 * The switch that stops orders, with its state: for all machines on the
 * Security page, for one on that machine's page (`nodeId`). Stopping is one
 * button and one confirmation; allowing again is an order, so the server asks
 * for the second factor (lib/api/orders).
 */
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { OctagonPause, Play, RefreshCw } from "lucide-vue-next";

import { api, isCutoffActive, isOrderNotSent, type OrderStopScope } from "@/lib/api";
import { formatDateTime, formatRelativeTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/stores/auth";
import { useOrderStopsStore } from "@/stores/orderStops";
import { canLiftHere, stopOrigin, stopReason } from "./orderStopModel";

const props = defineProps<{ nodeId?: string; nodeName?: string }>();

const { t } = useI18n();
const auth = useAuthStore();
const stops = useOrderStopsStore();
const lifting = ref(false);
const problem = ref("");

const scope = computed<OrderStopScope>(() => (props.nodeId ? { scope: "node", node_id: props.nodeId } : { scope: "fleet" }));
/** This panel's own switch; a machine's stays its own while the one for all machines is on. */
const own = computed(() => (props.nodeId ? stops.nodeStop(props.nodeId) : stops.fleet));
const heldByFleet = computed(() => !!props.nodeId && !!stops.fleet);
const mayChange = computed(() => (props.nodeId ? stops.canStopNode : stops.canStopFleet));
const unread = computed(() => !stops.stops);

const who = computed(() => {
  const stop = own.value;
  if (!stop) return "";
  if (stopOrigin(stop) !== "person") return t(`orders.stop.origin.${stopOrigin(stop)}`);
  if (!stop.actor_id) return "";
  return t("orders.stop.by", { who: stop.actor_id === auth.principal?.actor_id ? t("orders.stop.you") : stop.actor_id });
});

async function lift(): Promise<void> {
  if (lifting.value) return;
  lifting.value = true;
  problem.value = "";
  try {
    stops.take(await api.security.orderStops.off(scope.value));
    toast.success(props.nodeId ? t("orders.stop.liftedNode", { name: props.nodeName || props.nodeId }) : t("orders.stop.lifted"));
  } catch (error) {
    if (isOrderNotSent(error)) problem.value = error.message;
    else if (isCutoffActive(error)) problem.value = t("orders.stop.heldByFile");
    else problem.value = t("orders.stop.liftFailed", { reason: error instanceof Error ? error.message : "" });
    if (!isOrderNotSent(error)) void stops.read(true);
  } finally {
    lifting.value = false;
  }
}
</script>

<template>
  <div class="space-y-4 text-sm" data-testid="order-stop-panel">
    <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div class="min-w-0 space-y-1" aria-live="polite">
        <template v-if="unread">
          <p class="text-muted-foreground">{{ !stops.readable ? $t("orders.stop.notReadable") : stops.failed ? $t("orders.stop.unread") : $t("orders.stop.reading") }}</p>
        </template>
        <template v-else-if="own">
          <p class="flex items-center gap-2 font-medium text-warning-text">
            <OctagonPause class="size-4 shrink-0" aria-hidden="true" />
            {{ nodeId ? $t("orders.stop.stateOnNode") : $t("orders.stop.stateOn") }}
          </p>
          <p class="break-words">{{ stopReason(own) || $t("orders.stop.noReason") }}</p>
          <p class="text-xs text-muted-foreground" :title="formatDateTime(own.at)">
            {{ $t("orders.stop.since", { when: formatRelativeTime(own.at), date: formatDateTime(own.at) }) }}<template v-if="who">, {{ who }}</template>
          </p>
          <p v-if="!canLiftHere(own)" class="max-w-prose">{{ $t("orders.stop.heldByFile") }}</p>
        </template>
        <p v-else class="font-medium">{{ nodeId ? $t("orders.stop.stateOffNode") : $t("orders.stop.stateOff") }}</p>
        <p v-if="heldByFleet" class="text-warning-text">
          {{ $t("orders.stop.heldByFleet") }}
          <RouterLink :to="{ name: 'settings-security', hash: '#stop-orders' }" class="text-foreground underline underline-offset-2">{{ $t("orders.stop.bannerLink") }}</RouterLink>
        </p>
      </div>
      <Button v-if="unread && stops.failed" type="button" variant="outline" size="sm" @click="stops.read(true)">
        <RefreshCw class="size-4" aria-hidden="true" />
        {{ $t("common.actions.retry") }}
      </Button>
      <Button v-else-if="own && canLiftHere(own)" type="button" variant="outline" class="shrink-0" :disabled="lifting || !mayChange" data-testid="allow-orders" @click="lift">
        <RefreshCw v-if="lifting" class="size-4 animate-spin" aria-hidden="true" />
        <Play v-else class="size-4" aria-hidden="true" />
        {{ $t("orders.stop.allow") }}
      </Button>
      <Button v-else-if="!own && !heldByFleet && !unread" type="button" variant="destructive" class="shrink-0" :disabled="!mayChange" data-testid="stop-orders" @click="stops.ask(scope, nodeName || nodeId)">
        <OctagonPause class="size-4" aria-hidden="true" />
        {{ nodeId ? $t("orders.stop.stopNode") : $t("orders.stop.stopAll") }}
      </Button>
    </div>
    <p v-if="problem" class="text-destructive" role="alert">{{ problem }}</p>
    <p v-if="!mayChange && !unread" class="text-xs text-muted-foreground">{{ nodeId ? $t("orders.stop.needsAdmin") : $t("orders.stop.needsFleetAdmin") }}</p>
    <dl class="grid gap-x-6 gap-y-3 text-muted-foreground sm:grid-cols-2">
      <div>
        <dt class="text-xs font-medium text-foreground">{{ $t("orders.stop.stopsTitle") }}</dt>
        <dd>{{ nodeId ? $t("orders.stop.stopsNode") : $t("orders.stop.stopsAll") }}</dd>
      </div>
      <div>
        <dt class="text-xs font-medium text-foreground">{{ $t("orders.stop.goesOnTitle") }}</dt>
        <dd>{{ $t("orders.stop.goesOnAll") }}</dd>
      </div>
    </dl>
  </div>
</template>
