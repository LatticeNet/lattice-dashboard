/**
 * Pure model for the fleet map (design 23, sections 4.1 and 4.2): where the
 * nodes are, drawn as status clusters with counts.
 *
 * Thirteen nodes in Los Angeles used to be thirteen 2-unit dots on one spot,
 * read as a single blob of whatever colour was drawn last. A cluster is one
 * mark with a count, coloured by the worst state among its members, with the
 * number not reporting beside it, so an offline node is never hidden under
 * twelve green ones. Home draws the clusters as its one picture; the Map page
 * recomputes them per zoom, and a click on one opens its node, zooms in on
 * it, or spreads it out when no zoom can split it.
 *
 * GeoIP puts every node of one city on the city's one coordinate, so twelve
 * Los Angeles nodes stayed one "12" at any zoom: two marks need 22 px apart
 * with a mouse and 44 px with a finger, and identical points are 0 px apart
 * at every zoom. A spread (spreadSlots) fans such a pile out around its spot,
 * each member its own mark on a leader line, without moving the spot.
 *
 * Kept free of Vue so `node --test` covers it directly.
 */
import { ATTENTION_ORDER, type NodeStatus } from "@/lib/nodeStatus";

export const MAP_WIDTH = 1000;
/** Map units per radian: Mercator stretches north and south by the same factor as east and west. */
const PER_RADIAN = MAP_WIDTH / (2 * Math.PI);
const RAD = Math.PI / 180;

/** Mercator's distance from the equator, north positive, in map units. */
function mercator(lat: number): number {
  return PER_RADIAN * Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2));
}

/**
 * The stretch of the world the map is about: from the north of Greenland's
 * coast to below Cape Horn. y is 0 at its north end and MAP_HEIGHT at its
 * south end; farther places have a y outside of that, and show when a frame is
 * too tall for the stretch alone or a machine is there (Reach).
 */
export const NORTH_LIMIT = 78;
export const SOUTH_LIMIT = -58;
const TOP = mercator(NORTH_LIMIT);
export const MAP_HEIGHT = TOP - mercator(SOUTH_LIMIT);
/** The farthest a frame may show, in map units: 88 N to 85 S, drawn as ocean past the map's stretch (mapData.flatCoastline). */
const FAR_NORTH = TOP - mercator(88);
const FAR_SOUTH = TOP - mercator(-85);
/** A pole is infinitely far away; the data is drawn to here, past what a frame can show, so nothing ends in a band. */
const POLE = 89.9;

/** Web Mercator, the map's one projection: degrees to map units, clamped to the world. unproject undoes it. */
export function project(lon: number, lat: number): { x: number; y: number } {
  const lonClamped = Math.max(-180, Math.min(180, lon));
  const latClamped = Math.max(-POLE, Math.min(POLE, lat));
  return { x: ((lonClamped + 180) / 360) * MAP_WIDTH, y: TOP - mercator(latClamped) };
}

/** Map units back to degrees; x in another copy of the world gives a longitude past 180. */
export function unproject(x: number, y: number): { lon: number; lat: number } {
  return { lon: (x / MAP_WIDTH) * 360 - 180, lat: (2 * Math.atan(Math.exp((TOP - y) / PER_RADIAN)) - Math.PI / 2) / RAD };
}

/** Whether a place lies outside the map's stretch: Home's picture ends there and cannot be moved. */
export function beyondStretch(y: number): boolean {
  return y < 0 || y > MAP_HEIGHT;
}
/** Where Home's picture draws a place: its own spot, or for one past the edge the nearest one `margin` units inside it. */
export function insideStretch(y: number, margin: number): number {
  return Math.max(margin, Math.min(MAP_HEIGHT - margin, y));
}

/** The y the data ends at in the south; an edge along it is no coast. */
export const SOUTH_EDGE = project(0, -90).y;

/** An SVG path for one ring of flat [lon, lat, lon, lat, ...] pairs. */
export function ringPath(ring: readonly number[]): string {
  let d = "";
  for (let i = 0; i + 1 < ring.length; i += 2) {
    const lon = ring[i];
    const lat = ring[i + 1];
    if (lon === undefined || lat === undefined) break;
    const point = project(lon, lat);
    d += `${i === 0 ? "M" : "L"}${point.x.toFixed(1)} ${point.y.toFixed(1)} `;
  }
  return d ? `${d}Z` : "";
}

export interface MapPoint {
  id: string;
  x: number;
  y: number;
  status: NodeStatus;
  /** One of its services failed. */
  failing?: boolean;
}

/** What a cluster's colour says, worst member first. */
export type ClusterTone = "destructive" | "warning" | "muted" | "success";

export interface MapCluster {
  /** Stable while the membership holds: the smallest member id. */
  key: string;
  x: number;
  y: number;
  ids: string[];
  /** Members that are not reporting (offline or never reported). */
  down: number;
  /** Members that need a hand: not reporting, or with a failed service. The one red number of a mark. */
  trouble: number;
  tone: ClusterTone;
}

const DOWN = new Set<NodeStatus>(["offline", "never_reported"]);

function inTrouble(member: MapPoint): boolean {
  return DOWN.has(member.status) || !!member.failing;
}
function troubleOf(members: readonly MapPoint[]): number {
  return members.filter(inTrouble).length;
}

/**
 * The red number a mark carries, or 0 for none: how many of its machines need
 * a hand. One machine that is not reporting carries none, its whole mark is
 * red already.
 */
export function redNumber(cluster: Pick<MapCluster, "ids" | "down" | "trouble">): number {
  return cluster.ids.length === 1 && cluster.down > 0 ? 0 : cluster.trouble;
}

/**
 * The colour a set of statuses earns: offline beats degraded beats the quiet
 * states. A never-reported node alone is quiet (muted), but beside online
 * nodes it is one of the cluster's down count, so the cluster cannot read
 * green while its badge counts it.
 */
export function clusterTone(statuses: readonly NodeStatus[]): ClusterTone {
  if (statuses.includes("offline")) return "destructive";
  if (statuses.includes("degraded")) return "warning";
  if (statuses.length > 0 && statuses.every((status) => status !== "online")) return "muted";
  if (statuses.includes("never_reported")) return "warning";
  return "success";
}

/** A circle a cluster paints or listens on, offset from the cluster's centre, in map units. */
export interface ReachCircle {
  dx: number;
  dy: number;
  r: number;
}

/**
 * The circles a cluster occupies, given its member count and the red number
 * it carries (redNumber, 0 for none): its tap target or mark at the centre,
 * and the number at the upper right.
 */
export type ClusterReach = (count: number, red: number) => readonly ReachCircle[];

