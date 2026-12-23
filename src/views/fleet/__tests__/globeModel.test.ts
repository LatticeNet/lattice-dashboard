import assert from "node:assert/strict";
import { test } from "node:test";

import { MAX_PX_PER_DEGREE, clusterPoints, markCircles, project, pxPerDegree, zoomWhereApart, type MapPoint } from "../fleetMapModel.ts";
import { MIN_GLOBE_ZOOM, cardMark, clampGlobeZoom, clampTurn, degreesAt, degreesUnder, dragTurn, flatScaleOf, groundDegrees, groundPoint, mapUnitsPerPx, marksOnGlobe, maxGlobeZoom, overGlobe, turnBetween, turnToward, vectorOf, vectorsOf, viewFrom, wholeGlobeRadius } from "../globeModel.ts";

const near = (a: number, b: number, by = 1e-6) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

test("the facing point is in the middle, north is up, east is right, and the far side is behind", () => {
  const see = viewFrom({ lon: 100, lat: 20 }, 300);
  const middle = see(vectorOf(100, 20));
  near(middle.x, 0);
  near(middle.y, 0);
  near(middle.depth, 1);
  assert.ok(see(vectorOf(100, 40)).y < 0);
  assert.ok(see(vectorOf(120, 20)).x > 0);
  near(see(vectorOf(-80, -20)).depth, -1);
});

test("the point under the pointer is the one drawn there", () => {
  const turn = { lon: -150, lat: 35 };
  const see = viewFrom(turn, 420);
  for (const [lon, lat] of [[-118.24, 34.05], [170, 10], [-150, 80]] as const) {
    const at = see(vectorOf(lon, lat));
    const under = degreesUnder(turn, 420, at.x, at.y)!;
    near(under.lon, lon, 1e-4);
    near(under.lat, lat, 1e-4);
  }
  assert.equal(degreesUnder(turn, 420, 421, 0), undefined, "beside the globe there is no place");
});

test("a drag keeps the middle under the pointer, and the poles stay up", () => {
  const from = { lon: 170, lat: 10 };
  const to = dragTurn(from, -40, 25, 500);
  const at = viewFrom(to, 500)(vectorOf(170, 10));
  near(at.x, -40, 1);
  near(at.y, 25, 1);
  assert.equal(clampTurn({ lon: 540, lat: 95 }).lat, 80);
  near(clampTurn({ lon: 190, lat: 0 }).lon, -170);
});

test("a turn from Tokyo to Los Angeles goes over the Pacific", () => {
  const half = turnBetween({ lon: 140, lat: 35 }, { lon: -118, lat: 34 }, 0.5);
  near(half.lon, -169, 1e-6);
});

test("the globe opens on the side the machines are on", () => {
  const turn = turnToward([vectorOf(170, 10), vectorOf(-170, 10)]);
  near(Math.abs(turn.lon), 180, 1e-6);
  assert.ok(Number.isFinite(turnToward([]).lon));
  assert.ok(Number.isFinite(turnToward([vectorOf(0, 0), vectorOf(180, 0)]).lon));
});

test("the whole globe fits beside the panel, and it zooms as deep as the flat map", () => {
  const radius = wholeGlobeRadius({ width: 1080, height: 844 }, { left: 0, top: 90, right: 330, bottom: 0 });
  assert.ok(radius * 2 <= 750 && radius * 2 > 600);
  near((radius * maxGlobeZoom(radius) * Math.PI) / 180, MAX_PX_PER_DEGREE);
  near(pxPerDegree(flatScaleOf(500)), (500 * Math.PI) / 180);
});

test("a line over the globe is hidden where the globe hides it", () => {
  const see = viewFrom({ lon: 0, lat: 0 }, 300);
  const front = overGlobe(vectorOf(-30, 10), vectorOf(30, 10), see, 300);
  assert.equal(front.match(/M/g)?.length, 1);
  assert.ok((front.match(/L/g)?.length ?? 0) > 20);
  assert.equal(overGlobe(vectorOf(170, 10), vectorOf(-160, 10), see, 300), "");
  const halfway = overGlobe(vectorOf(20, 0), vectorOf(150, 0), see, 300);
  assert.ok((halfway.match(/L/g)?.length ?? 0) < (front.match(/L/g)?.length ?? 0));
});

test("a long cable step gets points between, so it follows the globe, and one on the 180th meridian does not turn round", () => {
  const start = project(-30, 0);
  const end = project(10, 0);
  assert.equal(vectorsOf([start.x, start.y, end.x, end.y]).length / 3, 21);
  const edge = project(180, 0);
  const before = project(179, 0);
  assert.equal(vectorsOf([before.x, before.y, edge.x, edge.y]).length / 3, 2);
  const back = degreesAt(project(-118, 34).x + 1000, project(-118, 34).y);
  near(back.lon, -118);
});

