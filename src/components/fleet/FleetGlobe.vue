<script setup lang="ts">
/**
 * FleetGlobe: Zero-dependency, CSP-safe interactive 3D Orthographic Globe
 * pairing with FleetMap on `/map`.
 *
 * Renders Natural Earth WORLD_RINGS on an orthographic sphere with lat/lon
 * graticules, atmospheric rim glow, multi-layer great-circle arcs (VPN relay
 * hops, monitoring latency probes, WireGuard peers), group halo rings, and
 * hosted cloud workload badges.
 */
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { Minus, Plus, RotateCcw } from "lucide-vue-next";

import { WORLD_RINGS } from "@/lib/map/worldGeo";
import type { Node } from "@/lib/api";
import { nodeStatus } from "@/lib/nodeStatus";
import { formatBytesPerSec } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface GlobeArc {
  id: string;
  fromLat: number;
  fromLon: number;
  toLat: number;
  toLon: number;
  kind: "vpn" | "latency" | "mesh";
  color: string;
  dashed?: boolean;
  label?: string;
}

const props = withDefaults(
  defineProps<{
    nodes: readonly Node[];
    arcs?: readonly GlobeArc[];
    workloadCounts?: ReadonlyMap<string, number>;
    groupColorsByNode?: ReadonlyMap<string, string>;
    activeIds?: readonly string[];
    showGroups?: boolean;
    showWorkloads?: boolean;
  }>(),
  {
    arcs: () => [],
    workloadCounts: () => new Map(),
    groupColorsByNode: () => new Map(),
    activeIds: () => [],
    showGroups: true,
    showWorkloads: true,
  },
);

const emit = defineEmits<{
  (e: "select", ids: string[], opener: Element): void;
}>();

const DEG2RAD = Math.PI / 180;
const VIEW_W = 960;
const VIEW_H = 540;
const CX = VIEW_W / 2;
const CY = VIEW_H / 2;

// Default centered over Pacific/East-Asia -> North America corridor where most nodes sit
const rotLon = ref(-145);
const rotLat = ref(24);
const zoom = ref(1.0);
const autoSpin = ref(false);
const hoveredClusterId = ref<string | null>(null);

const radius = computed(() => Math.min(VIEW_W, VIEW_H) * 0.43 * zoom.value);

let dragging = false;
let dragMoved = false;
let lastX = 0;
let lastY = 0;
let spinRaf = 0;

function onPointerDown(e: PointerEvent) {
  if (e.button !== 0) return;
  dragging = true;
  dragMoved = false;
  lastX = e.clientX;
  lastY = e.clientY;
  autoSpin.value = false;
  (e.currentTarget as HTMLElement)?.setPointerCapture?.(e.pointerId);
}

function onPointerMove(e: PointerEvent) {
  if (!dragging) return;
  const dx = e.clientX - lastX;
  const dy = e.clientY - lastY;
  if (Math.abs(dx) > 2 || Math.abs(dy) > 2) dragMoved = true;
  lastX = e.clientX;
  lastY = e.clientY;
  const sens = 0.28 / Math.max(0.7, zoom.value);
  rotLon.value = ((rotLon.value - dx * sens + 540) % 360) - 180;
  rotLat.value = Math.max(-75, Math.min(75, rotLat.value + dy * sens));
}

function onPointerUp() {
  dragging = false;
}

function onWheel(e: WheelEvent) {
  const next = Math.max(0.75, Math.min(3.2, zoom.value * (e.deltaY < 0 ? 1.12 : 0.89)));
  if (next !== zoom.value) {
    e.preventDefault();
    zoom.value = next;
  }
}

function resetView() {
  rotLon.value = -145;
  rotLat.value = 24;
  zoom.value = 1.0;
}

function stepSpin() {
  if (autoSpin.value && !dragging) {
    rotLon.value = ((rotLon.value + 0.12 + 540) % 360) - 180;
  }
  spinRaf = requestAnimationFrame(stepSpin);
}

onMounted(() => {
  spinRaf = requestAnimationFrame(stepSpin);
});
onBeforeUnmount(() => {
  cancelAnimationFrame(spinRaf);
});

/** Orthographic projection: returns { x, y, z } where z >= 0 is visible hemisphere. */
function project3D(lonDeg: number, latDeg: number): { x: number; y: number; z: number } {
  const lam = lonDeg * DEG2RAD;
  const phi = latDeg * DEG2RAD;
  const lam0 = rotLon.value * DEG2RAD;
  const phi0 = rotLat.value * DEG2RAD;

  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const cosPhi0 = Math.cos(phi0);
  const sinPhi0 = Math.sin(phi0);
  const dLam = lam - lam0;
  const cosDLam = Math.cos(dLam);

  const z = sinPhi0 * sinPhi + cosPhi0 * cosPhi * cosDLam;
  const r = radius.value;
  const x = CX + r * cosPhi * Math.sin(dLam);
  const y = CY - r * (cosPhi0 * sinPhi - sinPhi0 * cosPhi * cosDLam);
  return { x, y, z };
}

