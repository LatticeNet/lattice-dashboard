/**
 * Pure model for the globe: the map's data seen from far above one point
 * (orthographic projection). Everything is turned into unit vectors once and
 * only turned and scaled per frame.
 *
 * Screen axes: x to the right, y down, in px from the middle of the globe;
 * depth is 1 at the point facing the viewer, 0 on the edge, negative behind.
 */
import { MAP_WIDTH, MAX_PX_PER_DEGREE, clusterOf, clusterPoints, joinOverlapping, unproject, type ClusterReach, type ClusteringAt, type Frame, type Inset, type MapCluster, type MapPoint } from "@/views/fleet/fleetMapModel";

const RAD = Math.PI / 180;

export interface Turn {
  /** The point facing the viewer, in degrees. */
  lon: number;
  lat: number;
}

export type Vector = readonly [x: number, y: number, z: number];

export function vectorOf(lon: number, lat: number): Vector {
  const cos = Math.cos(lat * RAD);
  return [cos * Math.cos(lon * RAD), cos * Math.sin(lon * RAD), Math.sin(lat * RAD)];
}

/** From map units back to degrees (fleetMapModel.unproject), the longitude brought back into one world. */
export function degreesAt(x: number, y: number): { lon: number; lat: number } {
  const { lon, lat } = unproject(x, y);
  return { lon: wrapLon(lon), lat };
}

export interface Seen {
  x: number;
  y: number;
  depth: number;
}

/** The projection for one turn of a globe of radius `radius`. */
export function viewFrom(turn: Turn, radius: number): (vector: Vector) => Seen {
  const sinLon = Math.sin(turn.lon * RAD);
  const cosLon = Math.cos(turn.lon * RAD);
  const sinLat = Math.sin(turn.lat * RAD);
  const cosLat = Math.cos(turn.lat * RAD);
  return ([x, y, z]) => ({
    x: radius * (y * cosLon - x * sinLon),
    y: -radius * (z * cosLat - sinLat * (x * cosLon + y * sinLon)),
    depth: cosLat * (x * cosLon + y * sinLon) + sinLat * z,
  });
}

/** The point of the earth at x, y px from the middle, or undefined beside the globe. */
export function degreesUnder(turn: Turn, radius: number, x: number, y: number): { lon: number; lat: number } | undefined {
  const east = x / radius;
  const north = -y / radius;
  const flat = east * east + north * north;
  if (flat > 1) return undefined;
  const depth = Math.sqrt(1 - flat);
  const sinLat = Math.sin(turn.lat * RAD);
  const cosLat = Math.cos(turn.lat * RAD);
  const lat = Math.asin(Math.max(-1, Math.min(1, north * cosLat + depth * sinLat))) / RAD;
  const lon = turn.lon + Math.atan2(east, depth * cosLat - north * sinLat) / RAD;
  return { lon: wrapLon(lon), lat };
}

export function wrapLon(lon: number): number {
  return lon - Math.floor((lon + 180) / 360) * 360;
}

const MAX_TILT = 80;

export function clampTurn(turn: Turn): Turn {
  return { lon: wrapLon(turn.lon), lat: Math.max(-MAX_TILT, Math.min(MAX_TILT, turn.lat)) };
}

/** Turn by a drag of dx, dy px: the point in the middle moves with the pointer, one to one. */
export function dragTurn(from: Turn, dx: number, dy: number, radius: number): Turn {
  return clampTurn({ lon: from.lon - dx / radius / RAD / Math.max(0.3, Math.cos(from.lat * RAD)), lat: from.lat + dy / radius / RAD });
}

/** Between two turns, the short way round. */
export function turnBetween(from: Turn, to: Turn, t: number): Turn {
  const lon = wrapLon(to.lon - from.lon);
  return clampTurn({ lon: from.lon + lon * t, lat: from.lat + (to.lat - from.lat) * t });
}

/** The radius that shows the whole globe in the clear part of the frame, at zoom 1. */
export function wholeGlobeRadius(frame: Frame, inset: Inset): number {
  const width = frame.width - inset.left - inset.right;
  const height = frame.height - inset.top - inset.bottom;
  return Math.max(60, Math.min(width, height) * 0.47);
}

/** How far the globe zooms in: the same ground detail as the flat map's deepest zoom. */
export function maxGlobeZoom(radius: number): number {
  return Math.max(2, MAX_PX_PER_DEGREE / (radius * RAD));
}

export const MIN_GLOBE_ZOOM = 0.8;

/**
 * A zoom the globe may have at a whole-globe radius. The radius grows when the
 * panel closes or the page goes full screen, so the same zoom can be too deep
 * a moment later: it is held again then, and at every step of a glide.
 */
export function clampGlobeZoom(zoom: number, wholeRadius: number): number {
  return Math.max(MIN_GLOBE_ZOOM, Math.min(maxGlobeZoom(wholeRadius), zoom));
}

/** The scale of a sheet MAP_WIDTH units round with the same px per degree as the globe's middle: groundPoint is in its units. */
export function flatScaleOf(radius: number): number {
  return (radius * RAD * 360) / MAP_WIDTH;
}

/**
 * Where a machine is for the globe's marks: degrees, in units of a sheet
 * MAP_WIDTH round. The flat map's units would not do: Mercator puts Helsinki
 * and Stockholm twice as far apart as the globe draws them, so their marks
 * would lie on each other here before the rule joined them.
 */
