<script setup lang="ts">
/**
 * The fleet on a globe, beside the flat map on `/map` (`?mode=3d`): the same
 * marks, lines, cables, card and buttons, seen from above one point
 * (globeModel). It fills whatever area it is given.
 *
 *   - a drag turns the globe under the pointer, the wheel, a pinch and the
 *     buttons zoom, as deep as the flat map goes;
 *   - a click on one machine opens it (a tap shows its card first); a click on
 *     a mark a zoom can split zooms there; a pile on one spot is listed by the
 *     page, since a globe has no room beside a spot to spread it out;
 *   - Spin turns it slowly until it is touched; it is not offered to someone
 *     who asked for reduced motion;
 *   - the marks on the near side are one tab stop with arrow keys, as on the
 *     flat map; a mark near the edge that takes focus is turned to the front.
 *     Page Down and Page Up go through every mark, the far side's too, and the
 *     page's list of regions brings any one machine here (showMachine);
 *   - marks that lie apart on the ground can lie on each other near the edge,
 *     where the globe is seen from the side: they are joined as they are drawn;
 *   - a tap or a click on a line opens its card.
 */
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useElementSize, useMediaQuery } from "@vueuse/core";
import { Orbit } from "lucide-vue-next";

import { useGlide } from "@/composables/useGlide";
import { cableAt, cablesOfHit, sameHit, type CableHit, type CableLayer } from "@/lib/map/mapData";
import { countryName } from "@/lib/fleet";
import { compareByAttention, nodeStatus } from "@/lib/nodeStatus";
import { cn } from "@/lib/utils";
import {
  MAP_WIDTH,
  arcPairs,
  cardBesideSpot,
  clusterArcTone,
  clusterOf,
  clusterPlace,
  clusterPoints,
  clusterRadius,
  joinOverlapping,
  markCircles,
  nearestInDirection,
  project,
  pxPerDegree,
  redNumber,
  stepMark,
  unrollPoints,
  zoomWhereApart,
  type ArcTone,
  type Frame,
  type Inset,
  type MapCluster,
  type MapDirection,
} from "@/views/fleet/fleetMapModel";
import { MIN_GLOBE_ZOOM, cardMark, clampGlobeZoom, clampTurn, degreesAt, degreesUnder, dragTurn, flatScaleOf, groundDegrees, groundPoint, mapUnitsPerPx, marksOnGlobe, maxGlobeZoom, overGlobe, turnBetween, turnToward, vectorOf, viewFrom, wholeGlobeRadius, type Turn } from "@/views/fleet/globeModel";
import { LABELS_FROM_PX_PER_DEGREE, placeLabels } from "@/views/fleet/mapLabelsModel";
import { ARC_OPACITY, LINE_OPACITY, LIT_EXTRA_PX, connectionsOf, linkEmphasis, linkWidth, linksBetweenMarks, openFocus, type LinkFocus, type MachineLink } from "@/views/fleet/mapLinksModel";
import { hasAnswer } from "@/views/fleet/mapReadsModel";
import { servicesOf, type ServiceCount } from "@/views/fleet/mapServicesModel";
import type { FleetMapFacts, FleetMapNode } from "./fleetMapTypes";

import FleetMapCard from "./FleetMapCard.vue";
import FleetMapMark from "./FleetMapMark.vue";
import MapBackdrop from "./MapBackdrop.vue";
import MapCableCard from "./MapCableCard.vue";
import MapZoomControls from "./MapZoomControls.vue";

const props = withDefaults(
  defineProps<{
    nodes: readonly FleetMapNode[];
    facts?: FleetMapFacts;
    arcs?: boolean;
    links?: readonly MachineLink[];
    groupColorsByNode?: ReadonlyMap<string, string>;
    activeIds?: readonly string[];
    showGroups?: boolean;
    showServices?: boolean;
    cables?: CableLayer | null;
    listedCable?: number | null;
    inset?: Inset;
    /** The strip along the bottom no card may cover, in px: the cables' credit is in it. */
    foot?: number;
  }>(),
  {
    facts: undefined,
    arcs: false,
    links: () => [],
    groupColorsByNode: undefined,
    activeIds: () => [],
    showGroups: false,
    showServices: false,
    cables: null,
    listedCable: null,
    inset: () => ({ left: 0, top: 0, right: 0, bottom: 0 }),
    foot: 0,
  },
);

const emit = defineEmits<{
  select: [ids: string[], opener: Element];
  undrawn: [counts: { inside: number; offMap: number }];
}>();

const { t, locale } = useI18n();
const coarse = useMediaQuery("(pointer: coarse)");
const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

const svg = ref<SVGSVGElement | null>(null);
const { width, height } = useElementSize(svg);
const frame = computed<Frame>(() => ({ width: width.value, height: height.value }));
const measured = computed(() => width.value > 0 && height.value > 0);

/* ---------------------------------- view ---------------------------------- */

const view = shallowRef<{ turn: Turn; zoom: number }>({ turn: { lon: 0, lat: 20 }, zoom: 1 });
const wholeRadius = computed(() => wholeGlobeRadius(frame.value, props.inset));
const maxZoom = computed(() => maxGlobeZoom(wholeRadius.value));
const radius = computed(() => wholeRadius.value * view.value.zoom);
const centre = computed(() => ({ x: (props.inset.left + width.value - props.inset.right) / 2, y: (props.inset.top + height.value - props.inset.bottom) / 2 }));
const globe = computed(() => ({ turn: view.value.turn, radius: radius.value, centre: centre.value }));
const see = computed(() => viewFrom(view.value.turn, radius.value));