/** Graticule lines every 30 degrees */
const graticulePath = computed(() => {
  const cmds: string[] = [];
  for (let lon = -180; lon < 180; lon += 30) {
    let penDown = false;
    for (let lat = -80; lat <= 80; lat += 6) {
      const p = project3D(lon, lat);
      if (p.z >= 0) {
        cmds.push(`${penDown ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`);
        penDown = true;
      } else {
        penDown = false;
      }
    }
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    let penDown = false;
    for (let lon = -180; lon <= 180; lon += 6) {
      const p = project3D(lon, lat);
      if (p.z >= 0) {
        cmds.push(`${penDown ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`);
        penDown = true;
      } else {
        penDown = false;
      }
    }
  }
  return cmds.join(" ");
});

/** Landmass paths clipped to front hemisphere */
const landPath = computed(() => {
  const cmds: string[] = [];
  for (const ring of WORLD_RINGS) {
    let penDown = false;
    for (let i = 0; i + 1 < ring.length; i += 2) {
      const p = project3D(ring[i]!, ring[i + 1]!);
      if (p.z >= -0.03) {
        cmds.push(`${penDown ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`);
        penDown = true;
      } else {
        penDown = false;
      }
    }
  }
  return cmds.join(" ");
});

/** Great-circle spherical interpolation for 3D arcs */
function slerpGreatCircle(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
  steps = 28,
): string {
  const toVec = (lat: number, lon: number): [number, number, number] => {
    const p = lat * DEG2RAD;
    const l = lon * DEG2RAD;
    return [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
  };
  const a = toVec(lat1, lon1);
  const b = toVec(lat2, lon2);
  const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  const omega = Math.acos(dot);
  const sinOmega = Math.sin(omega);

  const cmds: string[] = [];
  let penDown = false;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    let vx: number, vy: number, vz: number;
    if (sinOmega < 1e-5) {
      vx = a[0];
      vy = a[1];
      vz = a[2];
    } else {
      const k1 = Math.sin((1 - t) * omega) / sinOmega;
      const k2 = Math.sin(t * omega) / sinOmega;
      vx = k1 * a[0] + k2 * b[0];
      vy = k1 * a[1] + k2 * b[1];
      vz = k1 * a[2] + k2 * b[2];
    }
    const lat = Math.asin(Math.max(-1, Math.min(1, vz))) / DEG2RAD;
    const lon = Math.atan2(vy, vx) / DEG2RAD;
    const altitudeLift = 1 + Math.sin(t * Math.PI) * 0.045;
    const proj = project3D(lon, lat);
    if (proj.z >= -0.02) {
      const lx = CX + (proj.x - CX) * altitudeLift;
      const ly = CY + (proj.y - CY) * altitudeLift;
      cmds.push(`${penDown ? "L" : "M"}${lx.toFixed(1)},${ly.toFixed(1)}`);
      penDown = true;
    } else {
      penDown = false;
    }
  }
  return cmds.join(" ");
}

const projectedArcs = computed(() =>
  props.arcs
    .map((arc) => ({
      ...arc,
      d: slerpGreatCircle(arc.fromLat, arc.fromLon, arc.toLat, arc.toLon),
    }))
    .filter((a) => a.d.length > 0),
);

interface GlobeCluster {
  id: string;
  x: number;
  y: number;
  z: number;
  place: string;
  nodes: Node[];
  downCount: number;
  workloadCount: number;
  netBps: number;
  groupHex?: string;
  tone: "ok" | "warn" | "down";
}

