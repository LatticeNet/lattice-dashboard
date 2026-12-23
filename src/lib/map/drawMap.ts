/**
 * Paints what lies under the marks: land, borders, submarine cables and their
 * landing points, on one canvas for the flat map and one for the globe.
 *
 * A canvas and not SVG, because this is thousands of points that change place
 * on every frame of a drag and never take focus. Marks and lines between
 * machines stay SVG elements over it.
 *
 * The canvas is dark in both themes, as the map has always been, so its
 * colours are fixed here rather than read from the theme.
 */
import { FINE_PX_PER_DEGREE, MAP_WIDTH, pxPerDegree, type Frame, type Viewport } from "@/views/fleet/fleetMapModel";
import { viewFrom, vectorsOf, type Turn, type Vector } from "@/views/fleet/globeModel";

import { boxesTouch, flatCoastline, type CableLayer, type Coastline, type Landing, type MapLine } from "./mapData";

const LAND = "oklch(0.285 0.028 225)";
/** The ground of the map (FleetMap's own background). */
const WATER = "oklch(0.18 0.025 265)";
const COAST = "oklch(0.5 0.045 212)";
const BORDER = "oklch(0.42 0.035 215)";
/** Magenta, as sea charts print cables: apart from the blue of the VPN lines, the grey of the coast and every colour a machine's state has. */
const CABLE = "oklch(0.74 0.17 335)";
const CABLE_LIT = "oklch(0.92 0.09 335)";
const CABLE_PX = 1.25;
/** Dash and gap, in px, of a line that joins landing places and is not a route. */
const DASH = [5, 4];

/** How strong the cables are drawn: to be followed across an ocean, back while one is lit, and the lit one. */
const CABLE_ALPHA = { plain: 0.8, dim: 0.28, lit: 1 };

/** Below this many px per degree most of the world is on screen, and a layer is drawn as one path; above it only the lines that show. */
const WHOLE_BELOW = FINE_PX_PER_DEGREE;

/** Built once per line; a WeakMap, so a data set that is dropped takes its paths with it. */
const flatPaths = new WeakMap<MapLine, Path2D>();
const wholePaths = new WeakMap<readonly MapLine[], Path2D>();
const cableLines = new WeakMap<CableLayer, { routes: MapLine[]; landed: MapLine[] }>();
const flatCoasts = new WeakMap<Coastline, Coastline>();
const globeVectors = new WeakMap<MapLine, Float32Array>();
const landingVectors = new WeakMap<Landing, Vector>();

function pathOf(line: MapLine): Path2D {
  let path = flatPaths.get(line);
  if (!path) {
    path = new Path2D();
    const { points } = line;
    path.moveTo(points[0]!, points[1]!);
    for (let i = 2; i + 1 < points.length; i += 2) path.lineTo(points[i]!, points[i + 1]!);
    flatPaths.set(line, path);
  }
  return path;
}

/** A whole layer as one path: one draw call where a line each took about a thousand a frame. */
function wholePath(lines: readonly MapLine[]): Path2D {
  let path = wholePaths.get(lines);
  if (!path) {
    path = new Path2D();
    for (const line of lines) path.addPath(pathOf(line));
    wholePaths.set(lines, path);
  }
  return path;
}

function flatOf(coast: Coastline): Coastline {
  let flat = flatCoasts.get(coast);
  if (!flat) {
    flat = flatCoastline(coast);
    flatCoasts.set(coast, flat);
  }
  return flat;
}

/** The lines that follow a route, and those that only join landing places. */
function linesOf(layer: CableLayer): { routes: MapLine[]; landed: MapLine[] } {
  let lines = cableLines.get(layer);
  if (!lines) {
    lines = {
      routes: layer.cables.filter((cable) => !cable.landed).flatMap((cable) => cable.lines),
      landed: layer.cables.filter((cable) => cable.landed).flatMap((cable) => cable.lines),
    };
    cableLines.set(layer, lines);
  }
  return lines;
}

function vectorsFor(line: MapLine): Float32Array {
  let vectors = globeVectors.get(line);
  if (!vectors) {
    vectors = vectorsOf(line.points);
    globeVectors.set(line, vectors);
  }
  return vectors;
}

