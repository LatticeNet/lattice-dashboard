<script setup lang="ts">
/**
 * The map's one panel: beside the right edge from 768 px, a bottom sheet on a
 * phone. It is not modal: the map stays live next to it, and the page tells
 * the map how much of it is covered.
 *
 * The sheet follows the finger on its header one to one, resists being pulled
 * past its open place, and closes by where the flick was going
 * (mapPanelModel.sheetCloses). It can be caught again while it settles.
 */
import { computed, onBeforeUnmount, ref } from "vue";
import { X } from "lucide-vue-next";

import { sheetCloses } from "@/views/fleet/mapPanelModel";
import { cn } from "@/lib/utils";

import { Button } from "@/components/ui/button";

const props = defineProps<{ wide: boolean; title: string }>();
const emit = defineEmits<{ close: [] }>();

const root = ref<HTMLElement | null>(null);
/** How far below its open place the sheet is, in px. */
const dragged = ref(0);
const dragging = ref(false);
let grab: { pointerId: number; y: number; from: number } | null = null;
let trail: { y: number; at: number }[] = [];
let closeTimer: ReturnType<typeof setTimeout> | undefined;
const SETTLE_MS = 260;

function onDown(event: PointerEvent): void {
  if (props.wide || (event.target as Element).closest("button")) return;
  clearTimeout(closeTimer);
  // Where it is on screen now, not where it was heading: a caught sheet does not jump.
  const now = root.value ? new DOMMatrixReadOnly(getComputedStyle(root.value).transform).m42 : 0;
  grab = { pointerId: event.pointerId, y: event.clientY, from: now };
  trail = [{ y: event.clientY, at: event.timeStamp }];
  dragged.value = now;
  dragging.value = true;
  (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
}

function onMove(event: PointerEvent): void {
  if (!grab || grab.pointerId !== event.pointerId) return;
  const to = grab.from + event.clientY - grab.y;
  // Above its open place there is nothing more of it, so it gives less and less.
  dragged.value = to >= 0 ? to : -(-to * 60 * 0.55) / (60 + 0.55 * -to);
  trail = [...trail.filter((point) => event.timeStamp - point.at < 100), { y: event.clientY, at: event.timeStamp }];
}

function onUp(event: PointerEvent): void {
  if (!grab || grab.pointerId !== event.pointerId) return;
  grab = null;
  dragging.value = false;
  const first = trail[0]!;
  const elapsed = event.timeStamp - first.at;
  const speed = elapsed > 0 ? ((event.clientY - first.y) / elapsed) * 1000 : 0;
  const height = root.value?.offsetHeight ?? 0;
  if (event.type === "pointercancel" || !sheetCloses(dragged.value, speed, height)) {
    dragged.value = 0;
    return;
  }
  dragged.value = height;
  closeTimer = setTimeout(() => emit("close"), SETTLE_MS);
}
onBeforeUnmount(() => clearTimeout(closeTimer));

const style = computed(() => (props.wide || (!dragging.value && dragged.value === 0) ? undefined : { transform: `translateY(${dragged.value}px)` }));
</script>

<template>
  <section
    ref="root"
    :class="
      cn(
        'absolute z-20 flex flex-col overflow-hidden border-border bg-popover text-popover-foreground shadow-lg',
        wide ? 'inset-y-3 right-3 w-80 rounded-lg border' : 'map-sheet inset-x-0 bottom-0 h-[52%] rounded-t-xl border-t',
        !wide && !dragging && 'map-sheet-settles',
      )
    "
    :style="style"
    aria-labelledby="map-panel-title"
    data-testid="map-panel"
    @keydown.esc.stop.prevent="emit('close')"
  >
    <header
      :class="cn('relative flex shrink-0 items-center gap-2 border-b border-border py-2 ps-4 pe-2', !wide && 'touch-none pt-4')"
      @pointerdown="onDown"
      @pointermove="onMove"
      @pointerup="onUp"
      @pointercancel="onUp"
    >
      <span v-if="!wide" class="absolute left-1/2 top-1.5 h-1 w-9 -translate-x-1/2 rounded-full bg-muted-foreground/40" aria-hidden="true" />
      <h2 id="map-panel-title" class="min-w-0 truncate text-sm font-medium">{{ title }}</h2>
      <Button variant="ghost" size="icon-sm" type="button" class="ms-auto shrink-0 pointer-coarse:size-11" :aria-label="$t('fleet.map.panel.close')" :title="$t('fleet.map.panel.close')" data-testid="map-panel-close" @click="emit('close')">
        <X class="size-4" aria-hidden="true" />
      </Button>
    </header>
    <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <slot />
    </div>
  </section>
</template>

<style scoped>
.map-sheet {
  animation: map-sheet-in 260ms cubic-bezier(0.2, 0.9, 0.3, 1);
}
.map-sheet-settles {
  transition: transform 260ms cubic-bezier(0.2, 0.9, 0.3, 1);
}
@keyframes map-sheet-in {
  from {
    transform: translateY(100%);
  }
}
@media (prefers-reduced-motion: reduce) {
  .map-sheet {
    animation: none;
  }
  .map-sheet-settles {
    transition: none;
  }
}
</style>
