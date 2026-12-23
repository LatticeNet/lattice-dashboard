<script setup lang="ts">
/**
 * Where the fleet runs, as status clusters with counts (design 23, 4.1 and
 * 4.2). Home draws it as its one picture (`compact`: 78 N to 58 S in its own
 * shape, no pan or zoom, one link the page wraps it in); the Map page draws it
 * interactive, in whatever shape its area has.
 *
 * A cluster is coloured by its worst member (fleetMapModel.clusterTone) and
 * carries one red number, its members that need a hand (not reporting, or
 * with a failed service), so an offline node never hides under the green of
 * the twelve beside it. From mapLabelsModel's zoom on, a mark of one machine
 * has its name and main services written beside it where there is room. Marks keep their size on
 * screen as the map zooms; clusters are recomputed at every zoom, so they
 * split as the operator zooms in.
 *
 * On the Map page:
 *   - the world repeats sideways without end and always covers the area; pan,
 *     zoom and glide share one wrapping rule (fleetMapModel.wrapX). A mark is
 *     drawn once, in the copy that is on screen, so every mark that is seen
 *     answers, beside the page's panel rather than under it;
 *   - land and submarine cables are a canvas under the marks (MapBackdrop);
 *     marks and lines between machines are SVG over it;
 *   - the wheel and a pinch zoom at the pointer, a drag pans, a double click
 *     or double tap zooms in (with Shift, out);
 *   - a click on one node emits it (the page opens its sheet), a tap shows its
 *     card first; on a cluster a zoom can split, it zooms there; on a pile no
 *     zoom can split (GeoIP puts a city's nodes on one point), it spreads the
 *     pile out around its spot, each member a mark of its own on a leader
 *     line, first gliding a spot near the edge toward the middle so no line
 *     crosses a leg; a pile the area cannot hold apart is emitted for the page
 *     to list; a zoom, a pan or a new size folds a spread back;
 *   - the pointer or the keyboard focus on a mark shows what it is
 *     (FleetMapCard) and lights the lines that end in it while the rest step
 *     back; the pointer on a line does the same for that line;
 *   - the marks are one tab stop: arrow keys move to the nearest mark that
 *     way and bring it on screen, Enter or Space acts, Escape folds a spread
 *     back, + and - zoom and 0 fits the fleet; Tab goes on into the card. Page
 *     Down and Page Up go through every mark in one order, since an arrow never
 *     leads to a mark that others surround; the page's list of regions brings
 *     any one machine here with its card (showMachine);
 *   - a tap or a click on a line opens its card, and a machine's own card lists
 *     its lines;
 *   - with `arcs`, probe arcs run from the latency source to every place it
 *     probes, coloured by the last hour's p50 and dashed where loss is high.
 *
 * `inset` is what the page lays over the edges (its controls, its panel): the
 * map runs under them, and fits, glides and spreads stay clear of them.
 *
 * The map stays dark in both themes, like the map before it: the land, the
 * marks and their rings are drawn for a dark surface.
 */
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useElementSize, useMediaQuery } from "@vueuse/core";

import { WORLD_RINGS } from "@/lib/map/worldGeo";
import { useGlide } from "@/composables/useGlide";
import { cableAt, cablesOfHit, sameHit, type CableHit, type CableLayer } from "@/lib/map/mapData";
import { countryName } from "@/lib/fleet";
import { compareByAttention, nodeStatus } from "@/lib/nodeStatus";
import { cn } from "@/lib/utils";
import {
  FIT_MARGIN_PX,
  MARK_EDGE_PX,
  MAP_HEIGHT,
  MAP_WIDTH,
  NO_INSET,
  arcPairs,
  beyondStretch,
  cardBesideSpot,
  cardBesideSpread,
  centreOn,
  clampViewport,
  clusterAction,
  clusterArcTone,
  clusterPlace,
  clusterPoints,
  clusterRadius,
  clusterTone,
  copyOf,
  fitViewport,
  leadersClear,
  insideStretch,
  linePieces,
  linkCurve,
  markCircles,
  maxScaleFor,
  minScaleFor,
  nearestInDirection,
  project,
  pxPerDegree,
  reachFor,
  redNumber,
  ringPath,
  spreadBox,
  spreadCapacity,
  spreadSlots,
  stepMark,
  unrollPoints,
  viewportBetween,
  zoomAround,
  zoomToSplit,
  type ArcTone,
  type ClusterAction,
  type ClusterReach,
  type Frame,
  type Inset,
  type LinkCurve,
  type MapCluster,
  type MapDirection,
  type PxBox,
  type SpreadSlot,
  type Viewport,
} from "@/views/fleet/fleetMapModel";
import { LABELS_FROM_PX_PER_DEGREE, placeLabels } from "@/views/fleet/mapLabelsModel";
import { ARC_OPACITY, LINE_OPACITY, LIT_EXTRA_PX, connectionsOf, linkEmphasis, linkWidth, linksBetweenMarks, openFocus, type Connection, type LinkFocus, type MachineLink, type MarkLink } from "@/views/fleet/mapLinksModel";
import { hasAnswer } from "@/views/fleet/mapReadsModel";
import { servicesOf } from "@/views/fleet/mapServicesModel";
import type { FleetMapFacts, FleetMapNode } from "./fleetMapTypes";

import FleetMapMark from "./FleetMapMark.vue";

/** Home's picture never shows a card, a canvas or buttons, so they are chunks of their own; the Map page asks for them as it mounts. */
const loadCard = () => import("./FleetMapCard.vue");
const FleetMapCard = defineAsyncComponent(loadCard);
const MapBackdrop = defineAsyncComponent(() => import("./MapBackdrop.vue"));
const MapCableCard = defineAsyncComponent(() => import("./MapCableCard.vue"));
const MapZoomControls = defineAsyncComponent(() => import("./MapZoomControls.vue"));

export type { FleetMapNode } from "./fleetMapTypes";

/** A spread pile as the page needs it: its members and the box it covers, in px from the map's top left. */
export interface FleetMapSpread {
  ids: string[];
  box: { left: number; top: number; right: number; bottom: number };
}

const props = withDefaults(
  defineProps<{
    nodes: readonly FleetMapNode[];
    /** Home's picture: no pan or zoom, no focusable marks. */
    compact?: boolean;
    /** Nodes the page has open, drawn with a ring. */
    activeIds?: readonly string[];
    /** What the page read beside the node list, for the card and the arcs. */
    facts?: FleetMapFacts;
    /** Draw the probe arcs from the latency source. */
    arcs?: boolean;
    /** VPN lines between machines. */
    links?: readonly MachineLink[];
    /** Group halo hex colors keyed by node id. */
    groupColorsByNode?: ReadonlyMap<string, string>;
    showGroups?: boolean;
    /** Name the services beside the marks and count the failed ones into the red number (from `facts`). */
    showServices?: boolean;
    /** Submarine cables, once they are loaded and switched on. */
    cables?: CableLayer | null;
    /** The cable the page's list points at. */
    listedCable?: number | null;
    /** A member the page's list points at, drawn as if hovered. */
    highlightId?: string | null;
    /** The box the page's list of a spread's members covers, in px from the map's top left; a leg's card stays clear of it. */
    listBox?: PxBox | null;
    /** What the page lays over the map's edges, in px. */
    inset?: Inset;
    /** The strip along the map's bottom no card may cover, in px: the cables' credit is in it. */
    foot?: number;
  }>(),
  {
    compact: false,
    activeIds: () => [],
    facts: undefined,
    arcs: false,
    links: () => [],
    groupColorsByNode: undefined,
    showGroups: false,
    showServices: false,
    cables: null,
    listedCable: null,
    highlightId: null,
    listBox: null,
    inset: () => ({ left: 0, top: 0, right: 0, bottom: 0 }),
    foot: 0,
  },
);

const emit = defineEmits<{
  /** One node to open, or (when a pile is too big to spread in this area) the members to list. */
  select: [ids: string[], opener: Element];
  /** A pile spread out, or null once it folds back. */
  spread: [spread: FleetMapSpread | null];
  /** The member under the pointer, for the page's list. */
  hover: [id: string | null];
  /** VPN lines that could not be drawn at this zoom. */
  undrawn: [counts: { inside: number; offMap: number }];
}>();

const { t, locale } = useI18n();
if (!props.compact) void loadCard();

/** Screen radius, in px, inside which marks merge. */
const CLUSTER_PX = 18;
const MARK_PX = 7;
/** Room for a small pile between its middle and the edge of Home's picture. */
const HOME_EDGE_PX = 14;

const svg = ref<SVGSVGElement | null>(null);
const { width: svgWidth, height: svgHeight } = useElementSize(svg);
const measured = computed(() => svgWidth.value > 0 && svgHeight.value > 0);
/** The area, and on the Map page how far the view must reach: no machine is out of it for being far north or south. */
const frame = computed<Frame>(() => ({ width: svgWidth.value, height: svgHeight.value, reach: props.compact ? undefined : reachFor(points.value, clear.value) }));
/** The smallest zoom covers the area; the deepest is the same ground detail on a phone as on a desktop. */
const minScale = computed(() => minScaleFor(frame.value));
const maxScale = computed(() => maxScaleFor(frame.value));
/** Home's picture has nothing over it. */
const clear = computed<Inset>(() => (props.compact ? NO_INSET : props.inset));
/** The part of the area nothing lies over, as a frame of its own. */
const clearFrame = computed<Frame>(() => ({
  width: Math.max(1, svgWidth.value - clear.value.left - clear.value.right),
  height: Math.max(1, svgHeight.value - clear.value.top - clear.value.bottom),
}));

/** px = map units * scale + x or y. A new object per change: the backdrop repaints on it. */
const viewport = shallowRef<Viewport>({ scale: 1, x: 0, y: 0 });
/**
 * The zoom alone. Clusters live in map units, so a pan (a new viewport
 * object per frame) leaves them as they were; a computed on this value
 * re-runs only when the zoom changes.
 */
