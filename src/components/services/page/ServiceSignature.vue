<script setup lang="ts">
/** What was signed about the service and what differs from it. The decision itself is made in the dialog that every list opens. */
import { computed } from "vue";
import { useI18n } from "vue-i18n";

import type { FleetService } from "@/lib/api";

import { Button } from "@/components/ui/button";

import { signBlock, type LedgerAction } from "../serviceBalanceModel";
import ServiceDifferences from "../ServiceDifferences.vue";
import { useSigningWords } from "../useSigningWords";
import PageSection from "./PageSection.vue";
import { FOLD_BUTTON } from "./foldButton";

const props = defineProps<{
  service: FleetService;
  /** The decision to offer here. Left out when the page's own button for it is right above. */
  action?: LedgerAction;
}>();
const emit = defineEmits<{ review: [action: LedgerAction] }>();

const { t } = useI18n();
const words = useSigningWords();

const signed = computed(() => props.service.declaration);
const drift = computed(() => (props.service.balance === "drifted" ? (props.service.drift ?? []) : []));

const verdict = computed(() => {
  const { balance } = props.service;
  if (!balance) return t("servicePage.signed.noSignatures");
  if (balance === "undeclared" || !signed.value) return t("servicePage.signed.never");
  // The server compares nothing with a signature that was retired, so there is no "no difference" to tell.
  if (balance === "ok" && signed.value.state === "retired") return t("servicePage.signed.retired");
  if (balance === "unknown") return words.notKnown(props.service) ?? "";
  if (balance === "ok" || balance === "gone" || balance === "returned") return t(`servicePage.signed.${balance}`);
  return "";
});
/** Why it cannot be signed, when that was not said already. */
const block = computed(() => {
  const why = props.service.balance === "unknown" ? undefined : signBlock(props.service);
  return props.service.balance && why && why !== "signed" && why !== "gone" ? words.blocked(why) : "";
});
</script>

<template>
  <PageSection :title="t('servicePage.signed.title')" data-section="signed">
    <p v-if="verdict" class="[overflow-wrap:anywhere]" data-testid="service-signed-verdict">{{ verdict }}</p>
    <ServiceDifferences
      v-if="drift.length"
      class="max-w-3xl"
      :differences="drift"
      :title="t('servicePage.signed.difference')"
      :before-label="t('fleet.services.signing.dialog.signedColumn')"
      :now-label="t('fleet.services.signing.dialog.nowColumn')"
    />
    <p v-if="signed" class="text-muted-foreground">{{ words.signature(signed) }}</p>
    <p v-if="signed?.note" class="max-w-prose whitespace-pre-line text-muted-foreground [overflow-wrap:anywhere]">{{ t("fleet.services.signing.by.note", { note: signed.note }) }}</p>
    <p v-if="block" class="text-muted-foreground" data-testid="service-signed-block">{{ block }}</p>
    <div v-if="service.balance" class="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
      <Button v-if="action && action !== 'view'" variant="outline" size="sm" type="button" data-testid="service-signed-act" @click="emit('review', action)">{{ t(`fleet.services.signing.action.${action}`) }}</Button>
      <button type="button" :class="FOLD_BUTTON" data-testid="service-signed-values" @click="emit('review', 'view')">{{ t(signed ? "servicePage.signed.showValues" : "servicePage.signed.showNow") }}</button>
    </div>
  </PageSection>
</template>
