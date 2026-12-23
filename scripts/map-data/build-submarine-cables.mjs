/**
 * Builds src/lib/map/data/submarine-cables.json, the submarine cable layer of
 * the fleet map.
 *
 *   node scripts/map-data/build-submarine-cables.mjs [--input <overpass.json>]
 *
 * Source: OpenStreetMap, read through the Overpass API with QUERY below.
 * License: Open Database License (ODbL) 1.0. Read on 2026-12-23 at
 *   https://www.openstreetmap.org/copyright
 *     "You are free to copy, distribute, transmit and adapt our data, as long
 *     as you credit OpenStreetMap and its contributors. If you alter or build
 *     upon our data, you may distribute the result only under the same license."
 *   https://opendatacommons.org/licenses/odbl/1-0/
 *     3.1: the rights "explicitly include commercial use".
 *     4.4: a derivative database is offered under the ODbL. The output file is
 *     one, and says so inside.
 *     4.5 a: a collection that holds it need not be, so the code around the
 *     file keeps the repository's license.
 *     4.3: a work made from it carries a notice; the map shows it while the
 *     layer is on.
 * docs/map-data.md says what is left out and how much of the world this covers.
 *
 * Run build-coastline.mjs first: its output decides which cable ends are on a
 * coast. --input reads a saved Overpass answer instead of asking the server.
 */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { encodeLine, insideRings, joinLines, kilometres, kilometresToRings, lineKilometres, simplify, splitAtAntimeridian } from "./geometry.mjs";
import { cableName, isTelecomInUse, retired } from "./cableTags.mjs";

const OVERPASS = "https://overpass-api.de/api/interpreter";
const QUERY = `[out:json][timeout:240];
(
  way["communication"]["submarine"="yes"];
  way["communication"]["location"~"^(underwater|submarine)$"];
  way["communication"]["seamark:type"="cable_submarine"];
  way["man_made"="submarine_cable"];
  way["telecom"]["submarine"="yes"];
  way["seamark:type"="cable_submarine"]["seamark:cable_submarine:category"~"^(fibre_optic|optical|telephone|telegraph)$"];
);
out tags geom;`;

const DATA = new URL("../../src/lib/map/data/", import.meta.url);
const OUT = fileURLToPath(new URL("submarine-cables.json", DATA));
/** Degrees: about 2 km, less than the width of a line until deep zoom. */
const TOLERANCE = 0.02;
const PRECISION = 100;
/** A cable shorter than this is a river, harbour or canal crossing. */
const MIN_KM = 5;
/** A cable end this close to a coast is a landing point; one farther out is where the source stops. */
const LANDING_KM = 6;
/** Landing points closer than this are one point on the map. */
const SAME_PLACE_KM = 12;

async function overpass() {
  const at = process.argv.indexOf("--input");
  if (at > 0) return JSON.parse(await readFile(process.argv[at + 1], "utf8"));
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(OVERPASS, {
      method: "POST",
      headers: { "User-Agent": "submarine-cable-build/1.0", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ data: QUERY }),
    });
    if (response.ok) return response.json();
    // The public server answers 429, 502 or 504 when it is busy.
    if (attempt === 6) throw new Error(`Overpass: HTTP ${response.status}`);
    await new Promise((resolve) => setTimeout(resolve, attempt * 20_000));
  }
}

function decode(flat, precision) {
  const out = [];
  let x = 0;
  let y = 0;
  for (let i = 0; i < flat.length; i += 2) {
    x += flat[i];
    y += flat[i + 1];
    out.push([x / precision, y / precision]);
  }
  return out;
}

const answer = await overpass();
const date = answer.osm3s.timestamp_osm_base.slice(0, 10);
const coast = JSON.parse(await readFile(new URL("coastline-50m.json", DATA), "utf8"));
const rings = coast.rings.map((ring) => decode(ring, coast.precision));

let retiredKm = 0;
const systems = new Map();
for (const way of answer.elements) {
  const line = way.geometry.map(({ lon, lat }) => [lon, lat]);
  if (retired(way.tags, date)) retiredKm += lineKilometres(line);
  if (!isTelecomInUse(way.tags, date)) continue;
  const name = cableName(way.tags);
  const key = name ? name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "") : "";
  const system = systems.get(key) ?? { names: new Map(), lines: [] };
  const km = lineKilometres(line);
  if (name) system.names.set(name, (system.names.get(name) ?? 0) + km);
  system.lines.push(line);
  systems.set(key, system);
}

const drawn = [];
for (const [key, { names, lines }] of systems) {
  const joined = joinLines(lines);
  // Ways without a name are unrelated to each other: each joined line is a cable of its own.
  for (const group of key ? [joined] : joined.map((line) => [line])) {
    const km = group.reduce((sum, line) => sum + lineKilometres(line), 0);
    if (km < MIN_KM) continue;
    // Spelled several ways ("SAm 1", "SAm-1"): the spelling that covers the most cable.
    const name = [...names].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0];
    drawn.push({ name, km, group });
  }
}
drawn.sort((a, b) => (a.name ? 0 : 1) - (b.name ? 0 : 1) || (a.name ?? "").localeCompare(b.name ?? "", "en") || b.km - a.km);

const landings = [];
let longKm = 0;
for (const [index, { group }] of drawn.entries()) {
  const ends = new Map();
  for (const line of group) {
    for (const end of [line[0], line[line.length - 1]]) ends.set(end.join(), { end, count: (ends.get(end.join())?.count ?? 0) + 1 });
    for (let i = 1; i < line.length; i += 1) {
      const step = kilometres(line[i - 1], line[i]);
      if (step > 500) longKm += step;
    }
  }
  for (const { end, count } of ends.values()) {
    if (count > 1 || !(insideRings(end, rings) || kilometresToRings(end, rings) <= LANDING_KM)) continue;
    const near = landings.find((landing) => kilometres(landing.at, end) <= SAME_PLACE_KM);
    if (near) near.cables.add(index);
    else landings.push({ at: end, cables: new Set([index]) });
  }
}

const cables = drawn.map(({ name, km, group }) => ({
  ...(name ? { name } : {}),
  km: Math.round(km),
  lines: group.flatMap(splitAtAntimeridian).map((line) => encodeLine(simplify(line, TOLERANCE), PRECISION)).filter((line) => line.length >= 4),
}));
const kilometresDrawn = Math.round(drawn.reduce((sum, { km }) => sum + km, 0));
const body = JSON.stringify({
  source: "OpenStreetMap",
  attribution: "© OpenStreetMap contributors",
  license: "Open Database License (ODbL) 1.0",
  licenseUrl: "https://opendatacommons.org/licenses/odbl/1-0/",
  sourceUrl: "https://www.openstreetmap.org/copyright",
  date,
  kilometres: kilometresDrawn,
  precision: PRECISION,
  cables,
  landings: landings.map(({ at: [lon, lat], cables: ids }) => [Math.round(lon * PRECISION), Math.round(lat * PRECISION), [...ids]]),
});
await writeFile(OUT, `${body}\n`);
console.log(
  `${date}: ${cables.length} cables (${cables.filter((cable) => cable.name).length} named), ${kilometresDrawn} km, ${landings.length} landing points, ` +
    `${cables.reduce((sum, cable) => sum + cable.lines.reduce((points, line) => points + line.length / 2, 0), 0)} points; ` +
    `left out as retired ${Math.round(retiredKm)} km; ${Math.round(longKm)} km in straight steps over 500 km; ${body.length} bytes, ${gzipSync(body, { level: 9 }).length} gzip`,
);
