/**
 * The map's data files as the map draws them: decoded, projected to map units
 * (fleetMapModel.project), with boxes for leaving out what is off screen, and
 * the question "which cable is under the pointer".
 *
 * The files are built by scripts/map-data; docs/map-data.md names their
 * sources and licenses. This module only reads them, so it is tested on the
 * real files without a browser.
 */
import { MAP_HEIGHT, MAP_WIDTH, project } from "@/views/fleet/fleetMapModel";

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
    const onEdge = (x1 === x2 && (x1 === 0 || x1 === MAP_WIDTH)) || (y1 === y2 && y1 === MAP_HEIGHT);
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

export interface Cable {
  index: number;
  /** Undefined where the source gives none. */
  name?: string;
  km: number;
  lines: MapLine[];
}

export interface Landing {
  x: number;
  y: number;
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
