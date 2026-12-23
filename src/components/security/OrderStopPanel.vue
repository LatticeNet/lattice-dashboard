<script setup lang="ts">
/**
 * The switch that stops orders, with its state: for all machines on the
 * Security page, for one on that machine's page (`nodeId`). Stopping is one
 * button and one confirmation; allowing again is an order, so the server asks
 * for the second factor (lib/api/orders). When tasks waited meanwhile, or
 * nobody knows, it first asks what becomes of them.
 *
 * Three states: on, off, not known. Stopping is offered in each but one, a
 * switch that is on for certain, because not knowing is no reason to wait.
 */
import { computed, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { CircleHelp, OctagonPause, Play, RefreshCw } from "lucide-vue-next";

import { api, beginOrder, isCutoffActive, isOrderNotSent, unwrap, type OrderStop, type OrderStopScope } from "@/lib/api";
import { formatDateTime, formatRelativeTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/stores/auth";
import { useOrderStopsStore } from "@/stores/orderStops";
import ConfirmDialog from "@/components/common/ConfirmDialog.vue";
import { canLiftHere, heldApart, liftFailureKey, liftedParts, liftedTitle, stopOrigin, stopReason, type LiftedPart } from "./orderStopModel";
import { usePersonName } from "./usePersonName";
import WaitingTasksChoice from "./WaitingTasksChoice.vue";

const props = defineProps<{ nodeId?: string; nodeName?: string }>();

const { t } = useI18n();
const auth = useAuthStore();
const stops = useOrderStopsStore();
const lifting = ref(false);

const scope = computed<OrderStopScope>(() => (props.nodeId ? { scope: "node", node_id: props.nodeId } : { scope: "fleet" }));
/** This panel's own switch; a machine's stays its own while the one for all machines is on. */
const own = computed(() => (props.nodeId ? stops.nodeStop(props.nodeId) : stops.fleet));
const heldByFleet = computed(() => !!props.nodeId && !!stops.fleet);
const mayChange = computed(() => (props.nodeId ? stops.canStopNode : stops.canStopFleet));
const state = computed(() => stops.stateOf(props.nodeId));
/** On, and the server just said so. */
const certainlyOn = computed(() => state.value === "on" && stops.sure);
const person = usePersonName(() => own.value?.actor_id);
/** Nothing was read yet and nothing failed: said as reading, not as unknown. */
const reading = computed(() => stops.readable && !stops.stops && !stops.failed);

const who = computed(() => {
  const stop = own.value;
  if (!stop) return "";
  if (stopOrigin(stop) !== "person") return t(`orders.stop.origin.${stopOrigin(stop)}`);
  if (!stop.actor_id) return "";
  return t("orders.stop.by", { who: stop.actor_id === auth.principal?.actor_id ? t("orders.stop.you") : person.value });
});

const retrying = ref(false);
async function retry(): Promise<void> {
  retrying.value = true;
  await stops.read(true);
  retrying.value = false;
}

/** Open while the operator chooses what becomes of the waiting tasks. */
const question = ref<{ waiting: number | null; held: string[] } | null>(null);
const keep = ref(false);

/** Names for the machines whose own switch stays on; an id where the list cannot be read. */
async function namesOf(ids: readonly string[]): Promise<string[]> {
  if (!ids.length) return [];
  const nodes = await api.nodes.list().then((answer) => unwrap(answer, "nodes")).catch(() => []);
  return ids.map((id) => nodes.find((node) => node.id === id)?.name || id);
}

async function askLift(): Promise<void> {
  if (lifting.value) return;
  const order = beginOrder();
  lifting.value = true;
  notSent.value = "";
  failure.value = null;
  try {
    const asked = await stops.beforeLift(scope.value);
    const held = asked && !props.nodeId ? await namesOf(heldApart(stops.stops)) : [];
    if (order.over()) return;
    keep.value = false;
    question.value = asked && { ...asked, held };
  } finally {
    lifting.value = false;
  }
  if (!question.value) await lift();
}

async function resultText(parts: LiftedPart[]): Promise<string> {
  const out: string[] = [];
  for (const part of parts) {
    if ("n" in part) out.push(t(`orders.stop.waiting.${part.key}`, { n: part.n }, part.n));
    else if ("nodes" in part) out.push(t("orders.stop.waiting.stillWaiting", { names: (await namesOf(part.nodes)).join(t("orders.withheld.join")) }, part.nodes.length));
    else out.push(t(`orders.stop.waiting.${part.key}`));
  }
  return out.join(" ");
}

/** A lift that failed. What is said about it follows the switch as it is read from then on. */
const failure = shallowRef<{ reason: string; held: boolean; asked: boolean } | null>(null);
const notSent = ref("");
const problem = computed(() => {
  if (notSent.value) return notSent.value;
  const key = failure.value && liftFailureKey(stops.confirmedState(props.nodeId), own.value, failure.value.held);
  return key ? t(`orders.stop.${key}`, { reason: failure.value!.reason }) : "";
});
const titleOf = (fleet: OrderStop | null) => t(`orders.stop.${liftedTitle(scope.value, fleet)}`, { name: props.nodeName || props.nodeId || "" });

// Off all the same: the server did it and its answer was an error, or got lost.
watch(
  () => !!failure.value && stops.confirmedState(props.nodeId) === "off",
  (off) => {
    if (!off || !failure.value) return;
    const { reason, asked } = failure.value;
    failure.value = null;
    question.value = null;
    const said = [t("orders.stop.liftedAfterError", { reason })];
    if (asked) said.unshift(t("orders.stop.waiting.fateUnknown"));
    if (heldByFleet.value) said.unshift(t("orders.stop.waiting.stillStopped"));
    toast.warning(titleOf(stops.fleet), { description: said.join(" ") });
  },
);

async function lift(): Promise<void> {
  if (lifting.value) return;
  lifting.value = true;
  notSent.value = "";
  failure.value = null;
  const choice = question.value ? keep.value : undefined;
  try {
    const answer = await stops.turnOff(scope.value, choice);
    question.value = null;
    const description = await resultText(liftedParts(answer, scope.value, choice));
    toast.success(titleOf(answer.fleet), description ? { description } : undefined);
  } catch (error) {
    if (isOrderNotSent(error)) notSent.value = error.message;
    else failure.value = { reason: error instanceof Error ? error.message : "", held: isCutoffActive(error), asked: choice !== undefined };
  } finally {
    lifting.value = false;
  }
}
</script>

<template>
  <div class="space-y-4 text-sm" data-testid="order-stop-panel">
    <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div class="min-w-0 space-y-1" aria-live="polite">
        <template v-if="state === 'unknown'">
          <p v-if="reading" class="text-muted-foreground">{{ $t("orders.stop.reading") }}</p>
          <template v-else>
            <p class="flex items-center gap-2 font-medium" data-testid="order-stop-unknown">
              <CircleHelp class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              {{ nodeId ? $t("orders.stop.stateUnknownNode") : $t("orders.stop.stateUnknown") }}
            </p>
            <p class="max-w-prose text-muted-foreground">{{ stops.readable ? $t("orders.stop.unread") : $t("orders.stop.notReadable") }}</p>
          </template>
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
          <p v-if="!stops.sure" class="text-warning-text">{{ $t("orders.stop.unsure") }}</p>
          <p v-if="!canLiftHere(own)" class="max-w-prose">{{ $t("orders.stop.heldByFile") }}</p>
        </template>
        <p v-else class="font-medium">{{ heldByFleet ? $t("orders.stop.stateOffNodeOwn") : nodeId ? $t("orders.stop.stateOffNode") : $t("orders.stop.stateOff") }}</p>
        <p v-if="heldByFleet" class="text-warning-text">
          {{ $t("orders.stop.heldByFleet") }}
          <RouterLink :to="{ name: 'settings-security', hash: '#stop-orders' }" class="text-foreground underline underline-offset-2">{{ $t("orders.stop.bannerLink") }}</RouterLink>
        </p>
      </div>
      <div class="flex shrink-0 flex-wrap gap-2">
        <Button v-if="stops.readable && !stops.sure && !reading" type="button" variant="outline" :disabled="retrying" data-testid="read-stops" @click="retry">
          <RefreshCw :class="['size-4', retrying && 'animate-spin']" aria-hidden="true" />
          {{ $t("common.actions.retry") }}
        </Button>
        <Button v-if="own && canLiftHere(own)" type="button" variant="outline" :disabled="lifting || !mayChange" data-testid="allow-orders" @click="askLift">
          <RefreshCw v-if="lifting" class="size-4 animate-spin" aria-hidden="true" />
          <Play v-else class="size-4" aria-hidden="true" />
          {{ $t("orders.stop.allow") }}
        </Button>
        <Button v-if="!certainlyOn" type="button" variant="destructive" :disabled="!mayChange" data-testid="stop-orders" @click="stops.ask(scope, nodeName || nodeId)">
          <OctagonPause class="size-4" aria-hidden="true" />
          {{ nodeId ? $t("orders.stop.stopNode") : $t("orders.stop.stopAll") }}
        </Button>
      </div>
    </div>
    <p v-if="problem && !question" class="text-destructive" role="alert">{{ problem }}</p>
    <p v-if="!mayChange" class="text-xs text-muted-foreground">{{ nodeId ? $t("orders.stop.needsAdmin") : $t("orders.stop.needsFleetAdmin") }}</p>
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
    <ConfirmDialog
      :open="!!question"
      variant="default"
      :title="nodeId ? $t('orders.stop.liftTitleNode', { name: nodeName || nodeId }) : $t('orders.stop.liftTitle')"
      :confirm-label="$t('orders.stop.allow')"
      :pending="lifting"
      @update:open="(open) => { if (!open) question = null; }"
      @confirm="lift"
    >
      <WaitingTasksChoice v-if="question" v-model:keep="keep" :waiting="question.waiting" :held="question.held" :disabled="lifting" />
      <p v-if="problem" class="text-sm text-destructive" role="alert">{{ problem }}</p>
    </ConfirmDialog>
  </div>
</template>
