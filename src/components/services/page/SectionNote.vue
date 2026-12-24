<script setup lang="ts">
/**
 * What a section says when it has nothing to list: that there is none, that it
 * is not known and why, or that this account may not see it. One line, and
 * never one in the place of another.
 */
import { computed, toRef } from "vue";
import { useI18n } from "vue-i18n";

import { gapAfter } from "@/lib/textGap";

import type { SectionView } from "../servicePageModel";
import ServerCode from "./ServerCode.vue";
import { useServicePageWords } from "./useServicePageWords";

const props = defineProps<{
  view: SectionView;
  /** The sentence for a section that is known to be empty. */
  none: string;
  /** Whole sentences of this section for a reason, where "Not known: ..." would say too little. */
  sentences?: Readonly<Record<string, string>>;
  /** Said before the note, where it stands inside a section and is about a part of it. */
  lead?: string;
  now: number;
}>();

const reason = computed(() => ("reason" in props.view ? props.view.reason : undefined));
const code = computed(() => ("code" in props.view ? props.view.code : undefined));
const own = computed(() => (reason.value ? props.sentences?.[reason.value] : undefined));

const { t } = useI18n();
const words = useServicePageWords(toRef(props, "now"));
</script>

<template>
  <p v-if="view.state !== 'ok'" class="text-sm text-muted-foreground [overflow-wrap:anywhere]" :data-state="view.state" data-testid="service-section-note">
    <template v-if="lead">{{ lead }}{{ gapAfter(lead) }}</template>
    <template v-if="own">{{ own }}</template>
    <!-- No sentence says why there is none, so a reason for it is one the console does not know. -->
    <template v-else-if="view.state === 'none'">{{ none }}<template v-if="reason">{{ gapAfter(none) }}<ServerCode kind="reason" :code="reason" /></template></template>
    <template v-else-if="view.state === 'refused'">
      <i18n-t v-if="view.scope" keypath="servicePage.section.refused" tag="span" scope="global">
        <template #scope><code class="font-mono text-xs text-foreground">{{ view.scope }}</code></template>
      </i18n-t>
      <template v-else>{{ t("servicePage.section.refusedBare") }}</template>
    </template>
    <template v-else-if="words.reason(reason)">{{ t("servicePage.section.notKnown", { reason: words.reason(reason) }) }}</template>
    <template v-else-if="reason">{{ t("servicePage.reached.gap") }}{{ t("servicePage.stop") }}{{ gapAfter(t("servicePage.stop")) }}<ServerCode kind="reason" :code="reason" /></template>
    <template v-else-if="code">{{ t("servicePage.reached.gap") }}{{ t("servicePage.stop") }}</template>
    <template v-else>{{ t("servicePage.section.notKnownBare") }}</template>
    <template v-if="code">{{ reason && !words.reason(reason) ? " " : gapAfter(t("servicePage.stop")) }}<ServerCode kind="state" :code="code" /></template>
  </p>
</template>