/** The red number's own radius, and how far up and right of the mark's middle it sits, as a share of the mark's radius. */
export const RED_RADIUS_PX = 6.5;
export const RED_OFFSET = 0.8;

/** What a mark occupies on screen, in px: everything FleetMapMark paints that says something, and the target around it. */
export function markCircles(count: number, red: number, target: number): ReachCircle[] {
  const circles: ReachCircle[] = [{ dx: 0, dy: 0, r: target }];
  if (red > 0) {
    const offset = clusterRadius(count) * RED_OFFSET;
    circles.push({ dx: offset, dy: -offset, r: RED_RADIUS_PX });
  }
  return circles;
}

/** How far two clusters' circles overlap (negative when they are clear). */
function reachOverlap(a: { x: number; y: number }, ac: readonly ReachCircle[], b: { x: number; y: number }, bc: readonly ReachCircle[]): number {
  let worst = -Infinity;
  for (const p of ac) {
    for (const q of bc) {
      worst = Math.max(worst, p.r + q.r - Math.hypot(a.x + p.dx - b.x - q.dx, a.y + p.dy - b.y - q.dy));
    }
  }
  return worst;
}

type Building = { x: number; y: number; members: MapPoint[] };

function finished({ x, y, members }: Building): MapCluster {
  const ids = members.map((member) => member.id).sort();
  const statuses = members.map((member) => member.status);
  return {
    key: ids[0]!,
    x,
    y,
    ids,
    down: statuses.filter((status) => DOWN.has(status)).length,
    trouble: troubleOf(members),
    tone: clusterTone(statuses),
  };
}

/** The cluster some machines make, its middle at their mean. */
export function clusterOf(members: readonly MapPoint[]): MapCluster {
  const building: Building = { x: 0, y: 0, members: [...members] };
  recentre(building);
  return finished(building);
}

function reachOf({ members }: Building, reach: ClusterReach): readonly ReachCircle[] {
  const down = members.filter((member) => DOWN.has(member.status)).length;
  return reach(members.length, redNumber({ ids: members.map((member) => member.id), down, trouble: troubleOf(members) }));
}

function recentre(cluster: Building): void {
  cluster.x = cluster.members.reduce((sum, member) => sum + member.x, 0) / cluster.members.length;
  cluster.y = cluster.members.reduce((sum, member) => sum + member.y, 0) / cluster.members.length;
}

/** Two clusters whose reaches overlap, as measured when both were at the versions recorded. */
type OverlapPair = { overlap: number; i: number; j: number; vi: number; vj: number };

/**
 * Whether `a` merges before `b`: the deeper overlap first, and on a tie the
 * pair a scan over all pairs (i, then j, both in creation order) meets first.
 */
function mergesBefore(a: OverlapPair, b: OverlapPair): boolean {
  if (a.overlap !== b.overlap) return a.overlap > b.overlap;
  return a.i !== b.i ? a.i < b.i : a.j < b.j;
}

function heapPush(heap: OverlapPair[], pair: OverlapPair): void {
  heap.push(pair);
  let at = heap.length - 1;
  while (at > 0) {
    const parent = (at - 1) >> 1;
    if (!mergesBefore(heap[at]!, heap[parent]!)) break;
    [heap[at], heap[parent]] = [heap[parent]!, heap[at]!];
    at = parent;
  }
}

function heapPop(heap: OverlapPair[]): OverlapPair | undefined {
  const top = heap[0];
  const last = heap.pop();
  if (top === undefined || last === undefined || heap.length === 0) return top;
  heap[0] = last;
  for (let at = 0; ; ) {
    const left = at * 2 + 1;
    const right = left + 1;
    let first = at;
    if (left < heap.length && mergesBefore(heap[left]!, heap[first]!)) first = left;
    if (right < heap.length && mergesBefore(heap[right]!, heap[first]!)) first = right;
    if (first === at) break;
    [heap[at], heap[first]] = [heap[first]!, heap[at]!];
    at = first;
  }
  return top;
}

/**
 * Merge clusters whose reaches overlap, the most overlapping pair first,
 * until no two touch. Same result as rescanning every pair after each merge,
 * which was O(c^3) with a fresh reach per pair per scan and ran on every
 * pinch frame: here each cluster's reach is computed once and again only
 * when a merge changes it, every pair is measured once, and a merge measures
 * only the merged cluster against the rest. Pairs measured against a cluster
 * that has since merged are skipped when they come up.
 */
function separate(clusters: Building[], reach: ClusterReach): Building[] {
  const live = clusters.map((cluster) => ({
    cluster,
    circles: reachOf(cluster, reach),
    version: 0,
    alive: true,
  }));
  const heap: OverlapPair[] = [];
  // Always measured lower index first, as the full scan did, so a tie and its float result match it.
  const measure = (i: number, j: number) => {
    const a = live[i]!;
    const b = live[j]!;
    const overlap = reachOverlap(a.cluster, a.circles, b.cluster, b.circles);
    if (overlap > 0) heapPush(heap, { overlap, i, j, vi: a.version, vj: b.version });
  };
  for (let i = 0; i < live.length; i += 1) for (let j = i + 1; j < live.length; j += 1) measure(i, j);
  for (let pair = heapPop(heap); pair; pair = heapPop(heap)) {
    const keep = live[pair.i]!;
    const drop = live[pair.j]!;
    if (!keep.alive || !drop.alive || keep.version !== pair.vi || drop.version !== pair.vj) continue;
    keep.cluster.members.push(...drop.cluster.members);
    recentre(keep.cluster);
    drop.alive = false;
    keep.version += 1;
    keep.circles = reachOf(keep.cluster, reach);
    for (let k = 0; k < live.length; k += 1) {
      if (k === pair.i || !live[k]!.alive) continue;
      if (k < pair.i) measure(k, pair.i);
      else measure(pair.i, k);
    }
  }
  return live.filter((entry) => entry.alive).map((entry) => entry.cluster);
}

/**
 * Greedy clustering in map units. Points are taken worst first (so a cluster
 * forms around a node that needs a hand rather than absorbing it at its
 * edge), and each joins the nearest cluster whose centre is within `radius`;
 * the centre then moves to the members' mean. Pass the radius in map units at
 * the current zoom (screen radius divided by the scale), so clusters split as
 * the operator zooms in.
 *
 * With `reach`, two clusters whose circles overlap are then merged, most
 * overlapping pair first, until no two touch. The merge radius alone left
 * London and a two-node cluster 18 px apart on a phone with 44 px targets
 * that overlapped by 26 px, so a tap on one could open the other; and at
 * 1440 a San Jose mark sat on the 12-node Los Angeles one.
 */
