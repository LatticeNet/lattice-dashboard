<script setup lang="ts">
/**
 * "Everything on this machine is as it should be": sign all of it at once and
 * hear about anything else that opens to other machines.
 *
 * The dialog reads the machine for itself, with its system parts, because the
 * hash it sends has to name exactly what it lists. What counts later is what
 * listens beyond the machine, so that is named service by service; the rest is
 * a count that opens to every value. That list has only ports the server will
 * store. A port that one report had, and those of a job, for which the server
 * proposes nothing, stand apart. What the server leaves out, because its
 * ports are not known, is named with the reason, and so are the retired services
 * that a baseline brings back. When something changed before the signature arrived, nothing was
 * signed: the dialog reads again, says what is different, and stays.
 */
import { computed, ref, shallowRef, useId, watch } from "vue";
import { useI18n } from "vue-i18n";
import { AlertTriangle, LoaderCircle, RefreshCw } from "lucide-vue-next";

import { ApiError, api, type ServiceBaseline } from "@/lib/api";
import { formatCount } from "@/lib/format";
import { toast } from "@/lib/toast";

import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogScrollContent, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { baselinePlan, planChanges, type BaselinePlan } from "./serviceBalanceModel";
import ServiceSignEntry from "./ServiceSignEntry.vue";
import { knownSupervisor } from "./serviceRosterModel";
import { useSigningWords } from "./useSigningWords";

const props = defineProps<{
  open: boolean;
  /** The machine, or "" to choose one here. */
  nodeId: string;
  /** Every machine there is to choose from. */
  machines: readonly ServiceBaseline[];
  returnFocus: () => HTMLElement | null;
}>();
const emit = defineEmits<{ "update:open": [open: boolean]; done: [] }>();

const { t } = useI18n();
const words = useSigningWords();

const chosen = ref("");
const machineId = useId();
const plan = shallowRef<BaselinePlan>();
const reading = ref(false);
const readFailure = ref("");
const failure = ref("");
const pending = ref(false);
/** Names of what changed since the plan before this one; undefined while nothing was refused. */
const changed = ref<string[]>();
const removing = ref(false);
const showsAll = ref(false);
const notice = ref<HTMLElement | null>(null);
// The button that was pressed can be a screen below the notice.
watch(changed, (names) => names && notice.value?.scrollIntoView({ block: "nearest" }), { flush: "post" });

let readNo = 0;
async function read(): Promise<void> {
  const nodeId = chosen.value;
  const mine = ++readNo;
  plan.value = undefined;
  readFailure.value = "";
  if (!nodeId) return;
  reading.value = true;
  try {
    const next = baselinePlan(await api.services.list({ node_id: nodeId, system: 1 }, { fresh: true }), nodeId);
    if (mine !== readNo) return;
    plan.value = next;
    if (!next) readFailure.value = t("fleet.services.signing.baseline.readFailed", { reason: words.because("not_found") });
  } catch (error) {
    if (mine === readNo) readFailure.value = t("fleet.services.signing.baseline.readFailed", { reason: words.reason(error) });
  } finally {
    if (mine === readNo) reading.value = false;
  }
}

function start(): void {
  failure.value = "";
  changed.value = undefined;
  removing.value = false;
  showsAll.value = false;
  void read();
}
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    chosen.value = props.nodeId;
    start();
  },
  { immediate: true },
);