const zoomLevel = computed(() => viewport.value.scale);
/** The width of one copy of the world, in px. */
const world = computed(() => MAP_WIDTH * zoomLevel.value);

const located = computed(() =>
  props.nodes.filter((node) => typeof node.geo?.lat === "number" && typeof node.geo?.lon === "number"),
);

const points = computed(() => {
  const all = located.value.map((node) => {
    const at = project(node.geo!.lon!, node.geo!.lat!);
    // Home's picture cannot be moved: a machine past its edge is drawn at the edge, and its name says so (clusterLabel).
    const y = props.compact ? insideStretch(at.y, HOME_EDGE_PX / zoomLevel.value) : at.y;
    return { id: node.id, x: at.x, y, status: nodeStatus(node), failing: props.showServices && (props.facts?.services?.get(node.id)?.failed ?? 0) > 0 };
  });
  // Neighbours across the 180th meridian sit side by side; Home's picture is one world, where they do not.
  return props.compact ? all : unrollPoints(all);
});
const pointById = computed(() => new Map(points.value.map((point) => [point.id, point])));

/** A 44 px target where a finger is the pointer; just past the mark where a mouse is. */
const coarse = useMediaQuery("(pointer: coarse)");
const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
function hitRadius(count: number): number {
  return coarse.value ? 22 : clusterRadius(count, MARK_PX) + 4;
}

/** How far a cluster's centre target or mark reaches, in screen px (Home's picture has no target: the mark and half its stroke). */
function ownPx(count: number): number {
  return props.compact ? clusterRadius(count, MARK_PX) + 0.75 : hitRadius(count);
}

/**
 * What a cluster occupies on screen, in map units: its target or mark, and
 * the red number drawn at its upper right. Clusters whose circles
 * overlap merge, so no target sits on another and no number on a neighbour.
 */
function reachAt(scale: number): ClusterReach {
  return (count, red) => markCircles(count, red, ownPx(count)).map(({ dx, dy, r }) => ({ dx: dx / scale, dy: dy / scale, r: r / scale }));
}

/** How the map clusters at a zoom; the zoom that splits a cluster is searched with the same rule. */
function clusteringAt(scale: number) {
  return { radius: CLUSTER_PX / scale, reach: reachAt(scale) };
}

/**
 * Clusters in paint order: the biggest last, so it sits on top. A neighbour
 * painted later used to cover the centre of a 12-node cluster with its hit
 * circle, and a click on the "12" opened the neighbour instead.
 */
const clusters = computed<MapCluster[]>(() => {
  if (!measured.value) return [];
  const { radius, reach } = clusteringAt(zoomLevel.value);
  return clusterPoints(points.value, radius, reach).sort((a, b) => a.ids.length - b.ids.length || a.key.localeCompare(b.key));
});

const byId = computed(() => new Map(props.nodes.map((node) => [node.id, node])));
/** Home's land, as one path; the Map page's is a canvas. */
const landPath = props.compact ? WORLD_RINGS.map((ring) => ringPath(ring)).filter(Boolean).join(" ") : "";

/* --------------------------------- places --------------------------------- */

/**
 * Zoom space: px from where the world starts at the current zoom, the pan
 * left out. The marks, the spread and the lines are drawn in it inside one
 * group that the pan translates, so a drag changes that group's transform
 * rather than every mark's position, and nothing drawn from it is recomputed
 * while the map pans. At 500 nodes a pointermove re-patched every mark (4 to
 * 8 ms). A map point is placed in the copy of the world that is on screen.
 */
function zoomPx(x: number, y: number): { x: number; y: number } {
  return { x: x * zoomLevel.value + copyFor(x) * world.value, y: y * zoomLevel.value };
}
/** The copy of the world a map point is drawn in: beside the page's panel where there is one. */
function copyFor(x: number, viewX = viewport.value.x): number {
  return props.compact ? 0 : copyOf(x * zoomLevel.value, viewX, world.value, { left: clear.value.left, right: svgWidth.value - clear.value.right - (clear.value.right ? MARK_EDGE_PX / 2 : 0) });
}
/** Zoom space to px from the map's top left, the pan added. */
function panPx(at: { x: number; y: number }): { x: number; y: number } {
  return { x: at.x + viewport.value.x, y: at.y + viewport.value.y };
}
/** A map point in px from the map's top left. */
function framePx(x: number, y: number): { x: number; y: number } {
  return panPx(zoomPx(x, y));
}

/** Named from every member: a city, a country, or how many places. */
function placeOf(ids: readonly string[]): string {
  const where = clusterPlace(ids.map((id) => byId.value.get(id)?.geo));
  switch (where.kind) {
    case "city":
      return [where.city, where.country].filter(Boolean).join(", ");
    case "country":
      return countryName(where.country, locale.value);
    case "places":
      return t("fleet.map.cluster.places", { n: where.count });
    default:
      return "";
  }
}

function nameOf(id: string): string {
  return byId.value.get(id)?.name || id;
}

/** ", 7 services, 1 failed", for a mark's label; "" while the layer is off or nothing was reported. */
function servicesLabel(ids: readonly string[]): string {
  const held = props.showServices && props.facts?.services ? servicesOf(ids, props.facts.services) : undefined;
  if (!held) return "";
  const parts = held.machines && (held.total || held.complete) ? [t("fleet.map.card.pileServices", { n: held.total }, held.total)] : [];
  if (held.failed) parts.push(t("fleet.map.card.failed", { n: held.failed }));
  if (!held.complete) parts.push(t("fleet.services.coverage.reporting", { reporting: held.reporting, machines: held.machines }));
  if (held.withheld) parts.push(t("orders.withheld.servicesFleet", { n: held.withheld }, held.withheld));
  return `, ${parts.join(", ")}`;
}

function nodeLabel(id: string): string {
  return t("fleet.map.cluster.one", { name: nameOf(id), place: placeOf([id]) || t("fleet.map.cluster.somewhere") }) + servicesLabel([id]);
}

/* ------------------------------ pan and zoom ------------------------------ */

const glide = useGlide(reducedMotion);
/** Where the running glide ends, so a second click on + zooms on from there rather than from mid-glide. */
let animationTarget: Viewport | null = null;
/** False until the operator moves the map: until then it follows the fleet, the filters and the panel. */
let steered = false;

function stopAnimation(): void {
  glide.stop();
  animationTarget = null;
}

function setViewport(next: Viewport): void {
  stopAnimation();
  steered = true;
  viewport.value = clampViewport(next, maxScale.value, frame.value);
}

/**
 * Glide to a viewport in 240 ms, easing out; any wheel, drag, pinch or key
 * zoom stops it where it is and carries on from there. With reduced motion,
 * and in a page nobody sees, it is there at once (lib/glide).
 */
function animateTo(target: Viewport, done?: () => void): void {
  stopAnimation();
  const to = clampViewport(target, maxScale.value, frame.value);
  const from = { ...viewport.value };
  const still = Math.abs(from.scale / to.scale - 1) < 1e-3 && Math.abs(from.x - to.x) < 0.5 && Math.abs(from.y - to.y) < 0.5;
  if (still) {
    viewport.value = to;
    done?.();
    return;
  }
  animationTarget = to;
  glide.run(
    240,
    (t) => (viewport.value = t < 1 ? clampViewport(viewportBetween(from, to, 1 - Math.pow(1 - t, 3), frame.value), maxScale.value, frame.value) : to),
    () => {
      animationTarget = null;
      done?.();
    },
  );
}

/** Zoom by a factor around the middle of the clear area, or around a point in px; from the end of a glide still running. */
function zoomBy(factor: number, anchor?: { x: number; y: number }): void {
  steered = true;
  const base = animationTarget ?? viewport.value;
  const middle = { x: clear.value.left + clearFrame.value.width / 2, y: clear.value.top + clearFrame.value.height / 2 };
  animateTo(zoomAround(base, base.scale * factor, anchor ?? middle, maxScale.value, frame.value));
}

function fleetView(): Viewport {
  return fitViewport(points.value, maxScale.value, frame.value, clear.value);
}

/** Back to the view the map opens with; from here it follows the fleet again. */
function fitFleet(): void {
  steered = false;
  animateTo(fleetView());
}

/**
 * Bring one machine into view and put the focus on its mark, with that
 * machine's card: the page's list of regions names every machine, and this is
 * how one is reached without a pointer. As deep as gives it a mark of its own;
 * on a spot it shares, the card is still about it alone.
 */
function showMachine(id: string): void {
  const point = pointById.value.get(id);
  if (!point) return;
  steered = true;
  hideCard();
  collapseSpread(false, false);
  const cluster = clusters.value.find((entry) => entry.ids.includes(id));
  const members = (cluster?.ids ?? []).map((member) => pointById.value.get(member)).filter((member) => member !== undefined);
  const scale = zoomToSplit(members, clusteringAt, zoomLevel.value, maxScale.value) ?? zoomLevel.value;
  animateTo(centreOn(point.x, point.y, scale, maxScale.value, frame.value, clear.value), () => {
    const key = markOf.value.get(id);
    if (key) focusMarker(`c:${key}`, id);
  });
}

/** Bring some map points into view: a region, a cable. */
function showPoints(target: readonly { x: number; y: number }[]): void {
  if (!target.length) return;
  steered = true;
  hideCard();
  animateTo(fitViewport(target, maxScale.value, frame.value, clear.value, FIT_MARGIN_PX + 12));
}

// A new size keeps the middle of the map where it was; before the operator moved it, the fleet is fitted anew.
watch(
  [svgWidth, svgHeight],
  ([width, height], [oldWidth, oldHeight]) => {
    if (!measured.value) return;
    if (props.compact) {
      viewport.value = { scale: width / MAP_WIDTH, x: 0, y: 0 };
      return;
    }
    stopAnimation();
    if (!steered || !oldWidth || !oldHeight) {
      viewport.value = fleetView();
      return;
    }
    const { scale, x, y } = viewport.value;
    viewport.value = clampViewport({ scale, x: x + (width - oldWidth) / 2, y: y + (height - oldHeight) / 2 }, maxScale.value, frame.value);
  },
  { flush: "sync" },
);

