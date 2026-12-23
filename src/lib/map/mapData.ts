/**
 * The map's data files as the map draws them: decoded, projected to map units
 * (fleetMapModel.project), with boxes for leaving out what is off screen, and
 * the question "which cable is under the pointer".
 *
 * The coastline and the cable routes are built by scripts/map-data; the
 * Pacific cables, of which only the landing places are known, are entered by
 * hand. docs/map-data.md names their sources and licenses. This module only reads them, so it is tested on the
 * real files without a browser.
 */
import { MAP_HEIGHT, MAP_WIDTH, SOUTH_EDGE, project } from "@/views/fleet/fleetMapModel";
import { vectorOf } from "@/views/fleet/globeModel";

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** A line in map units: x, y, x, y, ... */
export interface MapLine {
  points: number[];
  box: Box;
}

function boxOf(points: readonly number[]): Box {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (let i = 0; i + 1 < points.length; i += 2) {
    box.minX = Math.min(box.minX, points[i]!);
    box.maxX = Math.max(box.maxX, points[i]!);
    box.minY = Math.min(box.minY, points[i + 1]!);
    box.maxY = Math.max(box.maxY, points[i + 1]!);
  }
  return box;
}

export function boxesTouch(a: Box, b: Box): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

export function mapLine(points: number[]): MapLine {
  return { points, box: boxOf(points) };
}

/** Undo the build's encoding: the first point, then steps, in units of 1/precision degree. */
export function decodeLine(flat: readonly number[], precision: number): number[] {
  const out: number[] = [];
  let lon = 0;
  let lat = 0;
  for (let i = 0; i + 1 < flat.length; i += 2) {
    lon += flat[i]!;
    lat += flat[i + 1]!;
    const at = project(lon / precision, lat / precision);
    out.push(at.x, at.y);
  }
  return out;
}

/* ------------------------------- coastline ------------------------------- */

export interface CoastlineFile {
  source: string;
  license: string;
  precision: number;
  rings: number[][];
  holes: number[][];
  borders: number[][];
}

export interface Coastline {
  /** Closed rings, for the fill. */
  land: MapLine[];
  /** Water inside the land, painted over it. */
  lakes: MapLine[];
  /** The same rings without the edges that are only the cut at 180 degrees or the foot of the map. */
  coast: MapLine[];
  borders: MapLine[];
}

/**
 * The parts of a ring that are coast. A country cut at the 180th meridian,
 * and Antarctica along the south pole, close on the map's own edge; stroked,
 * that edge is a line down the Bering Strait that no coast follows.
 */
export function coastOf(points: readonly number[]): number[][] {
  const runs: number[][] = [];
  let run: number[] = [];
  const end = () => {
    if (run.length > 2) runs.push(run);
    run = [];
  };
  for (let i = 0; i + 3 < points.length; i += 2) {
    const [x1, y1, x2, y2] = [points[i]!, points[i + 1]!, points[i + 2]!, points[i + 3]!];
    const onEdge = (x1 === x2 && (x1 === 0 || x1 === MAP_WIDTH)) || (y1 === y2 && y1 === SOUTH_EDGE);
    if (onEdge) {
      end();
      continue;
    }
    if (run.length === 0) run.push(x1, y1);
    run.push(x2, y2);
  }
  end();
  return runs;
}

function coastline(rings: number[][], holes: number[][], borders: number[][]): Coastline {
  return { land: rings.map(mapLine), lakes: holes.map(mapLine), coast: [...rings, ...holes].flatMap(coastOf).map(mapLine), borders: borders.map(mapLine) };
}

/**
 * The coastline as the flat map draws it: without what lies wholly south of
 * the map's stretch (58 S). Mercator blows Antarctica up to a fifth of a
 * desktop's map, where no machine and no cable is; a frame taller than the
 * stretch shows ocean there. The globe draws it.
 */
