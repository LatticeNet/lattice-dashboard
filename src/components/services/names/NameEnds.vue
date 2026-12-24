<script setup lang="ts">
/**
 * Where a name ends, in a cell: each place once, two of them and a count. Every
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
import { destinations, type Cause, type NameEntry } from "./namesModel";
import { endText } from "./namesWords";

const props = defineProps<{ entry: NameEntry; now: number }>();

const { t } = useI18n();
const words = useServicePageWords(toRef(props, "now"));

const SHOWN = 2;
const all = computed(() => destinations(props.entry));
const shown = computed(() => (all.value.length > SHOWN + 1 ? all.value.slice(0, SHOWN) : all.value));
const more = computed(() => all.value.length - shown.value.length);

const reasonOf = (cause: Cause): string | undefined => words.reason(cause.reason, cause.ofRecord);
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
      <span v-else-if="place.end === 'nowhere' || place.end === 'not_known'" :class="place.end === 'nowhere' ? 'font-medium text-warning-text' : 'font-medium'" data-testid="name-end">{{ endText(t, place) }}</span>
      <span v-else-if="isKnown(PATH_ENDS, place.end)" class="font-medium">{{ t(`names.end.${place.end}`) }}</span>
      <ServerCode v-else kind="end" :code="place.end" />
      <p v-for="cause in place.causes" :key="cause.key" class="text-xs leading-5 text-muted-foreground" data-testid="name-reason">
        <span v-if="reasonOf(cause)" class="inline-block first-letter:uppercase">{{ reasonOf(cause) }}</span>
        <ServerCode v-else-if="cause.reason" kind="reason" :code="cause.reason" />
        <template v-else>{{ t("servicePage.section.noReason") }}</template>
        <span v-if="cause.was" class="block" data-testid="name-was">{{ words.was(cause.was, place.end) }}</span>
      </p>
      <p v-for="doubt in place.doubts" :key="doubt" class="text-xs leading-5 text-muted-foreground" data-testid="name-doubt">
        <template v-if="isKnown(DOUBTS, doubt)">{{ t(`servicePage.doubt.${doubt}`) }}</template>
        <ServerCode v-else kind="doubt" :code="doubt" />
      </p>
    </li>
    <li v-if="more" class="text-xs text-muted-foreground">{{ t("names.morePlaces", { n: formatCount(more) }, more) }}</li>
  </ul>
</template>
