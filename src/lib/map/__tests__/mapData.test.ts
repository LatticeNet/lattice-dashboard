import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gzipSync } from "node:zlib";

import { cableName, isTelecomInUse, retired } from "../../../../scripts/map-data/cableTags.mjs";
import { encodeLine, joinLines, simplify, splitAtAntimeridian } from "../../../../scripts/map-data/geometry.mjs";
import { cableAt, cablesOfHit, coarseCoastline, coastOf, decodeLine, findCables, readCables, readCoastline, type CableFile, type CoastlineFile } from "../mapData.ts";
import { WORLD_RINGS } from "../worldGeo.ts";

const raw = (name: string) => readFileSync(new URL(`../data/${name}`, import.meta.url), "utf8");
const cableText = raw("submarine-cables.json");
const cableFile = JSON.parse(cableText) as CableFile;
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
  assert.ok(Math.abs(x! - ((180 - 118.24) / 360) * 1000) < 1e-9 && Math.abs(y! - ((90 - 34.05) / 180) * 500) < 1e-9);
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
      assert.ok(box.minX >= 0 && box.maxX <= 1000 && box.minY >= 0 && box.maxY <= 500, cable.name);
      for (let i = 2; i < points.length; i += 2) assert.ok(Math.abs(points[i]! - points[i - 2]!) < 500, `${cable.name} jumps across the map`);
    }
  }
  for (const landing of layer.landings) for (const index of landing.cables) assert.ok(layer.cables[index], "a landing point names a cable that exists");
});

test("the finer coastline keeps the Caspian Sea as water", () => {
  const coast = readCoastline(coastFile);
  assert.match(coastFile.license, /public domain/);
  assert.ok(coast.land.length > 1000 && coast.borders.length > 100);
  const caspian = { x: ((51 + 180) / 360) * 1000, y: ((90 - 42) / 180) * 500 };
  assert.ok(coast.lakes.some(({ box }) => box.minX < caspian.x && box.maxX > caspian.x && box.minY < caspian.y && box.maxY > caspian.y));
});

/* --------------------------------- reading -------------------------------- */

test("the cut at the 180th meridian and the south pole is not coast", () => {
  // A square against the right edge: its edge along x = 1000 is the cut.
  assert.deepEqual(coastOf([990, 10, 1000, 10, 1000, 20, 990, 20, 990, 10]), [[990, 10, 1000, 10], [1000, 20, 990, 20, 990, 10]]);
  assert.deepEqual(coastOf([0, 480, 500, 470, 1000, 480, 1000, 500, 0, 500, 0, 480]), [[0, 480, 500, 470, 1000, 480]]);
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
const at = (lon: number, lat: number) => ({ x: ((lon + 180) / 360) * 1000, y: ((90 - lat) / 180) * 500 });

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