/** What the opening view depends on besides the size: where the machines are. A poll that moves none leaves it alone. */
const placesKey = computed(() => points.value.map((point) => `${point.id}:${point.x.toFixed(2)}:${point.y.toFixed(2)}`).join());
watch([placesKey, () => JSON.stringify(clear.value)], ([, inset], [places, oldInset]) => {
  if (props.compact || steered || !measured.value || spread.value) return;
  // The first list lands in place; a filter or the panel glides.
  if (places === "" && inset === oldInset) viewport.value = fleetView();
  else animateTo(fleetView());
});

function svgPointAt(clientX: number, clientY: number): { x: number; y: number } {
  const rect = svg.value?.getBoundingClientRect();
  return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
}

/**
 * The wheel zooms at the pointer: a notch of a mouse wheel is about x1.28,
 * a trackpad pinch (which the browser sends as a wheel with Ctrl) follows
 * the fingers. A sideways trackpad swipe pans. The page does not scroll under
 * this map, so the wheel is always the map's.
 */
function onWheel(event: WheelEvent): void {
  if (props.compact) return;
  event.preventDefault();
  const pinch = event.ctrlKey || event.metaKey;
  const current = viewport.value;
  if (!pinch && Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
    hideCard();
    setViewport({ ...current, x: current.x - event.deltaX });
    return;
  }
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
  const next = current.scale * Math.exp(-event.deltaY * unit * (pinch ? 0.01 : 0.0025));
  hideCard();
  setViewport(zoomAround(current, next, svgPointAt(event.clientX, event.clientY), maxScale.value, frame.value));
}

type Gesture =
  | { kind: "press"; pointerId: number; clientX: number; clientY: number; from: Viewport; moved: boolean; onMark: boolean }
  | { kind: "pinch"; ids: [number, number]; distance: number; mid: { x: number; y: number }; from: Viewport };

const pointers = new Map<number, { x: number; y: number }>();
let gesture: Gesture | null = null;
const panning = ref(false);
let suppressClickUntil = 0;
let lastTap: { at: number; x: number; y: number } | null = null;

function pinchFrom(ids: [number, number]): Gesture {
  const a = pointers.get(ids[0])!;
  const b = pointers.get(ids[1])!;
  return {
    kind: "pinch",
    ids,
    distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    mid: svgPointAt((a.x + b.x) / 2, (a.y + b.y) / 2),
    from: { ...viewport.value },
  };
}

function onPointerDown(event: PointerEvent): void {
  if (props.compact || (event.pointerType === "mouse" && event.button !== 0)) return;
  stopAnimation();
  // A primary pointer going down means no other is: drop any whose release was missed outside the map.
  if (event.isPrimary) pointers.clear();
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (pointers.size === 2) {
    const ids = [...pointers.keys()] as [number, number];
    for (const id of ids) svg.value?.setPointerCapture?.(id);
    gesture = pinchFrom(ids);
    hideCard();
    return;
  }
  if (pointers.size > 2) return;
  gesture = {
    kind: "press",
    pointerId: event.pointerId,
    clientX: event.clientX,
    clientY: event.clientY,
    from: { ...viewport.value },
    moved: false,
    onMark: !!(event.target as Element | null)?.closest?.("[data-marker]"),
  };
}

function onPointerMove(event: PointerEvent): void {
  if (!pointers.has(event.pointerId)) {
    pointAtCable(event);
    return;
  }
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (gesture?.kind === "pinch") {
    const a = pointers.get(gesture.ids[0]);
    const b = pointers.get(gesture.ids[1]);
    if (!a || !b) return;
    const mid = svgPointAt((a.x + b.x) / 2, (a.y + b.y) / 2);
    // The map point that was under the fingers' middle stays under it as they move and spread.
    const worldX = (gesture.mid.x - gesture.from.x) / gesture.from.scale;
    const worldY = (gesture.mid.y - gesture.from.y) / gesture.from.scale;
    const next = Math.max(minScale.value, Math.min(maxScale.value, gesture.from.scale * (Math.hypot(a.x - b.x, a.y - b.y) / gesture.distance)));
    setViewport({ scale: next, x: mid.x - worldX * next, y: mid.y - worldY * next });
    return;
  }
  if (gesture?.kind !== "press" || gesture.pointerId !== event.pointerId) return;
  const dx = event.clientX - gesture.clientX;
  const dy = event.clientY - gesture.clientY;
  if (!gesture.moved) {
    if (Math.abs(dx) + Math.abs(dy) <= 4) return;
    gesture.moved = true;
    // Captured only once it is a drag, so a press that stays put is a click on the mark under it.
    svg.value?.setPointerCapture?.(event.pointerId);
    panning.value = true;
    hideCard();
  }
  setViewport({ scale: gesture.from.scale, x: gesture.from.x + dx, y: gesture.from.y + dy });
}

function onPointerUp(event: PointerEvent): void {
  if (!pointers.has(event.pointerId)) return;
  pointers.delete(event.pointerId);
  if (svg.value?.hasPointerCapture?.(event.pointerId)) svg.value.releasePointerCapture(event.pointerId);
  const ended = gesture;
  if (ended?.kind === "pinch") {
    suppressClickUntil = Date.now() + 250;
    // One finger stays down: it carries on as a pan from here, never a tap.
    const [rest] = [...pointers.entries()];
    gesture = rest
      ? { kind: "press", pointerId: rest[0], clientX: rest[1].x, clientY: rest[1].y, from: { ...viewport.value }, moved: true, onMark: false }
      : null;
    panning.value = !!rest;
    if (rest) svg.value?.setPointerCapture?.(rest[0]);
    return;
  }
  if (ended?.kind !== "press" || ended.pointerId !== event.pointerId) return;
  gesture = null;
  panning.value = false;
  if (ended.moved) {
    suppressClickUntil = Date.now() + 180;
    return;
  }
  if (event.type === "pointercancel" || ended.onMark) return;
  onBackgroundTap(event);
}

/**
 * A tap on open map: it folds a spread back, puts the card away and, on a
 * cable, says which one; a second one within 300 ms and 24 px zooms in there
 * (with Shift, out).
 */
function onBackgroundTap(event: PointerEvent): void {
  const now = Date.now();
  const previous = lastTap;
  if (previous && now - previous.at < 300 && Math.hypot(event.clientX - previous.x, event.clientY - previous.y) < 24) {
    lastTap = null;
    hideCard();
    zoomBy(event.shiftKey ? 1 / 2 : 2, svgPointAt(event.clientX, event.clientY));
    return;
  }
  lastTap = { at: now, x: event.clientX, y: event.clientY };
  const target = event.target as Element | null;
  const link = target?.closest?.("[data-link]")?.getAttribute("data-link");
  const arc = target?.closest?.("[data-arc]")?.getAttribute("data-arc");
  hideCard();
  if (spread.value) collapseSpread(false);
  else if (link || arc) {
    // A finger has no hover: the tap shows the line's card, which stays until the next one.
    linePointer.value = svgPointAt(event.clientX, event.clientY);
    tapped.value = link ? { kind: "link", key: link } : { kind: "arc", key: arc! };
  } else pointAtCable(event);
}

/* --------------------------------- cables --------------------------------- */

const cableHit = shallowRef<CableHit | null>(null);
/** Where the pointer was when it met the cable, in px from the map's top left: the card goes beside it. */
const cablePointer = ref({ x: 0, y: 0 });

/** The cable or landing point under the pointer, when no mark or line is: those lie over it. */
function pointAtCable(event: PointerEvent): void {
  if (props.compact) return;
  let hit: CableHit | null = null;
  if (props.cables && !spread.value && !(event.target as Element | null)?.closest?.("[data-marker], [data-link], [data-arc]")) {
    const at = svgPointAt(event.clientX, event.clientY);
    const { scale, x, y } = viewport.value;
    hit = cableAt(props.cables, (at.x - x) / scale, (at.y - y) / scale, (event.pointerType === "touch" ? 16 : 6) / scale);
    if (hit && !sameHit(hit, cableHit.value)) cablePointer.value = at;
  }
  if (!sameHit(hit, cableHit.value)) cableHit.value = hit;
}

function onMapLeave(event: PointerEvent): void {
  // A finger that lifts also leaves; its card stays until the next tap.
  if (event.pointerType !== "touch") cableHit.value = null;
}

watch(() => props.cables, () => (cableHit.value = null));

const litCables = computed<ReadonlySet<number>>(() => {
  if (!props.cables) return new Set();
  const lit = new Set(cablesOfHit(props.cables, cableHit.value));
  if (props.listedCable != null) lit.add(props.listedCable);
  return lit;
});

/* --------------------------------- spread --------------------------------- */

interface Spread {
  key: string;
  /** Members in slot order, worst first. */
  ids: string[];
  /** The shared spot, in map units. */
  x: number;
  y: number;
  /** The view and the size it was laid out for: a zoom, a pan or a new size folds it. */
  view: Viewport;
  frame: Frame;
  slots: SpreadSlot[];
}

const spread = shallowRef<Spread | null>(null);
/** False while the legs sit on the spot (just opened, or folding back), so the move out and in is a transition. */
const spreadOpen = ref(false);
/** Which opening the pending frame belongs to: a spread folded or replaced before it lands stays shut. */
let spreadSeq = 0;
/** The frame an opening waits for, 0 when none. */
let spreadFrame = 0;
function dropSpreadFrame(): void {
  if (spreadFrame) cancelAnimationFrame(spreadFrame);
  spreadFrame = 0;
}
watch(reducedMotion, (reduced) => {
  if (!reduced || !spreadFrame) return;
  dropSpreadFrame();
  spreadOpen.value = !!spread.value;
});
let foldTimer: ReturnType<typeof setTimeout> | undefined;