export function clusterPoints(points: readonly MapPoint[], radius: number, reach?: ClusterReach): MapCluster[] {
  const ordered = [...points].sort(
    (a, b) => ATTENTION_ORDER[a.status] - ATTENTION_ORDER[b.status] || a.id.localeCompare(b.id),
  );
  const greedy: Building[] = [];
  for (const point of ordered) {
    let best: Building | undefined;
    let bestDistance = Infinity;
    for (const cluster of greedy) {
      const distance = Math.hypot(cluster.x - point.x, cluster.y - point.y);
      if (distance <= radius && distance < bestDistance) {
        best = cluster;
        bestDistance = distance;
      }
    }
    if (best) {
      best.members.push(point);
      recentre(best);
    } else {
      greedy.push({ x: point.x, y: point.y, members: [point] });
    }
  }
  const clusters = reach ? separate(greedy, reach) : greedy;
  return clusters.map(finished);
}

/**
 * Clusters that were formed elsewhere and then put on the screen (the globe
 * turns two places on its edge almost into one), joined until no two overlap
 * there. `x`, `y` and the reach are in px; `byId` holds the members.
 */
export function joinOverlapping(placed: readonly { cluster: MapCluster; x: number; y: number }[], byId: ReadonlyMap<string, MapPoint>, reach: ClusterReach): MapCluster[] {
  const buildings = placed.map(({ cluster, x, y }): Building => ({
    x,
    y,
    members: cluster.ids.flatMap((id) => {
      const point = byId.get(id);
      return point ? [{ ...point, x, y }] : [];
    }),
  }));
  return separate(buildings, reach).map(finished);
}

/** A mark's radius in screen pixels: grows with the square root of its count, capped. */
export function clusterRadius(count: number, base = 7): number {
  return Math.min(base * 2.6, base + Math.sqrt(Math.max(0, count - 1)) * 3);
}

/** How the map clusters at a zoom: the merge radius and the reach, both in map units at that zoom. */
export type ClusteringAt = (scale: number) => { radius: number; reach?: ClusterReach };

/**
 * The zoom that splits a cluster as far as any zoom will: its members are
 * clustered the way the map would at `max`, then at each step of x1.25 from
 * the current zoom, and the first zoom where they fall into as many marks
 * as at `max` is taken with a little room (x1.2), capped at `max`. Returns
 * undefined when no zoom up to `max` splits them (13 nodes resolved to one
 * city), where the map spreads them out instead.
 *
 * It used to aim the farthest two members past the merge radius, which left
 * a middle member chaining all three back into one mark: London, Falkenstein
 * and Helsinki on a phone took a tap that zoomed and still showed one "3".
 * It then stopped at the first split, which on a phone peeled one city off
 * a Los Angeles pile per tap: five taps to reach the six on one spot.
 */
export function zoomToSplit(members: readonly MapPoint[], clusteringAt: ClusteringAt, current: number, max = 5): number | undefined {
  if (members.length < 2) return undefined;
  return zoomWhereApart((scale) => {
    const { radius, reach } = clusteringAt(scale);
    return clusterPoints(members, radius, reach).length;
  }, current, max);
}

/** zoomToSplit's search, for whatever says how many marks the members fall into at a zoom (the globe counts them as it draws them). */
export function zoomWhereApart(marksAt: (scale: number) => number, current: number, max: number): number | undefined {
  const apart = marksAt(max);
  if (apart < 2) return undefined;
  for (let scale = current * 1.25; ; scale *= 1.25) {
    const at = Math.min(scale, max);
    if (marksAt(at) >= apart) {
      const want = Math.min(max, at * 1.2);
      return want > current + 0.01 ? want : undefined;
    }
    if (at >= max) return undefined;
  }
}

/**
 * Where a cluster is, from all its members: one city, one country with
 * several cities, or several countries. Named by its first member, "3 nodes
 * in Osaka, JP" held two Tokyo nodes.
 */
export type ClusterPlace =
  | { kind: "city"; city: string; country?: string }
  | { kind: "country"; country: string }
  | { kind: "places"; count: number }
  | { kind: "unknown" };

export function clusterPlace(geos: readonly ({ city?: string; country?: string } | undefined)[]): ClusterPlace {
  const cities = new Set(geos.map((geo) => geo?.city?.trim() || "").filter(Boolean));
  const countries = new Set(geos.map((geo) => geo?.country?.trim() || "").filter(Boolean));
  if (cities.size === 1 && countries.size <= 1) return { kind: "city", city: [...cities][0]!, country: [...countries][0] };
  if (countries.size === 1) return { kind: "country", country: [...countries][0]! };
  if (countries.size > 1) return { kind: "places", count: countries.size };
  if (cities.size > 1) return { kind: "places", count: cities.size };
  return { kind: "unknown" };
}

/* -------------------------------- the view -------------------------------- */

/** The drawing area, in px. */
export interface Frame {
  width: number;
  height: number;
  /** What the view must be able to show in it, whatever the usual limits say. */
  reach?: Reach;
}

/** The fleet's extent, and what lies over the frame: every machine in it can be brought clear of that. */
export interface Reach {
  /** The y of its northernmost and southernmost machine, and how wide its row is (unrollPoints), in map units. */
  north: number;
  south: number;
  width: number;
  inset: Inset;
}
/** How far inside the clear area the northernmost and the southernmost machine can always be brought, in px. */
const REACH_MARGIN_PX = 40;

export function reachFor(points: readonly { x: number; y: number }[], inset: Inset): Reach | undefined {
  if (!points.length) return undefined;
  const row = unrollPoints(points);
  const xs = row.map((point) => point.x);
  const ys = row.map((point) => point.y);
  return { north: Math.min(...ys), south: Math.max(...ys), width: Math.max(...xs) - Math.min(...xs), inset };
}

