<script setup lang="ts">
/** A code the console has no sentence for: as the server sent it, after a plain sentence that says so. */
import { useI18n } from "vue-i18n";

import { gapAfter } from "@/lib/textGap";

defineProps<{
  kind: "reason" | "state" | "source" | "kind" | "rest" | "notVisible" | "end" | "doubt" | "access";
  code: string;
}>();

const { t } = useI18n();
</script>

<template>
  <span>{{ t(`servicePage.given.${kind}`) }}{{ gapAfter(t(`servicePage.given.${kind}`)) }}<code class="font-mono text-xs text-foreground [overflow-wrap:anywhere]">{{ code }}</code></span>
</template>