const legHit = computed(() => (coarse.value ? 22 : hitRadius(1)));
const legSpacing = computed(() => (coarse.value ? 46 : 26));
/** Leader lines keep this far from every other leg's mark: its radius, half its stroke and a hair. */
const LEADER_CLEARANCE = MARK_PX + 1;

/** A point in px from the map's top left, seen from the top left of the clear area. */
function inClear(at: { x: number; y: number }): { x: number; y: number } {
  return { x: at.x - clear.value.left, y: at.y - clear.value.top };
}

/** Where a spread's legs go around a spot at `anchor` (px from the map's top left), or undefined when the clear area cannot hold them. */
function slotsAt(count: number, anchor: { x: number; y: number }): SpreadSlot[] | undefined {
  return spreadSlots(count, inClear(anchor), clearFrame.value, legSpacing.value, legHit.value + 1, LEADER_CLEARANCE);
}

/** The view that brings a cluster's spot as near the middle of the clear area as the poles allow at this zoom. */
function centredOn(at: { x: number; y: number }): Viewport {
  return centreOn(at.x, at.y, zoomLevel.value, maxScale.value, frame.value, clear.value);
}

/** Whether a pile could spread once its spot sits where centredOn puts it; independent of the pan, so labels need not follow it. */
function spreadFits(cluster: MapCluster): boolean {
  const view = centredOn(cluster);
  // Sideways the spot always reaches the middle; up and down the map's edge may keep it from it.
  const anchor = { x: clear.value.left + clearFrame.value.width / 2, y: view.y + cluster.y * view.scale };
  // Capacity only: clearance never turns a fit into a miss.
  return spreadCapacity(inClear(anchor), clearFrame.value, legSpacing.value, legHit.value + 1) >= cluster.ids.length;
}

function membersInOrder(ids: readonly string[]): string[] {
  return ids
    .map((id) => byId.value.get(id))
    .filter((node): node is FleetMapNode => !!node)
    .sort((a, b) => compareByAttention(a, b) || (a.name || a.id).localeCompare(b.name || b.id))
    .map((node) => node.id);
}

/**
 * Spread a pile out around its spot; false when this area cannot hold its
 * members apart. From the keyboard, focus moves to the first leg; from a
 * click or a tap it rests on the map itself, so Escape and the arrow keys
 * still work without a focus ring appearing on a leg nobody chose.
 */
function openSpread(cluster: MapCluster, fromKeyboard: boolean): boolean {
  const ids = membersInOrder(cluster.ids);
  const anchor = framePx(cluster.x, cluster.y);
  const slots = slotsAt(ids.length, anchor);
  if (!slots) return false;
  clearTimeout(foldTimer);
  // The panel may move under an open spread; the map must not follow it.
  steered = true;
  spread.value = { key: cluster.key, ids, x: cluster.x, y: cluster.y, view: viewport.value, frame: frame.value, slots };
  spreadOpen.value = false;
  const seq = ++spreadSeq;
  hideCard();
  emit("spread", { ids, box: spreadBox(anchor, slots, legHit.value) });
  dropSpreadFrame();
  if (glide.still()) spreadOpen.value = true;
  // Two frames: the legs paint on the spot first, so moving out is a transition.
  else
    spreadFrame = requestAnimationFrame(() => {
      spreadFrame = requestAnimationFrame(() => {
        spreadFrame = 0;
        spreadOpen.value = seq === spreadSeq && !!spread.value;
      });
    });
  if (fromKeyboard) focusMarker(`n:${ids[0]}`);
  else {
    focusKey.value = `n:${ids[0]}`;
    svg.value?.focus({ preventScroll: true });
  }
  return true;
}

/**
 * Fold the spread back onto its spot; focus returns to the pile when asked.
 * The page's member list closes at once, so focus that was in it moves to
 * the map straight away, and to the pile once the legs are back on it,
 * never left on the page's body in between.
 */
function collapseSpread(returnFocus: boolean, animate = true): void {
  const open = spread.value;
  if (!open) return;
  spreadSeq += 1;
  dropSpreadFrame();
  spreadOpen.value = false;
  if (returnFocus && svg.value && !svg.value.contains(document.activeElement)) svg.value.focus({ preventScroll: true });
  emit("spread", null);
  clearTimeout(foldTimer);
  const finish = () => {
    if (spread.value !== open) return;
    spread.value = null;
    if (returnFocus) focusMarker(`c:${open.key}`);
  };
  if (!animate || glide.still()) finish();
  else foldTimer = setTimeout(finish, 200);
}

// A zoom or a new size moves every other mark, so a spread folds at once rather than float over a new layout. A pan
// folds it too: its slots were fitted to the area where it opened, and the page's list beside it stays where it was.
watch([viewport, frame], ([view, size]) => {
  const open = spread.value;
  if (!open) return;
  const moved = Math.abs(open.view.scale / view.scale - 1) > 1e-3 || Math.abs(open.view.x - view.x) > 0.5 || Math.abs(open.view.y - view.y) > 0.5;
  if (moved || Math.abs(open.frame.width - size.width) > 0.5 || Math.abs(open.frame.height - size.height) > 0.5) collapseSpread(false, false);
});

// A member gone from the list leaves its leg empty; under two left, there is nothing to spread.
watch(byId, (nodes) => {
  const open = spread.value;
  if (open && open.ids.filter((id) => nodes.has(id)).length < 2) collapseSpread(false, false);
});

onBeforeUnmount(() => {
  clearTimeout(foldTimer);
  dropSpreadFrame();
});

/** Clusters drawn as marks: all of them but the one spread out. */
const visibleClusters = computed(() => (spread.value ? clusters.value.filter((cluster) => cluster.key !== spread.value!.key) : clusters.value));

/**
 * Which copy of the world each cluster is drawn in, as one string: it changes
 * only when a mark crosses the edge, so a pan frame that moves none past it
 * leaves every mark as it was.
 */
const markCopies = computed(() => clusters.value.map((cluster) => copyFor(cluster.x)).join());
const copyByKey = computed(() => {
  const copies = markCopies.value.split(",");
  return new Map(clusters.value.map((cluster, index) => [cluster.key, Number(copies[index]) || 0]));
});

/** The drawn marks with their places in zoom space. */
const marks = computed(() =>
  visibleClusters.value.map((cluster) => ({
    cluster,
    x: cluster.x * zoomLevel.value + (copyByKey.value.get(cluster.key) ?? 0) * world.value,
    y: cluster.y * zoomLevel.value,
  })),
);

/** Names beside the marks of one machine, the machines that need a hand first (mapLabelsModel). None while a pile is spread over them. */
const nameLabels = computed(() => {
  if (props.compact || spread.value || pxPerDegree(zoomLevel.value) < LABELS_FROM_PX_PER_DEGREE) return [];
  const byNeed = [...marks.value].sort((a, b) => b.cluster.trouble - a.cluster.trouble || a.cluster.key.localeCompare(b.cluster.key));
  return placeLabels(
    byNeed.map(({ cluster, x, y }) => {
      const only = cluster.ids.length === 1 ? cluster.ids[0]! : undefined;
      const radius = clusterRadius(cluster.ids.length, MARK_PX) + (redNumber(cluster) ? 6 : 2);
      // The latency source has its name drawn with the arcs.
      if (!only || cluster.key === sourceKey.value) return { key: cluster.key, x, y, radius };
      return { key: cluster.key, x, y, radius, name: nameOf(only), services: props.showServices ? props.facts?.services?.get(only)?.label : undefined };
    }),
  );
});

/** The spread's spot in zoom space. It folds when the map moves, so it is worked out once per opening. */
const spreadSpot = computed(() => (spread.value ? { x: spread.value.x * zoomLevel.value + copyFor(spread.value.x, spread.value.view.x) * world.value, y: spread.value.y * zoomLevel.value } : undefined));

/** The spread's legs: member, slot, and where the leg's mark is in zoom space. */
const legs = computed(() => {
  const open = spread.value;
  const spot = spreadSpot.value;
  if (!open || !spot) return [];
  return open.ids
    .map((id, index) => ({ id, slot: open.slots[index]!, node: byId.value.get(id) }))
    .filter((leg): leg is { id: string; slot: SpreadSlot; node: FleetMapNode } => !!leg.node)
    .map((leg) => ({ ...leg, at: { x: spot.x + leg.slot.dx, y: spot.y + leg.slot.dy } }));
});

/* ---------------------------- clicks and the keys ---------------------------- */

type Action = ClusterAction["action"];

/**
 * What a click on each drawn cluster does (fleetMapModel.clusterAction),
 * worked out once per zoom rather than on every render: the labels and the
 * card read it, and at 500 nodes working it out per render cost a frame.
 * It reads the zoom alone, never the pan, so a drag leaves it as it was.
 */
const actions = computed(() => {
  const byKey = new Map<string, ClusterAction>();
  if (props.compact) return byKey;
  // Room for a whole target at the edge.
  const margin = hitRadius(1) + 6;
  for (const cluster of clusters.value) {
    const members = cluster.ids.length > 1 ? cluster.ids.map((id) => pointById.value.get(id)).filter((point) => point !== undefined) : [];
    byKey.set(
      cluster.key,
      cluster.ids.length > 1
        ? clusterAction(members, clusteringAt, zoomLevel.value, maxScale.value, margin, () => spreadFits(cluster), frame.value, clear.value)
        : { action: "open" },
    );
  }
  return byKey;
});

function actionFor(cluster: MapCluster): ClusterAction {
  return actions.value.get(cluster.key) ?? { action: cluster.ids.length === 1 ? "open" : "list" };
}

/**
 * One machine was chosen. With a mouse or the keyboard its card has been on
 * screen already, so the page opens it; a finger has no hover, so the first
 * tap shows the card, with its services and an Open button, and a second tap
 * on the mark opens it.
 */
