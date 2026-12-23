<script setup lang="ts">
/**
 * Sign several services at once. Each one is listed with the values that get
 * signed, all of them within reach (ServiceSignEntry), and with what changed
 * when it was signed before.
 *
 * Each service is signed or refused on its own. What worked is never undone,
 * so the answer names every service that was not signed, with the reason, and
 * the dialog stays until that has been read. A service that changed meanwhile
 * is listed with its new values and can be signed with those from here, if a
 * freshly opened row could be.
 */
import { computed, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { AlertTriangle, RefreshCw } from "lucide-vue-next";

import { api, type FleetService, type ServiceSignItem } from "@/lib/api";
import { formatCount } from "@/lib/format";
import { toast } from "@/lib/toast";

import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogScrollContent, DialogTitle } from "@/components/ui/dialog";

import { acceptsChange, resultsInError, signItems, sortResults, type FailedSignature } from "./serviceBalanceModel";
import ServiceSignEntry from "./ServiceSignEntry.vue";
import { useSigningWords } from "./useSigningWords";

const props = defineProps<{
  open: boolean;
  /** The selected rows as they were when the dialog opened. */
  rows: readonly FleetService[];
  returnFocus: () => HTMLElement | null;
}>();
const emit = defineEmits<{ "update:open": [open: boolean]; /** Something was signed. */ signed: [ids: string[]] }>();

const { t } = useI18n();
const words = useSigningWords();

const pending = ref(false);
const failure = ref("");
const failed = shallowRef<FailedSignature[]>();
const signedCount = ref(0);
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    failure.value = "";
    failed.value = undefined;
    signedCount.value = 0;
  },
  { immediate: true },
);

const accepted = computed(() => props.rows.filter(acceptsChange).length);
const retries = computed(() => (failed.value ?? []).flatMap((entry) => entry.retry ?? []));

async function send(rows: readonly FleetService[], items: ServiceSignItem[]): Promise<void> {
  if (pending.value || !items.length) return;
  pending.value = true;
  failure.value = "";
  try {
    const results = await api.services.declare({ items }).then(
      (answer) => answer.results,
      (error: unknown) => {
        // Every item was refused: the error still answers for each.
        const refused = resultsInError(error);
        if (!refused) throw error;
        return refused;
      },
    );
    const sorted = sortResults(rows, results);
    const others = (failed.value ?? []).filter((entry) => !rows.includes(entry.row));
    signedCount.value += sorted.signed.length;
    if (sorted.signed.length) emit("signed", sorted.signed.map((row) => row.id));
    failed.value = [...sorted.failed, ...others];
    if (failed.value.length) return;
    toast.success(t("fleet.services.signing.done.bulk", { n: formatCount(signedCount.value) }, signedCount.value));
    emit("update:open", false);
  } catch (error) {
    failure.value = words.failed(error);
  } finally {
    pending.value = false;
  }
}

/** Why it was not signed, and, when its new values cannot be signed either, why that is. */
const refusalOf = ({ result, block }: FailedSignature): string => (block ? `${words.refusal(result)} ${words.blocked(block)}` : words.refusal(result));

function retry(): void {
  const again = (failed.value ?? []).filter((entry) => entry.retry);
  void send(again.map((entry) => entry.row), retries.value);
}

function setOpen(open: boolean): void {
  if (!open && pending.value) return;
  emit("update:open", open);
}

const footer = ref<HTMLElement | null>(null);
function onOpenAutoFocus(event: Event): void {
  event.preventDefault();
  footer.value?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
}
function onCloseAutoFocus(event: Event): void {
  const target = props.returnFocus();
  if (!target?.isConnected) return;
  event.preventDefault();
  target.focus();
}
const LIST = "max-h-[min(24rem,50vh)] divide-y divide-border overflow-y-auto overscroll-contain rounded-md border border-border text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";
</script>

<template>
  <Dialog :open="open" @update:open="setOpen">
    <DialogScrollContent class="w-[calc(100%-2rem)] max-sm:p-4 sm:max-w-xl" data-testid="service-bulk-sign" @open-auto-focus="onOpenAutoFocus" @close-auto-focus="onCloseAutoFocus">
      <DialogHeader class="min-w-0 pe-6 text-left">
        <DialogTitle class="leading-snug">{{ t("fleet.services.signing.bulk.title", { n: formatCount(rows.length) }, rows.length) }}</DialogTitle>
        <DialogDescription>
          <template v-if="!failed">{{ t("fleet.services.signing.bulk.description") }}</template>
          <template v-else>{{ t(signedCount ? "fleet.services.signing.bulk.kept" : "fleet.services.signing.bulk.noneSigned") }}</template>
        </DialogDescription>
      </DialogHeader>

      <template v-if="failed">
        <p :key="signedCount" role="alert" class="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/5 px-3 py-2 text-sm font-medium" data-testid="service-bulk-result">
          <AlertTriangle class="mt-0.5 size-4 shrink-0 text-warning-text" aria-hidden="true" />
          <span>{{ t("fleet.services.signing.bulk.result", { signed: formatCount(signedCount), failed: formatCount(failed.length) }) }}</span>
        </p>
        <ul :class="LIST" tabindex="0" :aria-label="t('fleet.services.signing.bulk.failedList')" data-testid="service-bulk-failed">
          <ServiceSignEntry v-for="entry in failed" :key="entry.row.id" :row="entry.row" :newer="entry.result.proposed" :refusal="refusalOf(entry)" :bare="!entry.retry" />
        </ul>
      </template>
      <template v-else>
        <p v-if="accepted" class="text-sm font-medium text-warning-text" data-testid="service-bulk-accepts">{{ t("fleet.services.signing.bulk.accepts", { n: formatCount(accepted) }, accepted) }}</p>
        <ul :class="LIST" tabindex="0" :aria-label="t('fleet.services.signing.bulk.list')">
          <ServiceSignEntry v-for="row in rows" :key="row.id" :row="row" />
        </ul>
      </template>

      <p v-if="failure" role="alert" class="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive [overflow-wrap:anywhere]">{{ failure }}</p>

      <div ref="footer" class="contents">
        <DialogFooter class="sm:flex-wrap">
          <Button type="button" variant="outline" :disabled="pending" @click="setOpen(false)">{{ t(failed ? "common.actions.close" : "common.actions.cancel") }}</Button>
          <Button v-if="!failed" type="button" :disabled="pending" data-testid="service-bulk-confirm" @click="send(rows, signItems(rows))">
            <RefreshCw v-if="pending" class="size-4 animate-spin" aria-hidden="true" />
            {{ t("fleet.services.signing.bulk.confirm", { n: formatCount(rows.length) }, rows.length) }}
          </Button>
          <Button v-else-if="retries.length" type="button" :disabled="pending" data-testid="service-bulk-retry" @click="retry">
            <RefreshCw v-if="pending" class="size-4 animate-spin" aria-hidden="true" />
            {{ t("fleet.services.signing.bulk.retry", { n: formatCount(retries.length) }, retries.length) }}
          </Button>
        </DialogFooter>
      </div>
    </DialogScrollContent>
  </Dialog>
</template>