/** What lies over the edges of the drawing area (the controls, the panel), in px. */
export interface Inset {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const NO_INSET: Inset = { left: 0, top: 0, right: 0, bottom: 0 };
/** A frame that shows the map's stretch of the world at one px per map unit. */
export const WORLD_FRAME: Frame = { width: MAP_WIDTH, height: MAP_HEIGHT };

/**
 * The deepest zoom, in screen px per degree of longitude, the same on a phone
 * as on a desktop. The finer coastline (lib/map/data/coastline-50m.json) is
 * simplified to 0.02 degrees, under 3 px here, and two cities a quarter of a
 * degree apart are 32 px apart. A GeoIP location is a city's point, so going
 * deeper would show nothing true about the machines.
 */
export const MAX_PX_PER_DEGREE = 128;
/** From here on the bundled outline (simplified to 0.35 degrees) looks cut with scissors, and the finer one is drawn. */
export const FINE_PX_PER_DEGREE = 10;

export function pxPerDegree(scale: number): number {
  return (scale * MAP_WIDTH) / 360;
}

/** Where the map is drawn: px = map units * `scale` + x or y. */
export interface Viewport {
  scale: number;
  x: number;
  y: number;
}

/** The smallest part of a frame's width one world may take; the next copy fills the rest. */
const SMALLEST_WORLD = 0.7;

/** The zoom at which a stretch of `width` by `height` map units fills the clear part of a frame, with `margin` px to spare. */
function scaleToFit(width: number, height: number, frame: Frame, inset: Inset, margin: number): number {
  const room = (side: number, span: number) => Math.max(1, side - margin * 2) / Math.max(1e-9, span);
  return Math.min(room(frame.width - inset.left - inset.right, width), room(frame.height - inset.top - inset.bottom, height));
}

/**
 * The smallest zoom. Up and down the world covers the frame, so no band is
 * left empty: past the map's stretch there is ocean to show. Sideways the world
 * repeats, so it may be narrower than the frame: the whole of it then fits
 * beside the page's panel, and the next copy runs on under the panel.
 *
 * Beside a panel in a small window that is still too deep for a fleet on every
 * side of the world (four machines were under the panel at 800 px), so there
 * the fleet sets the limit, and more ocean shows above and below. A phone's
 * panel lies below the map, and its limit stays.
 */
export function minScaleFor(frame: Frame): number {
  const { width, height, reach } = frame;
  const scale = Math.max((width * SMALLEST_WORLD) / MAP_WIDTH, height / (FAR_SOUTH - FAR_NORTH));
  if (!(scale > 0)) return 1;
  if (!reach || reach.inset.left + reach.inset.right <= 0) return scale;
  return Math.min(scale, Math.max(scale / 3, scaleToFit(reach.width, reach.south - reach.north, frame, reach.inset, FIT_MARGIN_PX)));
}

/** The deepest zoom of a frame, always past its smallest one. */
export function maxScaleFor(frame: Frame): number {
  return Math.max((MAX_PX_PER_DEGREE * 360) / MAP_WIDTH, minScaleFor(frame) * 2);
}

function clampTo(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * The one wrapping rule: the world repeats sideways, so x only says where a
 * copy starts. It is kept in (-world, 0], which puts one copy's left edge at
 * or left of the frame's; that copy and the next ones fill the frame.
 */
export function wrapX(x: number, scale: number): number {
  const world = MAP_WIDTH * scale;
  if (!(world > 0)) return 0;
  const rest = x % world;
  return rest > 0 ? rest - world : rest || 0;
}

/**
 * Where y may be at a zoom: the map's stretch (78 N to 58 S) covers the frame.
 * In a frame taller than the stretch, all of it is in the frame instead, and
 * what shows past it is still the world. Either way the view may go on until
 * the outermost machines (frame.reach) are in the clear part of the frame: one
 * at 80 N was above the map's edge, and one at 77 N under the title.
 */
function yRange(scale: number, frame: Frame): { min: number; max: number } {
  const foot = frame.height - MAP_HEIGHT * scale;
  let min = Math.max(Math.min(foot, 0), frame.height - FAR_SOUTH * scale);
  let max = Math.min(Math.max(foot, 0), -FAR_NORTH * scale);
  // So small that the world is shorter than the frame: the stretch anywhere in it.
  if (min > max) [min, max] = [0, foot];
  const { reach } = frame;
  if (!reach) return { min, max };
  return {
    min: Math.min(min, frame.height - reach.inset.bottom - REACH_MARGIN_PX - reach.south * scale),
    max: Math.max(max, reach.inset.top + REACH_MARGIN_PX - reach.north * scale),
  };
}

/**
 * A viewport the map may show: the zoom inside its limits, x wrapped, and y
 * held (yRange). Pan, zoom and glide all end here; zoom and glide used to
 * clamp x to one world and jumped back after a wrap.
 */
export function clampViewport(next: Viewport, maxScale: number, frame: Frame = WORLD_FRAME): Viewport {
  const scale = clampTo(next.scale, minScaleFor(frame), maxScale);
  const { min, max } = yRange(scale, frame);
  return { scale, x: wrapX(next.x, scale), y: clampTo(next.y, min, max) || 0 };
}

/** Zoom to `scale` keeping the map point under `anchor` (px in the frame) where it is: the pointer, a pinch's middle. */
export function zoomAround(current: Viewport, scale: number, anchor: { x: number; y: number }, maxScale: number, frame: Frame = WORLD_FRAME): Viewport {
  const worldX = (anchor.x - current.x) / current.scale;
  const worldY = (anchor.y - current.y) / current.scale;
  const next = clampTo(scale, minScaleFor(frame), maxScale);
  return clampViewport({ scale: next, x: anchor.x - worldX * next, y: anchor.y - worldY * next }, maxScale, frame);
}

/** Put a map point in the middle of the part of the frame nothing lies over, at `scale`. */
export function centreOn(x: number, y: number, scale: number, maxScale: number, frame: Frame = WORLD_FRAME, inset: Inset = NO_INSET): Viewport {
  const next = clampTo(scale, minScaleFor(frame), maxScale);
  const midX = (inset.left + frame.width - inset.right) / 2;
  const midY = (inset.top + frame.height - inset.bottom) / 2;
  return clampViewport({ scale: next, x: midX - x * next, y: midY - y * next }, maxScale, frame);
}

/**
 * Points moved by whole worlds so that the widest empty stretch between them
 * is where the row starts and ends: Tokyo and Los Angeles are 100 degrees
 * apart across the Pacific, not 258 across Eurasia, and Fiji (178) and Samoa
 * (-172) are neighbours. Every distance between them is then the short one.
 */
export function unrollPoints<T extends { x: number }>(points: readonly T[]): T[] {
  if (points.length < 2) return [...points];
  const sorted = points.map((point) => point.x).sort((a, b) => a - b);
  let start = sorted[0]!;
  let widest = start + MAP_WIDTH - sorted[sorted.length - 1]!;
  for (let i = 1; i < sorted.length; i += 1) {
    const gap = sorted[i]! - sorted[i - 1]!;
    if (gap > widest) {
      widest = gap;
      start = sorted[i]!;
    }
  }
  return points.map((point) => (point.x < start ? { ...point, x: point.x + MAP_WIDTH } : point));
}

/** The start of the stretch of `width` that holds the most of the sorted values, and the middle of what it holds. */
function busiestMiddle(sorted: readonly number[], width: number): number {
  let best = 0;
  let middle = sorted[0] ?? 0;
  for (let from = 0, to = 0; from < sorted.length; from += 1) {
    while (to < sorted.length && sorted[to]! - sorted[from]! <= width) to += 1;
    if (to - from > best) {
      best = to - from;
      middle = (sorted[from]! + sorted[to - 1]!) / 2;
    }
  }
  return middle;
}

/** The room a mark with its count and its red number takes beside its spot, in px. */
export const FIT_MARGIN_PX = 28;

/**
 * The view that holds every point in the part of the frame nothing lies over,
 * with `margin` px to spare. The row starts and ends at the widest stretch of
 * longitude without a point (unrollPoints), so what the panel covers is ocean
 * or a second copy. Only a frame too tall and narrow for all of it (a phone)
 * gets the smallest zoom over the stretch that holds the most. Points on one
 * spot get a close view: near enough to see the coast.
 */
export function fitViewport(points: readonly { x: number; y: number }[], maxScale: number, frame: Frame = WORLD_FRAME, inset: Inset = NO_INSET, margin = FIT_MARGIN_PX): Viewport {
  if (points.length === 0) return centreOn(MAP_WIDTH / 2, MAP_HEIGHT / 2, Math.max(minScaleFor(frame), (frame.width - inset.left - inset.right) / MAP_WIDTH), maxScale, frame, inset);
  // The frame's own reach is the fleet's, and some points may be fewer than that.
  const within: Frame = frame.reach ? frame : { ...frame, reach: reachFor(points, inset) };
  const min = minScaleFor(within);
  const row = unrollPoints(points);
  const xs = row.map((point) => point.x).sort((a, b) => a - b);
  const ys = row.map((point) => point.y);
  const minX = xs[0]!;
  const maxX = xs[xs.length - 1]!;
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const clearWidth = Math.max(1, frame.width - inset.left - inset.right);
  const oneSpot = maxX - minX < 1 && maxY - minY < 1;
  const scale = oneSpot ? (clearWidth / MAP_WIDTH) * 4 : scaleToFit(maxX - minX, maxY - minY, frame, inset, margin);
  const used = Math.max(min, scale);
  const shown = (clearWidth - margin * 2) / used;
  const middle = maxX - minX <= shown + 1e-6 ? (minX + maxX) / 2 : busiestMiddle(xs, Math.max(0, shown));
  return centreOn(middle, (minY + maxY) / 2, used, maxScale, within, inset);
}

/**
 * A step between two viewports, `t` from 0 to 1: the zoom moves by equal
 * ratios and the map point at the frame's centre moves in a straight line,
 * the short way round the world, so a glide from Tokyo to Los Angeles crosses
 * the Pacific. The x it returns is not wrapped; clampViewport does that.
 */
export function viewportBetween(from: Viewport, to: Viewport, t: number, frame: Frame = WORLD_FRAME): Viewport {
  if (t >= 1) return to;
  if (t <= 0) return from;
  const midX = frame.width / 2;
  const midY = frame.height / 2;
  const scale = from.scale * Math.pow(to.scale / from.scale, t);
  const fromX = (midX - from.x) / from.scale;
  const fromY = (midY - from.y) / from.scale;
  const farX = (midX - to.x) / to.scale;
  const toX = farX - Math.round((farX - fromX) / MAP_WIDTH) * MAP_WIDTH;
  const toY = (midY - to.y) / to.scale;
  const centreX = fromX + (toX - fromX) * t;
  const centreY = fromY + (toY - fromY) * t;
  return { scale, x: midX - centreX * scale, y: midY - centreY * scale };
}

/** How far past the frame's left edge a mark is still drawn there before it moves to the far side: the biggest mark with its number. */
export const MARK_EDGE_PX = 30;

/**
 * Which copy of the world a mark is drawn in, counted from the copy that
 * starts at the viewport's x, for a mark `x` px into the world: the first with
 * its middle in the part of the frame nothing covers (`clear`), and only when
 * there is none the one cut by the frame's left edge, or else the next to the
 * right. A mark is drawn once, where it is seen, so every mark the operator
 * sees is the one that answers the pointer and the keyboard.
 *
 * The left edge used to come first, so with a world as wide as the frame a
 * mark 20 px inside the right edge was drawn 20 px outside the left one.
 */
export function copyOf(x: number, viewX: number, world: number, clear: { left: number; right: number }): number {
  const from = (left: number) => -Math.floor((x + viewX - left) / world) || 0;
  const inClear = from(clear.left);
  return x + viewX + inClear * world <= clear.right ? inClear : from(-MARK_EDGE_PX);
}

/** The copies in which something from `min` to `max` px into the world shows in the frame. */
export function copiesInView(min: number, max: number, viewX: number, world: number, frameWidth: number): number[] {
  const out: number[] = [];
  for (let copy = Math.ceil((-max - viewX) / world); copy <= Math.floor((frameWidth - min - viewX) / world); copy += 1) out.push(copy || 0);
  return out;
}

/** One drawing of a line: the copy it starts in, and how many worlds past its own its far end lies there. */
export interface LinePiece {
  copy: number;
  shift: number;
}

/**
 * Where a line is drawn, its marks being in copies `a` and `b`: in every copy
 * where each of its ends is on its mark or outside the frame. A line that goes
 * round the world is then two pieces, each from its mark to the frame's edge.
 * Where the world is narrower than the frame such a piece could end before the
 * edge, in open sea; the two marks are then joined the other way, straight
 * across the map.
 */
export function linePieces({ fromX, toX, min, max, shift }: LinkCurve, a: number, b: number, viewX: number, world: number, frameWidth: number): LinePiece[] {
  const outside = (x: number, copy: number) => x + viewX + copy * world <= 0 || x + viewX + copy * world >= frameWidth;
  const whole = copiesInView(min, max, viewX, world, frameWidth).filter((copy) => (copy === a || outside(fromX, copy)) && (copy + shift === b || outside(toX, copy)));
  const reached = (outside(fromX, a) || whole.includes(a)) && (outside(toX, b - shift) || whole.includes(b - shift));
  return reached ? whole.map((copy) => ({ copy, shift })) : [{ copy: a, shift: b - a }];
}

/** The first zoom past `current` where the members fall into more than one mark, or undefined. */
function firstSplitZoom(members: readonly MapPoint[], clusteringAt: ClusteringAt, current: number, max: number): number | undefined {
  for (let scale = current * 1.25; ; scale *= 1.25) {
    const at = Math.min(scale, max);
    const { radius, reach } = clusteringAt(at);
    if (clusterPoints(members, radius, reach).length > 1) return at;
    if (at >= max) return undefined;
  }
}

/**
 * Where a click on a cluster takes the map: as deep as splits it as far as
 * any zoom will (zoomToSplit), but no deeper than keeps every member in the
 * clear part of the frame with `margin` px to spare, and never shallower
 * than its first split, so each click makes progress. When even the first
 * split cannot hold them all, the view centres on the biggest mark there.
 * Undefined when no zoom splits them: the map spreads them instead.
 *
 * Centred on the cluster's middle at the deepest split, a phone's x1 pile
 * of Los Angeles, its region and Honolulu showed neither: the middle of the
 * Pacific at x33.
 */
export function splitView(
  members: readonly MapPoint[],
  clusteringAt: ClusteringAt,
  current: number,
  max: number,
  margin: number,
  frame: Frame = WORLD_FRAME,
  inset: Inset = NO_INSET,
): Viewport | undefined {
  const deepest = zoomToSplit(members, clusteringAt, current, max);
  if (deepest === undefined) return undefined;
  const first = firstSplitZoom(members, clusteringAt, current, max) ?? deepest;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const member of members) {
    minX = Math.min(minX, member.x);
    maxX = Math.max(maxX, member.x);
    minY = Math.min(minY, member.y);
    maxY = Math.max(maxY, member.y);
  }
  const room = (span: number, side: number) => (span > 1e-9 ? Math.max(0, side - margin * 2) / span : Infinity);
  const fits = Math.min(room(maxX - minX, frame.width - inset.left - inset.right), room(maxY - minY, frame.height - inset.top - inset.bottom));
  const scale = Math.max(first, Math.min(deepest, fits));
  if (scale <= fits) return centreOn((minX + maxX) / 2, (minY + maxY) / 2, scale, max, frame, inset);
  const { radius, reach } = clusteringAt(scale);
  const biggest = clusterPoints(members, radius, reach).sort((a, b) => b.ids.length - a.ids.length)[0]!;
  return centreOn(biggest.x, biggest.y, scale, max, frame, inset);
}

/** What a click on a cluster does. */
export type ClusterAction = { action: "open" } | { action: "zoom"; view: Viewport } | { action: "spread" } | { action: "list" };

/**
 * What a click on a cluster does: open its one node; zoom in while a zoom
 * can split it (splitView), so every member that has a place of its own is
 * drawn there; spread it once none can (members on one spot, or closer than
 * two targets at the deepest zoom); and list its members when the frame
 * cannot hold a spread of that many. Twelve on one Los Angeles point and one
 * in San Jose take a zoom, then a spread: a spread straight away would hang
 * San Jose on a leader line from Los Angeles.
 *
 * `spreadFits` answers for the spot as near the frame's middle as the map
 * can pan it, so the card's "spread them out" is what the click then does.
 */
export function clusterAction(
  members: readonly MapPoint[],
  clusteringAt: ClusteringAt,
  current: number,
  max: number,
  margin: number,
  spreadFits: (count: number) => boolean,
  frame: Frame = WORLD_FRAME,
  inset: Inset = NO_INSET,
): ClusterAction {
  if (members.length < 2) return { action: "open" };
  const view = splitView(members, clusteringAt, current, max, margin, frame, inset);
  if (view) return { action: "zoom", view };
  return spreadFits(members.length) ? { action: "spread" } : { action: "list" };
}

/* ---------------------------------- card ---------------------------------- */

/** A box in px from the map's top left. */
export interface PxBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Where the card of a spot goes: right of it, or left where the clear part of
 * the frame ends first; from just above it, or in the lower half ending just
 * below it. The lowest `foot` px stay free: the cables' credit is there, and
 * its license wants it readable. `maxHeight` keeps the card inside the frame.
 */
export function cardBesideSpot(at: { x: number; y: number }, reach: number, frame: Frame, clear: Inset, width: number, foot: number, edge = 4): { left: number; top?: number; bottom?: number; maxHeight: number } {
  const rightOf = at.x + reach + 10;
  const left = Math.max(edge, rightOf + width <= frame.width - clear.right ? rightOf : at.x - reach - 10 - width);
  const free = frame.height - Math.max(edge, foot);
  if (at.y > (clear.top + frame.height - clear.bottom) / 2) {
    const end = Math.min(free, at.y + 16);
    return { left, bottom: frame.height - end, maxHeight: end - edge };
  }
  const top = Math.max(edge, at.y - 16);
  return { left, top, maxHeight: free - top };
}

function boxesMeet(a: PxBox, b: PxBox): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/**
 * Where a spread leg's card goes: beside the whole spread, clear of its legs
 * and of the box the page's member list covers (`avoid`). In order: beside
 * the spread on the side away from the list, the other side, past the far
 * edge of the list, above the spread, below it. The card's height is an
 * estimate (it is laid out after it is placed), so it is taken generously.
 * Returns `left` and either `top` or `bottom` (px from the frame's bottom).
 *
 * With the spread near the frame's left edge the left side did not fit and
 * the card fell back to the right, onto the list it was meant to sit beside:
 * over its header, its Close and the highlighted row.
 */
export function cardBesideSpread(
  spread: PxBox,
  leg: { y: number },
  avoid: PxBox | null,
  frame: { width: number; height: number },
  card: { width: number; height: number },
  gap = 10,
  edge = 4,
): { left: number; top?: number; bottom?: number } {
  type Place = { left: number; top?: number; bottom?: number };
  type Candidate = { place: Place; box: PxBox; above?: boolean };
  // Beside the spread the card lines up with the leg: from just above it, or (in the frame's lower half) ending just below it.
  const lower = leg.y > frame.height / 2;
  const besideBottom = Math.min(frame.height - edge, leg.y + 16);
  const besideTop = lower ? besideBottom - card.height : Math.max(edge, leg.y - 16);
  const beside = (left: number): Candidate => ({
    place: lower ? { left, bottom: frame.height - besideBottom } : { left, top: besideTop },
    box: { left, right: left + card.width, top: besideTop, bottom: besideTop + card.height },
  });
  const leftOf = (x: number) => x - gap - card.width;
  const listOnLeft = avoid !== null && avoid.right <= (spread.left + spread.right) / 2;
  const right = beside(spread.right + gap);
  const left = beside(leftOf(spread.left));
  const candidates: Candidate[] = listOnLeft ? [right, left] : avoid ? [left, right] : [right, left];
  if (avoid) candidates.push(beside(listOnLeft ? leftOf(avoid.left) : avoid.right + gap));
  const centred = Math.min(Math.max(edge, (spread.left + spread.right) / 2 - card.width / 2), frame.width - edge - card.width);
  candidates.push({
    place: { left: centred, bottom: frame.height - (spread.top - gap) },
    box: { left: centred, right: centred + card.width, top: spread.top - gap - card.height, bottom: spread.top - gap },
    above: true,
  });
  candidates.push({
    place: { left: centred, top: spread.bottom + gap },
    box: { left: centred, right: centred + card.width, top: spread.bottom + gap, bottom: spread.bottom + gap + card.height },
  });
  for (const { place, box, above } of candidates) {
    if (box.left < edge || box.right > frame.width - edge) continue;
    // Above must stay inside the frame (over it sit the page's header and controls); below may hang past its foot.
    if ((above && box.top < edge) || box.top > frame.height) continue;
    if (boxesMeet(box, spread) || (avoid && boxesMeet(box, avoid))) continue;
    return place;
  }
  // Nothing is free: beside the spread on the side away from the list, inside the frame.
  const fallback = candidates[0]!.place;
  return { ...fallback, left: Math.min(Math.max(edge, fallback.left), frame.width - edge - card.width) };
}

/* --------------------------------- spread --------------------------------- */

/** One member's place in a spread, in screen px from the shared spot. */
export interface SpreadSlot {
  dx: number;
  dy: number;
}

/** How far a point is from the segment that runs from the origin to (x, y). */
function distanceToLeader(px: number, py: number, x: number, y: number): number {
  const length2 = x * x + y * y;
  const t = length2 > 0 ? Math.max(0, Math.min(1, (px * x + py * y) / length2)) : 0;
  return Math.hypot(px - t * x, py - t * y);
}

/**
 * Where a spread puts `count` members around their shared spot (`anchor`, in
 * screen px inside a frame of `frame` px): the cells of a hex grid `spacing`
 * px apart, nearest first, keeping every target whole inside the frame
 * (`inset` px from each edge). Six members make one ring with the first at
 * twelve o'clock; twelve add the six nearest cells of the next ring, between
 * the first six.
 *
 * A circle of twelve 44 px targets needs about 190 px across, more than a
 * 343 px phone map is tall (171 px); hex cells pack the same targets into
 * the frame and slide to one side of a spot near its edge. Returns undefined
 * when the frame cannot hold them all (the page lists them instead).
 *
 * Near an edge the nearest free cells include ones straight behind a chosen
 * inner cell, and a leader line to such a cell ran through the inner mark
 * (5 of 12 on a phone's Los Angeles). A cell whose leader line passes within
 * `clearance` px of a chosen nearer mark is passed over while a farther cell
 * with a clear line remains, and taken only when nothing else fits.
 *
 * Slots come in the order members should take them: inner ring first, then
 * clockwise from twelve o'clock, so the member that needs a hand most (the
 * caller sorts them) sits at the top.
 */
export function spreadSlots(
  count: number,
  anchor: { x: number; y: number },
  frame: { width: number; height: number },
  spacing: number,
  inset: number,
  clearance = 0,
  maxRings = 12,
): SpreadSlot[] | undefined {
  if (count < 1 || !(spacing > 0)) return count < 1 ? [] : undefined;
  // A hex lattice turned so one neighbour is straight up: basis (0, -s) and (s * sqrt(3) / 2, -s / 2).
  const ax = 0;
  const ay = -spacing;
  const bx = (spacing * Math.sqrt(3)) / 2;
  const by = -spacing / 2;
  const fits = (dx: number, dy: number) => {
    const x = anchor.x + dx;
    const y = anchor.y + dy;
    return x >= inset && x <= frame.width - inset && y >= inset && y <= frame.height - inset;
  };
  const cells: (SpreadSlot & { distance: number; angle: number })[] = [];
  for (let q = -maxRings; q <= maxRings; q += 1) {
    for (let r = -maxRings; r <= maxRings; r += 1) {
      const ring = (Math.abs(q) + Math.abs(r) + Math.abs(q + r)) / 2;
      if (ring === 0 || ring > maxRings) continue;
      const dx = q * ax + r * bx;
      const dy = q * ay + r * by;
      if (!fits(dx, dy)) continue;
      // Clockwise from straight up, 0 to 2 pi; rounded so cells of one ring tie exactly.
      let angle = Math.atan2(dx, -dy);
      if (angle < -1e-9) angle += Math.PI * 2;
      cells.push({ dx, dy, distance: Math.round(Math.hypot(dx, dy) * 1000) / 1000, angle: Math.round(angle * 1e6) / 1e6 });
    }
  }
  if (cells.length < count) return undefined;
  const byDistance = (a: (typeof cells)[number], b: (typeof cells)[number]) => a.distance - b.distance || a.angle - b.angle;
  cells.sort(byDistance);
  // A farther cell can never sit on a nearer cell's line (it would be within `clearance` of that cell), so each
  // cell is checked only against the nearer ones already chosen.
  const chosen: typeof cells = [];
  const blocked: typeof cells = [];
  for (const cell of cells) {
    if (chosen.length === count) break;
    const clear = clearance <= 0 || chosen.every((mark) => distanceToLeader(mark.dx, mark.dy, cell.dx, cell.dy) > clearance);
    (clear ? chosen : blocked).push(cell);
  }
  for (const cell of blocked) {
    if (chosen.length === count) break;
    chosen.push(cell);
  }
  return chosen.sort(byDistance).map(({ dx, dy }) => ({ dx: Math.round(dx * 100) / 100 || 0, dy: Math.round(dy * 100) / 100 || 0 }));
}

/**
 * How many legs a spread around `anchor` can hold: the hex cells spreadSlots
 * would choose from, counted without placing them, so a label can say
 * whether a click spreads or lists without laying a spread out per pile.
 */
export function spreadCapacity(anchor: { x: number; y: number }, frame: { width: number; height: number }, spacing: number, inset: number, maxRings = 12): number {
  if (!(spacing > 0)) return 0;
  const bx = (spacing * Math.sqrt(3)) / 2;
  let count = 0;
  for (let q = -maxRings; q <= maxRings; q += 1) {
    for (let r = -maxRings; r <= maxRings; r += 1) {
      const ring = (Math.abs(q) + Math.abs(r) + Math.abs(q + r)) / 2;
      if (ring === 0 || ring > maxRings) continue;
      const x = anchor.x + r * bx;
      const y = anchor.y - q * spacing - (r * spacing) / 2;
      if (x >= inset && x <= frame.width - inset && y >= inset && y <= frame.height - inset) count += 1;
    }
  }
  return count;
}

/** Whether every leader line of a spread keeps more than `clearance` px from every other leg's mark. */
export function leadersClear(slots: readonly SpreadSlot[], clearance: number): boolean {
  return slots.every((end, i) => slots.every((mark, j) => i === j || distanceToLeader(mark.dx, mark.dy, end.dx, end.dy) > clearance));
}

/** The box a spread covers around its spot, in the same px, its targets included. */
export function spreadBox(anchor: { x: number; y: number }, slots: readonly SpreadSlot[], reach: number): { left: number; top: number; right: number; bottom: number } {
  let left = anchor.x - reach;
  let right = anchor.x + reach;
  let top = anchor.y - reach;
  let bottom = anchor.y + reach;
  for (const slot of slots) {
    left = Math.min(left, anchor.x + slot.dx - reach);
    right = Math.max(right, anchor.x + slot.dx + reach);
    top = Math.min(top, anchor.y + slot.dy - reach);
    bottom = Math.max(bottom, anchor.y + slot.dy + reach);
  }
  return { left, top, right, bottom };
}

/* ------------------------------- the keyboard ------------------------------ */

export type MapDirection = "left" | "right" | "up" | "down";

const DIRECTION: Record<MapDirection, { x: number; y: number }> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
};