const baseline = computed(() => plan.value?.baseline ?? props.machines.find((machine) => machine.node_id === chosen.value));
const machine = computed(() => baseline.value?.node_name || chosen.value);
/** Machines without a baseline first: that is what the choice is for. */
const choices = computed(() => [...props.machines].sort((a, b) => Number(!!a.signed_at) - Number(!!b.signed_at) || a.node_name.localeCompare(b.node_name, undefined, { numeric: true })));
const title = computed(() => {
  if (removing.value) return t("fleet.services.signing.baseline.removeTitle", { machine: machine.value });
  return props.nodeId ? t("fleet.services.signing.baseline.title", { machine: machine.value }) : t("fleet.services.signing.baseline.titlePick");
});
const setBy = computed(() => {
  const { signed_by: who, signed_at: at } = baseline.value ?? {};
  if (!at) return "";
  return words.isMe(who) ? t("fleet.services.signing.baseline.isYou", { date: words.day(at) }) : t("fleet.services.signing.baseline.is", { who: who ?? "", date: words.day(at) });
});
const blocked = computed(() => {
  if (!plan.value || plan.value.baseline.hash) return "";
  return t("fleet.services.signing.baseline.blocked", { reason: words.because(plan.value.baseline.reason ?? "field_missing") });
});
const runs = computed(() =>
  (plan.value?.byRuns ?? [])
    .map(({ supervisor, count }) => {
      const known = knownSupervisor(supervisor);
      return `${known ? t(`fleet.services.supervisor.${known}`) : supervisor} ${formatCount(count)}`;
    })
    .join(t("fleet.services.listJoin")),
);
const accepts = computed(() => (plan.value?.accepts ?? []).map(words.serviceName).join(t("fleet.services.listJoin")));
/** The name of a service the server lists by its id. One that is not listed now has no row. */
function nameOf(id: string): string {
  const row = plan.value?.rows.get(id);
  return row ? words.serviceName(row) : id.slice(id.lastIndexOf("/") + 1);
}
const reactivates = computed(() => (plan.value?.baseline.reactivates ?? []).map(nameOf).join(t("fleet.services.listJoin")));
const leftOut = computed(() => plan.value?.baseline.left_out ?? []);
/** Without a hash there is nothing to choose a machine for, unless it has a baseline to remove. */
const cannot = (choice: ServiceBaseline): boolean => choice.reason === "withheld" && !choice.signed_at;
function choiceLabel(choice: ServiceBaseline): string {
  if (choice.signed_at) return t("fleet.services.signing.baseline.has", { machine: choice.node_name });
  return cannot(choice) ? t("fleet.services.nameWithUser", { name: choice.node_name, user: t("orders.withheld.word") }) : choice.node_name;
}
const NAMED = 5;
const changedLine = computed(() => {
  const names = changed.value;
  if (!names) return "";
  if (!names.length) return t("fleet.services.signing.baseline.changedPlain");
  const shown = names.slice(0, NAMED).join(t("fleet.services.listJoin"));
  return t("fleet.services.signing.baseline.changed", { names: names.length > NAMED ? t("fleet.services.signing.andMore", { names: shown, n: names.length - NAMED }) : shown });
});

function finish(key: "baseline" | "baselineRemoved"): void {
  toast.success(t(`fleet.services.signing.done.${key}`, { machine: machine.value }));
  emit("update:open", false);
  emit("done");
}

async function sign(): Promise<void> {
  const shown = plan.value;
  if (!shown?.baseline.hash || pending.value) return;
  pending.value = true;
  failure.value = "";
  changed.value = undefined;
  try {
    await api.services.baseline.sign({ node_id: shown.baseline.node_id, hash: shown.baseline.hash });
    finish("baseline");
  } catch (error) {
    // A 409 says that the list on screen is no longer the one to sign. Signing is no order, so a stop of orders never refuses it.
    if (error instanceof ApiError && error.status === 409) {
      await read();
      if (plan.value) changed.value = planChanges(shown, plan.value).map(words.serviceName);
    } else failure.value = words.failed(error);
  } finally {
    pending.value = false;
  }
}

async function remove(): Promise<void> {
  if (pending.value) return;
  pending.value = true;
  failure.value = "";
  try {
    await api.services.baseline.remove(chosen.value);
    finish("baselineRemoved");
  } catch (error) {
    failure.value = words.failed(error);
  } finally {
    pending.value = false;
  }
}

function setOpen(open: boolean): void {
  if (!open && pending.value) return;
  if (!open) readNo += 1;
  emit("update:open", open);
}

const footer = ref<HTMLElement | null>(null);
const picker = ref<HTMLElement | null>(null);
function onOpenAutoFocus(event: Event): void {
  event.preventDefault();
  const first = props.nodeId ? footer.value : picker.value;
  first?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
}
function onCloseAutoFocus(event: Event): void {
  const target = props.returnFocus();
  if (!target?.isConnected) return;
  event.preventDefault();
  target.focus();
}
</script>