function chooseNode(id: string, hot: Hot, opener: Element, fromKeyboard: boolean): void {
  if (coarse.value && !fromKeyboard && !sameHot(tapped.value, hot)) {
    hideCard();
    tapped.value = hot;
    return;
  }
  hideCard();
  emit("select", [id], opener);
}

function activateCluster(cluster: MapCluster, opener: Element, fromKeyboard = false): void {
  if (props.compact || Date.now() < suppressClickUntil) return;
  const shown = fromKeyboard && focused.value?.kind === "cluster" ? focused.value.id : undefined;
  if (shown && cluster.ids.includes(shown)) {
    // The card is about one machine of the pile (showMachine), and says that Enter opens it.
    hideCard();
    emit("select", [shown], opener);
    return;
  }
  const plan = actionFor(cluster);
  if (plan.action === "open") {
    chooseNode(cluster.ids[0]!, { kind: "cluster", key: cluster.key }, opener, fromKeyboard);
    return;
  }
  hideCard();
  if (plan.action === "zoom") {
    const wasFocused = opener.contains(document.activeElement);
    steered = true;
    animateTo(plan.view, () => {
      // The pile split under the focus: move it to the mark nearest where the pile was.
      if (wasFocused) focusNearest(zoomPx(cluster.x, cluster.y));
    });
    return;
  }
  if (plan.action === "spread") {
    const here = slotsAt(cluster.ids.length, framePx(cluster.x, cluster.y));
    const centred = centredOn(cluster);
    const canGlide = Math.abs(centred.x - viewport.value.x) > 0.5 || Math.abs(centred.y - viewport.value.y) > 0.5;
    if (here && (leadersClear(here, LEADER_CLEARANCE) || !canGlide) && openSpread(cluster, fromKeyboard)) return;
    if (canGlide) {
      // Near the edge the legs crowd to one side, so a leader line crosses a leg or they do not fit at all:
      // glide the spot toward the middle, then spread it there.
      steered = true;
      animateTo(centred, () => {
        if (!openSpread(cluster, fromKeyboard)) emit("select", membersInOrder(cluster.ids), opener);
      });
      return;
    }
  }
  emit("select", membersInOrder(cluster.ids), opener);
}

function activateLeg(id: string, opener: Element, fromKeyboard = false): void {
  if (Date.now() < suppressClickUntil) return;
  chooseNode(id, { kind: "node", id }, opener, fromKeyboard);
}

/** Open on the card a tap showed. */
function openFromCard(): void {
  const id = card.value?.nodes[0]?.id;
  const from = hot.value;
  if (!id || !from) return;
  const opener = svg.value?.querySelector(`[data-marker="${CSS.escape(from.kind === "node" ? `n:${from.id}` : `c:${from.key}`)}"]`);
  hideCard();
  emit("select", [id], opener ?? svg.value!);
}

/**
 * The compact map sits inside a link to the Map page, so a click on a mark
 * has to reach that link; only the interactive map keeps it to itself.
 */
function onClusterClick(cluster: MapCluster, event: MouseEvent): void {
  if (props.compact) return;
  event.stopPropagation();
  activateCluster(cluster, event.currentTarget as Element);
}

/**
 * Every mark the keys can reach, in zoom space (the pan moves them all
 * alike, so directions and distances hold without it); a spread's legs alone
 * while one is open.
 */
const markers = computed(() => {
  if (legs.value.length) return legs.value.map((leg) => ({ key: `n:${leg.id}`, ...leg.at }));
  return marks.value.map(({ cluster, x, y }) => ({ key: `c:${cluster.key}`, x, y }));
});

/** The one mark in the tab order: the last one focused while it is still drawn, else the leftmost on screen. */
const focusKey = ref<string | null>(null);
const tabKey = computed(() => {
  const list = markers.value;
  if (focusKey.value && list.some((marker) => marker.key === focusKey.value)) return focusKey.value;
  return [...list].sort((a, b) => a.x - b.x || a.y - b.y)[0]?.key;
});

/**
 * Bring a mark the keyboard reached into the clear area when it lies off
 * screen or under the page's controls: the smallest zoom does not show the
 * whole world, so the next mark may be past the edge.
 */
function bringIntoView(key: string): void {
  if (spread.value) return;
  const marker = markers.value.find((entry) => entry.key === key);
  if (!marker) return;
  const at = inClear(panPx(marker));
  const room = 24;
  if (at.x >= room && at.x <= clearFrame.value.width - room && at.y >= room && at.y <= clearFrame.value.height - room) return;
  steered = true;
  animateTo(centredOn({ x: marker.x / zoomLevel.value, y: marker.y / zoomLevel.value }));
}

/**
 * Move focus to a mark. A mark that already holds focus fires no focus
 * event: after Enter zoomed a pile whose key survived the zoom, Vue kept the
 * same element and the ring never came back. Its focus state is noted here
 * as the focus event would have. With `machine`, the card is about that one
 * of the mark's machines, and is there whatever moved the focus.
 */
function focusMarker(key: string, machine?: string): void {
  focusKey.value = key;
  void nextTick(() => {
    const element = svg.value?.querySelector<SVGElement>(`[data-marker="${CSS.escape(key)}"]`);
    if (!element) return;
    element.focus({ preventScroll: true });
    if (element !== document.activeElement) return;
    if (machine) {
      keyFocus.value = hotOf(key);
      focused.value = { kind: "cluster", key: key.slice(2), id: machine };
    } else noteFocus(element, key);
  });
}

/** The next or the previous mark in the one order that holds them all: a spread's legs as they lie, else west to east. */
function stepTo(from: string | undefined, by: 1 | -1): void {
  const open = legs.value.map((leg) => `n:${leg.id}`);
  const next = open.length
    ? open[(Math.max(0, open.indexOf(from ?? "")) + by + open.length) % open.length]
    : stepMark(from, clusters.value.map((cluster) => ({ key: `c:${cluster.key}`, x: cluster.x % MAP_WIDTH, y: cluster.y })), by);
  if (next) focusMarker(next);
}
const PAGES: Record<string, 1 | -1> = { PageDown: 1, PageUp: -1 };

/** Focus the mark nearest a point in zoom space. */
function focusNearest(at: { x: number; y: number }): void {
  let best: string | undefined;
  let bestDistance = Infinity;
  for (const marker of markers.value) {
    const distance = Math.hypot(marker.x - at.x, marker.y - at.y);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = marker.key;
    }
  }
  if (best) focusMarker(best);
}

const ARROWS: Record<string, MapDirection> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

function onMarkerKeydown(event: KeyboardEvent, key: string, activate: () => void): void {
  const direction = ARROWS[event.key];
  if (direction) {
    event.preventDefault();
    event.stopPropagation();
    const from = markers.value.find((marker) => marker.key === key);
    if (!from) return;
    const next = nearestInDirection(from, markers.value.filter((marker) => marker.key !== key), direction);
    if (next) focusMarker(next);
    return;
  }
  if (PAGES[event.key]) {
    event.preventDefault();
    event.stopPropagation();
    stepTo(key, PAGES[event.key]!);
    return;
  }
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    event.stopPropagation();
    activate();
    return;
  }
  if (event.key === "Escape" && (spread.value || card.value)) {
    event.preventDefault();
    event.stopPropagation();
    if (spread.value) collapseSpread(true);
    else hideCard();
  }
}

/**
 * + and - zoom around the focused mark (or the middle), 0 fits the fleet.
 * With the map itself focused (after a click spread a pile), Escape folds
 * the spread back and an arrow key steps onto the marks.
 */
function onMapKeydown(event: KeyboardEvent): void {
  if (props.compact || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.target === svg.value) {
    if (event.key === "Escape" && spread.value) {
      event.preventDefault();
      collapseSpread(true);
      return;
    }
    if (ARROWS[event.key] && tabKey.value) {
      event.preventDefault();
      focusMarker(tabKey.value);
      return;
    }
    if (PAGES[event.key]) {
      event.preventDefault();
      stepTo(focusKey.value ?? undefined, PAGES[event.key]!);
      return;
    }
  }
  const focused = (event.target as Element | null)?.closest?.("[data-marker]")?.getAttribute("data-marker");
  const marker = markers.value.find((entry) => entry.key === focused);
  const anchor = marker ? panPx(marker) : undefined;
  if (event.key === "+" || event.key === "=") zoomBy(1.6, anchor);
  else if (event.key === "-" || event.key === "_") zoomBy(1 / 1.6, anchor);
  else if (event.key === "0") fitFleet();
  else return;
  event.preventDefault();
}

/* ---------------------------------- card ---------------------------------- */

/** `id`: the one machine of the mark the card is about. */
type Hot = { kind: "cluster"; key: string; id?: string } | { kind: "node"; id: string } | { kind: "arc"; key: string } | { kind: "link"; key: string };

const hovered = ref<Hot | null>(null);
/** The mark whose card the keyboard's focus shows; put away with the card (a wheel zoom, a pan) while focus stays. */
const focused = ref<Hot | null>(null);
/** The mark a finger tapped: its card stays until the next tap. */
const tapped = ref<Hot | null>(null);
/**
 * The mark holding the keyboard's focus, for its ring: set on focus, cleared
 * on blur only. Kept apart from the card, which a zoom puts away while the
 * focus stays, so the ring never vanishes from a mark that still has focus.
 */
const keyFocus = ref<Hot | null>(null);
/** Where the pointer met a line, in px from the map's top left: its card goes there, a line has no spot of its own. */
const linePointer = ref({ x: 0, y: 0 });
const cardBox = ref<HTMLElement | null>(null);
let hideTimer: ReturnType<typeof setTimeout> | undefined;

function hotOf(markerKey: string): Hot {
  return markerKey.startsWith("n:") ? { kind: "node", id: markerKey.slice(2) } : { kind: "cluster", key: markerKey.slice(2) };
}

function sameHot(a: Hot | null, b: Hot): boolean {
  if (!a || a.kind !== b.kind) return false;
  return a.kind === "node" ? a.id === (b as { id: string }).id : a.key === (b as { key: string }).key;
}

