<script setup lang="ts">
/**
 * One service among several that get signed. The line has every value except
 * ports beyond the first few, and says how many it leaves out; the button shows
 * the whole of it, so nothing is signed that could not be read here.
 */
import { computed, ref, useId } from "vue";
import { useI18n } from "vue-i18n";
import { ChevronDown } from "lucide-vue-next";

import type { FleetService, ServiceProposal } from "@/lib/api";
import { cn } from "@/lib/utils";

import { differencesOf, signatureChanges, signatureMoved } from "./serviceBalanceModel";
import ServiceDifferences from "./ServiceDifferences.vue";
import ServiceSnapshotList from "./ServiceSnapshotList.vue";
import { useSigningWords } from "./useSigningWords";

const props = defineProps<{
  row: FleetService;
  /** What a signature would store by now, when that is not what the row says any more. */
  newer?: ServiceProposal;
  /** Why it was not signed. */
  refusal?: string;
  /** It was refused and cannot be signed from here, so there are no values to read. */
  bare?: boolean;
  withoutMachine?: boolean;
}>();

const { t } = useI18n();
const words = useSigningWords();
const open = ref(false);
const detailId = useId();

const name = computed(() => words.serviceName(props.row));
const now = computed(() => props.newer ?? props.row.proposed);
const signed = computed(() => (now.value ? signatureChanges(props.row, now.value) : []));
const since = computed(() => (props.newer && props.row.proposed ? differencesOf(props.row.proposed, props.newer) : []));
const moved = computed(() => !!props.newer && signatureMoved(props.row, props.newer));
const seenOnce = computed(() => (now.value ? words.seenOnce(now.value) : ""));
const carried = computed(() => (now.value ? words.carried(now.value) : ""));
const changes = computed(() => words.differences(props.newer ? since.value : signed.value));
</script>

<template>
  <li class="space-y-0.5 px-3 py-2" data-testid="service-sign-entry">
    <p class="[overflow-wrap:anywhere]">
      <span class="font-medium">{{ name }}</span>
      {{ " " }}<span v-if="!withoutMachine" class="text-muted-foreground">{{ row.node_name || row.node_id }}</span>
    </p>
    <p v-if="refusal">{{ refusal }}</p>
    <template v-if="!bare && now">
      <p v-if="moved" class="text-xs text-warning-text">{{ t("fleet.services.signing.dialog.signatureMoved") }}</p>
      <p v-if="now.replaces?.state === 'retired'" class="text-xs text-warning-text">{{ t("fleet.services.signing.dialog.takesBack") }}</p>
      <p v-if="changes" class="text-xs text-warning-text [overflow-wrap:anywhere]">{{ t("fleet.services.signing.line.drifted", { change: changes }) }}</p>
      <p class="text-xs text-muted-foreground [overflow-wrap:anywhere]">{{ newer ? t("fleet.services.signing.bulk.newValues", { values: words.values(now) }) : words.values(now) }}</p>
      <p v-if="carried" class="text-xs text-muted-foreground [overflow-wrap:anywhere]" data-testid="service-sign-carried">{{ carried }}</p>
      <p v-if="seenOnce" class="text-xs text-muted-foreground [overflow-wrap:anywhere]" data-testid="service-sign-seen-once">{{ seenOnce }}</p>
      <button
        type="button"
        class="inline-flex min-h-6 items-center gap-1 rounded-sm text-xs text-foreground underline decoration-dotted underline-offset-2 outline-none hover:decoration-solid focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
        :aria-expanded="open"
        :aria-controls="detailId"
        :aria-label="t(open ? 'fleet.services.signing.values.hideOf' : 'fleet.services.signing.values.showOf', { name })"
        @click="open = !open"
      >
        {{ t(open ? "fleet.services.signing.values.hide" : "fleet.services.signing.values.show") }}
        <ChevronDown :class="cn('size-3.5 transition-transform', open && 'rotate-180')" aria-hidden="true" />
      </button>
      <div v-if="open" :id="detailId" class="space-y-3 pb-1 pt-1.5">
        <ServiceDifferences
          v-if="signed.length"
          :differences="signed"
          :title="t('fleet.services.signing.dialog.difference')"
          :before-label="t('fleet.services.signing.dialog.signedColumn')"
          :now-label="t('fleet.services.signing.dialog.nowColumn')"
        />
        <ServiceDifferences
          v-if="since.length"
          :differences="since"
          :title="t('fleet.services.signing.dialog.sinceShown')"
          :before-label="t('fleet.services.signing.dialog.shownColumn')"
          :now-label="t('fleet.services.signing.dialog.nowColumn')"
        />
        <ServiceSnapshotList :snapshot="now" :title="t('fleet.services.signing.dialog.valuesSigning')" />
      </div>
    </template>
  </li>
</template>