const glide = useGlide(reducedMotion);
/** The slow spin's frame. */
let animation = 0;
let steered = false;
const spinning = ref(false);

/** Whatever moves the globe stops where it is: a glide, the slow spin. */
function stopAnimation(): void {
  glide.stop();
  if (animation) cancelAnimationFrame(animation);
  animation = 0;
  spinning.value = false;
}

/** About six degrees a second, whatever the screen's frame rate. */
function toggleSpin(): void {
  if (spinning.value) {
    stopAnimation();
    return;
  }
  stopAnimation();
  steered = true;
  hideCard();
  spinning.value = true;
  let last = performance.now();
  const step = (now: number) => {
    const { turn, zoom } = view.value;
    view.value = { turn: clampTurn({ lon: turn.lon + Math.min(100, Math.max(0, now - last)) * 0.006, lat: turn.lat }), zoom };
    last = now;
    animation = requestAnimationFrame(step);
  };
  animation = requestAnimationFrame(step);
}

function clampZoom(zoom: number): number {
  return clampGlobeZoom(zoom, wholeRadius.value);
}
// The panel closing or full screen makes the whole globe bigger, and the zoom it may have smaller.
watch(wholeRadius, () => {
  const zoom = clampZoom(view.value.zoom);
  if (zoom !== view.value.zoom) view.value = { turn: view.value.turn, zoom };
});
// Someone who asks for reduced motion loses the button that stops the spin, so it stops by itself.
watch(reducedMotion, (reduced) => {
  if (reduced && spinning.value) stopAnimation();
});

function setView(turn: Turn, zoom = view.value.zoom): void {
  stopAnimation();
  steered = true;
  view.value = { turn: clampTurn(turn), zoom: clampZoom(zoom) };
}

function animateTo(turn: Turn, zoom: number, done?: () => void): void {
  stopAnimation();
  const from = view.value;
  const to = { turn: clampTurn(turn), zoom: clampZoom(zoom) };
  glide.run(
    320,
    (linear) => {
      const t = 1 - Math.pow(1 - linear, 3);
      // Held at every step: the limit may move while the globe does.
      view.value = linear < 1 ? { turn: turnBetween(from.turn, to.turn, t), zoom: clampZoom(from.zoom * Math.pow(to.zoom / from.zoom, t)) } : { turn: to.turn, zoom: clampZoom(to.zoom) };
    },
    done,
  );
}

function zoomBy(factor: number): void {
  steered = true;
  animateTo(view.value.turn, view.value.zoom * factor);
}

const points = computed(() =>
  unrollPoints(
    props.nodes
      .filter((node) => typeof node.geo?.lat === "number" && typeof node.geo?.lon === "number")
      .map((node) => ({ id: node.id, status: nodeStatus(node), failing: props.showServices && (props.facts?.services?.get(node.id)?.failed ?? 0) > 0, ...groundPoint(node.geo!.lon!, node.geo!.lat!) })),
  ),
);
const vectorAt = (x: number, y: number) => {
  const { lon, lat } = groundDegrees(x, y);
  return vectorOf(lon, lat);
};
const homeTurn = computed(() => (points.value.length ? turnToward(points.value.map((point) => vectorAt(point.x, point.y))) : { lon: 0, lat: 20 }));

function fitFleet(): void {
  animateTo(homeTurn.value, 1);
  steered = false;
}

/** Bring some of the flat map's points into view: a region, a cable. */
function showPoints(target: readonly { x: number; y: number }[]): void {
  if (!target.length) return;
  steered = true;
  hideCard();
  const vectors = target.map((point) => {
    const { lon, lat } = degreesAt(point.x, point.y);
    return vectorOf(lon, lat);
  });
  const turn = turnToward(vectors);
  const front = viewFrom(turn, 1);
  // The farthest of them from the middle sets how close the view may come.
  const reach = Math.max(0.06, ...vectors.map((vector) => { const at = front(vector); return at.depth > 0 ? Math.hypot(at.x, at.y) : 1; }));
  animateTo(turn, Math.min(8, 0.85 / reach));
}

// Until the operator turns it, the globe faces the fleet.
watch(() => `${homeTurn.value.lon.toFixed(2)},${homeTurn.value.lat.toFixed(2)}`, () => {
  if (!steered) view.value = { turn: homeTurn.value, zoom: view.value.zoom };
}, { immediate: true });

onBeforeUnmount(stopAnimation);

/* ---------------------------------- marks ---------------------------------- */

const CLUSTER_PX = 18;
function hitRadius(count: number): number {
  return coarse.value ? 22 : clusterRadius(count) + 4;
}

