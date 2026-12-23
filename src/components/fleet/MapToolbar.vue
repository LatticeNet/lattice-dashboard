<script setup lang="ts">
/**
 * What the map page says and lets you choose, over the map: the title with
 * how fresh it is, the projection, the filters and the layers. On a phone the
 * second row scrolls sideways, so the map keeps the height.
 */
import { computed, type Component } from "vue";
import { useI18n } from "vue-i18n";
import { Cable, Cloud, FolderTree, Globe, Map as MapIcon, PanelRight, RotateCw, Shield, Waypoints } from "lucide-vue-next";

import type { GroupView } from "@/lib/api";
import { cn } from "@/lib/utils";

import ProofLine, { type ProofSegment } from "@/components/common/ProofLine.vue";
import { Button } from "@/components/ui/button";
import type { ProofBinding } from "@/composables/useProof";

const props = defineProps<{
  proof: ProofBinding;
  segments: ProofSegment[];
  refreshing: boolean;
  owners: readonly string[];
  groups: readonly GroupView[];
  filtered: boolean;
  panelOpen: boolean;
  /** Why a layer cannot be switched on, by layer. */
  denied: { latency?: string; services?: string; lines?: string };
  /** "Latency from <source>", once there is one. */
  latencyTitle?: string;
}>();
const emit = defineEmits<{ refresh: []; clear: []; panel: [] }>();

const mode = defineModel<"2d" | "3d">("mode", { required: true });
const owner = defineModel<string>("owner", { required: true });
const group = defineModel<string>("group", { required: true });
const lines = defineModel<boolean>("lines", { required: true });
const latency = defineModel<boolean>("latency", { required: true });
const services = defineModel<boolean>("services", { required: true });
const cables = defineModel<boolean>("cables", { required: true });
const halos = defineModel<boolean>("halos", { required: true });

const { t } = useI18n();

const layers = computed<{ key: string; label: string; title?: string; icon: Component; tint: string; on: boolean; disabled?: boolean; toggle: () => void }[]>(() => [
  { key: "services", label: t("fleet.map.overlays.services"), title: props.denied.services, icon: Cloud, tint: "text-primary", on: services.value, disabled: !!props.denied.services, toggle: () => (services.value = !services.value) },
  { key: "lines", label: t("fleet.map.overlays.vpnRoutes"), title: props.denied.lines, icon: Shield, tint: "text-sky-500", on: lines.value, disabled: !!props.denied.lines, toggle: () => (lines.value = !lines.value) },
  { key: "latency", label: t("fleet.map.overlays.monitors"), title: props.denied.latency ?? props.latencyTitle, icon: Waypoints, tint: "text-emerald-500", on: latency.value, disabled: !!props.denied.latency, toggle: () => (latency.value = !latency.value) },
  { key: "cables", label: t("fleet.map.overlays.cables"), icon: Cable, tint: "text-fuchsia-500", on: cables.value, toggle: () => (cables.value = !cables.value) },
  { key: "groups", label: t("fleet.map.overlays.groups"), icon: FolderTree, tint: "text-primary", on: halos.value, toggle: () => (halos.value = !halos.value) },
]);

const modes = computed(() => [
  { value: "2d" as const, icon: MapIcon, label: t("fleet.map.mode.flat2d") },
  { value: "3d" as const, icon: Globe, label: t("fleet.map.mode.globe3d") },
]);

const BOX = "pointer-events-auto rounded-lg border border-border bg-card shadow-sm";
const FIELD = "h-8 max-w-36 shrink-0 rounded-md border border-border bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11";
</script>

