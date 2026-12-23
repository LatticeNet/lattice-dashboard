<script setup lang="ts">
/**
 * What a machine says about itself, beside its name: a quiet word for one that
 * reports less or takes no orders by choice, a warning for one whose orders
 * were stopped by hand on the machine. Nothing for an open machine. One root,
 * so a class from the page lands on it.
 */
import { computed } from "vue";
import { useI18n } from "vue-i18n";

import { levelMark, type LevelFields } from "@/lib/nodeLevel";
import { cn } from "@/lib/utils";

const props = defineProps<{ node: LevelFields }>();
const { t } = useI18n();

const marks = computed(() => {
  const out: { key: string; warn: boolean; text: string; title: string }[] = [];
  if (props.node.agent_frozen) out.push({ key: "frozen", warn: true, text: t("orders.level.frozen.label"), title: t("orders.level.frozen.sentence") });
  const mark = levelMark(props.node);
  if (mark) out.push({ key: mark, warn: false, text: t(`orders.level.${mark}.label`), title: t(`orders.level.${mark}.sentence`) });
  return out;
});
</script>

<template>
  <span v-if="marks.length" class="inline-flex shrink-0 flex-wrap items-center gap-1">
    <span
      v-for="mark in marks"
      :key="mark.key"
      :class="cn('inline-block whitespace-nowrap rounded-sm border px-1 text-xs font-normal leading-4', mark.warn ? 'border-warning/50 text-warning-text' : 'border-border text-muted-foreground')"
      :title="mark.title"
      :data-level="mark.key"
    >
      {{ mark.text }}
      <span class="sr-only">{{ mark.title }}</span>
    </span>
  </span>
</template>