/**
 * The marker an arrow key moves to: the nearest one within about 60 degrees
 * of that direction, counting sideways distance double; only when nothing
 * lies in that cone, the nearest anywhere on that side. Up from Falkenstein
 * goes to Helsinki, not to London two px higher and 48 px to the left.
 * Undefined when nothing lies that way.
 */
export function nearestInDirection(
  from: { x: number; y: number },
  candidates: readonly { key: string; x: number; y: number }[],
  direction: MapDirection,
): string | undefined {
  const axis = DIRECTION[direction];
  let inCone: string | undefined;
  let inConeScore = Infinity;
  let onSide: string | undefined;
  let onSideScore = Infinity;
  for (const candidate of candidates) {
    const dx = candidate.x - from.x;
    const dy = candidate.y - from.y;
    const along = dx * axis.x + dy * axis.y;
    if (along <= 0.5) continue;
    const across = Math.abs(dx * axis.y - dy * axis.x);
    const score = along + across * 2;
    if (across <= along * 2 && score < inConeScore) {
      inConeScore = score;
      inCone = candidate.key;
    }
    if (score < onSideScore) {
      onSideScore = score;
      onSide = candidate.key;
    }
  }
  return inCone ?? onSide;
}

/**
 * The mark after or before one in a fixed order that holds every mark: west to
 * east, then north to south, round and round. The arrow keys go where the eye
 * goes, and with that no arrow leads to a mark in the middle of four others.
 */