<template>
  <Dialog :open="open" @update:open="setOpen">
    <DialogScrollContent class="w-[calc(100%-2rem)] max-sm:p-4 sm:max-w-xl" data-testid="service-baseline" @open-auto-focus="onOpenAutoFocus" @close-auto-focus="onCloseAutoFocus">
      <DialogHeader class="min-w-0 pe-6 text-left">
        <DialogTitle class="leading-snug [overflow-wrap:anywhere]">{{ title }}</DialogTitle>
        <DialogDescription v-if="removing">{{ t("fleet.services.signing.baseline.removeDescription") }}</DialogDescription>
        <DialogDescription v-else>{{ t(leftOut.length ? "fleet.services.signing.baseline.descriptionPart" : "fleet.services.signing.baseline.description") }} {{ t("fleet.services.signing.baseline.harmless") }}</DialogDescription>
      </DialogHeader>

      <div v-if="!nodeId && !removing" ref="picker" class="space-y-1.5">
        <label :for="machineId" class="text-sm">{{ t("fleet.services.signing.baseline.machine") }}</label>
        <Select v-model="chosen" :disabled="pending" @update:model-value="start">
          <SelectTrigger :id="machineId" class="w-full"><SelectValue :placeholder="t('fleet.services.signing.baseline.pick')" /></SelectTrigger>
          <SelectContent>
            <SelectItem v-for="choice in choices" :key="choice.node_id" :value="choice.node_id" :disabled="cannot(choice)">
              {{ choiceLabel(choice) }}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      <template v-if="!removing">
        <p v-if="changedLine" ref="notice" role="alert" class="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/5 px-3 py-2 text-sm" data-testid="service-baseline-changed">
          <AlertTriangle class="mt-0.5 size-4 shrink-0 text-warning-text" aria-hidden="true" />
          <span class="min-w-0 [overflow-wrap:anywhere]">{{ changedLine }}</span>
        </p>
        <p v-if="setBy" class="text-sm text-muted-foreground">{{ setBy }}</p>
        <p v-if="reading" class="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <LoaderCircle class="size-4 animate-spin" aria-hidden="true" />{{ t("fleet.services.signing.baseline.reading") }}
        </p>
        <div v-if="readFailure" role="alert" class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
          <span class="min-w-0 text-destructive [overflow-wrap:anywhere]">{{ readFailure }}</span>
          <Button type="button" variant="outline" size="sm" @click="read">{{ t("common.actions.retry") }}</Button>
        </div>
        <p v-if="blocked" class="text-sm" data-testid="service-baseline-blocked">{{ blocked }}</p>
        <div v-else-if="plan" class="min-w-0 space-y-3 text-sm">
          <div class="space-y-1">
            <p class="text-base font-medium" data-testid="service-baseline-count">
              {{ plan.baseline.services ? t("fleet.services.signing.baseline.signs", { n: formatCount(plan.baseline.services) }, plan.baseline.services) : t("fleet.services.signing.baseline.signsNone") }}
            </p>
            <p v-if="runs" class="text-muted-foreground">{{ runs }}</p>
            <p v-if="accepts" class="font-medium text-warning-text [overflow-wrap:anywhere]" data-testid="service-baseline-accepts">{{ t("fleet.services.signing.baseline.accepts", { names: accepts }) }}</p>
            <p v-if="reactivates" class="font-medium text-warning-text [overflow-wrap:anywhere]" data-testid="service-baseline-reactivates">{{ t("fleet.services.signing.baseline.reactivates", { names: reactivates }) }}</p>
            <p v-if="plan.resting" class="text-muted-foreground">{{ t("fleet.services.signing.baseline.resting", { n: formatCount(plan.resting) }, plan.resting) }}</p>
            <button
              v-if="plan.covered.length"
              type="button"
              class="inline-flex min-h-6 items-center rounded-sm text-foreground underline decoration-dotted underline-offset-2 outline-none hover:decoration-solid focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
              :aria-expanded="showsAll"
              data-testid="service-baseline-all"
              @click="showsAll = !showsAll"
            >
              {{ t(showsAll ? "fleet.services.signing.baseline.hideAll" : "fleet.services.signing.baseline.showAll") }}
            </button>
          </div>
          <template v-if="showsAll">
            <ul class="max-h-[min(20rem,40vh)] divide-y divide-border overflow-y-auto overscroll-contain rounded-md border border-border outline-none focus-visible:ring-2 focus-visible:ring-ring" tabindex="0" :aria-label="t('fleet.services.signing.bulk.list')">
              <ServiceSignEntry v-for="row in plan.covered" :key="row.id" :row="row" without-machine />
            </ul>
          </template>
          <div v-if="leftOut.length" class="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/5 px-3 py-2" data-testid="service-baseline-left-out">
            <AlertTriangle class="mt-0.5 size-4 shrink-0 text-warning-text" aria-hidden="true" />
            <div class="min-w-0 space-y-1 [overflow-wrap:anywhere]">
              <p>{{ t("fleet.services.signing.baseline.leftOut", { n: formatCount(leftOut.length) }, leftOut.length) }}</p>
              <ul class="max-h-40 space-y-0.5 overflow-y-auto overscroll-contain rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" tabindex="0" :aria-label="t('fleet.services.signing.baseline.leftOutList')">
                <li v-for="entry in leftOut" :key="entry.id" data-testid="service-baseline-left-out-item"><span class="font-medium">{{ nameOf(entry.id) }}</span>{{ t("fleet.services.signing.colon") }}{{ words.because(entry.reason) }}</li>
              </ul>
            </div>
          </div>
          <section v-if="plan.open.length" class="space-y-1.5">
            <h3 class="font-medium">{{ t("fleet.services.signing.baseline.open", { n: formatCount(plan.open.length) }) }}</h3>
            <ul class="max-h-[min(20rem,40vh)] divide-y divide-border overflow-y-auto overscroll-contain rounded-md border border-border outline-none focus-visible:ring-2 focus-visible:ring-ring" tabindex="0" :aria-label="t('fleet.services.signing.baseline.open', { n: formatCount(plan.open.length) })" data-testid="service-baseline-open">
              <li v-for="entry in plan.open" :key="entry.row.id" class="grid gap-x-3 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                <span class="min-w-0 [overflow-wrap:anywhere]">{{ words.serviceName(entry.row) }} <span v-if="entry.row.system" class="text-xs text-muted-foreground">{{ t("fleet.services.signing.baseline.systemPart") }}</span></span>
                <span class="min-w-0 text-muted-foreground">
                  <span v-for="line in entry.listen" :key="line.address" class="block tabular [overflow-wrap:anywhere]">{{ words.listener(line) }}</span>
                </span>
              </li>
            </ul>
            <p class="text-xs text-muted-foreground">{{ t("fleet.services.signing.baseline.openNote") }}</p>
          </section>
          <section v-if="plan.unconfirmed.length" class="space-y-1.5" data-testid="service-baseline-unconfirmed">
            <h3 class="font-medium">{{ t("fleet.services.signing.baseline.unconfirmed", { n: formatCount(plan.unconfirmed.length) }) }}</h3>
            <ul class="max-h-[min(12rem,30vh)] divide-y divide-border overflow-y-auto overscroll-contain rounded-md border border-border outline-none focus-visible:ring-2 focus-visible:ring-ring" tabindex="0" :aria-label="t('fleet.services.signing.baseline.unconfirmed', { n: formatCount(plan.unconfirmed.length) })">
              <li v-for="entry in plan.unconfirmed" :key="entry.row.id" class="grid gap-x-3 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                <span class="min-w-0 [overflow-wrap:anywhere]">{{ words.serviceName(entry.row) }} <span v-if="entry.row.system" class="text-xs text-muted-foreground">{{ t("fleet.services.signing.baseline.systemPart") }}</span></span>
                <span class="min-w-0 text-muted-foreground">
                  <span v-for="line in entry.listen" :key="line.address" class="block tabular [overflow-wrap:anywhere]">{{ words.listener(line) }}</span>
                  <span class="block text-xs">{{ t(`fleet.services.signing.baseline.why.${entry.why}`) }}</span>
                </span>
              </li>
            </ul>
          </section>
          <p v-if="!plan.open.length && !plan.unconfirmed.length && !leftOut.length" class="text-muted-foreground" data-testid="service-baseline-open-none">{{ t("fleet.services.signing.baseline.openNone") }}</p>
        </div>
      </template>

      <p v-if="failure" role="alert" class="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive [overflow-wrap:anywhere]">{{ failure }}</p>

      <div ref="footer" class="contents">
        <DialogFooter class="sm:flex-wrap">
          <Button type="button" variant="outline" :disabled="pending" @click="setOpen(false)">{{ t("common.actions.cancel") }}</Button>
          <Button v-if="removing" type="button" :disabled="pending" data-testid="service-baseline-remove-confirm" @click="remove">
            <RefreshCw v-if="pending" class="size-4 animate-spin" aria-hidden="true" />
            {{ t("fleet.services.signing.baseline.remove") }}
          </Button>
          <template v-else>
            <Button v-if="baseline?.signed_at" type="button" variant="outline" :disabled="pending" data-testid="service-baseline-remove" @click="removing = true">{{ t("fleet.services.signing.baseline.remove") }}</Button>
            <Button type="button" :disabled="pending || reading || !plan?.baseline.hash" data-testid="service-baseline-confirm" @click="sign">
              <RefreshCw v-if="pending" class="size-4 animate-spin" aria-hidden="true" />
              {{ t(baseline?.signed_at ? "fleet.services.signing.baseline.confirmAgain" : "fleet.services.signing.baseline.confirm") }}
            </Button>
          </template>
        </DialogFooter>
      </div>
    </DialogScrollContent>
  </Dialog>
</template>