function onMarkEnter(event: PointerEvent, hot: Hot): void {
  if (props.compact || (event.pointerType !== "mouse" && event.pointerType !== "pen") || panning.value) return;
  clearTimeout(hideTimer);
  if (hot.kind === "link") linePointer.value = svgPointAt(event.clientX, event.clientY);
  hovered.value = hot;
  emit("hover", hot.kind === "node" ? hot.id : null);
}

/** A short grace, so the pointer can cross from one leg to the next without the card blinking, and from a mark onto its card. */
function onMarkLeave(): void {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    hovered.value = null;
    emit("hover", null);
  }, 140);
}

/** The pointer is on the card: it stays. */
function clearCardTimer(): void {
  clearTimeout(hideTimer);
}

/** The keyboard's focus shows a ring and the same card the pointer does; a click's focus shows neither. */
function noteFocus(element: Element, key: string): void {
  focusKey.value = key;
  if (!element.matches(":focus-visible")) return;
  keyFocus.value = hotOf(key);
  focused.value = hotOf(key);
  bringIntoView(key);
}

function onMarkFocus(event: FocusEvent, key: string): void {
  noteFocus(event.target as Element, key);
}

function onMarkBlur(event: FocusEvent): void {
  keyFocus.value = null;
  // Tab from a mark goes into its card, which has to stay for that.
  if (!cardBox.value?.contains(event.relatedTarget as Element | null)) focused.value = null;
}

function onCardFocusOut(event: FocusEvent): void {
  if (!cardBox.value?.contains(event.relatedTarget as Element | null)) focused.value = null;
}

/** Escape in the card goes back to the mark it is about. */
function onCardEscape(): void {
  const hot = focused.value;
  if (hot) focusMarker(hot.kind === "node" ? `n:${hot.id}` : `c:${hot.key}`, hot.kind === "cluster" ? hot.id : undefined);
  else hideCard();
}

// A focused mark that is no longer drawn (folded into a spread, merged by a zoom) loses its ring and card with it.
watch(markers, (list) => {
  const held = keyFocus.value;
  if (!held) return;
  const key = held.kind === "node" ? `n:${held.id}` : `c:${held.key}`;
  if (!list.some((marker) => marker.key === key)) {
    keyFocus.value = null;
    focused.value = null;
  }
});

function hideCard(): void {
  clearTimeout(hideTimer);
  hovered.value = null;
  focused.value = null;
  tapped.value = null;
  cableHit.value = null;
}

onBeforeUnmount(() => clearTimeout(hideTimer));

const hot = computed(() => hovered.value ?? focused.value ?? tapped.value);

function isHot(target: Hot): boolean {
  if (target.kind === "node" && props.highlightId === target.id) return true;
  return sameHot(hovered.value, target) || sameHot(focused.value, target) || sameHot(tapped.value, target);
}

function isActive(ids: readonly string[]): boolean {
  return ids.some((id) => props.activeIds.includes(id));
}

/** The ring around a mark: solid and thicker for the keyboard's focus, solid for an open node, faint for the pointer. */
function ringFor(ids: readonly string[], target: Hot): { cls: string; width: number } | undefined {
  if (sameHot(keyFocus.value, target)) return { cls: "stroke-white", width: 2.5 };
  if (isActive(ids)) return { cls: "stroke-white", width: 1.5 };
  if (isHot(target)) return { cls: "stroke-white/60", width: 1.5 };
  return undefined;
}

const HINT: Record<Action, string> = {
  open: "fleet.map.card.hintOpen",
  zoom: "fleet.map.card.hintZoom",
  spread: "fleet.map.card.hintSpread",
  list: "fleet.map.card.hintList",
};

/** The card's width (FleetMapCard is w-72) and a generous height for a node's card, for placing it before it is laid out. */
const CARD_W = 288;
const CARD_H = 330;
/** What stays free of cards along the bottom: at least the clear area's own edge. */
const cardFoot = computed(() => Math.max(clear.value.bottom, props.foot));

/** On a phone the card lies along the bottom of the clear area, under the thumb, instead of beside the mark. */
const docked = computed(() => clearFrame.value.width < CARD_W * 2);

/** A card beside a spot (fleetMapModel.cardBesideSpot), or docked on a phone. */
function besideSpot(at: { x: number; y: number }, reach: number): Record<string, string> {
  if (docked.value) return dockedStyle();
  const place = cardBesideSpot(at, reach, frame.value, clear.value, CARD_W, cardFoot.value);
  return Object.fromEntries(Object.entries(place).map(([side, px]) => [side, `${px}px`]));
}

function dockedStyle(): Record<string, string> {
  return { left: `${clear.value.left + 8}px`, width: `${clearFrame.value.width - 16}px`, bottom: `${cardFoot.value + 8}px`, maxHeight: `${Math.max(160, clearFrame.value.height * 0.6)}px` };
}

interface CardView {
  mode: "node" | "pile" | "arc" | "link";
  nodes: FleetMapNode[];
  place: string;
  hint: string;
  style: Record<string, string>;
  connections?: { rows: Connection[]; nameOf: (id: string) => string };
  link?: { lines: MarkLink; from: string; to: string; nameOf: (id: string) => string };
}

/** What the card shows and where, in px from this component's top left. */
const card = computed<CardView | null>(() => {
  const target = hot.value;
  if (!target || props.compact || panning.value) return null;
  if (target.kind === "link") {
    const line = linkSummary.value.links.find((entry) => entry.key === target.key);
    if (!line) return null;
    const ids = (key: string) => clusters.value.find((cluster) => cluster.key === key)?.ids ?? [];
    const place = (key: string) => (ids(key).length === 1 ? nameOf(ids(key)[0]!) : placeOf(ids(key)) || t("fleet.map.cluster.somewhere"));
    return { mode: "link", nodes: [], place: "", hint: t("fleet.map.links.straight"), style: besideSpot(linePointer.value, 4), link: { lines: line, from: place(line.a), to: place(line.b), nameOf } };
  }
  if (target.kind === "node") {
    const leg = legs.value.find((entry) => entry.id === target.id);
    if (!leg || !spread.value || !spreadSpot.value) return null;
    // A leg's card goes beside the whole spread, clear of its legs and of the page's list (fleetMapModel.cardBesideSpread).
    const box = spreadBox(panPx(spreadSpot.value), spread.value.slots, legHit.value);
    let style = dockedStyle();
    if (!docked.value) {
      const place = cardBesideSpread(box, panPx(leg.at), props.listBox, { width: svgWidth.value, height: svgHeight.value - cardFoot.value }, { width: CARD_W, height: CARD_H });
      style = { left: `${place.left}px`, maxHeight: `${Math.max(160, svgHeight.value - cardFoot.value - (place.top ?? place.bottom ?? 0) - 8)}px` };
      if (place.top !== undefined) style.top = `${place.top}px`;
      else style.bottom = `${cardFoot.value + (place.bottom ?? 0)}px`;
    }
    return { mode: "node", nodes: [leg.node], place: placeOf([leg.id]), hint: t(coarse.value ? "fleet.map.card.openNode" : HINT.open), style, connections: connectionsFor(leg.id) };
  }
  const mark = marks.value.find((entry) => entry.cluster.key === target.key);
  if (!mark) return null;
  const ids = target.kind === "cluster" && target.id && mark.cluster.ids.includes(target.id) ? [target.id] : membersInOrder(mark.cluster.ids);
  const nodes = ids.map((id) => byId.value.get(id)).filter((node): node is FleetMapNode => !!node);
  const style = besideSpot(target.kind === "arc" && tapped.value ? linePointer.value : panPx(mark), hitRadius(mark.cluster.ids.length));
  if (target.kind === "arc") return { mode: "arc", nodes, place: placeOf(ids), hint: t("fleet.map.card.hintArc"), style };
  if (ids.length === 1) return { mode: "node", nodes, place: placeOf(ids), hint: t(coarse.value ? "fleet.map.card.openNode" : HINT.open), style, connections: connectionsFor(ids[0]!) };
  return { mode: "pile", nodes, place: placeOf(ids), hint: t(HINT[actionFor(mark.cluster).action]), style };
});

/* ---------------------------------- lines ---------------------------------- */

/** The mark each machine is drawn in. */
const markOf = computed(() => {
  const byNode = new Map<string, string>();
  for (const cluster of clusters.value) for (const id of cluster.ids) byNode.set(id, cluster.key);
  return byNode;
});
const clusterByKey = computed(() => new Map(clusters.value.map((cluster) => [cluster.key, cluster])));

const linkSummary = computed(() => (props.compact || !props.links.length ? { links: [], inside: 0, offMap: 0 } : linksBetweenMarks(props.links, markOf.value)));
watch(
  () => `${linkSummary.value.inside},${linkSummary.value.offMap}`,
  () => emit("undrawn", { inside: linkSummary.value.inside, offMap: linkSummary.value.offMap }),
  { immediate: true },
);

/** One machine's VPN lines, for its card. */
function connectionsFor(id: string): { rows: Connection[]; nameOf: (id: string) => string } {
  return { rows: connectionsOf(id, props.links), nameOf };
}

/** A curve between two marks in zoom space, the pan and the copies left out. */
function curveBetween(a: string, b: string, bend: number, shift?: number): LinkCurve | undefined {
  const from = clusterByKey.value.get(a);
  const to = clusterByKey.value.get(b);
  if (!from || !to) return undefined;
  const scale = zoomLevel.value;
  return linkCurve({ x: from.x * scale, y: from.y * scale }, { x: to.x * scale, y: to.y * scale }, world.value, bend, shift);
}