test("a cable step on the globe follows the flat map's line, not the mean of its latitudes", () => {
  const from = project(0, 0);
  const to = project(40, 68);
  const vectors = vectorsOf([from.x, from.y, to.x, to.y]);
  const middle = (vectors.length / 3 - 1) / 2;
  near((Math.asin(vectors[middle * 3 + 2]!) * 180) / Math.PI, 42.4, 0.1);
});

test("the globe's marks are measured in degrees: Helsinki and Stockholm are as far apart as it draws them", () => {
  const a = groundPoint(24.94, 60.17);
  const b = groundPoint(24.94, 59.17);
  // One degree at 500 px of radius is 8.7 px on the ground sheet, and 17 on Mercator's.
  near(Math.hypot(a.x - b.x, a.y - b.y) * flatScaleOf(500), (500 * Math.PI) / 180, 1e-6);
  const back = groundDegrees(groundPoint(-171.77, -13.83).x + 1000, groundPoint(-171.77, -13.83).y);
  near(back.lon, -171.77);
  near(back.lat, -13.83);
});

test("a reach in px on the globe is the same reach in map units at any latitude", () => {
  for (const lat of [0, 60]) {
    const px = 6;
    const degrees = px / ((500 * Math.PI) / 180);
    const units = project(0, lat).y - project(0, lat + degrees).y;
    near(units / (px * mapUnitsPerPx(500, lat)), 1, 0.02);
  }
});

test("a zoom at the limit is held again when the panel closes and the globe grows", () => {
  const frame = { width: 800, height: 800 };
  const beside = wholeGlobeRadius(frame, { left: 0, top: 110, right: 332, bottom: 0 });
  const alone = wholeGlobeRadius(frame, { left: 0, top: 110, right: 0, bottom: 0 });
  const deepest = clampGlobeZoom(999, beside);
  assert.ok(pxPerDegree(flatScaleOf(alone * deepest)) > MAX_PX_PER_DEGREE * 1.4, "the same zoom would go far past it");
  near(pxPerDegree(flatScaleOf(alone * clampGlobeZoom(deepest, alone))), MAX_PX_PER_DEGREE, 1e-6);
  assert.equal(clampGlobeZoom(0.1, alone), MIN_GLOBE_ZOOM);
  assert.equal(clampGlobeZoom(2, alone), 2);
});

test("a pile the deepest zoom cannot part is known before the click, and one it can part is given the zoom", () => {
  const pair = (lat: number, apart: number): MapPoint[] => [0, apart].map((lon, index) => ({ id: `m${index}`, ...groundPoint(lon, lat), status: "online" as const }));
  const reachPx = (count: number, red: number) => markCircles(count, red, 11);
  const clusteringAt = (scale: number) => ({ radius: 18 / scale });
  const deepest = MAX_PX_PER_DEGREE / pxPerDegree(1);
  const marks = (members: MapPoint[]) => (scale: number) => marksOnGlobe(members, scale, clusteringAt, reachPx);
  // A quarter of a degree at 60 N: 32 px on the ground sheet, 16 px on the globe.
  const north = pair(60, 0.25);
  assert.equal(clusterPoints(north, 18 / deepest).length, 2, "the ground sheet alone says they part");
  assert.equal(marks(north)(deepest), 1);
  assert.equal(zoomWhereApart(marks(north), 1, deepest), undefined);
  assert.equal(marks(pair(0, 0.25))(deepest), 2);
  const wide = zoomWhereApart(marks(pair(60, 2)), 1, deepest)!;
  assert.ok(wide > 1 && wide < deepest);
  assert.equal(marks(pair(60, 2))(wide), 2);
});

test("an arc in sight has its card when the place it leads to is behind the globe; a machine's card needs its mark", () => {
  const clusters = clusterPoints([{ id: "far", ...groundPoint(120, 0), status: "online" }, { id: "near", ...groundPoint(0, 0), status: "online" }], 1);
  const near = clusters.find((cluster) => cluster.key === "near")!;
  const marks = [{ cluster: near, x: 0, y: 0 }];
  assert.notEqual(overGlobe(vectorOf(0, 0), vectorOf(120, 0), viewFrom({ lon: 0, lat: 0 }, 300), 300), "", "the line can be seen");
  assert.equal(cardMark("arc", "far", clusters, marks)?.cluster.key, "far");
  assert.equal(cardMark("mark", "far", clusters, marks), undefined);
  assert.equal(cardMark("mark", "near", clusters, marks)?.seen, marks[0]);
});