export function groundPoint(lon: number, lat: number): { x: number; y: number } {
  return { x: ((lon + 180) / 360) * MAP_WIDTH, y: ((90 - lat) / 360) * MAP_WIDTH };
}
export function groundDegrees(x: number, y: number): { lon: number; lat: number } {
  return { lon: wrapLon((x / MAP_WIDTH) * 360 - 180), lat: 90 - (y / MAP_WIDTH) * 360 };
}

/** How many map units one px of the globe covers at a latitude, for a reach in px: Mercator's units grow away from the equator. */
export function mapUnitsPerPx(radius: number, lat: number): number {
  return 1 / (flatScaleOf(radius) * Math.max(0.1, Math.cos(lat * RAD)));
}

/** The turn that faces the most of the points: toward their mean, or toward the first when they cancel out. */
export function turnToward(vectors: readonly Vector[]): Turn {
  let [x, y, z] = [0, 0, 0];
  for (const vector of vectors) {
    x += vector[0];
    y += vector[1];
    z += vector[2];
  }
  const length = Math.hypot(x, y, z);
  const [ux, uy, uz] = length > 1e-6 ? [x / length, y / length, z / length] : (vectors[0] ?? vectorOf(0, 20));
  return clampTurn({ lon: Math.atan2(uy, ux) / RAD, lat: Math.asin(Math.max(-1, Math.min(1, uz))) / RAD });
}

/**
 * A line between two places as it lies over the globe: the great circle,
 * lifted a little in its middle, and only where the globe does not hide it.
 * "" when all of it is behind.
 */
export function overGlobe(from: Vector, to: Vector, see: (vector: Vector) => Seen, radius: number, steps = 32): string {
  const angle = Math.acos(Math.max(-1, Math.min(1, from[0] * to[0] + from[1] * to[1] + from[2] * to[2])));
  const sin = Math.sin(angle);
  if (sin < 1e-6) return "";
  let d = "";
  let down = false;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const a = Math.sin((1 - t) * angle) / sin;
    const b = Math.sin(t * angle) / sin;
    const lift = 1 + Math.sin(t * Math.PI) * 0.12 * (angle / Math.PI);
    const at = see([(a * from[0] + b * to[0]) * lift, (a * from[1] + b * to[1]) * lift, (a * from[2] + b * to[2]) * lift]);
    if (at.depth < 0 && Math.hypot(at.x, at.y) < radius) {
      down = false;
      continue;
    }
    d += `${down ? "L" : "M"}${at.x.toFixed(1)} ${at.y.toFixed(1)} `;
    down = true;
  }
  return /L/.test(d) ? d.trim() : "";
}

/**
 * A line of map units as unit vectors, flat, with points added so no step is
 * longer than `step` degrees: a cable drawn straight on the flat map has to
 * follow the same places on the globe instead of cutting through it. The
 * points are taken along the flat map's line, not between two latitudes.
 */
export function vectorsOf(points: readonly number[], step = 2): Float32Array {
  const out: number[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    // Not wrapped: a line that ends on the 180th meridian must not jump to the other side of it.
    const at = unproject(points[i]!, points[i + 1]!);
    if (i > 0) {
      const before = unproject(points[i - 2]!, points[i - 1]!);
      const parts = Math.ceil(Math.max(Math.abs(at.lon - before.lon), Math.abs(at.lat - before.lat)) / step);
      for (let part = 1; part < parts; part += 1) {
        const t = part / parts;
        const between = unproject(points[i - 2]! + (points[i]! - points[i - 2]!) * t, points[i - 1]! + (points[i + 1]! - points[i - 1]!) * t);
        out.push(...vectorOf(between.lon, between.lat));
      }
    }
    out.push(...vectorOf(at.lon, at.lat));
  }
  return Float32Array.from(out);
}

/**
 * How many marks some machines (groundPoint) fall into at a scale of the ground
 * sheet, with the globe turned to their middle: clustered on the ground, then
 * joined as they are drawn. The ground sheet alone says too much away from the
 * equator, where a degree of longitude is shorter than on it: two machines a
 * quarter of a degree apart at 60 N never part, however deep the zoom.
 */
export function marksOnGlobe(members: readonly MapPoint[], scale: number, clusteringAt: ClusteringAt, reachPx: ClusterReach): number {
  const middle = clusterOf(members);
  const see = viewFrom(clampTurn(groundDegrees(middle.x, middle.y)), (scale * MAP_WIDTH) / (360 * RAD));
  const { radius, reach } = clusteringAt(scale);
  const seen = clusterPoints(members, radius, reach).map((cluster) => {
    const { lon, lat } = groundDegrees(cluster.x, cluster.y);
    return { cluster, ...see(vectorOf(lon, lat)) };
  });
  const near = seen.filter((mark) => mark.depth > 0);
  return seen.length - near.length + joinOverlapping(near, new Map(members.map((member) => [member.id, member])), reachPx).length;
}

/**
 * The mark a card is about. A machine's card needs its mark in sight; an arc's
 * does not, since a line can be seen while the place it leads to is behind.
 */
export function cardMark<Mark extends { cluster: MapCluster }>(kind: "mark" | "arc", key: string, clusters: readonly MapCluster[], marks: readonly Mark[]): { cluster: MapCluster; seen?: Mark } | undefined {
  const seen = marks.find((mark) => mark.cluster.key === key);
  const cluster = seen?.cluster ?? (kind === "arc" ? clusters.find((entry) => entry.key === key) : undefined);
  return cluster && { cluster, seen };
}
