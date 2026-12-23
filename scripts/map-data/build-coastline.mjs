/**
 * Builds src/lib/map/data/coastline-50m.json, the finer coastline the map
 * loads once an operator zooms past what the bundled 110m outline can show.
 *
 *   node scripts/map-data/build-coastline.mjs [--input <directory>]
 *
 * Source: Natural Earth 1:50m land and land boundary lines, version 5.1.2,
 *   https://github.com/nvkelso/natural-earth-vector (tag v5.1.2)
 * License: public domain. Read on 2026-12-23 at
 *   https://www.naturalearthdata.com/about/terms-of-use/
 *   "All versions of Natural Earth raster + vector map data found on this
 *   website are in the public domain. You may use the maps in any manner,
 *   including modifying the content and design, electronic dissemination, and
 *   offset printing."
 *
 * --input reads ne_50m_land.geojson and ne_50m_admin_0_boundary_lines_land.geojson
 * from a directory instead of downloading them.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { encodeLine, simplify } from "./geometry.mjs";

const VERSION = "5.1.2";
const BASE = `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v${VERSION}/geojson/`;
const OUT = fileURLToPath(new URL("../../src/lib/map/data/coastline-50m.json", import.meta.url));
/** Degrees. At the deepest zoom (128 px per degree) this is under 3 px. */
const TOLERANCE = 0.02;
const PRECISION = 100;

const at = process.argv.indexOf("--input");
const input = at > 0 ? process.argv[at + 1] : undefined;

async function read(name) {
  if (input) return JSON.parse(await readFile(join(input, name), "utf8"));
  const response = await fetch(BASE + name);
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  return response.json();
}

const land = await read("ne_50m_land.geojson");
const borders = await read("ne_50m_admin_0_boundary_lines_land.geojson");

const polygons = land.features.flatMap(({ geometry }) => (geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates));
const encodeRings = (list) => list.map((ring) => encodeLine(simplify(ring, TOLERANCE), PRECISION)).filter((ring) => ring.length >= 8);
const rings = encodeRings(polygons.map(([outer]) => outer));
// Water inside the land: the Caspian Sea is a hole in Eurasia.
const holes = encodeRings(polygons.flatMap(([, ...inner]) => inner));
const lines = borders.features
  .flatMap(({ geometry }) => (geometry.type === "LineString" ? [geometry.coordinates] : geometry.coordinates))
  .map((line) => encodeLine(simplify(line, TOLERANCE), PRECISION))
  .filter((line) => line.length >= 4);

const body = JSON.stringify({ source: `Natural Earth 1:50m land and boundary lines, version ${VERSION}`, license: "public domain", precision: PRECISION, rings, holes, borders: lines });
await writeFile(OUT, `${body}\n`);
console.log(`${rings.length} rings, ${holes.length} holes, ${lines.length} borders, ${body.length} bytes, ${gzipSync(body, { level: 9 }).length} gzip`);