export function stepMark(from: string | undefined, marks: readonly { key: string; x: number; y: number }[], by: 1 | -1): string | undefined {
  if (!marks.length) return undefined;
  const order = [...marks].sort((a, b) => a.x - b.x || a.y - b.y || (a.key < b.key ? -1 : 1));
  const at = order.findIndex((mark) => mark.key === from);
  if (at < 0) return order[by > 0 ? 0 : order.length - 1]!.key;
  return order[(at + by + order.length) % order.length]!.key;
}

/* ---------------------------------- arcs ---------------------------------- */

/** A line between two marks: its path, where it starts and ends and how far it reaches sideways, and how many worlds past its own its far end lies. */
export interface LinkCurve {
  d: string;
  shift: number;
  fromX: number;
  toX: number;
  min: number;
  max: number;
}

/**
 * The path of a line between two points on the drawn map (px into the world,
 * with `world` its width), bowed north by `bend` of its length. A pair more
 * than half the world apart goes the short way round, past the map's edge:
 * Shanghai to Los Angeles crosses the Pacific, not Eurasia and the Atlantic.
 * The caller draws the pieces of it that linePieces names; one of those may ask
 * for another way round (`shift`). Undefined between a point and itself.
 */
export function linkCurve(
  from: { x: number; y: number },
  to: { x: number; y: number },
  world = MAP_WIDTH,
  bend = 0.2,
  shift = -Math.round((to.x - from.x) / world) || 0,
): LinkCurve | undefined {
  const toX = to.x + shift * world;
  const dx = toX - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-6) return undefined;
  // The normal that points up the screen (north): (dy, -dx) or (-dy, dx).
  const side = -dx > 0 ? -1 : 1;
  const cx = (from.x + toX) / 2 + (side * dy * bend);
  const cy = (from.y + to.y) / 2 - (side * dx * bend);
  const f = (value: number) => value.toFixed(1);
  return {
    d: `M${f(from.x)} ${f(from.y)} Q${f(cx)} ${f(cy)} ${f(toX)} ${f(to.y)}`,
    shift,
    fromX: from.x,
    toX,
    min: Math.min(from.x, cx, toX),
    max: Math.max(from.x, cx, toX),
  };
}

