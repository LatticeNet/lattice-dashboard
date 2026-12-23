<script setup lang="ts">
/**
 * What the map's panel holds: the regions (each opens to its machines and
 * brings them into view; each machine puts itself on the map, in focus and
 * with its card, which is the way to every machine without a pointer), the
 * machines without a place, what the services add up to, what the
 * lines and marks mean, the submarine cables by name, and how to use the map.
 *
 * The cables are a list here as well as lines there, so a name can be found
 * and its cable lit from the keyboard and with a screen reader.
 */
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink } from "vue-router";
import { ChevronRight } from "lucide-vue-next";

import type { Node } from "@/lib/api";
import { findCables, type Cable, type CableLayer } from "@/lib/map/mapData";
import { countryName } from "@/lib/fleet";
import { formatCount } from "@/lib/format";
import { describeNodeStatus, nodeStatus } from "@/lib/nodeStatus";
import { cn } from "@/lib/utils";
import { BAND_STYLE } from "@/views/fleet/latencyModel";
import type { MapRegion } from "@/views/fleet/mapPanelModel";
import { hasAnswer, type ServiceLayerState } from "@/views/fleet/mapReadsModel";
import type { serviceTotals } from "@/views/fleet/mapServicesModel";

import StatusDot from "@/components/common/StatusDot.vue";
import ServiceCoverageLine from "@/components/services/ServiceCoverageLine.vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const props = defineProps<{
  regions: MapRegion<Node>[];
  unlocated: Node[];
  canAdmin: boolean;
  resolving: boolean;
  /** `lastGood`: how old the totals are when the newest read failed, else "". */
  services: { state: ServiceLayerState; confined: boolean; lastGood: string; totals?: ReturnType<typeof serviceTotals> };
  linesOn: boolean;
  /** VPN lines not drawn at this zoom. */
  undrawn: { inside: number; offMap: number };
  /** The latency layer, while it is on and has a source. */
  latency?: { source: string; lossPercent: number; age: string; otherSources: number };
  halosOn: boolean;
  cables: CableLayer | null;
}>();
const emit = defineEmits<{
  show: [points: { x: number; y: number }[]];
  machine: [node: Node];
  open: [id: string, opener: HTMLElement];
  locate: [];
  cable: [index: number | null];
}>();

const { t, te, locale } = useI18n();

const SUMMARY = "flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-sm font-medium outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden";
const ROW = "flex w-full min-w-0 items-baseline gap-2 px-4 py-1.5 text-left text-xs outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-11 pointer-coarse:items-center";
const LINK = "underline decoration-dotted underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring rounded-sm pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center";

/** The regions whose machines are listed. */
const opened = ref<ReadonlySet<string>>(new Set());
function toggleRegion(region: MapRegion<Node>): void {
  const next = new Set(opened.value);
  if (!next.delete(region.country)) {
    next.add(region.country);
    emit("show", region.points);
  }
  opened.value = next;
}

function regionName(region: MapRegion<Node>): string {
  return region.country ? countryName(region.country, locale.value) : t("fleet.map.regions.unknown");
}
const CITIES_SHOWN = 3;
function citiesOf(region: MapRegion<Node>): string {
  const more = region.cities.length - CITIES_SHOWN;
  const shown = region.cities.slice(0, CITIES_SHOWN).join(", ");
  return more > 0 ? `${shown} +${more}` : shown;
}

function categoryLabel(category: string): string {
  const key = `fleet.services.category.names.${category}`;
  return te(key) ? t(key) : category;
}

const bands = computed(() => [
  { key: "success", swatch: BAND_STYLE.success.swatch, label: t("fleet.monitoring.latency.legend.under", { ms: 50 }) },
  { key: "chart-2", swatch: BAND_STYLE["chart-2"].swatch, label: t("fleet.monitoring.latency.legend.under", { ms: 100 }) },
  { key: "warning", swatch: BAND_STYLE.warning.swatch, label: t("fleet.monitoring.latency.legend.under", { ms: 250 }) },
  { key: "destructive", swatch: BAND_STYLE.destructive.swatch, label: t("fleet.monitoring.latency.legend.over", { ms: 250 }) },
]);