const LINK_BEND = 0.16;
const ARC_BEND = 0.2;
/** The pieces each curve is drawn in (linePieces), as one string per list, so a pan that changes none redraws none. */
function piecesKey(curves: readonly { a: string; b: string; curve: LinkCurve }[]): string {
  const copies = copyByKey.value;
  return curves
    .map(({ a, b, curve }) =>
      linePieces(curve, copies.get(a) ?? 0, copies.get(b) ?? 0, viewport.value.x, world.value, svgWidth.value)
        .map(({ copy, shift }) => `${copy}/${shift}`)
        .join(" "),
    )
    .join();
}
function withPieces<T extends { a: string; b: string; curve: LinkCurve }>(curves: readonly T[], key: string, bend: number): { line: T; pieces: { copy: number; d: string }[] }[] {
  const keys = key.split(",");
  return curves
    .map((line, index) => ({
      line,
      pieces: (keys[index] ?? "")
        .split(" ")
        .filter(Boolean)
        .map((piece) => {
          const [copy, shift] = piece.split("/").map(Number) as [number, number];
          return { copy, d: shift === line.curve.shift ? line.curve.d : (curveBetween(line.a, line.b, bend, shift)?.d ?? "") };
        }),
    }))
    .filter((entry) => entry.pieces.length > 0);
}

const linkCurves = computed(() =>
  linkSummary.value.links.flatMap((link) => {
    const curve = curveBetween(link.a, link.b, LINK_BEND);
    return curve ? [{ ...link, curve, width: linkWidth(link.forward + link.back) }] : [];
  }),
);
const linkPieces = computed(() => piecesKey(linkCurves.value));
const drawnLinks = computed(() => withPieces(linkCurves.value, linkPieces.value, LINK_BEND));

const ARC_CLASS: Record<ArcTone["tone"], string> = {
  success: "stroke-success",
  "chart-2": "stroke-chart-2",
  warning: "stroke-warning",
  destructive: "stroke-destructive",
  failing: "stroke-destructive",
  unknown: "stroke-white/45",
};

/** The mark the latency source is drawn in. */
const sourceKey = computed(() => {
  const id = props.facts?.latency?.sourceId;
  return id && !props.compact && props.arcs ? markOf.value.get(id) : undefined;
});

/**
 * One arc per place the source probes, drawn as its worst member. None until
 * the layer is ready: while the rollups are still being read every pair would
 * draw as "nothing heard".
 */
const arcCurves = computed(() => {
  const latency = props.facts?.latency;
  const source = sourceKey.value;
  if (!latency || !source || !hasAnswer(props.facts?.latencyState)) return [];
  return clusters.value.flatMap((cluster) => {
    if (cluster.key === source) return [];
    const tone = clusterArcTone(cluster.ids.map((id) => latency.readings.get(id)), latency.lossAttention);
    const curve = tone && curveBetween(source, cluster.key, ARC_BEND);
    return tone && curve ? [{ key: cluster.key, a: source, b: cluster.key, tone, curve, pairs: arcPairs(latency.sourceId, cluster.ids, latency.readings) }] : [];
  });
});
const arcPieces = computed(() => piecesKey(arcCurves.value));
const drawnArcs = computed(() => withPieces(arcCurves.value, arcPieces.value, ARC_BEND));

/** What the lines react to: the line itself, the mark whose lines light up, or, with nothing pointed at, the machines that are open. */
const lineFocus = computed<LinkFocus>(() => {
  const target = hot.value;
  if (panning.value) return null;
  if (!target) return openFocus(props.highlightId && spread.value ? [props.highlightId] : props.activeIds, markOf.value);
  if (target.kind === "link") return { link: target.key };
  if (target.kind === "arc") return { link: `arc ${target.key}` };
  // One machine of a pile lights its own lines, not its neighbours'.
  if (target.kind === "node") return { machines: new Set([target.id]) };
  return target.id ? { machines: new Set([target.id]) } : { mark: target.key };
});
function linkState(link: Pick<MarkLink, "key" | "a" | "b" | "pairs">): keyof typeof LINE_OPACITY {
  return linkEmphasis(link, lineFocus.value);
}
function arcState(arc: Pick<MarkLink, "key" | "a" | "b"> & { pairs: { fromNodeId: string; toNodeId: string }[] }): keyof typeof LINE_OPACITY {
  return linkEmphasis({ ...arc, key: `arc ${arc.key}` }, lineFocus.value);
}

/**
 * The source's name beside its mark: below and to the right, or to the left
 * where it would run past the right edge (a source at Shanghai was cut off on
 * a phone), and above where it would run past the foot.
 */
const sourceLabel = computed(() => {
  const cluster = sourceKey.value ? clusterByKey.value.get(sourceKey.value) : undefined;
  if (!cluster || !arcCurves.value.length) return undefined;
  const radius = clusterRadius(cluster.ids.length, MARK_PX);
  // A monospace advance is about 0.6 em; 10.5 px type.
  const width = (props.facts?.latency?.sourceName ?? "").length * 10.5 * 0.62;
  const spot = zoomPx(cluster.x, cluster.y);
  const at = panPx(spot);
  const left = at.x + radius + 9 + width > svgWidth.value - clear.value.right - 4;
  const up = at.y + radius + 16 > svgHeight.value - clear.value.bottom - 4;
  return { spot, radius, x: spot.x + (left ? -(radius + 9) : radius + 9), y: spot.y + (up ? -(radius + 6) : radius + 12), anchor: left ? "end" : "start" };
});

function arcDash(tone: ArcTone): string | undefined {
  if (tone.tone === "failing" || tone.tone === "unknown") return "1.5 3.5";
  if (tone.lossy) return "7 4";
  return undefined;
}

/* --------------------------------- labels --------------------------------- */

/** How many of these Home's picture draws at its edge because they are past it. */
function beyondPicture(ids: readonly string[]): number {
  return props.compact ? ids.filter((id) => beyondStretch(project(0, byId.value.get(id)?.geo?.lat ?? 0).y)).length : 0;
}
/** What the whole picture is called: on Home nothing inside it has a name of its own to a screen reader. */
const mapLabel = computed(() => {
  const outside = beyondPicture(points.value.map((point) => point.id));
  const label = t("fleet.map.aria", { located: located.value.length, total: props.nodes.length });
  return outside ? `${label}, ${t("fleet.map.cluster.beyondSome", { n: outside })}` : label;
});
function clusterLabel(cluster: MapCluster): string {
  const where = placeOf(cluster.ids) || t("fleet.map.cluster.somewhere");
  const outside = beyondPicture(cluster.ids);
  if (cluster.ids.length === 1) return nodeLabel(cluster.ids[0]!) + (outside ? `, ${t("fleet.map.cluster.beyond")}` : "");
  const base = t("fleet.map.cluster.many", { n: cluster.ids.length, place: where });
  const parts = [base];
  if (cluster.down > 0) parts.push(t("fleet.map.cluster.down", { n: cluster.down }));
  if (outside) parts.push(t("fleet.map.cluster.beyondSome", { n: outside }));
  if (!props.compact) parts.push(t(HINT[actionFor(cluster).action]));
  return parts.join(", ") + servicesLabel(cluster.ids);
}

/** Every drawn cluster's label, worked out when the clusters, the names or the actions change, never per pan frame. */
const labels = computed(() => new Map(visibleClusters.value.map((cluster) => [cluster.key, clusterLabel(cluster)])));

function clusterGroupColor(ids: readonly string[]): string | undefined {
  if (!props.showGroups || !props.groupColorsByNode) return undefined;
  for (const id of ids) {
    const c = props.groupColorsByNode.get(id);
    if (c) return c;
  }
  return undefined;
}

defineExpose({
  /** Fold an open spread; with `returnFocus`, focus goes back to its pile (the page's list closing it from the keyboard). */
  collapse: (returnFocus = false) => collapseSpread(returnFocus),
  showPoints,
  showMachine,
});
</script>

