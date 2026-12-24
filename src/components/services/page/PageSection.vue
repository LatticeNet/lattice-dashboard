<script setup lang="ts">
/** A section below the path: its name in a column of its own while there is room, so every section starts on one line. */
import { useId } from "vue";

defineProps<{ title: string }>();
const headingId = useId();
</script>

<template>
  <section
    :aria-labelledby="headingId"
    class="grid gap-x-8 gap-y-2 border-t border-border pt-4 @4xl/service-page:grid-cols-[11rem_minmax(0,1fr)]"
    data-place
  >
    <h2 :id="headingId" class="text-sm font-semibold text-foreground">{{ title }}</h2>
    <div class="min-w-0 space-y-2 text-sm">
      <slot />
    </div>
  </section>
</template>
