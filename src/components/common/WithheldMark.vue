<script setup lang="ts">
/**
 * In place of a reading the machine does not send by its own setting. Neutral
 * on purpose: not a fault, not an all-clear, not "unknown".
 */
</script>

<template>
  <span class="text-muted-foreground" :title="$t('orders.withheld.hint')" data-withheld>{{ $t("orders.withheld.word") }}</span>
</template>
