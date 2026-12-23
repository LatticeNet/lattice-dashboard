import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gzipSync } from "node:zlib";

import { cableName, isTelecomInUse, retired } from "../../../../scripts/map-data/cableTags.mjs";
import { encodeLine, joinLines, simplify, splitAtAntimeridian } from "../../../../scripts/map-data/geometry.mjs";
import { cableAt, cablesOfHit, coarseCoastline, coastOf, decodeLine, findCables, flatCoastline, greatCircle, readCables, readCoastline, withLandedCables, type CableFile, type CoastlineFile, type LandedCableFile } from "../mapData.ts";
import { MAP_WIDTH, SOUTH_EDGE, project, unproject } from "../../../views/fleet/fleetMapModel.ts";
import { WORLD_RINGS } from "../worldGeo.ts";

const raw = (name: string) => readFileSync(new URL(`../data/${name}`, import.meta.url), "utf8");
const cableText = raw("submarine-cables.json");
const cableFile = JSON.parse(cableText) as CableFile;
const pacificText = raw("pacific-cables.json");
const pacificFile = JSON.parse(pacificText) as LandedCableFile;
const coastFile = JSON.parse(raw("coastline-50m.json")) as CoastlineFile;

/* ---------------------------------- build --------------------------------- */

test("a line that crosses the 180th meridian is cut there, on both sides at the same latitude", () => {
  const pieces = splitAtAntimeridian([[170, 10], [-170, 20], [-160, 20]]);
  assert.deepEqual(pieces, [[[170, 10], [180, 15]], [[-180, 15], [-170, 20], [-160, 20]]]);
  assert.deepEqual(splitAtAntimeridian([[-170, 0], [170, 0]]), [[[-170, 0], [-180, 0]], [[180, 0], [170, 0]]]);
  assert.deepEqual(splitAtAntimeridian([[10, 0], [20, 5]]), [[[10, 0], [20, 5]]], "a line that stays on one side is left alone");
});

test("ways that share an end become one line; a branching unit stays an end", () => {
  const joined = joinLines([[[0, 0], [1, 0]], [[2, 0], [1, 0]], [[2, 0], [3, 0]]]);
  assert.equal(joined.length, 1);
  assert.equal(joined[0].length, 4);
  assert.equal(joinLines([[[0, 0], [1, 0]], [[1, 0], [2, 1]], [[1, 0], [2, -1]]]).length, 3);
});

test("simplifying keeps the ends and every bend past the tolerance", () => {
  assert.deepEqual(simplify([[0, 0], [1, 0.001], [2, 0], [2, 5]], 0.02), [[0, 0], [2, 0], [2, 5]]);
});

test("the encoding survives the round trip to a hundredth of a degree", () => {
  const flat = encodeLine([[-118.244, 34.052], [-157.86, 21.31]], 100);
  assert.deepEqual(flat, [-11824, 3405, -3962, -1274]);
  const [x, y] = decodeLine(flat, 100);
  const want = project(-118.24, 34.05);
  assert.ok(Math.abs(x! - want.x) < 1e-9 && Math.abs(y! - want.y) < 1e-9);
});

test("only telecom cables in use are taken: no power link, plan, umbilical or retired cable", () => {
  const date = "2026-12-23";
  assert.ok(isTelecomInUse({ communication: "line", submarine: "yes" }, date));
  assert.ok(isTelecomInUse({ man_made: "submarine_cable" }, date));
  assert.ok(!isTelecomInUse({ communication: "line", power: "cable" }, date));
  assert.ok(!isTelecomInUse({ man_made: "submarine_cable", "seamark:cable_submarine:category": "power" }, date));
  assert.ok(!isTelecomInUse({ man_made: "submarine_cable", "proposed:communication": "line" }, date));
  assert.ok(!isTelecomInUse({ communication: "line", disused: "yes" }, date));
  assert.ok(retired({ communication: "line", end_date: "2024-11-18" }, date) && !retired({ communication: "line", end_date: "2030-01-01" }, date));
});

test("a part's name is its cable's name, and a bare part number names nothing", () => {
  assert.equal(cableName({ name: "SEA ME WE3-S9" }), "SEA ME WE3");
  assert.equal(cableName({ name: "Atlantic Crossing 1 (AC1)Seg.B1" }), "Atlantic Crossing 1 (AC1)");
  assert.equal(cableName({ name: "SHEFA-2 Seg 7-1" }), "SHEFA-2");
  assert.equal(cableName({ name: "UK-Germany 6" }), "UK-Germany 6");
  assert.equal(cableName({ name: "Segment 3" }), undefined);
  assert.equal(cableName({}), undefined);
});

/* ---------------------------------- files --------------------------------- */