/** What a mark occupies on the screen, in px. */
const reachPx = (count: number, red: number) => markCircles(count, red, hitRadius(count));
/** Marks merge by the flat map's rule at the same ground detail; what the globe's shape then lays over each other is joined on the screen. */
function clusteringAt(scale: number) {
  return { radius: CLUSTER_PX / scale, reach: (count: number, red: number) => reachPx(count, red).map(({ dx, dy, r }) => ({ dx: dx / scale, dy: dy / scale, r: r / scale })) };
}
const flatScale = computed(() => flatScaleOf(radius.value));
const pointById = computed(() => new Map(points.value.map((point) => [point.id, point])));
/** Clusters on the ground, whatever side is shown. */
const placed = computed(() => {
  if (!measured.value) return [];
  const { radius: near, reach } = clusteringAt(flatScale.value);
  return clusterPoints(points.value, near, reach).map((cluster) => ({ cluster, vector: vectorAt(cluster.x, cluster.y) }));
});
/** The near side's clusters as they are drawn, in px from the middle and joined where they would overlap; the far side's as they are. */
const screen = computed(() => {
  const near: { cluster: MapCluster; x: number; y: number }[] = [];
  const far: MapCluster[] = [];
  for (const { cluster, vector } of placed.value) {
    const { x, y, depth } = see.value(vector);
    if (depth > 0.02) near.push({ cluster, x, y });
    else far.push(cluster);
  }
  return { near: joinOverlapping(near, pointById.value, reachPx), far };
});
/** Who shares a mark with whom, as one string: a turn that joins and parts nothing leaves the labels and the lines' ends as they were. */
const grouping = computed(() => [...screen.value.near, ...screen.value.far].map((cluster) => cluster.ids.join("\t")).join("\n"));
/** Every mark, the far side's too, with its middle on the ground. */
const clusters = computed<MapCluster[]>(() =>
  grouping.value
    .split("\n")
    .map((ids) => ids.split("\t").flatMap((id) => pointById.value.get(id) ?? []))
    .filter((members) => members.length > 0)
    .map(clusterOf)
    .sort((a, b) => a.ids.length - b.ids.length || a.key.localeCompare(b.key)),
);
/** The marks on the near side, in px from the middle of the globe, the biggest last. */
const marks = computed(() => {
  const at = new Map(screen.value.near.map((cluster) => [cluster.key, cluster]));
  return clusters.value.flatMap((cluster) => {
    const spot = at.get(cluster.key);
    return spot ? [{ cluster, x: spot.x, y: spot.y, depth: Math.sqrt(Math.max(0, 1 - (spot.x ** 2 + spot.y ** 2) / radius.value ** 2)) }] : [];
  });
});
const byId = computed(() => new Map(props.nodes.map((node) => [node.id, node])));

function placeOf(ids: readonly string[]): string {
  const where = clusterPlace(ids.map((id) => byId.value.get(id)?.geo));
  if (where.kind === "city") return [where.city, where.country].filter(Boolean).join(", ");
  if (where.kind === "country") return countryName(where.country, locale.value);
  return where.kind === "places" ? t("fleet.map.cluster.places", { n: where.count }) : t("fleet.map.cluster.somewhere");
}
function nameOf(id: string): string {
  return byId.value.get(id)?.name || id;
}
function membersInOrder(ids: readonly string[]): FleetMapNode[] {
  return ids
    .map((id) => byId.value.get(id))
    .filter((node): node is FleetMapNode => !!node)
    .sort((a, b) => compareByAttention(a, b) || (a.name || a.id).localeCompare(b.name || b.id));
}
function servicesIn(ids: readonly string[]): ServiceCount | undefined {
  return props.showServices && props.facts?.services ? servicesOf(ids, props.facts.services) : undefined;
}
function groupColor(ids: readonly string[]): string | undefined {
  return props.showGroups ? ids.map((id) => props.groupColorsByNode?.get(id)).find(Boolean) : undefined;
}

const deepestScale = computed(() => flatScaleOf(wholeRadius.value * maxZoom.value));
function marksAt(cluster: MapCluster): (scale: number) => number {
  const members = cluster.ids.flatMap((id) => pointById.value.get(id) ?? []);
  return (scale) => marksOnGlobe(members, scale, clusteringAt, reachPx);
}
/** The answers of `parts`, kept while the machines and the deepest zoom are the same: it does not depend on the view. */
const partsOf = computed(() => ({ points: pointById.value, deepest: deepestScale.value, coarse: coarse.value, held: new Map<string, boolean>() }));
/** Whether a pile falls apart at the deepest zoom; one that does not is listed. Labels ask on every step of a zoom, a click asks for the zoom (splitScale). */
function parts(cluster: MapCluster): boolean {
  if (cluster.ids.length < 2) return false;
  const { held, deepest } = partsOf.value;
  const key = cluster.ids.join("\t");
  let answer = held.get(key);
  if (answer === undefined) held.set(key, (answer = marksAt(cluster)(deepest) > 1));
  return answer;
}
/** The scale a click on a pile goes to, or undefined where none parts it. At the deepest zoom a pile only the globe's edge pushed together parts once it is turned to the front. */
function splitScale(cluster: MapCluster): number | undefined {
  return parts(cluster) ? (zoomWhereApart(marksAt(cluster), flatScale.value, deepestScale.value) ?? deepestScale.value) : undefined;
}
function hintOf(cluster: MapCluster): string {
  if (cluster.ids.length === 1) return t("fleet.map.card.hintOpen");
  return t(parts(cluster) ? "fleet.map.card.hintZoom" : "fleet.map.card.hintList");
}