<template>
  <div class="pointer-events-none flex flex-col items-start gap-2">
    <header :class="cn(BOX, 'flex max-w-full items-center gap-2 py-1.5 ps-3 pe-1.5')">
      <div class="flex min-w-0 flex-col sm:flex-row sm:items-baseline sm:gap-x-3">
        <h1 class="shrink-0 text-base font-semibold tracking-tight">{{ $t('fleet.map.title') }}</h1>
        <ProofLine v-bind="proof" :segments="segments" @retry="emit('refresh')" />
      </div>
      <div class="ms-auto flex shrink-0 self-start sm:self-center">
        <Button variant="ghost" size="icon-sm" type="button" class="pointer-coarse:size-11" :disabled="refreshing" :aria-label="$t('common.actions.refresh')" :title="$t('common.actions.refresh')" @click="emit('refresh')">
          <RotateCw :class="cn('size-4', refreshing && 'animate-spin')" aria-hidden="true" />
        </Button>
        <Button
          v-if="!panelOpen"
          variant="ghost"
          size="icon-sm"
          type="button"
          class="pointer-coarse:size-11"
          :aria-label="$t('fleet.map.panel.open')"
          :title="$t('fleet.map.panel.open')"
          data-testid="map-panel-open"
          @click="emit('panel')"
        >
          <PanelRight class="size-4" aria-hidden="true" />
        </Button>
      </div>
    </header>

    <div :class="cn(BOX, 'map-strip flex max-w-full items-center gap-1.5 overflow-x-auto p-1.5 text-xs md:flex-wrap md:overflow-visible')">
      <div class="inline-flex shrink-0 rounded-md border border-border bg-muted/30 p-0.5" role="group" :aria-label="$t('fleet.map.mode.label')">
        <button
          v-for="choice in modes"
          :key="choice.value"
          type="button"
          :class="cn('inline-flex h-7 items-center gap-1.5 rounded px-2 font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10', mode === choice.value ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground')"
          :aria-pressed="mode === choice.value"
          @click="mode = choice.value"
        >
          <component :is="choice.icon" class="size-3.5" aria-hidden="true" />
          {{ choice.label }}
        </button>
      </div>

      <select v-if="owners.length > 1 || owner" v-model="owner" :class="FIELD" :aria-label="$t('fleet.nodes.table.colOwner')">
        <option value="">{{ $t('fleet.map.filters.allOwners') }}</option>
        <option v-if="owner && !owners.includes(owner)" :value="owner">[{{ owner }}]</option>
        <option v-for="name in owners" :key="name" :value="name">[{{ name }}]</option>
      </select>
      <select v-if="groups.length > 0 || group" v-model="group" :class="FIELD" :aria-label="$t('fleet.nodes.table.colGroups')">
        <option value="">{{ $t('fleet.map.filters.allGroups') }}</option>
        <option v-if="group && !groups.some((entry) => entry.id === group)" :value="group">{{ group }}</option>
        <option v-for="entry in groups" :key="entry.id" :value="entry.id">{{ entry.name }}</option>
      </select>
      <Button v-if="filtered" variant="ghost" size="sm" type="button" class="h-8 shrink-0 px-2 text-xs pointer-coarse:h-11" @click="emit('clear')">{{ $t('common.actions.clear') }}</Button>

      <div class="flex shrink-0 items-center gap-1 md:flex-wrap" role="group" :aria-label="$t('fleet.map.overlays.label')">
        <button
          v-for="layer in layers"
          :key="layer.key"
          type="button"
          :class="
            cn(
              'inline-flex h-8 items-center gap-1.5 rounded-md border px-2 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:h-11',
              layer.on && !layer.disabled ? 'border-primary/50 bg-primary/10 text-foreground' : 'border-transparent text-muted-foreground hover:bg-accent hover:text-foreground',
            )
          "
          :aria-pressed="layer.on && !layer.disabled"
          :disabled="layer.disabled"
          :title="layer.title"
          :data-testid="`map-${layer.key}-toggle`"
          @click="layer.toggle"
        >
          <component :is="layer.icon" :class="cn('size-3.5', layer.on && !layer.disabled ? layer.tint : undefined)" aria-hidden="true" />
          {{ layer.label }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* The row scrolls under a finger; a bar would cover a third of it. */
.map-strip {
  scrollbar-width: none;
}
</style>