const clusters = computed<GlobeCluster[]>(() => {
  const buckets = new Map<string, Node[]>();
  for (const n of props.nodes) {
    if (typeof n.geo?.lat !== "number" || typeof n.geo?.lon !== "number") continue;
    // Bucket by ~1.5 deg cell at zoom 1, finer as zoom grows
    const cell = 2.2 / Math.max(1, zoom.value);
    const ky = Math.round(n.geo.lat / cell);
    const kx = Math.round(n.geo.lon / cell);
    const key = `${ky}:${kx}`;
    const list = buckets.get(key) ?? [];
    list.push(n);
    buckets.set(key, list);
  }

  const out: GlobeCluster[] = [];
  for (const [key, list] of buckets) {
    const avgLat = list.reduce((s, n) => s + (n.geo?.lat ?? 0), 0) / list.length;
    const avgLon = list.reduce((s, n) => s + (n.geo?.lon ?? 0), 0) / list.length;
    const p = project3D(avgLon, avgLat);
    if (p.z < 0) continue; // hidden on far side of Earth
    let downCount = 0;
    let degraded = 0;
    let wlCount = 0;
    let netBps = 0;
    let groupHex: string | undefined;
    for (const n of list) {
      const st = nodeStatus(n);
      if (st === "offline" || st === "never_reported") downCount++;
      else if (st === "degraded") degraded++;
      wlCount += props.workloadCounts.get(n.id) ?? 0;
      netBps += (n.metrics?.net_rx_speed ?? 0) + (n.metrics?.net_tx_speed ?? 0);
      if (!groupHex) groupHex = props.groupColorsByNode.get(n.id);
    }
    const sample = list[0]!;
    const place = [sample.geo?.city, sample.geo?.country].filter(Boolean).join(", ") || sample.name;
    out.push({
      id: key,
      x: p.x,
      y: p.y,
      z: p.z,
      place,
      nodes: list,
      downCount,
      workloadCount: wlCount,
      netBps,
      groupHex,
      tone: downCount > 0 ? "down" : degraded > 0 ? "warn" : "ok",
    });
  }
  return out.sort((a, b) => a.z - b.z);
});

const hoveredCluster = computed(
  () => clusters.value.find((c) => c.id === hoveredClusterId.value) ?? null,
);

function onClusterClick(c: GlobeCluster, e: MouseEvent) {
  if (dragMoved) return;
  emit(
    "select",
    c.nodes.map((n) => n.id),
    e.currentTarget as Element,
  );
}
</script>