const labels = computed(
  () =>
    new Map(
      clusters.value.map((cluster) => {
        const { ids, down } = cluster;
        const place = placeOf(ids);
        const parts = [ids.length === 1 ? t("fleet.map.cluster.one", { name: nameOf(ids[0]!), place }) : t("fleet.map.cluster.many", { n: ids.length, place })];
        if (down > 0 && ids.length > 1) parts.push(t("fleet.map.cluster.down", { n: down }));
        const held = servicesIn(ids);
        if (held?.machines && (held.total || held.complete)) parts.push(t("fleet.map.card.pileServices", { n: held.total }, held.total));
        if (held?.failed) parts.push(t("fleet.map.card.failed", { n: held.failed }));
        if (held && !held.complete) parts.push(t("fleet.services.coverage.reporting", { reporting: held.reporting, machines: held.machines }));
        if (held?.withheld) parts.push(t("orders.withheld.servicesFleet", { n: held.withheld }, held.withheld));
        if (ids.length > 1) parts.push(hintOf(cluster));
        return [cluster.key, parts.join(", ")];
      }),
    ),
);

/* --------------------------------- pointer --------------------------------- */

const pointers = new Map<number, { x: number; y: number }>();
/** Where the one finger or the mouse went down and what the globe showed then; or the two fingers of a pinch. */
let press: { x: number; y: number; turn: Turn; moved: boolean } | null = null;
let pinch: { distance: number; zoom: number } | null = null;
const turning = ref(false);
let suppressClickUntil = 0;

function spanOf(): number {
  const [a, b] = [...pointers.values()];
  return a && b ? Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) : 1;
}

function onPointerDown(event: PointerEvent): void {
  if (event.pointerType === "mouse" && event.button !== 0) return;
  stopAnimation();
  if (event.isPrimary) pointers.clear();
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (pointers.size === 2) {
    pinch = { distance: spanOf(), zoom: view.value.zoom };
    press = null;
    hideCard();
    for (const id of pointers.keys()) svg.value?.setPointerCapture?.(id);
  } else if (pointers.size === 1) press = { x: event.clientX, y: event.clientY, turn: view.value.turn, moved: false };
}

function onPointerMove(event: PointerEvent): void {
  if (!pointers.has(event.pointerId)) {
    pointAtCable(event);
    return;
  }
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (pinch) {
    setView(view.value.turn, pinch.zoom * (spanOf() / pinch.distance));
    return;
  }
  if (!press) return;
  const dx = event.clientX - press.x;
  const dy = event.clientY - press.y;
  if (!press.moved) {
    if (Math.abs(dx) + Math.abs(dy) <= 4) return;
    press.moved = true;
    turning.value = true;
    svg.value?.setPointerCapture?.(event.pointerId);
    hideCard();
  }
  setView(dragTurn(press.turn, dx, dy, radius.value));
}

function onPointerUp(event: PointerEvent): void {
  if (!pointers.delete(event.pointerId)) return;
  if (svg.value?.hasPointerCapture?.(event.pointerId)) svg.value.releasePointerCapture(event.pointerId);
  const ended = press;
  if (pinch || ended?.moved) suppressClickUntil = Date.now() + 200;
  if (pinch) {
    pinch = null;
    const [rest] = [...pointers.values()];
    press = rest ? { ...rest, turn: view.value.turn, moved: true } : null;
    return;
  }
  press = null;
  turning.value = false;
  if (ended && !ended.moved && event.type !== "pointercancel" && !(event.target as Element | null)?.closest?.("[data-marker]")) {
    hideCard();
    const target = event.target as Element | null;
    const link = target?.closest?.("[data-link]")?.getAttribute("data-link");
    const arc = target?.closest?.("[data-arc]")?.getAttribute("data-arc");
    if (link || arc) {
      // A finger has no hover: the tap shows the line's card, which stays until the next one.
      linePointer.value = pointOf(event);
      tapped.value = link ? { kind: "link", key: link } : { kind: "arc", key: arc! };
    } else pointAtCable(event);
  }
}

/** Where a pointer is, in px from the globe's top left. */
function pointOf(event: PointerEvent): { x: number; y: number } {
  const rect = svg.value?.getBoundingClientRect();
  return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) };
}

function onWheel(event: WheelEvent): void {
  event.preventDefault();
  hideCard();
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
  setView(view.value.turn, view.value.zoom * Math.exp(-event.deltaY * unit * (event.ctrlKey || event.metaKey ? 0.01 : 0.0025)));
}

/* --------------------------------- cables --------------------------------- */

const cableHit = shallowRef<CableHit | null>(null);
const cablePointer = ref({ x: 0, y: 0 });

function pointAtCable(event: PointerEvent): void {
  let hit: CableHit | null = null;
  if (props.cables && !(event.target as Element | null)?.closest?.("[data-marker], [data-link], [data-arc]")) {
    const at = pointOf(event);
    const under = degreesUnder(view.value.turn, radius.value, at.x - centre.value.x, at.y - centre.value.y);
    if (under) {
      const spot = project(under.lon, under.lat);
      hit = cableAt(props.cables, spot.x, spot.y, (event.pointerType === "touch" ? 16 : 6) * mapUnitsPerPx(radius.value, under.lat));
      if (hit && !sameHit(hit, cableHit.value)) cablePointer.value = at;
    }
  }
  if (!sameHit(hit, cableHit.value)) cableHit.value = hit;
}
function onLeave(event: PointerEvent): void {
  if (event.pointerType !== "touch") cableHit.value = null;
}
watch(() => props.cables, () => (cableHit.value = null));
const litCables = computed<ReadonlySet<number>>(() => {
  if (!props.cables) return new Set();
  const lit = new Set(cablesOfHit(props.cables, cableHit.value));
  if (props.listedCable != null) lit.add(props.listedCable);
  return lit;
});