export function flatCoastline(coast: Coastline): Coastline {
  const kept = (lines: readonly MapLine[]) => lines.filter((line) => line.box.minY < MAP_HEIGHT);
  return { land: kept(coast.land), lakes: kept(coast.lakes), coast: kept(coast.coast), borders: kept(coast.borders) };
}

/** The outline bundled with the console: country rings of flat lon, lat pairs, whose edges are both coast and border. */
export function coarseCoastline(rings: readonly (readonly number[])[]): Coastline {
  return coastline(
    rings.map((ring) => {
      const out: number[] = [];
      for (let i = 0; i + 1 < ring.length; i += 2) {
        const at = project(ring[i]!, ring[i + 1]!);
        out.push(at.x, at.y);
      }
      return out;
    }),
    [],
    [],
  );
}

export function readCoastline(file: CoastlineFile): Coastline {
  return coastline(
    file.rings.map((ring) => decodeLine(ring, file.precision)),
    file.holes.map((ring) => decodeLine(ring, file.precision)),
    file.borders.map((line) => decodeLine(line, file.precision)),
  );
}

/* --------------------------------- cables --------------------------------- */

export interface CableFile {
  source: string;
  attribution: string;
  license: string;
  licenseUrl: string;
  sourceUrl: string;
  /** The day the source was read. */
  date: string;
  kilometres: number;
  precision: number;
  cables: { name?: string; km: number; lines: number[][] }[];
  landings: [lon: number, lat: number, cables: number[]][];
}

/** One cable of data/pacific-cables.json. */
export interface LandedCable {
  name: string;
  year: number;
  /** service: in service since then, by its operator; reported: first in the FCC's yearly capacity figures for that year. */
  yearMeans: "service" | "reported";
  /** The pages it was read from. */
  sources: string[];
  /** Rows of places to join with a line: which place is joined to which is a drawing choice, not a fact. */
  joins: string[][];
}

export interface LandedCableFile {
  about: string;
  /** The day the sources were read. */
  read: string;
  places: Record<string, { name: string; at: [lon: number, lat: number] }>;
  cables: LandedCable[];
}

export interface Cable {
  index: number;
  /** Undefined where the source gives none. */
  name?: string;
  /** Undefined where the route is not known. */
  km?: number;
  lines: MapLine[];
  /** Set where only the landing places are known: the lines are great circles between them, drawn dashed. */
  landed?: { year: number; yearMeans: LandedCable["yearMeans"]; sources: string[]; places: string[] };
}

export interface Landing {
  x: number;
  y: number;
  /** Its name, where the source gives one. */
  name?: string;
  /** Indexes of the cables that end here. */
  cables: number[];
}

export interface CableLayer {
  source: Omit<CableFile, "cables" | "landings" | "precision">;
  cables: Cable[];
  landings: Landing[];
}

export function readCables(file: CableFile): CableLayer {
  const { cables, landings, precision, ...source } = file;
  return {
    source,
    cables: cables.map((cable, index) => ({ index, name: cable.name, km: cable.km, lines: cable.lines.map((line) => mapLine(decodeLine(line, precision))) })),
    landings: landings.map(([lon, lat, ids]) => ({ ...project(lon / precision, lat / precision), cables: ids })),
  };
}

/**
 * The shortest way between two places as map lines, a point every two degrees
 * and cut at the 180th meridian. Straight on the map it would be a line no
 * ship ever lays.
 */
