<script setup lang="ts">
/**
 * One service: what gets signed, or what differs from what was signed, before
 * anything is sent. Also the way to retire it, and for a session that may not
 * sign the same content without an action.
 *
 * Two things are shown and kept apart: what the signature changes of the one
 * that is there, and every value that gets stored, as the server proposes it.
 * A value that cannot be seen now, because the service does not run, is marked
 * as kept from the last signature. Without an action the dialog shows what was
 * signed, also for a service that is missing.
 *
 * The dialog keeps the values it opened with: the list behind it reads itself
 * again every half minute, and values that move under a decision are values
 * nobody decided on. It sends the hash of what it shows. When the server says
 * that something else would be signed by now, nothing was signed; the dialog
 * stays open, shows the new values, and the next press signs those, unless they
 * would not be offered on a freshly opened row either. When somebody changed the
 * signature itself meanwhile, the decision is over: nothing that was read or
 * typed here is about the signature there is now, so the one way on is to open it
 * again from fresh data. A second
 * factor that the server asks for in between is confirmed in its own dialog
 * above this one (lib/api/orders), and changes nothing here.
 */
import { computed, ref, useId, watch } from "vue";
import { useI18n } from "vue-i18n";
import { AlertTriangle, RefreshCw } from "lucide-vue-next";

import { api, type FleetService, type ServiceProposal } from "@/lib/api";
import { toast } from "@/lib/toast";

import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogScrollContent, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

import { MAX_NOTE, differencesOf, isSigned, resultsInError, signatureChanges, signBlock, signatureMoved, snapshotOf, withProposal, type LedgerAction } from "./serviceBalanceModel";
import { healthOf, isGone } from "./serviceRosterModel";
import ServiceDifferences from "./ServiceDifferences.vue";
import ServiceSnapshotList from "./ServiceSnapshotList.vue";
import { useSigningWords } from "./useSigningWords";

const props = defineProps<{
  open: boolean;
  /** The row as it was when the dialog opened. */
  row: FleetService | null;
  action: LedgerAction;
  returnFocus: () => HTMLElement | null;
}>();
const emit = defineEmits<{ "update:open": [open: boolean]; done: []; /** The row as the server has it now, for a new decision in place of this one. */ reopen: [row: FleetService] }>();

const { t } = useI18n();
const words = useSigningWords();

const note = ref("");
const noteId = useId();
const notYetId = useId();
const pending = ref(false);
const failure = ref("");
/** Somebody signed, retired or removed it meanwhile. */
const moved = ref(false);
const rereading = ref(false);
let rereadNo = 0;
/** What the server answered it would sign now, when it refused the hash. */
const newer = ref<{ hash: string; values: ServiceProposal }>();

const keptNote = computed(() => (props.action === "accept" ? (props.row?.declaration?.note ?? "") : ""));
// Another row is another decision, also while the dialog stays open.
watch(
  () => [props.open, props.row] as const,
  ([open]) => {
    rereadNo += 1;
    rereading.value = false;
    if (!open) return;
    note.value = keptNote.value;
    failure.value = "";
    newer.value = undefined;
    moved.value = false;
  },
  { immediate: true },
);

const name = computed(() => (props.row ? words.serviceName(props.row) : ""));
const signs = computed(() => props.action === "sign" || props.action === "accept" || props.action === "signAgain");
/** What a signature would store. */
const next = computed(() => newer.value?.values ?? props.row?.proposed);
/** The values listed: what gets signed, or what was, or what the machine reports of a service nobody signed. */
const shown = computed((): ServiceProposal | undefined => {
  const row = props.row;
  if (!row) return undefined;
  return (signs.value ? next.value : row.declaration?.snapshot) ?? row.proposed ?? snapshotOf(row);
});

const notice = ref<HTMLElement | null>(null);
watch(moved, (is) => is && footer.value?.querySelector<HTMLElement>("[data-testid=service-review-reopen]")?.focus({ preventScroll: true }), { flush: "post" });
// The button that was pressed can be a screen below the notice.
watch(
  newer,
  (values) => {
    if (!values) return;
    notice.value?.scrollIntoView({ block: "nearest" });
    // The button that had the focus can be off now.
    if (notYet.value) focusWayOut();
  },
  { flush: "post" },
);

/** Against what was signed: what this signature changes, or, without one, what the server found. */
const signedDiff = computed(() => {
  const row = props.row;
  if (!row || props.action === "retire") return [];
  if (signs.value && next.value) return signatureChanges(row, next.value);
  return row.balance === "drifted" ? (row.drift ?? []) : [];
});
/** What moved while the dialog was open. */
const sinceDiff = computed(() => (props.row?.proposed && newer.value ? differencesOf(props.row.proposed, newer.value.values) : []));

/** Nothing current is known of an unsigned service: only some of its values are sent. */
const partly = computed(() => !!props.row && !props.row.declaration && !props.row.proposed && healthOf(props.row.health) === "unknown");
const valuesTitle = computed(() => {
  if (signs.value) return t("fleet.services.signing.dialog.valuesSigning");
  if (props.row?.declaration?.snapshot) return t("fleet.services.signing.dialog.valuesSigned");
  return t(partly.value ? "fleet.services.signing.dialog.valuesLast" : "fleet.services.signing.dialog.valuesNow");
});
/** Signed without a port, a service that starts later differs from its signature. */
const restsWithoutPorts = computed(() => signs.value && !!props.row && healthOf(props.row.health) !== "running" && shown.value?.listen?.length === 0);