/* ----------------------------------- card ----------------------------------- */

/** `id`: the one machine of the mark the card is about. */
type Hot = { kind: "mark" | "arc" | "link"; key: string; id?: string };
const hovered = ref<Hot | null>(null);
const focused = ref<Hot | null>(null);
const tapped = ref<Hot | null>(null);
const keyFocus = ref<string | null>(null);
const linePointer = ref({ x: 0, y: 0 });
const cardBox = ref<HTMLElement | null>(null);
let hideTimer: ReturnType<typeof setTimeout> | undefined;
const hot = computed(() => hovered.value ?? focused.value ?? tapped.value);

function onEnter(event: PointerEvent, target: Hot): void {
  if (event.pointerType === "touch" || turning.value) return;
  clearTimeout(hideTimer);
  linePointer.value = pointOf(event);
  hovered.value = target;
}
/** A short grace, so the pointer can cross from a mark onto its card. */
function onLeaveHot(): void {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => (hovered.value = null), 140);
}
function keepCard(): void {
  clearTimeout(hideTimer);
}
function hideCard(): void {
  clearTimeout(hideTimer);
  hovered.value = null;
  focused.value = null;
  tapped.value = null;
  cableHit.value = null;
}
onBeforeUnmount(() => clearTimeout(hideTimer));

const CARD_W = 288;
const docked = computed(() => width.value - props.inset.left - props.inset.right < CARD_W * 2);
const cardFoot = computed(() => Math.max(props.inset.bottom, props.foot));
function besideSpot(at: { x: number; y: number }, reach: number): Record<string, string> {
  if (docked.value) return { left: `${props.inset.left + 8}px`, width: `${width.value - props.inset.left - props.inset.right - 16}px`, bottom: `${cardFoot.value + 8}px`, maxHeight: `${Math.max(160, (height.value - props.inset.top - cardFoot.value) * 0.6)}px` };
  const place = cardBesideSpot(at, reach, frame.value, props.inset, CARD_W, cardFoot.value);
  return Object.fromEntries(Object.entries(place).map(([side, px]) => [side, `${px}px`]));
}

const card = computed(() => {
  const target = hot.value;
  if (!target || turning.value) return null;
  if (target.kind === "link") {
    const lines = linkSummary.value.links.find((entry) => entry.key === target.key);
    if (!lines) return null;
    const place = (key: string) => {
      const ids = clusters.value.find((cluster) => cluster.key === key)?.ids ?? [];
      return ids.length === 1 ? nameOf(ids[0]!) : placeOf(ids);
    };
    return { mode: "link" as const, nodes: [], place: "", hint: t("fleet.map.links.straight"), style: besideSpot(linePointer.value, 4), link: { lines, from: place(lines.a), to: place(lines.b), nameOf } };
  }
  const mark = cardMark(target.kind, target.key, clusters.value, marks.value);
  if (!mark) return null;
  const one = target.id && mark.cluster.ids.includes(target.id) ? [target.id] : undefined;
  const nodes = membersInOrder(one ?? mark.cluster.ids);
  const at = target.kind === "arc" || !mark.seen ? linePointer.value : { x: centre.value.x + mark.seen.x, y: centre.value.y + mark.seen.y };
  const shown = { nodes, place: placeOf(one ?? mark.cluster.ids), style: besideSpot(at, hitRadius(mark.cluster.ids.length)) };
  if (target.kind === "arc") return { ...shown, mode: "arc" as const, hint: t("fleet.map.card.hintArc") };
  if (nodes.length === 1) return { ...shown, mode: "node" as const, hint: t(coarse.value ? "fleet.map.card.openNode" : "fleet.map.card.hintOpen"), connections: { rows: connectionsOf(nodes[0]!.id, props.links), nameOf } };
  return { ...shown, mode: "pile" as const, hint: hintOf(mark.cluster) };
});

/* ---------------------------------- lines ---------------------------------- */

const markOf = computed(() => new Map(clusters.value.flatMap((cluster) => cluster.ids.map((id) => [id, cluster.key] as const))));
/** Where each mark is on the globe: its own place, or for marks joined on the screen the point under the middle they were given. */
const vectorOfMark = computed(() => {
  const own = new Map(placed.value.map(({ cluster, vector }) => [cluster.ids.join("\t"), vector]));
  const out = new Map(screen.value.far.map((cluster) => [cluster.key, own.get(cluster.ids.join("\t"))!]));
  for (const { key, ids, x, y } of screen.value.near) {
    const under = degreesUnder(view.value.turn, radius.value, x, y);
    const vector = own.get(ids.join("\t")) ?? (under && vectorOf(under.lon, under.lat));
    if (vector) out.set(key, vector);
  }
  return out;
});
const linkSummary = computed(() => linksBetweenMarks(props.links, markOf.value));
watch(() => `${linkSummary.value.inside},${linkSummary.value.offMap}`, () => emit("undrawn", { inside: linkSummary.value.inside, offMap: linkSummary.value.offMap }), { immediate: true });

function pathBetween(a: string, b: string): string {
  const from = vectorOfMark.value.get(a);
  const to = vectorOfMark.value.get(b);
  return from && to ? overGlobe(from, to, see.value, radius.value) : "";
}
const drawnLinks = computed(() => linkSummary.value.links.map((link) => ({ ...link, width: linkWidth(link.forward + link.back), d: pathBetween(link.a, link.b) })).filter((link) => link.d));

