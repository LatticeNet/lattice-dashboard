<script setup lang="ts">
/** What Lattice cannot see here. Always printed: a list without it reads as all there is. */
import { computed } from "vue";
import { useI18n } from "vue-i18n";

import { NOT_VISIBLE, isKnown } from "../servicePageModel";
import ServerCode from "./ServerCode.vue";

const props = defineProps<{ codes: readonly string[] }>();

const { t } = useI18n();
const known = computed(() => props.codes.filter((code) => isKnown(NOT_VISIBLE, code)).map((code) => t(`servicePage.notVisible.${code}`)));
const others = computed(() => props.codes.filter((code) => !isKnown(NOT_VISIBLE, code)));
</script>

<template>
  <p class="text-xs leading-5 text-muted-foreground" data-testid="service-not-visible">
    <template v-if="known.length">{{ t("servicePage.notVisible.label", { list: known.join(t("servicePage.notVisible.join")) }) }}</template>
    <template v-for="code in others" :key="code">{{ " " }}<ServerCode kind="notVisible" :code="code" /></template>
  </p>
</template>