export interface CablePaint {
  layer: CableLayer;
  /** Indexes of the cables drawn lit. */
  lit: ReadonlySet<number>;
}

/** Give the canvas one device pixel per screen pixel, up to two, and clear it. Undefined where there is no 2D context. */
function prepare(canvas: HTMLCanvasElement, frame: Frame, density: number): { ctx: CanvasRenderingContext2D; ratio: number } | undefined {
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;
  // Past two the eye gains nothing and a 2560 px frame costs over 30 million pixels.
  const ratio = Math.min(2, Math.max(1, density));
  const width = Math.round(frame.width * ratio);
  const height = Math.round(frame.height * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  return { ctx, ratio };
}

/** The flat map under its marks. */
export function paintFlat(canvas: HTMLCanvasElement, view: Viewport, frame: Frame, density: number, coastline: Coastline, cables?: CablePaint): void {
  const ready = prepare(canvas, frame, density);
  if (!ready) return;
  const { ctx, ratio } = ready;
  const coast = flatOf(coastline);
  const { scale } = view;
  const world = MAP_WIDTH * scale;
  for (let copy = 0; view.x + copy * world < frame.width; copy += 1) {
    const x = view.x + copy * world;
    const seen = { minX: -x / scale, maxX: (frame.width - x) / scale, minY: -view.y / scale, maxY: (frame.height - view.y) / scale };
    // Map units on the canvas; a width in px is divided by the scale.
    ctx.setTransform(ratio * scale, 0, 0, ratio * scale, ratio * x, ratio * view.y);
    const whole = pxPerDegree(scale) < WHOLE_BELOW;
    const pathsOf = (lines: readonly MapLine[]) => (whole ? [wholePath(lines)] : lines.filter((line) => boxesTouch(line.box, seen)).map(pathOf));

    ctx.globalAlpha = 1;
    ctx.fillStyle = LAND;
    ctx.strokeStyle = LAND;
    // The fill's own hair of a stroke closes the seam between two copies and the slivers between simplified countries.
    ctx.lineWidth = 1 / scale;
    for (const path of pathsOf(coast.land)) {
      ctx.fill(path);
      ctx.stroke(path);
    }
    ctx.fillStyle = WATER;
    for (const path of pathsOf(coast.lakes)) ctx.fill(path);
    ctx.strokeStyle = BORDER;
    ctx.lineWidth = 0.75 / scale;
    for (const path of pathsOf(coast.borders)) ctx.stroke(path);
    ctx.strokeStyle = COAST;
    for (const path of pathsOf(coast.coast)) ctx.stroke(path);

    if (!cables) continue;
    const { layer, lit } = cables;
    ctx.strokeStyle = CABLE;
    ctx.lineWidth = CABLE_PX / scale;
    ctx.globalAlpha = lit.size ? CABLE_ALPHA.dim : CABLE_ALPHA.plain;
    const dash = DASH.map((px) => px / scale);
    for (const path of pathsOf(linesOf(layer).routes)) ctx.stroke(path);
    ctx.setLineDash(dash);
    for (const path of pathsOf(linesOf(layer).landed)) ctx.stroke(path);
    ctx.globalAlpha = CABLE_ALPHA.lit;
    ctx.strokeStyle = CABLE_LIT;
    ctx.lineWidth = 2.25 / scale;
    for (const index of lit) {
      const cable = layer.cables[index];
      ctx.setLineDash(cable?.landed ? dash : []);
      for (const line of cable?.lines ?? []) ctx.stroke(pathOf(line));
    }
    ctx.setLineDash([]);
    paintLandings(ctx, layer, lit, landingRadius(pxPerDegree(scale)) / scale, (landing) =>
      landing.x >= seen.minX && landing.x <= seen.maxX && landing.y >= seen.minY && landing.y <= seen.maxY ? landing : undefined,
    );
  }
}

function landingRadius(perDegree: number): number {
  return perDegree < 8 ? 1.5 : 2.4;
}

function paintLandings(ctx: CanvasRenderingContext2D, layer: CableLayer, lit: ReadonlySet<number>, radius: number, place: (landing: Landing) => { x: number; y: number } | undefined): void {
  for (const landing of layer.landings) {
    const at = place(landing);
    if (!at) continue;
    const on = landing.cables.some((index) => lit.has(index));
    ctx.fillStyle = on ? CABLE_LIT : CABLE;
    ctx.globalAlpha = on ? 1 : lit.size ? CABLE_ALPHA.dim * 1.6 : 0.9;
    ctx.beginPath();
    ctx.arc(at.x, at.y, on ? radius * 1.6 : radius, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** The globe under its marks, its middle at `centre` px. */
export function paintGlobe(
  canvas: HTMLCanvasElement,
  turn: Turn,
  radius: number,
  centre: { x: number; y: number },
  frame: Frame,
  density: number,
  coast: Coastline,
  cables?: CablePaint,
): void {
  const ready = prepare(canvas, frame, density);
  if (!ready) return;
  const { ctx, ratio } = ready;
  ctx.setTransform(ratio, 0, 0, ratio, ratio * centre.x, ratio * centre.y);
  ctx.globalAlpha = 1;

  const ocean = ctx.createRadialGradient(-radius * 0.24, -radius * 0.32, 0, 0, 0, radius);
  ocean.addColorStop(0, "oklch(0.26 0.045 255)");
  ocean.addColorStop(1, "oklch(0.17 0.03 262)");
  ctx.fillStyle = ocean;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();

  const see = viewFrom(turn, radius);
  /** Trace a line; hidden points are left out (stroke), or pushed to the globe's edge so a fill follows it. False when all of it is behind. */
  const trace = (vectors: Float32Array, fill: boolean): boolean => {
    let any = false;
    let down = false;
    for (let i = 0; i < vectors.length; i += 3) {
      const at = see([vectors[i]!, vectors[i + 1]!, vectors[i + 2]!]);
      let { x, y } = at;
      if (at.depth < 0) {
        if (!fill) {
          down = false;
          continue;
        }
        const out = radius / Math.max(1e-6, Math.hypot(x, y));
        x *= out;
        y *= out;
      } else any = true;
      if (down) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
      down = true;
    }
    return any;
  };
  const strokeAll = (lines: readonly MapLine[]) => {
    ctx.beginPath();
    for (const line of lines) trace(vectorsFor(line), false);
    ctx.stroke();
  };

  const fillAll = (lines: readonly MapLine[], colour: string) => {
    ctx.fillStyle = colour;
    for (const line of lines) {
      ctx.beginPath();
      if (trace(vectorsFor(line), true)) ctx.fill();
    }
  };
  fillAll(coast.land, LAND);
  fillAll(coast.lakes, WATER);
  ctx.strokeStyle = BORDER;
  ctx.lineWidth = 0.75;
  strokeAll(coast.borders);
  ctx.strokeStyle = COAST;
  strokeAll(coast.coast);

  if (cables) {
    const { layer, lit } = cables;
    ctx.strokeStyle = CABLE;
    ctx.lineWidth = CABLE_PX;
    ctx.globalAlpha = lit.size ? CABLE_ALPHA.dim : CABLE_ALPHA.plain;
    strokeAll(linesOf(layer).routes);
    ctx.setLineDash(DASH);
    strokeAll(linesOf(layer).landed);
    ctx.globalAlpha = CABLE_ALPHA.lit;
    ctx.strokeStyle = CABLE_LIT;
    ctx.lineWidth = 2.25;
    const litCables = [...lit].map((index) => layer.cables[index]).filter((cable) => cable !== undefined);
    strokeAll(litCables.filter((cable) => cable.landed).flatMap((cable) => cable.lines));
    ctx.setLineDash([]);
    strokeAll(litCables.filter((cable) => !cable.landed).flatMap((cable) => cable.lines));
    paintLandings(ctx, layer, lit, landingRadius((radius * Math.PI) / 180), (landing) => {
      let vector = landingVectors.get(landing);
      if (!vector) {
        const [x, y, z] = vectorsOf([landing.x, landing.y]);
        vector = [x!, y!, z!];
        landingVectors.set(landing, vector);
      }
      const at = see(vector);
      return at.depth > 0 ? at : undefined;
    });
  }

  ctx.globalAlpha = 1;
  ctx.strokeStyle = "oklch(0.62 0.07 230 / 0.55)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.stroke();
}