const ARC_CLASS: Record<ArcTone["tone"], string> = {
  success: "stroke-success",
  "chart-2": "stroke-chart-2",
  warning: "stroke-warning",
  destructive: "stroke-destructive",
  failing: "stroke-destructive",
  unknown: "stroke-white/45",
};
const drawnArcs = computed(() => {
  const latency = props.facts?.latency;
  const source = latency && props.arcs && hasAnswer(props.facts?.latencyState) ? markOf.value.get(latency.sourceId) : undefined;
  if (!latency || !source) return [];
  return clusters.value.flatMap((cluster) => {
    if (cluster.key === source) return [];
    const tone = clusterArcTone(cluster.ids.map((id) => latency.readings.get(id)), latency.lossAttention);
    const d = tone ? pathBetween(source, cluster.key) : "";
    return tone && d ? [{ key: cluster.key, a: source, b: cluster.key, tone, d, pairs: arcPairs(latency.sourceId, cluster.ids, latency.readings) }] : [];
  });
});
function dashOf(tone: ArcTone): string | undefined {
  if (tone.tone === "failing" || tone.tone === "unknown") return "1.5 3.5";
  return tone.lossy ? "7 4" : undefined;
}

/** Names beside the near side's marks of one machine, as on the flat map; a mark seen from the side has none. */
const nameLabels = computed(() => {
  if (pxPerDegree(flatScale.value) < LABELS_FROM_PX_PER_DEGREE) return [];
  const byNeed = [...marks.value].sort((a, b) => b.cluster.trouble - a.cluster.trouble || a.cluster.key.localeCompare(b.cluster.key));
  return placeLabels(
    byNeed.map(({ cluster, x, y, depth }) => {
      const only = cluster.ids.length === 1 && depth > 0.3 ? cluster.ids[0]! : undefined;
      const size = clusterRadius(cluster.ids.length) + (redNumber(cluster) ? 6 : 2);
      return { key: cluster.key, x, y, radius: size, name: only && nameOf(only), services: only && props.showServices ? props.facts?.services?.get(only)?.label : undefined };
    }),
  );
});

const lineFocus = computed<LinkFocus>(() => {
  const target = hot.value;
  if (turning.value) return null;
  if (!target) return openFocus(props.activeIds, markOf.value);
  if (target.id) return { machines: new Set([target.id]) };
  return target.kind === "mark" ? { mark: target.key } : { link: target.kind === "arc" ? `arc ${target.key}` : target.key };
});

/* ----------------------------------- keys ----------------------------------- */

const focusKey = ref<string | null>(null);
const tabKey = computed(() => {
  if (focusKey.value && marks.value.some((mark) => mark.cluster.key === focusKey.value)) return focusKey.value;
  return [...marks.value].sort((a, b) => a.x - b.x || a.y - b.y)[0]?.cluster.key;
});

function noteFocus(element: Element, key: string): void {
  focusKey.value = key;
  if (!element.matches(":focus-visible")) return;
  keyFocus.value = key;
  focused.value = { kind: "mark", key };
  const mark = marks.value.find((entry) => entry.cluster.key === key);
  const at = mark && { x: centre.value.x + mark.x, y: centre.value.y + mark.y };
  const inView = at && at.x > props.inset.left + 24 && at.x < width.value - props.inset.right - 24 && at.y > props.inset.top + 24 && at.y < height.value - props.inset.bottom - 24;
  // Near the globe's edge a mark is seen from the side: turn it to the front.
  if (mark && (mark.depth < 0.35 || !inView)) {
    steered = true;
    animateTo(groundDegrees(mark.cluster.x, mark.cluster.y), view.value.zoom, () => refocus(key));
  }
}
/** Focus a mark; with `machine` the card is about that one of its machines, whatever moved the focus. */
function focusMark(key: string, machine?: string): void {
  focusKey.value = key;
  void nextTick(() => {
    const element = svg.value?.querySelector<SVGElement>(`[data-marker="${CSS.escape(`c:${key}`)}"]`);
    element?.focus({ preventScroll: true });
    if (!element || element !== document.activeElement) return;
    if (machine) {
      keyFocus.value = key;
      focused.value = { kind: "mark", key, id: machine };
    } else noteFocus(element, key);
  });
}
/** A turn can join or part the focused mark, and its element goes with it: the focus moves to the mark that machine (a key is one) is in now. */
function refocus(id: string): void {
  const active = document.activeElement;
  if (active && active !== document.body && active !== svg.value) return;
  const key = markOf.value.get(id);
  if (key) focusMark(key);
}

/** Turn a machine to the front, at `zoom`, and put the focus on its mark. The globe holds the focus on the way: the mark that had it may go behind. */
function turnTo(id: string, zoom: number, machine?: string): void {
  const point = pointById.value.get(id);
  if (!point) return;
  steered = true;
  hideCard();
  svg.value?.focus({ preventScroll: true });
  focusKey.value = id;
  animateTo(groundDegrees(point.x, point.y), zoom, () => {
    const key = markOf.value.get(id);
    if (key) focusMark(key, machine);
  });
}