<template>
  <div :class="compact ? 'relative' : 'absolute inset-0'">
    <div :class="cn('relative overflow-hidden bg-[oklch(0.18_0.025_265)]', compact ? 'rounded-lg border border-border' : 'size-full')">
      <MapBackdrop v-if="!compact && measured" :frame="frame" :view="viewport" :cables="cables" :lit="litCables" />
      <svg
        ref="svg"
        :class="cn('relative block select-none outline-none', compact ? 'w-full' : 'size-full touch-none', !compact && (panning ? 'cursor-grabbing' : 'cursor-grab'))"
        :style="compact ? { aspectRatio: `${MAP_WIDTH} / ${MAP_HEIGHT}` } : undefined"
        :role="compact ? 'img' : 'group'"
        :aria-label="mapLabel"
        :aria-describedby="compact ? undefined : 'fleet-map-keys'"
        :tabindex="compact ? undefined : -1"
        data-testid="fleet-map"
        :data-zoom="viewport.scale"
        @wheel="onWheel"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @pointerleave="onMapLeave"
        @keydown="onMapKeydown"
      >
        <g v-if="compact && measured" :transform="`scale(${viewport.scale})`" aria-hidden="true">
          <!-- One fill whose stroke, in map units, closes the slivers that simplifying each country on its own left along shared borders, and the borders over it. -->
          <path :d="landPath" fill="oklch(0.32 0.03 215 / 0.72)" stroke="oklch(0.32 0.03 215 / 0.72)" stroke-width="0.6" stroke-linejoin="round" />
          <path :d="landPath" fill="none" stroke="oklch(0.64 0.05 210 / 0.5)" stroke-width="0.5" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
        </g>

        <!--
          Everything drawn per mark sits in one group the pan translates, at
          positions that change only with the zoom: a drag rewrites this one
          transform, not every mark.
        -->
        <g :transform="`translate(${viewport.x} ${viewport.y})`">
          <!-- VPN lines between marks, one per pair, a little thicker the more they are. -->
          <g v-if="drawnLinks.length" data-testid="fleet-map-links" stroke-linecap="round" fill="none">
            <g
              v-for="{ line, pieces } in drawnLinks"
              :key="line.key"
              :data-link="line.key"
              :data-state="linkState(line)"
              :opacity="LINE_OPACITY[linkState(line)]"
              @pointerenter="onMarkEnter($event, { kind: 'link', key: line.key })"
              @pointerleave="onMarkLeave"
            >
              <g v-for="{ copy, d } in pieces" :key="copy" :transform="copy ? `translate(${copy * world} 0)` : undefined">
                <path :d="d" :stroke="linkState(line) === 'lit' ? '#bae6fd' : '#38bdf8'" :stroke-width="line.width + (linkState(line) === 'lit' ? LIT_EXTRA_PX : 0)" pointer-events="none" />
                <path :d="d" stroke="transparent" :stroke-width="coarse ? 24 : 10" pointer-events="stroke" />
              </g>
            </g>
          </g>

          <!-- Probe arcs, under the marks so a mark always takes the pointer first. -->
          <g v-if="drawnArcs.length" data-testid="fleet-map-arcs" stroke-linecap="round" fill="none">
            <g
              v-for="{ line: arc, pieces } in drawnArcs"
              :key="arc.key"
              :data-arc="arc.key"
              :data-tone="arc.tone.tone"
              :data-state="arcState(arc)"
              :opacity="ARC_OPACITY[arcState(arc)]"
              @pointerenter="onMarkEnter($event, { kind: 'arc', key: arc.key })"
              @pointerleave="onMarkLeave"
            >
              <g v-for="{ copy, d } in pieces" :key="copy" :transform="copy ? `translate(${copy * world} 0)` : undefined">
                <path :d="d" :class="ARC_CLASS[arc.tone.tone]" :stroke-width="arcState(arc) === 'lit' ? 2.5 : 1.5" :stroke-dasharray="arcDash(arc.tone)" pointer-events="none" />
                <path :d="d" stroke="transparent" :stroke-width="coarse ? 24 : 10" pointer-events="stroke" />
              </g>
            </g>
          </g>

          <g
            v-for="{ cluster, x, y } in marks"
            :key="cluster.key"
            :transform="`translate(${x} ${y})`"
            :role="compact ? undefined : 'button'"
            :tabindex="compact ? undefined : tabKey === `c:${cluster.key}` ? 0 : -1"
            :aria-label="compact ? undefined : labels.get(cluster.key)"
            :class="['fleet-map-mark', !compact && 'cursor-pointer', spread && 'fleet-map-dim']"
            :data-cluster="cluster.key"
            :data-count="cluster.ids.length"
            :data-marker="compact ? undefined : `c:${cluster.key}`"
            :data-hot="isHot({ kind: 'cluster', key: cluster.key }) || undefined"
            @click="onClusterClick(cluster, $event)"
            @keydown="onMarkerKeydown($event, `c:${cluster.key}`, () => activateCluster(cluster, $event.currentTarget as Element, true))"
            @pointerenter="onMarkEnter($event, { kind: 'cluster', key: cluster.key })"
            @pointerleave="onMarkLeave"
            @focus="onMarkFocus($event, `c:${cluster.key}`)"
            @blur="onMarkBlur"
          >
            <title v-if="compact">{{ labels.get(cluster.key) }}</title>
            <!-- 44 px across on a phone, just past the mark with a mouse. -->
            <circle v-if="!compact" :r="hitRadius(cluster.ids.length)" fill="transparent" />
            <FleetMapMark
              :count="cluster.ids.length"
              :trouble="redNumber(cluster)"
              :tone="cluster.tone"
              :ring="ringFor(cluster.ids, { kind: 'cluster', key: cluster.key })"
              :group-color="clusterGroupColor(cluster.ids)"
            />
          </g>

          <!-- Names and main services where there is room; the mark's own label says both to a screen reader. -->
          <g v-if="nameLabels.length" class="pointer-events-none" aria-hidden="true" data-testid="fleet-map-names" stroke="oklch(0.18 0.025 265)" stroke-width="3" stroke-linejoin="round" paint-order="stroke">
            <text v-for="label in nameLabels" :key="label.key" :x="label.x" :y="label.y" :text-anchor="label.anchor" :data-name-of="label.key">
              <tspan :x="label.x" class="fill-white font-mono" font-size="11">{{ label.name }}</tspan>
              <tspan v-if="label.services" :x="label.x" dy="13" class="fill-white/75" font-size="10">{{ label.services }}</tspan>
            </text>
          </g>

          <!-- A pile spread out: the shared spot, a leader line to each member, each member its own mark. -->
          <g
            v-if="spread && spreadSpot"
            class="fleet-map-spread"
            :data-open="spreadOpen || undefined"
            :transform="`translate(${spreadSpot.x} ${spreadSpot.y})`"
            data-testid="fleet-map-spread"
            :data-count="legs.length"
          >
            <line
              v-for="leg in legs"
              :key="`line-${leg.id}`"
              class="fleet-map-leader stroke-white/50"
              x1="0"
              y1="0"
              :x2="leg.slot.dx"
              :y2="leg.slot.dy"
              stroke-width="1"
            />
            <circle r="3.5" class="fill-white/85">
              <title>{{ $t('fleet.map.spread.spot', { n: legs.length, place: placeOf(spread.ids) || $t('fleet.map.cluster.somewhere') }) }}</title>
            </circle>
            <g
              v-for="leg in legs"
              :key="leg.id"
              role="button"
              :tabindex="tabKey === `n:${leg.id}` ? 0 : -1"
              :aria-label="nodeLabel(leg.id)"
              class="fleet-map-leg fleet-map-mark cursor-pointer"
              :style="{ '--dx': `${leg.slot.dx}px`, '--dy': `${leg.slot.dy}px` }"
              :data-marker="`n:${leg.id}`"
              :data-node="leg.id"
              :data-hot="isHot({ kind: 'node', id: leg.id }) || undefined"
              @click.stop="activateLeg(leg.id, $event.currentTarget as Element)"
              @keydown="onMarkerKeydown($event, `n:${leg.id}`, () => activateLeg(leg.id, $event.currentTarget as Element, true))"
              @pointerenter="onMarkEnter($event, { kind: 'node', id: leg.id })"
              @pointerleave="onMarkLeave"
              @focus="onMarkFocus($event, `n:${leg.id}`)"
              @blur="onMarkBlur"
            >
              <circle :r="legHit" fill="transparent" />
              <FleetMapMark
                leg
                :count="1"
                :trouble="pointById.get(leg.id)?.failing && clusterTone([nodeStatus(leg.node)]) !== 'destructive' ? 1 : 0"
                :tone="clusterTone([nodeStatus(leg.node)])"
                :ring="ringFor([leg.id], { kind: 'node', id: leg.id })"
              />
            </g>
          </g>

          <!-- The latency source, named, while the arcs are drawn. -->
          <g v-if="sourceLabel" class="pointer-events-none" data-testid="fleet-map-source">
            <circle :cx="sourceLabel.spot.x" :cy="sourceLabel.spot.y" :r="sourceLabel.radius + 5" fill="none" class="stroke-white/80" stroke-width="1" stroke-dasharray="2 2" />
            <text
              :x="sourceLabel.x"
              :y="sourceLabel.y"
              :text-anchor="sourceLabel.anchor"
              class="fill-white font-mono"
              font-size="10.5"
              stroke-width="3"
              stroke="oklch(0.18 0.025 265)"
              paint-order="stroke"
            >{{ facts?.latency?.sourceName }}</text>
          </g>
        </g>
      </svg>
    </div>

    <!-- Right after the map, so Tab goes from a mark into its card. -->
    <div v-if="!compact" ref="cardBox" @pointerenter="clearCardTimer" @pointerleave="onMarkLeave" @focusout="onCardFocusOut" @keydown.esc.stop.prevent="onCardEscape">
      <FleetMapCard
        v-if="card"
        class="absolute z-30"
        :style="card.style"
        :mode="card.mode"
        :nodes="card.nodes"
        :place="card.place"
        :facts="facts"
        :hint="card.hint"
        :connections="card.connections"
        :link="card.link"
        :openable="card.mode === 'node' && coarse"
        @open="openFromCard"
      />
    </div>
    <MapCableCard v-if="cables && cableHit && !card && !panning" class="absolute z-30" :style="besideSpot(cablePointer, 6)" :layer="cables" :hit="cableHit" />

    <MapZoomControls
      v-if="!compact"
      class="absolute z-10"
      :style="{ right: `${clear.right + 12}px`, bottom: `${clear.bottom + 12}px` }"
      :can-zoom-in="viewport.scale < maxScale * 0.999"
      :can-zoom-out="viewport.scale > minScale * 1.001"
      :can-fit="points.length > 0"
      :room="clearFrame.height - 24"
      @zoom-in="zoomBy(1.6)"
      @zoom-out="zoomBy(1 / 1.6)"
      @fit="fitFleet"
    >
      <template #default="slot"><slot name="buttons" v-bind="slot" /></template>
    </MapZoomControls>
  </div>
</template>

<style scoped>
/* The keyboard's focus is drawn as a solid white ring around the mark (ringFor), round like the mark, on a map dark in both themes. */
.fleet-map-mark:focus-visible {
  outline: none;
}

/* While a pile is spread, the rest of the map steps back: faded, and a tap on it folds the spread rather than acting on a mark half hidden under a leg. */
.fleet-map-dim {
  opacity: 0.4;
  pointer-events: none;
  transition: opacity 150ms ease-out;
}

[data-link],
[data-arc] {
  transition: opacity 120ms ease-out;
}

.fleet-map-leg {
  transform: translate(var(--dx), var(--dy));
  transition: transform 200ms cubic-bezier(0.2, 0.9, 0.3, 1);
}
.fleet-map-leader {
  transform: scale(1);
  transition: transform 200ms cubic-bezier(0.2, 0.9, 0.3, 1);
}
.fleet-map-spread:not([data-open]) .fleet-map-leg {
  transform: translate(0px, 0px);
}
.fleet-map-spread:not([data-open]) .fleet-map-leader {
  transform: scale(0);
}

@media (prefers-reduced-motion: reduce) {
  .fleet-map-dim,
  .fleet-map-leg,
  .fleet-map-leader,
  [data-link],
  [data-arc] {
    transition: none;
  }
}
</style>