export function greatCircle(from: readonly [lon: number, lat: number], to: readonly [lon: number, lat: number]): number[][] {
  const a = vectorOf(...from);
  const b = vectorOf(...to);
  const angle = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
  const steps = Math.max(1, Math.ceil((angle * 180) / Math.PI / 2));
  const degrees: [number, number][] = [[...from]];
  for (let i = 1; i < steps; i += 1) {
    const p = Math.sin((1 - i / steps) * angle);
    const q = Math.sin((i / steps) * angle);
    const [x, y, z] = [p * a[0] + q * b[0], p * a[1] + q * b[1], p * a[2] + q * b[2]];
    degrees.push([(Math.atan2(y, x) * 180) / Math.PI, (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI]);
  }
  degrees.push([...to]);
  const lines: number[][] = [[]];
  let before: [number, number] | undefined;
  const put = (lon: number, lat: number) => {
    const at = project(lon, lat);
    lines[lines.length - 1]!.push(at.x, at.y);
  };
  for (const [lon, lat] of degrees) {
    if (before && Math.abs(lon - before[0]) > 180) {
      const edge = before[0] > 0 ? 180 : -180;
      const share = (edge - before[0]) / (lon + 2 * edge - before[0]);
      const across = before[1] + (lat - before[1]) * share;
      put(edge, across);
      lines.push([]);
      put(-edge, across);
    }
    put(lon, lat);
    before = [lon, lat];
  }
  return lines;
}

/** The cable layer with the cables of which only the landing places are known, after those with a route. */
export function withLandedCables(layer: CableLayer, file: LandedCableFile): CableLayer {
  const first = layer.cables.length;
  const cablesAt = new Map<string, number[]>();
  const cables = file.cables.map(({ name, year, yearMeans, sources, joins }, offset): Cable => {
    const index = first + offset;
    const keys = [...new Set(joins.flat())];
    for (const key of keys) cablesAt.set(key, [...(cablesAt.get(key) ?? []), index]);
    const lines = joins.flatMap((row) => row.slice(1).flatMap((key, i) => greatCircle(file.places[row[i]!]!.at, file.places[key]!.at)));
    return { index, name, lines: lines.map(mapLine), landed: { year, yearMeans, sources, places: keys.map((key) => file.places[key]!.name) } };
  });
  const landings = [...cablesAt].map(([key, ids]): Landing => ({ ...project(...file.places[key]!.at), name: file.places[key]!.name, cables: ids }));
  return { ...layer, cables: [...layer.cables, ...cables], landings: [...layer.landings, ...landings] };
}

export type CableHit = { kind: "cable"; index: number } | { kind: "landing"; index: number };

/** The cables a hit lights up. */
export function cablesOfHit(layer: CableLayer, hit: CableHit | null): readonly number[] {
  if (!hit) return [];
  return hit.kind === "cable" ? [hit.index] : (layer.landings[hit.index]?.cables ?? []);
}

export function sameHit(a: CableHit | null, b: CableHit | null): boolean {
  return a === b || (!!a && !!b && a.kind === b.kind && a.index === b.index);
}

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length2 = dx * dx + dy * dy;
  const t = length2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length2)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/**
 * The landing point or cable within `reach` map units of a point, the nearest
 * one; a landing point wins over the cables that end in it. `x` may lie in any
 * copy of the world.
 */
export function cableAt(layer: CableLayer, x: number, y: number, reach: number): CableHit | null {
  const at = ((x % MAP_WIDTH) + MAP_WIDTH) % MAP_WIDTH;
  let best: CableHit | null = null;
  let distance = reach;
  for (const [index, landing] of layer.landings.entries()) {
    const away = Math.hypot(landing.x - at, landing.y - y);
    if (away <= distance) {
      distance = away;
      best = { kind: "landing", index };
    }
  }
  if (best) return best;
  const near = { minX: at - reach, maxX: at + reach, minY: y - reach, maxY: y + reach };
  for (const cable of layer.cables) {
    for (const { points, box } of cable.lines) {
      if (!boxesTouch(box, near)) continue;
      for (let i = 0; i + 3 < points.length; i += 2) {
        const away = distanceToSegment(at, y, points[i]!, points[i + 1]!, points[i + 2]!, points[i + 3]!);
        if (away <= distance) {
          distance = away;
          best = { kind: "cable", index: cable.index };
        }
      }
    }
  }
  return best;
}

/** The named cables, by name, for a list; `text` narrows it. Those without a name are counted by the caller. */
export function findCables(layer: CableLayer, text = ""): Cable[] {
  const needle = text.trim().toLowerCase();
  return layer.cables.filter((cable) => cable.name && cable.name.toLowerCase().includes(needle));
}