test("the cable file names its source, its license and its day, and is small enough to load on demand", () => {
  assert.equal(cableFile.source, "OpenStreetMap");
  assert.match(cableFile.attribution, /OpenStreetMap contributors/);
  assert.match(cableFile.license, /ODbL/);
  assert.match(cableFile.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(gzipSync(cableText).length < 300_000);
});

test("every cable lies on the map, has a length, and no piece is drawn across it", () => {
  const layer = readCables(cableFile);
  assert.ok(layer.cables.length > 100 && layer.landings.length > 100);
  for (const cable of layer.cables) {
    assert.ok(cable.km > 0 && cable.lines.length > 0, cable.name);
    for (const { points, box } of cable.lines) {
      assert.ok(box.minX >= 0 && box.maxX <= 1000 && box.minY >= project(0, 84).y && box.maxY <= project(0, -80).y, cable.name);
      for (let i = 2; i < points.length; i += 2) assert.ok(Math.abs(points[i]! - points[i - 2]!) < 500, `${cable.name} jumps across the map`);
    }
  }
  for (const landing of layer.landings) for (const index of landing.cables) assert.ok(layer.cables[index], "a landing point names a cable that exists");
});

test("the finer coastline keeps the Caspian Sea as water", () => {
  const coast = readCoastline(coastFile);
  assert.match(coastFile.license, /public domain/);
  assert.ok(coast.land.length > 1000 && coast.borders.length > 100);
  const caspian = project(51, 42);
  assert.ok(coast.lakes.some(({ box }) => box.minX < caspian.x && box.maxX > caspian.x && box.minY < caspian.y && box.maxY > caspian.y));
});

test("the flat map leaves out Antarctica and keeps Cape Horn, New Zealand and the far north", () => {
  for (const coast of [coarseCoastline(WORLD_RINGS), readCoastline(coastFile)]) {
    const flat = flatCoastline(coast);
    const holds = (lines: typeof coast.land, lon: number, lat: number) => {
      const at = project(lon, lat);
      return lines.some(({ box }) => box.minX <= at.x && box.maxX >= at.x && box.minY <= at.y && box.maxY >= at.y);
    };
    assert.ok(holds(coast.land, 0, -80) && !holds(flat.land, 0, -80), "the globe has it, the flat map does not");
    for (const [lon, lat] of [[-69, -54.5], [170, -44], [-40, 82]] as const) assert.ok(holds(flat.land, lon, lat), `${lon},${lat}`);
    assert.ok(flat.coast.every(({ box }) => box.minY < project(0, -58).y));
  }
});

/* --------------------------------- reading -------------------------------- */

test("the cut at the 180th meridian and the south pole is not coast", () => {
  // A square against the right edge: its edge along x = 1000 is the cut.
  assert.deepEqual(coastOf([990, 10, 1000, 10, 1000, 20, 990, 20, 990, 10]), [[990, 10, 1000, 10], [1000, 20, 990, 20, 990, 10]]);
  assert.deepEqual(coastOf([0, 480, 500, 470, 1000, 480, 1000, SOUTH_EDGE, 0, SOUTH_EDGE, 0, 480]), [[0, 480, 500, 470, 1000, 480]]);
  for (const { points } of coarseCoastline(WORLD_RINGS).coast) {
    for (let i = 2; i < points.length; i += 2) assert.ok(!(points[i] === points[i - 2] && (points[i] === 0 || points[i] === 1000)), "a coast runs down the map's edge");
  }
});

const layer = readCables({
  ...cableFile,
  precision: 1,
  cables: [
    { name: "North", km: 100, lines: [[-10, 50, 20, 0]] },
    { km: 50, lines: [[-10, 48, 20, 0]] },
    { name: "Edge", km: 70, lines: [[170, 0, 10, 0], [-180, 0, 10, 0]] },
  ],
  landings: [[-10, 50, [0, 2]]],
});
const at = (lon: number, lat: number) => project(lon, lat);

test("the nearest cable within reach answers, a landing point before the cables in it, and nothing past the reach", () => {
  const near = at(0, 49.2);
  assert.deepEqual(cableAt(layer, near.x, near.y, 5), { kind: "cable", index: 0 });
  const nearer = at(0, 48.7);
  assert.deepEqual(cableAt(layer, nearer.x, nearer.y, 5), { kind: "cable", index: 1 });
  const end = at(-10, 50);
  assert.deepEqual(cableAt(layer, end.x + 0.5, end.y, 2), { kind: "landing", index: 0 });
  assert.equal(cableAt(layer, at(0, 30).x, at(0, 30).y, 5), null);
  assert.deepEqual(cablesOfHit(layer, { kind: "landing", index: 0 }), [0, 2]);
});

test("a cable answers in every copy of the world", () => {
  const there = at(175, 0);
  for (const copy of [-1000, 0, 1000]) assert.deepEqual(cableAt(layer, there.x + copy, there.y, 2), { kind: "cable", index: 2 });
});

test("the list of cables holds the named ones and narrows by a part of the name", () => {
  assert.deepEqual(findCables(layer).map((cable) => cable.name), ["North", "Edge"]);
  assert.deepEqual(findCables(layer, " edg").map((cable) => cable.name), ["Edge"]);
});

/* ----------------------- cables known by their landings ---------------------- */

test("every hand-entered cable has two places, a year and an https source, and names no place twice or in vain", () => {
  assert.ok(pacificFile.cables.length >= 8);
  assert.match(pacificFile.read, /^\d{4}-\d{2}-\d{2}$/);
  const used = new Set<string>();
  for (const cable of pacificFile.cables) {
    assert.ok(cable.name && cable.sources.length > 0 && cable.joins.length > 0, cable.name);
    assert.ok(cable.year >= 1990 && cable.year <= Number(pacificFile.read.slice(0, 4)), `${cable.name} ${cable.year}`);
    assert.ok(cable.yearMeans === "service" || cable.yearMeans === "reported", cable.name);
    for (const url of cable.sources) {
      assert.equal(new URL(url).protocol, "https:");
      assert.doesNotMatch(url, /telegeography|submarinecablemap|wikipedia|wikimedia/i, "a source the file may not use");
    }
    for (const row of cable.joins) {
      assert.ok(row.length >= 2, cable.name);
      for (const key of row) {
        assert.ok(pacificFile.places[key], `${cable.name} names ${key}`);
        used.add(key);
      }
    }
  }
  assert.deepEqual(Object.keys(pacificFile.places).filter((key) => !used.has(key)), []);
  assert.equal(new Set(pacificFile.cables.map((cable) => cable.name)).size, pacificFile.cables.length);
  assert.ok(gzipSync(pacificText).length < 10_000);
});

test("every hand-entered cable touches the Pacific's far side, Hawaii, Guam, Australia or New Zealand", () => {
  for (const cable of pacificFile.cables) {
    const lons = cable.joins.flat().map((key) => pacificFile.places[key]!.at[0]);
    assert.ok(lons.some((lon) => lon < -60) || lons.some((lon) => lon > 144), cable.name);
  }
});

test("a great circle bends toward the pole and is cut at the 180th meridian at one latitude", () => {
  const tokyo = [139.96, 34.97] as const;
  const oregon = [-124.41, 43.12] as const;
  const lines = greatCircle(tokyo, oregon);
  assert.equal(lines.length, 2);
  const [west, east] = lines as [number[], number[]];
  assert.equal(west[west.length - 2], MAP_WIDTH);
  assert.equal(east[0], 0);
  assert.equal(west[west.length - 1], east[1]);
  const [before, cut, after] = [west[west.length - 3]!, east[1]!, east[3]!];
  assert.ok((before - cut) * (cut - after) > 0, `the cut at ${cut} lies between ${before} and ${after}`);
  const north = Math.max(...lines.flatMap((points) => points.filter((_, i) => i % 2 === 1).map((y) => unproject(0, y).lat)));
  // The highest latitude of the great circle between the two, by the spherical formula.
  assert.ok(north > 49.5 && north < 51.5, String(north));
  assert.equal(greatCircle(oregon, tokyo).length, 2, "and the other way");
  assert.equal(greatCircle([151.21, -33.87], [144.7, 13.46]).length, 1);
});

test("landed cables follow those with a route, say so, and share a landing point where they share a place", () => {
  const joined = withLandedCables(layer, pacificFile);
  assert.equal(joined.cables.length, layer.cables.length + pacificFile.cables.length);
  assert.ok(joined.cables.every((cable, index) => cable.index === index));
  for (const cable of joined.cables.slice(layer.cables.length)) {
    assert.equal(cable.km, undefined, "no length is claimed for a route nobody knows");
    assert.ok(cable.landed && cable.landed.places.length >= 2);
  }
  assert.ok(joined.cables.slice(0, layer.cables.length).every((cable) => !cable.landed));
  const hermosa = joined.landings.filter((landing) => landing.name === "Hermosa Beach, California");
  assert.equal(hermosa.length, 1);
  assert.deepEqual(hermosa[0]!.cables.map((index) => joined.cables[index]!.name), ["JUPITER", "SEA-US", "Southern Cross NEXT"]);
  assert.equal(layer.landings.length, 1, "the layer it was given is left as it was");
});

test("the list of Pacific cables says itself that the dashed line is not the route", () => {
  const source = readFileSync(new URL("../../../components/fleet/MapPanelLists.vue", import.meta.url), "utf8");
  const heading = source.slice(source.indexOf("$t('fleet.map.cables.pacific')"));
  assert.match(heading.slice(0, heading.indexOf("<button")), /fleet\.map\.cables\.landingsOnly/);
});
