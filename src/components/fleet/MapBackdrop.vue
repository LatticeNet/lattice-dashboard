<script setup lang="ts">
/**
 * The canvas under the marks: land, borders and submarine cables, for the
 * flat map (`view`) or the globe (`globe`). It takes no pointer and says
 * nothing to a screen reader; the map over it does both.
 *
 * It paints in the same turn as the change that asked for it (flush: post),
 * so the land never trails the marks by a frame during a drag or a glide.
 * The finer coastline is loaded the first time the zoom can show it; until it
 * is there, and when it cannot be read, the coarse one stays.
 */
import { shallowRef, useTemplateRef, watch } from "vue";
import { useDevicePixelRatio } from "@vueuse/core";

import { loadFineCoastline } from "@/lib/map/loadMapData";
import { paintFlat, paintGlobe } from "@/lib/map/drawMap";
import { coarseCoastline, type CableLayer, type Coastline } from "@/lib/map/mapData";
import { WORLD_RINGS } from "@/lib/map/worldGeo";
import { FINE_PX_PER_DEGREE, pxPerDegree, type Frame, type Viewport } from "@/views/fleet/fleetMapModel";
import type { Turn } from "@/views/fleet/globeModel";

const props = defineProps<{
  frame: Frame;
  view?: Viewport;
  globe?: { turn: Turn; radius: number; centre: { x: number; y: number } };
  cables?: CableLayer | null;
  /** Indexes of the cables drawn lit. */
  lit: ReadonlySet<number>;
}>();

const canvas = useTemplateRef<HTMLCanvasElement>("canvas");
const { pixelRatio } = useDevicePixelRatio();
const coarse = coarseCoastline(WORLD_RINGS);
const fine = shallowRef<Coastline>();

function wantsFine(): boolean {
  const perDegree = props.view ? pxPerDegree(props.view.scale) : props.globe ? (props.globe.radius * Math.PI) / 180 : 0;
  return perDegree >= FINE_PX_PER_DEGREE;
}

watch(
  wantsFine,
  (wanted) => {
    if (!wanted || fine.value) return;
    // A failed read leaves the coarse coastline; the next zoom past the limit asks again.
    loadFineCoastline().then((coast) => (fine.value = coast), () => undefined);
  },
  { immediate: true },
);

watch(
  [canvas, pixelRatio, fine, () => props.frame, () => props.view, () => props.globe, () => props.cables, () => props.lit],
  () => {
    if (!canvas.value || !(props.frame.width > 0) || !(props.frame.height > 0)) return;
    const coast = (wantsFine() && fine.value) || coarse;
    const cables = props.cables ? { layer: props.cables, lit: props.lit } : undefined;
    if (props.view) paintFlat(canvas.value, props.view, props.frame, pixelRatio.value, coast, cables);
    else if (props.globe) paintGlobe(canvas.value, props.globe.turn, props.globe.radius, props.globe.centre, props.frame, pixelRatio.value, coast, cables);
  },
  { flush: "post", immediate: true },
);
</script>

<template>
  <canvas ref="canvas" class="pointer-events-none absolute inset-0 size-full" aria-hidden="true" data-testid="map-backdrop" />
</template>