<template>
  <div
    class="relative overflow-hidden rounded-lg border border-border bg-[#070d16] text-white select-none"
    style="min-height: 460px"
  >
    <!-- Top-left slot for shared map layer controls -->
    <div class="absolute left-3 top-3 z-10 flex max-w-[calc(100%-7rem)] flex-wrap items-center gap-1.5">
      <slot name="controls" />
    </div>

    <!-- Top-right Globe Controls -->
    <div class="absolute right-3 top-3 z-10 flex items-center gap-1">
      <button
        type="button"
        :class="
          cn(
            'inline-flex h-8 items-center rounded-md border px-2 text-xs font-medium transition-colors',
            autoSpin
              ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
              : 'border-white/15 bg-black/55 text-white/80 hover:bg-black/75',
          )
        "
        :aria-pressed="autoSpin"
        @click="autoSpin = !autoSpin"
      >
        Spin
      </button>
      <button
        type="button"
        class="inline-flex size-8 items-center justify-center rounded-md border border-white/15 bg-black/55 text-white/85 hover:bg-black/75"
        aria-label="Zoom in"
        @click="zoom = Math.min(3.2, zoom * 1.2)"
      >
        <Plus class="size-3.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="inline-flex size-8 items-center justify-center rounded-md border border-white/15 bg-black/55 text-white/85 hover:bg-black/75"
        aria-label="Zoom out"
        @click="zoom = Math.max(0.75, zoom / 1.2)"
      >
        <Minus class="size-3.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="inline-flex size-8 items-center justify-center rounded-md border border-white/15 bg-black/55 text-white/85 hover:bg-black/75"
        aria-label="Reset globe orientation"
        @click="resetView"
      >
        <RotateCcw class="size-3.5" aria-hidden="true" />
      </button>
    </div>

    <svg
      :viewBox="`0 0 ${VIEW_W} ${VIEW_H}`"
      class="block h-[480px] w-full cursor-grab active:cursor-grabbing"
      role="img"
      aria-label="3D Sovereign Fleet Globe"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @wheel="onWheel"
    >
      <defs>
        <radialGradient id="globe-ocean" cx="38%" cy="34%" r="68%">
          <stop offset="0%" stop-color="#13253e" />
          <stop offset="65%" stop-color="#091322" />
          <stop offset="100%" stop-color="#050a13" />
        </radialGradient>
        <radialGradient id="globe-atmo" cx="50%" cy="50%" r="50%">
          <stop offset="86%" stop-color="#22d3ee" stop-opacity="0" />
          <stop offset="96%" stop-color="#22d3ee" stop-opacity="0.16" />
          <stop offset="100%" stop-color="#10b981" stop-opacity="0" />
        </radialGradient>
      </defs>

      <!-- Atmospheric outer halo & ocean sphere -->
      <circle :cx="CX" :cy="CY" :r="radius * 1.07" fill="url(#globe-atmo)" />
      <circle
        :cx="CX"
        :cy="CY"
        :r="radius"
        fill="url(#globe-ocean)"
        stroke="rgba(56, 189, 248, 0.28)"
        stroke-width="1.2"
      />

      <!-- Lat/Lon Graticule -->
      <path :d="graticulePath" fill="none" stroke="rgba(148, 163, 184, 0.11)" stroke-width="0.75" />

      <!-- Natural Earth Landmasses -->
      <path
        :d="landPath"
        fill="rgba(30, 58, 95, 0.35)"
        stroke="rgba(125, 211, 252, 0.36)"
        stroke-width="0.9"
        stroke-linejoin="round"
      />

      <!-- Great-Circle Multi-Layer Arcs (VPN Hops / Latency Probes) -->
      <g>
        <path
          v-for="arc in projectedArcs"
          :key="arc.id"
          :d="arc.d"
          fill="none"
          :stroke="arc.color"
          :stroke-width="arc.kind === 'vpn' ? 1.85 : 1.35"
          :stroke-dasharray="arc.dashed ? '4 4' : undefined"
          stroke-linecap="round"
          opacity="0.82"
        />
      </g>

      <!-- Node & Cluster Pins -->
      <g>
        <g
          v-for="c in clusters"
          :key="c.id"
          :transform="`translate(${c.x.toFixed(1)}, ${c.y.toFixed(1)})`"
          class="cursor-pointer"
          tabindex="0"
          role="button"
          :aria-label="`${c.place}: ${c.nodes.length} nodes`"
          @click="onClusterClick(c, $event)"
          @pointerenter="hoveredClusterId = c.id"
          @pointerleave="hoveredClusterId === c.id && (hoveredClusterId = null)"
        >
          <!-- Group Membership Halo -->
          <circle
            v-if="showGroups && c.groupHex"
            :r="c.nodes.length > 1 ? 15 : 11"
            fill="none"
            :stroke="c.groupHex"
            stroke-width="1.75"
            opacity="0.75"
          />

          <!-- Main Cluster Marker -->
          <circle
            :r="c.nodes.length > 1 ? 10.5 : 6.5"
            :fill="c.tone === 'down' ? '#ef4444' : c.tone === 'warn' ? '#f59e0b' : '#10b981'"
            stroke="#06101b"
            stroke-width="1.8"
          />

          <text
            v-if="c.nodes.length > 1"
            y="3.5"
            text-anchor="middle"
            class="fill-slate-950 font-mono text-[10px] font-bold"
          >
            {{ c.nodes.length }}
          </text>

          <!-- Hosted Cloud Workload / Service Badge -->
          <g v-if="showWorkloads && c.workloadCount > 0" transform="translate(9, -9)">
            <rect x="-7" y="-6" width="14" height="12" rx="3" fill="#0ea5e9" stroke="#06101b" stroke-width="1" />
            <text y="3" text-anchor="middle" class="fill-slate-950 font-mono text-[8px] font-bold">
              {{ c.workloadCount }}
            </text>
          </g>
        </g>
      </g>
    </svg>

    <!-- Floating Hover Inspection Card -->
    <div
      v-if="hoveredCluster"
      class="pointer-events-none absolute bottom-3 left-3 z-20 max-w-xs rounded-lg border border-white/15 bg-slate-950/90 px-3 py-2 text-xs shadow-xl"
    >
      <div class="flex items-center justify-between gap-3">
        <span class="font-semibold text-white">{{ hoveredCluster.place }}</span>
        <span class="font-mono text-[11px] text-emerald-300">{{ hoveredCluster.nodes.length }} node(s)</span>
      </div>
      <div class="mt-1 space-y-0.5 font-mono text-[11px] text-slate-300">
        <div v-for="n in hoveredCluster.nodes.slice(0, 4)" :key="n.id" class="truncate">
          • {{ n.name || n.id }}
        </div>
        <div v-if="hoveredCluster.nodes.length > 4" class="text-slate-400">
          +{{ hoveredCluster.nodes.length - 4 }} more
        </div>
      </div>
      <div v-if="hoveredCluster.netBps > 0 || hoveredCluster.workloadCount > 0" class="mt-1.5 flex items-center gap-3 border-t border-white/10 pt-1 font-mono text-[10px] text-sky-300">
        <span v-if="hoveredCluster.netBps > 0">{{ formatBytesPerSec(hoveredCluster.netBps) }}</span>
        <span v-if="hoveredCluster.workloadCount > 0">{{ hoveredCluster.workloadCount }} workload(s)</span>
      </div>
    </div>
  </div>
</template>
