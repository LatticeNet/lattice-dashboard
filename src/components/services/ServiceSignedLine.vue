<script setup lang="ts">
/**
 * How much of what runs is signed, and the one step that fits: sign a whole
 * machine while nothing is signed, look at the rest after that. On a node's
 * page it also says whether the machine has a baseline, which stays in reach
 * when the machine is silent or runs nothing.
 */
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { ListChecks } from "lucide-vue-next";

import type { ServiceBaseline, SigningTotals } from "@/lib/api";
import { formatCount } from "@/lib/format";

import { Button } from "@/components/ui/button";

import { useSigningWords } from "./useSigningWords";

const props = defineProps<{
  totals: SigningTotals;
  /** How many services the page counts, the missing ones among them (listedCount). */
  listed: number;
  /** False for a machine that shows no list: only its baseline is left to speak of, and to remove. */
  hasList: boolean;
  /** The node's own baseline; left out in the fleet's list. */
  baseline?: ServiceBaseline;
  fleet: boolean;
  maySign: boolean;
  /** The machine withholds its services, so it cannot get a baseline, and it has none to remove. */
  noBaseline: boolean;
  selecting: boolean;
  /** The list shows only what is not signed. */
  showsUnsigned: boolean;
}>();
const emit = defineEmits<{ baseline: []; unsigned: []; select: [] }>();

const { t } = useI18n();
const words = useSigningWords();

const none = computed(() => props.totals.declared === 0);
const share = computed(() => {
  const counts = { signed: formatCount(props.totals.declared), of: formatCount(props.listed), gone: formatCount(props.totals.gone) };
  return props.totals.gone ? t("fleet.services.signing.summary.shareMissing", counts, props.totals.gone) : t("fleet.services.signing.summary.share", counts);
});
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
    <template v-if="hasList">
      <p v-if="none">{{ t(maySign ? "fleet.services.signing.summary.none" : "fleet.services.signing.summary.noneReader") }}</p>
      <p v-else class="tabular" data-testid="service-signed-share">{{ share }}</p>
      <button v-if="!none && totals.undeclared && !showsUnsigned" type="button" :class="LINK" @click="emit('unsigned')">{{ t("fleet.services.signing.summary.showUnsigned") }}</button>
    </template>
    <p v-if="baselineLine" data-testid="service-baseline-line">{{ baselineLine }}</p>
    <div v-if="maySign" class="flex flex-wrap items-center gap-2">
      <Button v-if="hasList && none && !baselineLine" size="sm" type="button" class="pointer-coarse:h-11" data-testid="service-start" @click="emit('baseline')">
        {{ t(fleet ? "fleet.services.signing.summary.startFleet" : "fleet.services.signing.summary.startNode") }}
      </Button>
      <Button v-else-if="!fleet && !noBaseline" variant="outline" size="sm" type="button" class="pointer-coarse:h-11" data-testid="service-baseline-button" @click="emit('baseline')">
        {{ t(baselineLine ? "fleet.services.signing.baseline.change" : "fleet.services.signing.baseline.set") }}
      </Button>
      <Button v-if="hasList" variant="outline" size="sm" type="button" class="pointer-coarse:h-11" :aria-pressed="selecting" data-testid="service-select" @click="emit('select')">
        <ListChecks aria-hidden="true" />
        {{ t(selecting ? "fleet.services.signing.summary.selectDone" : "fleet.services.signing.summary.select") }}
      </Button>
    </div>
  </div>
</template>