/** The next or the previous mark in the one order that holds them all, whichever side it is on. */
function stepTo(by: 1 | -1): void {
  const from = focusKey.value ? markOf.value.get(focusKey.value) : undefined;
  const next = stepMark(from, clusters.value.map(({ key, x, y }) => ({ key, x: x % MAP_WIDTH, y })), by);
  if (!next) return;
  const mark = marks.value.find((entry) => entry.cluster.key === next);
  if (mark && mark.depth >= 0.35) focusMark(next);
  else turnTo(next, view.value.zoom);
}
const PAGES: Record<string, 1 | -1> = { PageDown: 1, PageUp: -1 };

/** Bring one machine to the front with its own card, as deep as gives it a mark of its own: how the page's list of regions reaches it. */
function showMachine(id: string): void {
  const cluster = clusters.value.find((entry) => entry.ids.includes(id));
  if (!cluster) return;
  const split = splitScale(cluster);
  turnTo(id, view.value.zoom * (split ? split / flatScale.value : 1), id);
}
function onBlur(event: FocusEvent): void {
  keyFocus.value = null;
  if (!cardBox.value?.contains(event.relatedTarget as Element | null)) focused.value = null;
}
function onCardFocusOut(event: FocusEvent): void {
  if (!cardBox.value?.contains(event.relatedTarget as Element | null)) focused.value = null;
}
function onCardEscape(): void {
  if (focused.value) focusMark(focused.value.key, focused.value.id);
  else hideCard();
}

const ARROWS: Record<string, MapDirection> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

function onMarkKeydown(event: KeyboardEvent, cluster: MapCluster): void {
  const direction = ARROWS[event.key];
  if (direction) {
    const from = marks.value.find((mark) => mark.cluster.key === cluster.key);
    const next = from && nearestInDirection(from, marks.value.filter((mark) => mark !== from).map((mark) => ({ key: mark.cluster.key, x: mark.x, y: mark.y })), direction);
    if (next) focusMark(next);
  } else if (PAGES[event.key]) stepTo(PAGES[event.key]!);
  else if (event.key === "Enter" || event.key === " ") activate(cluster, event.currentTarget as Element, true);
  else if (event.key === "Escape" && card.value) hideCard();
  else return;
  event.preventDefault();
  event.stopPropagation();
}

function onMapKeydown(event: KeyboardEvent): void {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === "+" || event.key === "=") zoomBy(1.6);
  else if (event.key === "-" || event.key === "_") zoomBy(1 / 1.6);
  else if (event.key === "0") fitFleet();
  else if (PAGES[event.key]) stepTo(PAGES[event.key]!);
  else return;
  event.preventDefault();
}

function activate(cluster: MapCluster, opener: Element, fromKeyboard = false): void {
  if (Date.now() < suppressClickUntil) return;
  const shown = fromKeyboard ? focused.value?.id : undefined;
  if (shown && cluster.ids.includes(shown)) {
    // The card is about one machine of the pile (showMachine), and says that Enter opens it.
    hideCard();
    emit("select", [shown], opener);
    return;
  }
  const split = splitScale(cluster);
  if (split) {
    hideCard();
    steered = true;
    animateTo(groundDegrees(cluster.x, cluster.y), view.value.zoom * (split / flatScale.value), () => {
      if (fromKeyboard) refocus(cluster.key);
    });
    return;
  }
  // A finger has no hover: the first tap on a machine shows its card.
  if (cluster.ids.length === 1 && coarse.value && !fromKeyboard && tapped.value?.key !== cluster.key) {
    hideCard();
    tapped.value = { kind: "mark", key: cluster.key };
    return;
  }
  hideCard();
  emit("select", membersInOrder(cluster.ids).map((node) => node.id), opener);
}

function openFromCard(): void {
  const id = card.value?.nodes[0]?.id;
  const key = hot.value?.key;
  if (!id || !key) return;
  const opener = svg.value?.querySelector(`[data-marker="${CSS.escape(`c:${key}`)}"]`) ?? svg.value!;
  hideCard();
  emit("select", [id], opener);
}

function ringFor(cluster: MapCluster): { cls: string; width: number } | undefined {
  if (keyFocus.value === cluster.key) return { cls: "stroke-white", width: 2.5 };
  if (cluster.ids.some((id) => props.activeIds.includes(id))) return { cls: "stroke-white", width: 1.5 };
  return hot.value?.kind === "mark" && hot.value.key === cluster.key ? { cls: "stroke-white/60", width: 1.5 } : undefined;
}

/** The page folds the flat map's spread through this; the globe has none. */
defineExpose({ collapse: () => undefined, showPoints, showMachine });
</script>