const about = computed(() => {
  const row = props.row;
  if (!row) return "";
  const say = (key: string) => t(`fleet.services.signing.dialog.about.${key}`);
  const runs = !isGone(row) && ["running", "flapping"].includes(healthOf(row.health));
  switch (props.action) {
    case "retire":
      return say(isGone(row) ? "retireGone" : runs ? "retireRuns" : "retireRests");
    case "signAgain":
      return row.balance === "returned" ? `${say("signReturned")} ${say("signAgain")}` : say("signAgain");
    case "view":
      if (isGone(row)) return say("viewGone");
      if (row.balance === "returned") return say("viewReturned");
      return row.declaration ? "" : say("viewUnsigned");
    default:
      return say(props.action);
  }
});

const unknown = computed(() => (props.row && words.notKnown(props.row)) ?? "");

/** Why there is nothing to sign: of a row that is only looked at, or of the new values after a refusal. */
const notYet = computed(() => {
  const { row, action } = props;
  if (!row) return "";
  if (action === "view") {
    const block = unknown.value ? undefined : signBlock(row);
    return block && block !== "signed" && block !== "gone" ? words.blocked(block) : "";
  }
  const block = signs.value && newer.value ? signBlock(withProposal(row, newer.value.values, newer.value.hash)) : undefined;
  return block ? words.blocked(block) : "";
});

const tooLong = computed(() => note.value.trim().length > MAX_NOTE);

async function confirm(): Promise<void> {
  const row = props.row;
  if (!row || pending.value || tooLong.value || notYet.value) return;
  pending.value = true;
  failure.value = "";
  const text = note.value.trim();
  try {
    if (props.action === "retire") await api.services.retire({ id: row.id, note: text });
    else {
      const { results } = await api.services.declare({
        items: [{ id: row.id, observed_hash: newer.value?.hash ?? row.observed_hash ?? "" }],
        // Left out, the server keeps the note there is.
        note: text === keptNote.value ? undefined : text,
      });
      const result = results.find((entry) => entry.id === row.id);
      if (!result || !isSigned(result)) {
        failure.value = t("fleet.services.signing.dialog.failed", { reason: words.refusal(result ?? { id: row.id, status: 0 }) });
        return;
      }
    }
    toast.success(t(`fleet.services.signing.done.${props.action}`, { name: name.value }));
    emit("update:open", false);
    emit("done");
  } catch (error) {
    const result = signs.value ? resultsInError(error)?.find((entry) => entry.id === row.id) : undefined;
    if (result?.error === "changed" && result.proposed && signatureMoved(row, result.proposed)) moved.value = true;
    else if (result?.error === "changed" && result.proposed && result.observed_hash) newer.value = { hash: result.observed_hash, values: result.proposed };
    else failure.value = result ? t("fleet.services.signing.dialog.failed", { reason: words.refusal(result) }) : words.failed(error);
  } finally {
    pending.value = false;
  }
}

async function reopen(): Promise<void> {
  const row = props.row;
  if (!row || rereading.value) return;
  const mine = ++rereadNo;
  rereading.value = true;
  failure.value = "";
  try {
    const { services } = await api.services.list({ node_id: row.node_id, system: 1 }, { fresh: true });
    if (mine !== rereadNo) return;
    const now = services.find((entry) => entry.id === row.id);
    if (now) emit("reopen", now);
    else failure.value = t("fleet.services.signing.dialog.failed", { reason: words.because("not_found") });
  } catch (error) {
    if (mine === rereadNo) failure.value = words.failed(error);
  } finally {
    if (mine === rereadNo) rereading.value = false;
  }
}

function setOpen(open: boolean): void {
  // The outcome of a request in flight must not go unseen.
  if (!open && pending.value) return;
  emit("update:open", open);
}

const footer = ref<HTMLElement | null>(null);
/** Focus starts on the way out, as in every confirmation here, without scrolling past what there is to read. */
function onOpenAutoFocus(event: Event): void {
  event.preventDefault();
  focusWayOut();
}
const focusWayOut = (): void => footer.value?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
// Opened again in place: the button that did it is gone.
watch(() => props.row, () => props.open && focusWayOut(), { flush: "post" });
function onCloseAutoFocus(event: Event): void {
  const target = props.returnFocus();
  if (!target?.isConnected) return;
  event.preventDefault();
  target.focus();
}
</script>

