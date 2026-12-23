<script setup lang="ts">
/**
 * How much of what runs is signed, and the one step that fits: sign a whole
 * machine while nothing is signed, look at the rest after that. On a node's
 * page it also says whether the machine has a baseline.
 */
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { ListChecks } from "lucide-vue-next";

import type { ServiceBaseline, ServiceTotals } from "@/lib/api";
import { formatCount } from "@/lib/format";

import { Button } from "@/components/ui/button";

import { signedShare } from "./serviceBalanceModel";
import { useSigningWords } from "./useSigningWords";

const props = defineProps<{
  totals: ServiceTotals;
  /** The node's own baseline; left out in the fleet's list. */
  baseline?: ServiceBaseline;
  fleet: boolean;
  maySign: boolean;
  selecting: boolean;
  /** The list shows only what is not signed. */
  showsUnsigned: boolean;
}>();
const emit = defineEmits<{ baseline: []; unsigned: []; select: [] }>();

const { t } = useI18n();
const words = useSigningWords();

const share = computed(() => signedShare(props.totals));
const none = computed(() => share.value.signed === 0);
const baselineLine = computed(() => {
  const { signed_by: who, signed_at: at } = props.baseline ?? {};
  if (!at) return "";
  return words.isMe(who) ? t("fleet.services.signing.baseline.isYou", { date: words.day(at) }) : t("fleet.services.signing.baseline.is", { who: who ?? "", date: words.day(at) });
});
const LINK =
  "inline-flex min-h-6 items-center rounded-sm text-foreground underline decoration-dotted underline-offset-2 outline-none hover:decoration-solid focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11";
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground" data-testid="service-signed">
    <p v-if="none">{{ t(maySign ? "fleet.services.signing.summary.none" : "fleet.services.signing.summary.noneReader") }}</p>
    <p v-else class="tabular" data-testid="service-signed-share">{{ t("fleet.services.signing.summary.share", { signed: formatCount(share.signed), of: formatCount(share.of) }) }}</p>
    <button v-if="!none && totals.undeclared && !showsUnsigned" type="button" :class="LINK" @click="emit('unsigned')">{{ t("fleet.services.signing.summary.showUnsigned") }}</button>
    <p v-if="baselineLine" data-testid="service-baseline-line">{{ baselineLine }}</p>
    <div v-if="maySign" class="flex flex-wrap items-center gap-2">
      <Button v-if="none" size="sm" type="button" class="pointer-coarse:h-11" data-testid="service-start" @click="emit('baseline')">
        {{ t(fleet ? "fleet.services.signing.summary.startFleet" : "fleet.services.signing.summary.startNode") }}
      </Button>
      <Button v-else-if="!fleet" variant="outline" size="sm" type="button" class="pointer-coarse:h-11" data-testid="service-baseline-button" @click="emit('baseline')">
        {{ t(baselineLine ? "fleet.services.signing.baseline.change" : "fleet.services.signing.baseline.set") }}
      </Button>
      <Button variant="outline" size="sm" type="button" class="pointer-coarse:h-11" :aria-pressed="selecting" data-testid="service-select" @click="emit('select')">
        <ListChecks aria-hidden="true" />
        {{ t(selecting ? "fleet.services.signing.summary.selectDone" : "fleet.services.signing.summary.select") }}
      </Button>
    </div>
  </div>
</template>