<template>
  <div class="absolute inset-0">
    <div class="relative size-full overflow-hidden bg-[oklch(0.14_0.02_265)]">
      <MapBackdrop v-if="measured" :frame="frame" :globe="globe" :cables="cables" :lit="litCables" />
      <svg
        ref="svg"
        :class="cn('relative block size-full touch-none select-none outline-none', turning ? 'cursor-grabbing' : 'cursor-grab')"
        role="group"
        :aria-label="$t('fleet.map.globe.aria', { located: points.length, total: nodes.length })"
        aria-describedby="fleet-map-keys"
        tabindex="-1"
        data-testid="fleet-globe"
        :data-zoom="view.zoom"
        @wheel="onWheel"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @pointerleave="onLeave"
        @keydown="onMapKeydown"
      >
        <g :transform="`translate(${centre.x} ${centre.y})`">
          <g v-if="drawnLinks.length" fill="none" stroke-linecap="round" data-testid="fleet-map-links">
            <g
              v-for="link in drawnLinks"
              :key="link.key"
              :data-link="link.key"
              :data-state="linkEmphasis(link, lineFocus)"
              :opacity="LINE_OPACITY[linkEmphasis(link, lineFocus)]"
              @pointerenter="onEnter($event, { kind: 'link', key: link.key })"
              @pointerleave="onLeaveHot"
            >
              <path :d="link.d" :stroke="linkEmphasis(link, lineFocus) === 'lit' ? '#bae6fd' : '#38bdf8'" :stroke-width="link.width + (linkEmphasis(link, lineFocus) === 'lit' ? LIT_EXTRA_PX : 0)" pointer-events="none" />
              <path :d="link.d" stroke="transparent" :stroke-width="coarse ? 24 : 10" pointer-events="stroke" />
            </g>
          </g>
          <g v-if="drawnArcs.length" fill="none" stroke-linecap="round" data-testid="fleet-map-arcs">
            <g
              v-for="arc in drawnArcs"
              :key="arc.key"
              :data-arc="arc.key"
              :data-tone="arc.tone.tone"
              :opacity="ARC_OPACITY[linkEmphasis({ ...arc, key: `arc ${arc.key}` }, lineFocus)]"
              @pointerenter="onEnter($event, { kind: 'arc', key: arc.key })"
              @pointerleave="onLeaveHot"
            >
              <path :d="arc.d" :class="ARC_CLASS[arc.tone.tone]" stroke-width="1.75" :stroke-dasharray="dashOf(arc.tone)" pointer-events="none" />
              <path :d="arc.d" stroke="transparent" :stroke-width="coarse ? 24 : 10" pointer-events="stroke" />
            </g>
          </g>
          <g
            v-for="{ cluster, x, y } in marks"
            :key="cluster.key"
            :transform="`translate(${x.toFixed(2)} ${y.toFixed(2)})`"
            role="button"
            :tabindex="tabKey === cluster.key ? 0 : -1"
            :aria-label="labels.get(cluster.key)"
            class="cursor-pointer outline-none"
            :data-marker="`c:${cluster.key}`"
            :data-count="cluster.ids.length"
            :data-hot="(hot?.kind === 'mark' && hot.key === cluster.key) || undefined"
            @click.stop="activate(cluster, $event.currentTarget as Element)"
            @keydown="onMarkKeydown($event, cluster)"
            @pointerenter="onEnter($event, { kind: 'mark', key: cluster.key })"
            @pointerleave="onLeaveHot"
            @focus="noteFocus($event.target as Element, cluster.key)"
            @blur="onBlur"
          >
            <circle :r="hitRadius(cluster.ids.length)" fill="transparent" />
            <FleetMapMark :count="cluster.ids.length" :trouble="redNumber(cluster)" :tone="cluster.tone" :ring="ringFor(cluster)" :group-color="groupColor(cluster.ids)" />
          </g>
          <g v-if="nameLabels.length" class="pointer-events-none" aria-hidden="true" data-testid="fleet-map-names" stroke="oklch(0.18 0.025 265)" stroke-width="3" stroke-linejoin="round" paint-order="stroke">
            <text v-for="label in nameLabels" :key="label.key" :x="label.x" :y="label.y" :text-anchor="label.anchor">
              <tspan :x="label.x" class="fill-white font-mono" font-size="11">{{ label.name }}</tspan>
              <tspan v-if="label.services" :x="label.x" dy="13" class="fill-white/75" font-size="10">{{ label.services }}</tspan>
            </text>
          </g>
        </g>
      </svg>
    </div>

    <!-- Right after the globe, so Tab goes from a mark into its card. -->
    <div ref="cardBox" @pointerenter="keepCard" @pointerleave="onLeaveHot" @focusout="onCardFocusOut" @keydown.esc.stop.prevent="onCardEscape">
      <FleetMapCard
        v-if="card"
        class="absolute z-30"
        :style="card.style"
        :mode="card.mode"
        :nodes="card.nodes"
        :place="card.place"
        :facts="facts"
        :hint="card.hint"
        :connections="'connections' in card ? card.connections : undefined"
        :link="'link' in card ? card.link : undefined"
        :openable="card.mode === 'node' && coarse"
        @open="openFromCard"
      />
    </div>
    <MapCableCard v-if="cables && cableHit && !card && !turning" class="absolute z-30" :style="besideSpot(cablePointer, 6)" :layer="cables" :hit="cableHit" />

    <MapZoomControls
      class="absolute z-10"
      :style="{ right: `${inset.right + 12}px`, bottom: `${inset.bottom + 12}px` }"
      :can-zoom-in="view.zoom < maxZoom * 0.999"
      :can-zoom-out="view.zoom > MIN_GLOBE_ZOOM * 1.001"
      :can-fit="points.length > 0"
      :room="height - inset.top - inset.bottom - 24"
      @zoom-in="zoomBy(1.6)"
      @zoom-out="zoomBy(1 / 1.6)"
      @fit="fitFleet"
    >
      <template #default="slot">
        <button v-if="!reducedMotion" type="button" :class="[slot.buttonClass, spinning && 'bg-accent']" :aria-pressed="spinning" :aria-label="$t('fleet.map.globe.spin')" :title="$t('fleet.map.globe.spin')" @click="toggleSpin">
          <Orbit class="size-4" aria-hidden="true" />
        </button>
        <slot name="buttons" v-bind="slot" />
      </template>
    </MapZoomControls>
  </div>
</template>
