<script setup lang="ts">
/**
 * What the map says about the submarine cable or the landing point under the
 * pointer: its name, how much of it the source holds, and that the console
 * does not know who uses it. Where only the landing places are known, it says
 * that before anything else can be read into the dashed line.
 */
import { computed } from "vue";
import { useI18n } from "vue-i18n";

import { formatCount } from "@/lib/format";
import type { CableHit, CableLayer } from "@/lib/map/mapData";

const props = defineProps<{ layer: CableLayer; hit: CableHit }>();
const { t } = useI18n();

const SHOWN = 6;

const cable = computed(() => (props.hit.kind === "cable" ? props.layer.cables[props.hit.index] : undefined));
const landing = computed(() => {
  if (props.hit.kind !== "landing") return undefined;
  const cables = (props.layer.landings[props.hit.index]?.cables ?? []).map((index) => props.layer.cables[index]!);
  const names = cables.map((entry) => entry.name).filter((name): name is string => !!name);
  return { place: props.layer.landings[props.hit.index]?.name, landedOnly: cables.length > 0 && cables.every((entry) => entry.landed), names: names.slice(0, SHOWN), more: Math.max(0, names.length - SHOWN), unnamed: cables.length - names.length };
});
/** The sites the entry was read from, without the pages. */
const readAt = computed(() => [...new Set((cable.value?.landed?.sources ?? []).map((url) => new URL(url).hostname.replace(/^www\./, "")))].join(", "));
</script>

<template>
  <div class="pointer-events-none w-64 rounded-md border border-border bg-popover text-xs text-popover-foreground shadow-lg" data-testid="map-cable-card">
    <div class="px-3 py-2">
      <template v-if="cable">
        <p class="text-[13px] font-medium break-words">{{ cable.name ?? t('fleet.map.cables.unnamed') }}</p>
        <template v-if="cable.landed">
          <p class="mt-0.5 text-muted-foreground">{{ t(`fleet.map.cables.since.${cable.landed.yearMeans}`, { year: cable.landed.year }) }}</p>
          <p class="mt-1.5">{{ t('fleet.map.cables.landingsOnly') }}</p>
          <p class="mt-1.5 text-muted-foreground">{{ t('fleet.map.cables.landsAt', { places: cable.landed.places.join('; ') }) }}</p>
          <p class="mt-0.5 text-muted-foreground">{{ t('fleet.map.cables.readFrom', { sites: readAt }) }}</p>
        </template>
        <p v-else-if="cable.km !== undefined" class="mt-0.5 text-muted-foreground">{{ t('fleet.map.cables.length', { km: formatCount(cable.km) }) }}</p>
      </template>
      <template v-else-if="landing">
        <p class="text-[13px] font-medium break-words">{{ landing.place ? t('fleet.map.cables.landingAt', { place: landing.place }) : t('fleet.map.cables.landing') }}</p>
        <ul class="mt-0.5 space-y-0.5 text-muted-foreground">
          <li v-for="name in landing.names" :key="name" class="break-words">{{ name }}</li>
          <li v-if="landing.more">{{ t('fleet.map.card.more', { n: landing.more }) }}</li>
          <li v-if="landing.unnamed">{{ t('fleet.map.cables.unnamedCount', { n: landing.unnamed }, landing.unnamed) }}</li>
        </ul>
        <p v-if="landing.landedOnly" class="mt-1.5">{{ t('fleet.map.cables.landingsOnly') }}</p>
      </template>
    </div>
    <p class="border-t border-border px-3 py-1.5 text-muted-foreground">{{ t('fleet.map.cables.context') }}</p>
  </div>
</template>
