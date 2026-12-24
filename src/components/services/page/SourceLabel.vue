<script setup lang="ts">
/**
 * Where a relation was learned from. Its age is said when it is old, and always
 * while the label has the focus or was pressed. A relation that is only known
 * to be from the hours before a report says those hours and never an exact age:
 * "in the last 6h", or "in the 6h before a report from 7h ago" once that is old.
 */
import { computed, ref, toRef } from "vue";
import { useI18n } from "vue-i18n";

import { formatAge } from "@/lib/format";

import { isOld, type Source } from "../servicePageModel";
import ServerCode from "./ServerCode.vue";
import { useServicePageWords } from "./useServicePageWords";

const props = defineProps<{ source: Source; now: number }>();

const { t, locale } = useI18n();
const words = useServicePageWords(toRef(props, "now"));

const pressed = ref(false);
const focused = ref(false);
const word = computed(() => words.sourceWord(props.source));
const age = computed(() => words.age(props.source.at));
const old = computed(() => isOld(props.source, props.now));
const within = computed(() => {
  if (!props.source.within_s || !age.value) return "";
  const span = { source: word.value, within: formatAge(props.source.within_s * 1000, locale.value) };
  return old.value ? t("servicePage.source.withinOld", { ...span, age: age.value }) : t("servicePage.source.within", span);
});
const aged = computed(() => t("servicePage.source.aged", { source: word.value, age: age.value }));
</script>

<template>
  <span v-if="!word" class="text-xs text-muted-foreground"><ServerCode kind="source" :code="source.how" /></span>
  <span v-else-if="within" class="text-xs leading-5 text-muted-foreground" data-testid="service-source">{{ within }}</span>
  <span v-else-if="!age" class="text-xs leading-5 text-muted-foreground" data-testid="service-source">{{ word }}</span>
  <button
    v-else
    type="button"
    class="inline-flex min-h-6 items-center rounded-sm text-left text-xs text-muted-foreground underline decoration-border decoration-dotted underline-offset-4 outline-none hover:text-foreground focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
    :aria-label="t('servicePage.source.when', { source: aged })"
    :data-old="old || undefined"
    data-testid="service-source"
    @focus="focused = true"
    @blur="focused = false"
    @click="pressed = !pressed"
  >{{ old || pressed || focused ? aged : word }}</button>
</template>
