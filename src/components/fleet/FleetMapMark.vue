<script setup lang="ts">
/**
 * One mark on the flat map or the globe, drawn around 0,0 of the group it is
 * put in: a machine, or several with their count.
 *
 *   colour           the worst state among its machines
 *   red circle       how many are not reporting (top right)
 *   square badge     how many services they provide (top left); "2/31" on red
 *                    when 2 of the 31 failed
 *   coloured ring    the first group a member belongs to
 *   white ring       open, focused or under the pointer
 */
import { computed } from "vue";

import { clusterRadius, type ClusterTone } from "@/views/fleet/fleetMapModel";
import type { ServiceBadge } from "@/views/fleet/mapServicesModel";

const props = defineProps<{
  count: number;
  down: number;
  tone: ClusterTone;
  /** A member of a pile spread out: a fuller fill, so it reads as a machine and not a pile. */
  leg?: boolean;
  ring?: { cls: string; width: number };
  groupColor?: string;
  services?: ServiceBadge;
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
const badge = computed(() => {
  if (!props.services) return undefined;
  const { total, failed } = props.services;
  const text = failed > 0 ? `${failed}/${total}` : String(total);
  // A monospace digit is about 5 px wide at 8 px.
  return { text, failed: failed > 0, width: text.length * 5 + 6 };
});
</script>

<template>
  <circle v-if="groupColor" :r="radius + 5.5" fill="none" :stroke="groupColor" stroke-width="1.5" opacity="0.85" />
  <circle v-if="ring" :r="radius + 4.5" fill="none" :class="ring.cls" :stroke-width="ring.width" />
  <g class="fleet-map-body">
    <!-- Land and cables under a mark would show through its tint. -->
    <circle :r="radius" fill="oklch(0.18 0.025 265)" />
    <circle :r="radius" :class="leg ? LEG_TONE[tone] : TONE[tone]" stroke-width="1.5" />
    <text v-if="count > 1" text-anchor="middle" dominant-baseline="central" class="fill-white font-mono font-semibold" font-size="10">{{ count }}</text>
    <g v-if="down > 0 && count > 1" :transform="`translate(${radius * 0.8} ${-radius * 0.8})`">
      <circle r="6.5" class="fill-destructive" />
      <text text-anchor="middle" dominant-baseline="central" class="fill-white font-mono font-semibold" font-size="8.5">{{ down }}</text>
    </g>
    <g v-if="badge" :transform="`translate(${-radius * 0.75 - badge.width / 2 + 4} ${-radius * 0.95})`" data-testid="map-service-badge">
      <rect
        :x="-badge.width / 2"
        y="-6"
        :width="badge.width"
        height="12"
        rx="3"
        :class="badge.failed ? 'fill-destructive' : undefined"
        :fill="badge.failed ? undefined : 'oklch(0.36 0.03 250)'"
        stroke="oklch(0.18 0.025 265)"
        stroke-width="1"
      />
      <text text-anchor="middle" dominant-baseline="central" class="fill-white font-mono font-semibold" font-size="8">{{ badge.text }}</text>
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
