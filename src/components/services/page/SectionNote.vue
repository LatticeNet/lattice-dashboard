<script setup lang="ts">
/**
 * What a section says when it has nothing to list: that there is none, that it
 * is not known and why, or that this account may not see it. One line, and
 * never one in the place of another.
 */
import { computed, toRef } from "vue";
import { useI18n } from "vue-i18n";

import type { SectionView } from "../servicePageModel";
import ServerCode from "./ServerCode.vue";
import { useServicePageWords } from "./useServicePageWords";

const props = defineProps<{
  view: SectionView;
  /** The sentence for a section that is known to be empty. */
  none: string;
  /** Whole sentences of this section for a reason, where "Not known: ..." would say too little. */
  sentences?: Readonly<Record<string, string>>;
  now: number;
}>();

const own = computed(() => ("reason" in props.view && props.view.reason ? props.sentences?.[props.view.reason] : undefined));

const { t } = useI18n();
const words = useServicePageWords(toRef(props, "now"));
</script>

<template>
  <p v-if="view.state !== 'ok'" class="text-sm text-muted-foreground [overflow-wrap:anywhere]" :data-state="view.state" data-testid="service-section-note">
    <template v-if="own">{{ own }}</template>
    <template v-else-if="view.state === 'none'">{{ none }}</template>
    <template v-else-if="view.state === 'refused'">
      <i18n-t v-if="view.scope" keypath="servicePage.section.refused" tag="span" scope="global">
        <template #scope><code class="font-mono text-xs text-foreground">{{ view.scope }}</code></template>
      </i18n-t>
      <template v-else>{{ t("servicePage.section.refusedBare") }}</template>
    </template>
    <template v-else-if="!view.reason">{{ t("servicePage.section.notKnownBare") }}</template>
    <template v-else-if="words.reason(view.reason)">{{ t("servicePage.section.notKnown", { reason: words.reason(view.reason) }) }}</template>
    <template v-else>{{ t("servicePage.reached.gap") }}. <ServerCode kind="reason" :code="view.reason" /></template>
  </p>
</template>