const search = ref("");
const found = computed(() => (props.cables ? findCables(props.cables, search.value) : []));
/** Those with a route, and those of which only the landing places are known: two lists, so the second can say so once. */
const foundRoutes = computed(() => found.value.filter((cable) => !cable.landed));
const foundLanded = computed(() => found.value.filter((cable) => cable.landed));
const unnamed = computed(() => props.cables?.cables.filter((cable) => !cable.name).length ?? 0);
const landedTotal = computed(() => props.cables?.cables.filter((cable) => cable.landed).length ?? 0);

function showCable(cable: Cable): void {
  emit("show", cable.lines.flatMap(({ points }) => Array.from({ length: points.length / 2 }, (_, i) => ({ x: points[i * 2]!, y: points[i * 2 + 1]! }))));
}
</script>

<template>
  <div class="divide-y divide-border text-xs">
    <details open class="group" data-testid="map-regions">
      <summary :class="SUMMARY">
        <ChevronRight class="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />
        {{ $t('fleet.map.regions.title') }}
        <span class="ms-auto font-mono text-xs font-normal text-muted-foreground tabular">{{ regions.length }}</span>
      </summary>
      <ul class="pb-2">
        <li v-for="region in regions" :key="region.country || 'unknown'">
          <button type="button" :class="ROW" :aria-expanded="opened.has(region.country)" :aria-controls="`map-region-${region.country || 'unknown'}`" @click="toggleRegion(region)">
            <ChevronRight :class="cn('size-3 shrink-0 self-center text-muted-foreground transition-transform', opened.has(region.country) && 'rotate-90')" aria-hidden="true" />
            <span class="shrink-0 font-medium">{{ regionName(region) }}</span>
            <span class="min-w-0 flex-1 truncate text-muted-foreground">{{ citiesOf(region) }}</span>
            <span v-if="region.down" class="shrink-0 text-destructive">{{ $t('fleet.map.cluster.down', { n: region.down }) }}</span>
            <span class="shrink-0 font-mono tabular text-muted-foreground"><span class="sr-only">{{ $t('fleet.map.regions.nodes') }} </span>{{ region.ids.length }}</span>
          </button>
          <ul v-if="opened.has(region.country)" :id="`map-region-${region.country || 'unknown'}`" class="pb-1" :aria-label="regionName(region)">
            <li v-for="node in region.machines" :key="node.id">
              <button type="button" :class="cn(ROW, 'items-center ps-9')" :data-node="node.id" @click="emit('machine', node)">
                <StatusDot :status="describeNodeStatus(node).health" :pulse="false" />
                <span class="min-w-0 flex-1 truncate font-mono" :title="node.name || node.id">{{ node.name || node.id }}</span>
                <span v-if="nodeStatus(node) !== 'online'" class="shrink-0 text-muted-foreground">{{ $t(describeNodeStatus(node).labelKey) }}</span>
              </button>
            </li>
          </ul>
        </li>
        <li v-if="!regions.length" class="px-4 py-1.5 text-muted-foreground">{{ $t('fleet.map.regions.none') }}</li>
      </ul>
    </details>

    <details v-if="unlocated.length" open class="group" data-testid="map-unlocated">
      <summary :class="SUMMARY">
        <ChevronRight class="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />
        {{ $t('fleet.map.unlocated.title') }}
        <span class="ms-auto font-mono text-xs font-normal text-muted-foreground tabular">{{ unlocated.length }}</span>
      </summary>
      <div class="flex flex-wrap items-center gap-2 px-4 pb-1.5 text-muted-foreground">
        <p class="min-w-0 basis-full">{{ $t('fleet.map.attention.unlocated', { n: unlocated.length }, unlocated.length) }}</p>
        <template v-if="canAdmin">
          <p class="min-w-0 basis-full">{{ $t('fleet.map.unlocated.hint') }}</p>
          <Button variant="outline" size="sm" type="button" class="pointer-coarse:h-11" :disabled="resolving" @click="emit('locate')">{{ $t('fleet.map.actions.resolveMissing') }}</Button>
        </template>
      </div>
      <ul class="pb-2">
        <li v-for="node in unlocated" :key="node.id" class="flex min-w-0 items-center gap-2 px-4 py-1">
          <StatusDot :status="describeNodeStatus(node).health" :pulse="false" />
          <button
            type="button"
            class="min-w-0 flex-1 truncate rounded-sm text-left font-mono outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
            :title="node.name || node.id"
            :data-node="node.id"
            @click="emit('open', node.id, $event.currentTarget as HTMLElement)"
          >
            {{ node.name || node.id }}
          </button>
          <span v-if="!node.public_ip" class="shrink-0 text-muted-foreground">{{ $t('fleet.map.unlocated.noIp') }}</span>
          <RouterLink v-if="canAdmin" :to="{ name: 'node-detail', params: { id: node.id }, query: { view: 'settings' }, hash: '#node-geo' }" :class="cn(LINK, 'shrink-0 text-muted-foreground')">
            {{ $t('fleet.map.unlocated.set') }}
          </RouterLink>
        </li>
      </ul>
    </details>

    <details v-if="hasAnswer(services.state) && services.totals" open class="group" data-testid="map-services">
      <summary :class="SUMMARY">
        <ChevronRight class="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />
        {{ $t('fleet.map.card.services') }}
        <span class="ms-auto font-mono text-xs font-normal text-muted-foreground tabular">{{ services.totals.total }}</span>
      </summary>
      <div class="space-y-1 px-4 pb-3">
        <p v-if="services.lastGood" class="text-warning-text">{{ $t('common.proof.lastGood', { age: services.lastGood }) }}</p>
        <!-- The list of machines in one column: the panel is narrower than the page that line was made for. -->
        <ServiceCoverageLine class="[&_li]:grid-cols-1!" scope="fleet" :coverage="services.totals.coverage" :confined="services.confined" :now="Date.now()" />
        <p v-if="services.totals.failed" class="text-destructive">{{ $t('fleet.map.card.failed', { n: services.totals.failed }) }}</p>
        <dl class="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-3 gap-y-1">
          <template v-for="entry in services.totals.categories" :key="entry.category">
            <dt class="min-w-0 truncate">{{ categoryLabel(entry.category) }}</dt>
            <dd class="text-destructive">{{ entry.failed ? $t('fleet.map.card.failed', { n: entry.failed }) : '' }}</dd>
            <dd class="text-right font-mono tabular text-muted-foreground">{{ entry.count }}</dd>
          </template>
        </dl>
      </div>
    </details>

    <details open class="group" data-testid="map-legend">
      <summary :class="SUMMARY">
        <ChevronRight class="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />
        {{ $t('fleet.map.legend.title') }}
      </summary>
      <div class="space-y-3 px-4 pb-3 text-muted-foreground">
        <ul class="space-y-1.5">
          <li class="flex items-start gap-2">
            <span class="mt-0.5 inline-flex w-9 shrink-0 gap-1" aria-hidden="true"><span class="size-2.5 rounded-full bg-success" /><span class="size-2.5 rounded-full bg-warning" /><span class="size-2.5 rounded-full bg-destructive" /></span>
            {{ $t('fleet.map.legend.colour') }}
          </li>
          <li class="flex items-start gap-2">
            <span class="w-9 shrink-0" aria-hidden="true"><span class="inline-grid size-4 place-items-center rounded-full bg-destructive font-mono text-[9px] font-semibold text-white">2</span></span>
            {{ $t('fleet.map.legend.trouble') }}
          </li>
          <li class="flex items-start gap-2">
            <span class="w-9 shrink-0 font-mono text-[9px] leading-4 text-foreground" aria-hidden="true">● web</span>
            {{ $t('fleet.map.legend.names') }}
          </li>
          <li v-if="halosOn" class="flex items-start gap-2">
            <span class="w-9 shrink-0" aria-hidden="true"><span class="inline-block size-3.5 rounded-full border-2 border-amber-500" /></span>
            {{ $t('fleet.map.legend.groups') }}
          </li>
        </ul>

        <div v-if="linesOn" class="space-y-1">
          <p class="flex items-start gap-2">
            <span class="mt-1 flex w-9 shrink-0 flex-col gap-1" aria-hidden="true"><span class="h-px w-7 bg-sky-500" /><span class="h-0.5 w-7 rounded-full bg-sky-500" /></span>
            <span>{{ $t('fleet.map.links.legend') }}</span>
          </p>
          <p>{{ $t('fleet.map.links.straight') }}</p>
          <p v-if="undrawn.inside">{{ $t('fleet.map.links.inside', { n: undrawn.inside }, undrawn.inside) }}</p>
          <p v-if="undrawn.offMap">{{ $t('fleet.map.links.offMap', { n: undrawn.offMap }, undrawn.offMap) }}</p>
        </div>

        <ul v-if="cables" class="space-y-1.5" data-testid="map-cable-legend">
          <li class="flex items-start gap-2">
            <span class="mt-1.5 w-9 shrink-0" aria-hidden="true"><span class="block w-7 border-t-2 border-fuchsia-500" /></span>
            <span>{{ $t('fleet.map.cables.legendRoute') }}</span>
          </li>
          <li v-if="landedTotal" class="flex items-start gap-2">
            <span class="mt-1.5 w-9 shrink-0" aria-hidden="true"><span class="block w-7 border-t-2 border-dashed border-fuchsia-500" /></span>
            <span>{{ $t('fleet.map.cables.landingsOnly') }} {{ $t('fleet.map.cables.landingsSource') }}</span>
          </li>
        </ul>

        <div v-if="latency" class="space-y-1" data-testid="map-latency-legend">
          <p class="text-foreground">{{ $t('fleet.map.layer.legend', { source: latency.source }) }}</p>
          <ul class="grid grid-cols-2 gap-x-3 gap-y-1">
            <li v-for="band in bands" :key="band.key" class="flex items-center gap-1.5"><span :class="cn('h-0.5 w-4 rounded-full', band.swatch)" aria-hidden="true" />{{ band.label }}</li>
            <li class="flex items-center gap-1.5"><span class="w-4 border-t-2 border-dotted border-destructive" aria-hidden="true" />{{ $t('fleet.map.layer.failing') }}</li>
            <li class="flex items-center gap-1.5"><span class="w-4 border-t-2 border-dotted border-muted-foreground" aria-hidden="true" />{{ $t('fleet.map.layer.unknown') }}</li>
          </ul>
          <p>{{ $t('fleet.map.layer.lossy', { pct: latency.lossPercent }) }}</p>
          <p>{{ $t('fleet.map.layer.worst') }}</p>
          <p v-if="latency.age" class="font-mono">{{ $t('fleet.map.layer.heard', { age: latency.age }) }}</p>
          <p v-if="latency.otherSources > 0">{{ $t('fleet.map.layer.otherSources', { n: latency.otherSources }, latency.otherSources) }}</p>
          <RouterLink :to="{ name: 'monitoring', query: { view: 'topology' } }" :class="LINK">{{ $t('fleet.map.layer.open') }}</RouterLink>
        </div>
      </div>
    </details>

    <details v-if="cables" class="group" data-testid="map-cables">
      <summary :class="SUMMARY">
        <ChevronRight class="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />
        {{ $t('fleet.map.cables.title') }}
        <span class="ms-auto font-mono text-xs font-normal text-muted-foreground tabular">{{ cables.cables.length }}</span>
      </summary>
      <div class="space-y-1.5 px-4 pb-2 text-muted-foreground">
        <p>{{ $t('fleet.map.cables.context') }}</p>
        <p>{{ $t('fleet.map.cables.incomplete', { km: formatCount(cables.source.kilometres), date: cables.source.date }) }}</p>
        <p v-if="landedTotal">{{ $t('fleet.map.cables.pacificAdded', { n: landedTotal }, landedTotal) }}</p>
        <Input v-model="search" type="search" class="h-8 text-xs pointer-coarse:h-11" :placeholder="$t('fleet.map.cables.search')" :aria-label="$t('fleet.map.cables.search')" />
      </div>
      <ul class="max-h-72 overflow-y-auto pb-2" @pointerleave="emit('cable', null)">
        <template v-if="foundLanded.length">
          <li class="px-4 pt-1 pb-0.5 font-medium text-foreground">{{ $t('fleet.map.cables.pacific') }}</li>
          <li class="px-4 pb-0.5 text-muted-foreground">{{ $t('fleet.map.cables.landingsOnly') }}</li>
          <li v-for="cable in foundLanded" :key="cable.index" class="flex items-baseline pointer-coarse:items-center">
            <button type="button" :class="cn(ROW, 'flex-1 pe-2')" @pointerenter="emit('cable', cable.index)" @focus="emit('cable', cable.index)" @blur="emit('cable', null)" @click="showCable(cable)">
              <span class="min-w-0 flex-1 break-words">{{ cable.name }}</span>
              <span class="shrink-0 font-mono tabular text-muted-foreground">{{ cable.landed!.year }}</span>
            </button>
            <a :href="cable.landed!.sources[0]" target="_blank" rel="noopener noreferrer" :class="cn(LINK, 'me-4 shrink-0 text-muted-foreground')" :aria-label="$t('fleet.map.cables.sourceOf', { name: cable.name })">{{ $t('fleet.map.cables.sourceLink') }}</a>
          </li>
          <li v-if="foundRoutes.length" class="px-4 pt-2 pb-0.5 font-medium text-foreground">{{ $t('fleet.map.cables.routes') }}</li>
        </template>
        <li v-for="cable in foundRoutes" :key="cable.index">
          <button type="button" :class="ROW" @pointerenter="emit('cable', cable.index)" @focus="emit('cable', cable.index)" @blur="emit('cable', null)" @click="showCable(cable)">
            <span class="min-w-0 flex-1 break-words">{{ cable.name }}</span>
            <span class="shrink-0 font-mono tabular text-muted-foreground">{{ $t('fleet.map.cables.km', { km: formatCount(cable.km ?? 0) }) }}</span>
          </button>
        </li>
        <li v-if="!found.length" class="px-4 py-1.5 text-muted-foreground">{{ $t('fleet.map.cables.noMatch') }}</li>
        <li v-else-if="unnamed && !search.trim()" class="px-4 py-1.5 text-muted-foreground">{{ $t('fleet.map.cables.unnamedCount', { n: unnamed }, unnamed) }}</li>
      </ul>
    </details>

    <details class="group">
      <summary :class="SUMMARY">
        <ChevronRight class="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />
        {{ $t('fleet.map.help.title') }}
      </summary>
      <div class="space-y-1.5 px-4 pb-3 text-muted-foreground">
        <p>{{ $t('fleet.map.description') }}</p>
        <p class="hidden pointer-fine:block">{{ $t('fleet.map.canvasHint') }}</p>
        <p class="hidden pointer-coarse:block">{{ $t('fleet.map.touchHint') }}</p>
        <p class="hidden pointer-fine:block">{{ $t('fleet.map.keysHint') }}</p>
      </div>
    </details>
  </div>
</template>
