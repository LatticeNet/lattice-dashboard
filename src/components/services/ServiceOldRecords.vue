<script setup lang="ts">
/**
 * Services that an old workload record names and that no operator has decided
 * on. They are never signed by themselves, so this asks for it once: the
 * button opens the usual dialog for several with exactly the ones that can be
 * signed now. The others are named with the reason, and one whose service
 * cannot be signed can be taken off the list. Whatever is decided about a
 * record, the server never lists it again.
 */
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { PenLine } from "lucide-vue-next";

import type { FleetService, PendingWorkload, SigningReport } from "@/lib/api";
import { formatCount } from "@/lib/format";

import { Button } from "@/components/ui/button";

import { MAX_SIGNED, oldRecords } from "./serviceBalanceModel";
import { useSigningWords } from "./useSigningWords";

const props = defineProps<{
  report: SigningReport;
  maySign: boolean;
  /** Several machines are listed, so each name says its own. */
  fleet: boolean;
}>();
const emit = defineEmits<{ sign: [rows: FleetService[]]; /** Asks first; `name` is what the list calls it. */ dismiss: [record: PendingWorkload, name: string] }>();

const { t } = useI18n();
const words = useSigningWords();

const NAMED = 5;
const records = computed(() => oldRecords(props.report));
const count = computed(() => records.value.ready.length + records.value.waiting.length);
const asks = computed(() => props.maySign && records.value.ready.length > 0);
/** More than one request signs: the button takes the first ones and says so. */
const more = computed(() => records.value.ready.length > MAX_SIGNED);
const machineNames = computed(() => new Map(props.report.coverage.map((entry) => [entry.node_id, entry.node_name] as const)));
const ready = computed(() => {
  const names = records.value.ready.map(props.fleet ? words.nameOnMachine : words.serviceName);
  const shown = names.slice(0, NAMED).join(t("fleet.services.listJoin"));
  return names.length > NAMED ? t("fleet.services.signing.andMore", { names: shown, n: formatCount(names.length - NAMED) }) : shown;
});
function recordName(record: { name: string; node_id: string }): string {
  return props.fleet ? t("fleet.services.nameWithUser", { name: record.name, user: machineNames.value.get(record.node_id) || record.node_id }) : record.name;
}
</script>

<template>
  <section v-if="count" class="space-y-2 rounded-md border border-border bg-muted/40 px-3 py-2.5 text-sm" data-testid="service-old-records">
    <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <div class="min-w-0 flex-[1_1_16rem]">
        <p class="font-medium text-foreground">{{ t(asks ? "fleet.services.signing.records.ask" : "fleet.services.signing.records.tell", { n: formatCount(count) }, count) }}</p>
        <p v-if="ready" class="text-xs text-muted-foreground [overflow-wrap:anywhere]">{{ ready }}</p>
        <p v-if="asks && more" class="text-xs text-muted-foreground" data-testid="service-old-records-limit">{{ t("fleet.services.signing.records.limit", { max: formatCount(MAX_SIGNED) }) }}</p>
      </div>
      <Button v-if="asks" size="sm" variant="outline" type="button" class="pointer-coarse:h-11" data-testid="service-old-records-sign" @click="emit('sign', records.ready.slice(0, MAX_SIGNED))">
        <PenLine aria-hidden="true" />
        {{ more ? t("fleet.services.signing.records.lookFirst", { max: formatCount(MAX_SIGNED) }) : t("fleet.services.signing.records.look", { n: formatCount(records.ready.length) }, records.ready.length) }}
      </Button>
    </div>
    <ul v-if="records.waiting.length" class="max-h-40 space-y-1 overflow-y-auto overscroll-contain rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring text-xs text-muted-foreground" tabindex="0" :aria-label="t('fleet.services.signing.records.waitingList')" data-testid="service-old-records-waiting">
      <li v-for="{ record, reason, removable } in records.waiting" :key="record.record_id" class="[overflow-wrap:anywhere]">
        <span class="text-foreground">{{ recordName(record) }}</span>{{ t("fleet.services.signing.colon") }}{{ words.recordReason(reason) }}
        <button
          v-if="maySign && removable"
          type="button"
          class="inline-flex min-h-6 items-center rounded-sm underline decoration-dotted underline-offset-2 outline-none hover:text-foreground hover:decoration-solid focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
          :aria-label="t('fleet.services.signing.records.removeOf', { name: recordName(record) })"
          data-testid="service-old-record-remove"
          @click="emit('dismiss', record, recordName(record))"
        >
          {{ t("fleet.services.signing.records.remove") }}
        </button>
      </li>
    </ul>
  </section>
</template>
