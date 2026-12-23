<script setup lang="ts">
/**
 * One mark on the flat map or the globe, drawn around 0,0 of the group it is
 * put in: a machine, or several with their count.
 *
 *   colour           the worst state among its machines
 *   red circle       how many need a hand: not reporting, or with a failed
 *                    service (top right, fleetMapModel.redNumber)
 *   coloured ring    the first group a member belongs to
 *   white ring       open, focused or under the pointer
 */
import { computed } from "vue";

import { RED_OFFSET, RED_RADIUS_PX, clusterRadius, type ClusterTone } from "@/views/fleet/fleetMapModel";

const props = defineProps<{
  count: number;
  /** The red number; 0 draws none. */
  trouble: number;
  tone: ClusterTone;
  /** A member of a pile spread out: a fuller fill, so it reads as a machine and not a pile. */
  leg?: boolean;
  ring?: { cls: string; width: number };
  groupColor?: string;
}>();

const TONE: Record<ClusterTone, string> = {
  success: "fill-success/30 stroke-success",
  warning: "fill-warning/30 stroke-warning",
  destructive: "fill-destructive/35 stroke-destructive",
  muted: "fill-muted-foreground/25 stroke-muted-foreground",
};
const LEG_TONE: Record<ClusterTone, string> = {
  success: "fill-success/70 stroke-success",
  warning: "fill-warning/70 stroke-warning",
  destructive: "fill-destructive/70 stroke-destructive",
  muted: "fill-muted-foreground/50 stroke-muted-foreground",
};

const radius = computed(() => clusterRadius(props.count));
</script>

<template>
  <circle v-if="groupColor" :r="radius + 5.5" fill="none" :stroke="groupColor" stroke-width="1.5" opacity="0.85" />
  <circle v-if="ring" :r="radius + 4.5" fill="none" :class="ring.cls" :stroke-width="ring.width" />
  <g class="fleet-map-body">
    <!-- Land and cables under a mark would show through its tint. -->
    <circle :r="radius" fill="oklch(0.18 0.025 265)" />
    <circle :r="radius" :class="leg ? LEG_TONE[tone] : TONE[tone]" stroke-width="1.5" />
    <text v-if="count > 1" text-anchor="middle" dominant-baseline="central" class="fill-white font-mono font-semibold" font-size="10">{{ count }}</text>
    <g v-if="trouble > 0" data-testid="map-mark-trouble" :transform="`translate(${radius * RED_OFFSET} ${-radius * RED_OFFSET})`">
      <circle :r="RED_RADIUS_PX" class="fill-destructive" />
      <text text-anchor="middle" dominant-baseline="central" class="fill-white font-mono font-semibold" font-size="8.5">{{ trouble }}</text>
    </g>
  </g>
</template>

<style scoped>
.fleet-map-body {
  transform-origin: 0 0;
  transition: transform 120ms ease-out;
}
/* The group the mark is put in says whether it is under the pointer. */
[data-hot] > .fleet-map-body {
  transform: scale(1.18);
}
@media (prefers-reduced-motion: reduce) {
  .fleet-map-body {
    transition: none;
  }
}
</style>