/** What one target's latency reads from the source: the matrix cell's kind, its band and its loss. */
export interface ArcReading {
  kind: "measured" | "failing" | "unknown" | "paused" | "notProbeable" | "self";
  band?: "success" | "chart-2" | "warning" | "destructive";
  loss?: number;
}

/** How one arc is drawn. */
export interface ArcTone {
  tone: "success" | "chart-2" | "warning" | "destructive" | "failing" | "unknown";
  /** A measured member loses at least `lossAttention` of its probes. */
  lossy: boolean;
}

const BAND_RANK = { success: 0, "chart-2": 1, warning: 2, destructive: 3 } as const;

/** Whether a member was probed, so that its reading is part of its place's arc. */
function inArc(reading: ArcReading | undefined): boolean {
  return reading?.kind === "measured" || reading?.kind === "failing" || reading?.kind === "unknown";
}

/** The machines an arc stands for, source first: only those probed. One beside them that nothing probes has no arc to light. */
export function arcPairs(sourceId: string, ids: readonly string[], readings: ReadonlyMap<string, ArcReading>): { fromNodeId: string; toNodeId: string }[] {
  return ids.filter((id) => inArc(readings.get(id))).map((id) => ({ fromNodeId: sourceId, toNodeId: id }));
}

/**
 * One arc per target cluster, drawn as its worst member: every probe failing
 * beats any measurement, and among measurements the slowest band wins, so a
 * slow node is never hidden behind the green of its neighbours (the same rule
 * the marks follow). A cluster nothing was heard from reads unknown, never a
 * colour. Members that are not probed from the source (paused, not
 * probeable, the source itself) are left out; none probed means no arc.
 */
export function clusterArcTone(readings: readonly (ArcReading | undefined)[], lossAttention: number): ArcTone | undefined {
  const probed = readings.some(inArc);
  let failing = false;
  let worst: ArcReading["band"];
  let lossy = false;
  for (const reading of readings) {
    if (!reading) continue;
    if (reading.kind === "failing") failing = true;
    else if (reading.kind === "measured") {
      if (reading.band && (worst === undefined || BAND_RANK[reading.band] > BAND_RANK[worst])) worst = reading.band;
      if ((reading.loss ?? 0) >= lossAttention) lossy = true;
    }
  }
  if (!probed) return undefined;
  if (failing) return { tone: "failing", lossy };
  return { tone: worst ?? "unknown", lossy };
}