<template>
  <Dialog :open="open && !!row" @update:open="setOpen">
    <DialogScrollContent
      v-if="row && shown"
      class="w-[calc(100%-2rem)] max-sm:p-4 sm:max-w-xl"
      data-testid="service-review"
      :data-action="action"
      @open-auto-focus="onOpenAutoFocus"
      @close-auto-focus="onCloseAutoFocus"
    >
      <DialogHeader class="min-w-0 pe-6 text-left">
        <DialogTitle class="leading-snug [overflow-wrap:anywhere]">{{ t(`fleet.services.signing.dialog.${action}`, { name }) }}</DialogTitle>
        <DialogDescription class="break-words">
          {{ t("fleet.services.signing.dialog.on", { machine: row.node_name || row.node_id }) }}
          <template v-if="!moved">{{ about }}</template>
          <template v-if="signs">{{ t("fleet.services.signing.dialog.harmless") }}</template>
        </DialogDescription>
      </DialogHeader>

      <p v-if="newer && !moved" ref="notice" :key="newer.hash" role="alert" class="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/5 px-3 py-2 text-sm" data-testid="service-review-changed">
        <AlertTriangle class="mt-0.5 size-4 shrink-0 text-warning-text" aria-hidden="true" />
        <span>{{ t("fleet.services.signing.dialog.changed") }}</span>
      </p>
      <p v-if="moved" role="alert" class="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/5 px-3 py-2 text-sm" data-testid="service-review-moved">
        <AlertTriangle class="mt-0.5 size-4 shrink-0 text-warning-text" aria-hidden="true" />
        <span>{{ t("fleet.services.signing.dialog.signatureMoved") }}</span>
      </p>
      <template v-else>
        <p v-if="signs && next?.replaces?.state === 'retired' && row.balance !== 'returned'" class="text-sm font-medium text-warning-text" data-testid="service-review-retired">{{ t("fleet.services.signing.dialog.takesBack") }}</p>

        <div class="min-w-0 space-y-4">
          <ServiceDifferences
            v-if="signedDiff.length"
            :differences="signedDiff"
            :title="t('fleet.services.signing.dialog.difference')"
            :before-label="t('fleet.services.signing.dialog.signedColumn')"
            :now-label="t('fleet.services.signing.dialog.nowColumn')"
            data-part="signed"
          />
          <ServiceDifferences
            v-if="sinceDiff.length"
            :differences="sinceDiff"
            :title="t('fleet.services.signing.dialog.sinceShown')"
            :before-label="t('fleet.services.signing.dialog.shownColumn')"
            :now-label="t('fleet.services.signing.dialog.nowColumn')"
            data-part="since"
          />
          <section class="space-y-1.5">
            <h3 class="text-sm font-medium">{{ valuesTitle }}</h3>
            <ServiceSnapshotList :title="valuesTitle" :snapshot="shown" :known="partly" />
            <p v-if="restsWithoutPorts" class="text-xs text-muted-foreground" data-testid="service-review-rests">{{ t("fleet.services.signing.dialog.restsWithoutPorts") }}</p>
          </section>
        </div>

        <div v-if="row.declaration || unknown || notYet" class="space-y-1 text-sm text-muted-foreground">
          <p v-if="row.declaration">{{ words.signature(row.declaration) }}</p>
          <p v-if="row.declaration?.note" class="whitespace-pre-line [overflow-wrap:anywhere]">{{ t("fleet.services.signing.by.note", { note: row.declaration.note }) }}</p>
          <p v-if="unknown">{{ unknown }}</p>
          <p v-if="notYet" :id="notYetId" :class="signs && 'font-medium text-foreground'" data-testid="service-review-not-yet">{{ notYet }}</p>
        </div>

        <div v-if="action !== 'view'" class="space-y-1.5">
          <label :for="noteId" class="text-sm">{{ t(action === "retire" ? "fleet.services.signing.dialog.noteRetire" : "fleet.services.signing.dialog.note") }}</label>
          <Textarea :id="noteId" v-model="note" rows="2" class="min-h-16" :aria-invalid="tooLong || undefined" :aria-describedby="tooLong ? `${noteId}-hint` : undefined" />
          <p v-if="tooLong" :id="`${noteId}-hint`" class="text-xs text-destructive">{{ t("fleet.services.signing.dialog.noteHint", { n: MAX_NOTE }) }}</p>
        </div>
      </template>

      <p v-if="failure" role="alert" class="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive [overflow-wrap:anywhere]" data-testid="service-review-failure">{{ failure }}</p>

      <div ref="footer" class="contents">
        <DialogFooter class="sm:flex-wrap">
          <Button type="button" variant="outline" :disabled="pending" @click="setOpen(false)">{{ t(action === "view" ? "common.actions.close" : "common.actions.cancel") }}</Button>
          <Button v-if="moved" type="button" :disabled="rereading" data-testid="service-review-reopen" @click="reopen">
            <RefreshCw v-if="rereading" class="size-4 animate-spin" aria-hidden="true" />
            {{ t("fleet.services.signing.dialog.reopen") }}
          </Button>
          <Button v-else-if="action !== 'view'" type="button" :disabled="pending || tooLong || !!notYet" :aria-describedby="notYet ? notYetId : undefined" data-testid="service-review-confirm" @click="confirm">
            <RefreshCw v-if="pending" class="size-4 animate-spin" aria-hidden="true" />
            {{ t(`fleet.services.signing.dialog.confirm.${action}`) }}
          </Button>
        </DialogFooter>
      </div>
    </DialogScrollContent>
  </Dialog>
</template>
