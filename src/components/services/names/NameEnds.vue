<script setup lang="ts">
/**
 * Where a name ends, in a cell: each place once, two of them and a count. The
 * reason stands under every end that is not a service, so "nowhere" and "not
 * known" are never said alone, and so does what makes an end less sure.
 */
import { computed, toRef } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink } from "vue-router";

import { formatCount } from "@/lib/format";
import { cn } from "@/lib/utils";

import { TEXT_LINK } from "../page/foldButton";
import ServerCode from "../page/ServerCode.vue";
import { useServicePageWords } from "../page/useServicePageWords";
import { DOUBTS, PATH_ENDS, isKnown } from "../servicePageModel";
import { destinations, type Destination, type NameEntry } from "./namesModel";

const props = defineProps<{ entry: NameEntry; now: number }>();

const { t } = useI18n();
const words = useServicePageWords(toRef(props, "now"));

const SHOWN = 2;
const all = computed(() => destinations(props.entry));
const shown = computed(() => (all.value.length > SHOWN + 1 ? all.value.slice(0, SHOWN) : all.value));
const more = computed(() => all.value.length - shown.value.length);

const reasonOf = (place: Destination): string | undefined => words.reason(place.reason, place.ofRecord);
function wasOf(place: Destination): string {
  if (!place.was) return "";
  const date = words.day(place.was.until);
  return date ? t("servicePage.reached.was", { machine: place.was.label, date }) : t("servicePage.reached.wasBare", { machine: place.was.label });
}
</script>

<template>
  <ul class="space-y-1.5" data-testid="name-ends">
    <li v-for="place in shown" :key="place.key" class="min-w-0 [overflow-wrap:anywhere]" :data-end="place.class">
      <template v-if="place.end === 'service' && place.service">
        <RouterLink :to="words.serviceTarget(place.service.id)" :class="cn(TEXT_LINK, 'font-medium')">{{ place.service.label }}</RouterLink>
        <span v-if="place.machine" class="text-muted-foreground">{{ " " }}{{ t("names.onMachine", { machine: place.machine.label }) }}</span>
      </template>
      <RouterLink v-else-if="place.end === 'machine' && place.machine" :to="words.machineTarget(place.machine.id)" :class="cn(TEXT_LINK, 'font-medium')">{{ place.machine.label }}</RouterLink>
      <span v-else-if="place.end === 'outside' && place.outside" class="font-mono text-xs">{{ place.outside }}</span>
      <span v-else-if="isKnown(PATH_ENDS, place.end)" :class="place.end === 'nowhere' ? 'font-medium text-warning-text' : 'font-medium'">{{ t(`names.end.${place.end}`) }}</span>
      <ServerCode v-else kind="end" :code="place.end" />
      <p v-if="place.end !== 'service'" class="text-xs leading-5 text-muted-foreground" data-testid="name-reason">
        <span v-if="reasonOf(place)" class="inline-block first-letter:uppercase">{{ reasonOf(place) }}</span>
        <ServerCode v-else-if="place.reason" kind="reason" :code="place.reason" />
        <template v-else>{{ t("servicePage.section.noReason") }}</template>
        <span v-if="wasOf(place)" class="block">{{ wasOf(place) }}</span>
      </p>
      <p v-for="doubt in place.doubts" :key="doubt" class="text-xs leading-5 text-muted-foreground" data-testid="name-doubt">
        <template v-if="isKnown(DOUBTS, doubt)">{{ t(`servicePage.doubt.${doubt}`) }}</template>
        <ServerCode v-else kind="doubt" :code="doubt" />
      </p>
    </li>
    <li v-if="more" class="text-xs text-muted-foreground">{{ t("names.morePlaces", { n: formatCount(more) }, more) }}</li>
  </ul>
</template>
