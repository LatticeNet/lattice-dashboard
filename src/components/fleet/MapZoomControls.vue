<script setup lang="ts">
/** The buttons at the map's corner, the same on the flat map and the globe: zoom in, zoom out, fit, and what the page adds (full screen), which takes the same class through the slot. */
import { Minus, Plus, Scan } from "lucide-vue-next";

defineProps<{ canZoomIn: boolean; canZoomOut: boolean; canFit: boolean }>();
const emit = defineEmits<{ zoomIn: []; zoomOut: []; fit: [] }>();

const BUTTON =
  "grid size-9 place-items-center border-b border-border outline-none transition-colors last:border-b-0 hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-accent/80 disabled:pointer-events-none disabled:opacity-40 pointer-coarse:size-11";
</script>

<template>
  <div class="flex flex-col overflow-hidden rounded-md border border-border bg-card text-foreground shadow-sm">
    <button type="button" :class="BUTTON" :aria-label="$t('fleet.map.zoomIn')" :title="$t('fleet.map.zoomIn')" :disabled="!canZoomIn" data-testid="map-zoom-in" @click="emit('zoomIn')">
      <Plus class="size-4" aria-hidden="true" />
    </button>
    <button type="button" :class="BUTTON" :aria-label="$t('fleet.map.zoomOut')" :title="$t('fleet.map.zoomOut')" :disabled="!canZoomOut" data-testid="map-zoom-out" @click="emit('zoomOut')">
      <Minus class="size-4" aria-hidden="true" />
    </button>
    <button type="button" :class="BUTTON" :aria-label="$t('fleet.map.fitFleet')" :title="$t('fleet.map.fitFleet')" :disabled="!canFit" data-testid="map-fit" @click="emit('fit')">
      <Scan class="size-4" aria-hidden="true" />
    </button>
    <slot :button-class="BUTTON" />
  </div>
</template>
