import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MAP_HEIGHT,
  MAP_WIDTH,
  MAX_PX_PER_DEGREE,
  WORLD_FRAME,
  arcPairs,
  beyondStretch,
  cardBesideSpot,
  cardBesideSpread,
  centreOn,
  clampViewport,
  clusterAction,
  clusterArcTone,
  clusterPlace,
  clusterPoints,
  clusterRadius,
  clusterTone,
  copiesInView,
  copyOf,
  fitViewport,
  insideStretch,
  joinOverlapping,
  leadersClear,
  linePieces,
  linkCurve,
  markCircles,
  maxScaleFor,
  minScaleFor,
  nearestInDirection,
  project,
  pxPerDegree,
  reachFor,
  redNumber,
  ringPath,
  spreadBox,
  spreadCapacity,
  splitView,
  spreadSlots,
  stepMark,
  unproject,
  unrollPoints,
  viewportBetween,
  wrapX,
  zoomAround,
  zoomToSplit,
  type ArcReading,
  type Frame,
  type MapPoint,
  type SpreadSlot,
  type Viewport,
} from "../fleetMapModel.ts";

// cpuMs reads this process's CPU time. The budgets below are about the work a
// pass does; the suite runs its files in parallel, often beside Go race
// suites, and a file waiting for a core reads as slow on the clock while
// doing no more work.
function cpuMs(): number {
  const used = process.cpuUsage();
  return (used.user + used.system) / 1000;
}

test("the projection is Mercator from 78 N to 58 S, and clamps what is off the world", () => {
  const near = (value: number, want: number, by = 0.05) => assert.ok(Math.abs(value - want) < by, `${value} is not ${want}`);
  assert.equal(project(0, 0).x, 500);
  // By hand: ln(tan(45 + lat / 2)) * 1000 / 2 pi, from the same at 78 N.
  near(project(0, 78).y, 0);
  near(project(0, 0).y, 358.55);
  near(project(0, 60).y, 148.95);
  near(MAP_HEIGHT, 557.35);
  near(project(0, -58).y, MAP_HEIGHT, 1e-9);
  // Square on the ground: a degree is as long north as east, at any latitude.
  for (const lat of [0, 35, 60]) near((project(0, lat).y - project(0, lat + 0.01).y) / (project(0.01, 0).x - 500), 1 / Math.cos((lat * Math.PI) / 180), 0.001);
  assert.equal(project(-200, 0).x, 0);
  assert.ok(Number.isFinite(project(0, -90).y) && project(0, -90).y > project(0, -85).y);
  assert.equal(ringPath([0, 78, 10, 78]).startsWith("M500.0 "), true);
  assert.equal(ringPath([]), "");
});

test("unproject undoes the projection, in every copy of the world", () => {
  for (const [lon, lat] of [[-118.24, 34.05], [179.9, -57], [0, 0], [24.94, 77]] as const) {
    const at = project(lon, lat);
    const back = unproject(at.x, at.y);
    assert.ok(Math.abs(back.lon - lon) < 1e-9 && Math.abs(back.lat - lat) < 1e-9, `${back.lon},${back.lat}`);
    assert.ok(Math.abs(unproject(at.x + MAP_WIDTH, at.y).lon - lon - 360) < 1e-9);
  }
});

test("thirteen nodes on one city are one cluster with a count, and the offline one sets its colour", () => {
  const la: MapPoint[] = Array.from({ length: 13 }, (_, i) => ({ id: `node_${String(i).padStart(3, "0")}`, x: 170 + (i % 3) * 0.2, y: 155, status: i === 7 ? "offline" : "online" }));
  const tokyo: MapPoint = { id: "node_100", x: 888, y: 151, status: "online" };
  const clusters = clusterPoints([...la, tokyo], 12);
  assert.equal(clusters.length, 2);
  const big = clusters.find((c) => c.ids.length === 13)!;
  assert.equal(big.tone, "destructive");
  assert.equal(big.down, 1);
  assert.equal(big.key, "node_000");
  assert.equal(clusters.find((c) => c.ids.length === 1)!.tone, "success");
});

test("clusters split once the radius shrinks (the operator zoomed in)", () => {
  const points: MapPoint[] = [
    { id: "a", x: 100, y: 100, status: "online" },
    { id: "b", x: 108, y: 100, status: "online" },
  ];
  assert.equal(clusterPoints(points, 12).length, 1);
  assert.equal(clusterPoints(points, 4).length, 2);
});

test("a cluster's colour: offline over degraded over quiet states over online", () => {
  assert.equal(clusterTone(["online", "degraded"]), "warning");
  assert.equal(clusterTone(["degraded", "offline"]), "destructive");
  assert.equal(clusterTone(["disabled", "never_reported"]), "muted");
  assert.equal(clusterTone(["online", "disabled"]), "success");
  // A never-reported node among online ones is in the down count, so the cluster is not green.
  assert.equal(clusterTone(["online", "never_reported", "online"]), "warning");
  assert.equal(clusterTone(["never_reported"]), "muted");
});

test("marks grow with their count and stop growing", () => {
  assert.equal(clusterRadius(1), 7);
  assert.ok(clusterRadius(13) > clusterRadius(4));
  assert.equal(clusterRadius(10_000), 7 * 2.6);
});

/** Clustering as the map does it: a 12 unit radius and a 6 unit target at zoom 1, both shrinking as the map zooms. */
const at = (scale: number) => ({ radius: 12 / scale, reach: () => [{ dx: 0, dy: 0, r: 6 / scale }] });
const spot = (id: string, x: number, y: number): MapPoint => ({ id, x, y, status: "online" });

test("a cluster on one spot cannot be split by zooming; a spread one gets a zoom", () => {
  assert.equal(zoomToSplit([spot("a", 1, 1), spot("b", 1.1, 1)], at, 1), undefined);
  const zoom = zoomToSplit([spot("a", 100, 100), spot("b", 106, 100)], at, 1);
  assert.ok(zoom !== undefined && zoom >= 2 && zoom <= 5, String(zoom));
  assert.equal(clusterPoints([spot("a", 100, 100), spot("b", 106, 100)], at(zoom!).radius, at(zoom!).reach).length, 2);
  assert.equal(zoomToSplit([spot("a", 100, 100), spot("b", 106, 100)], at, 5), undefined);
});

test("the split zoom is one where the map's own clustering splits the members", () => {
  // A phone: 18 px merge radius, 44 px targets. London, Falkenstein and Helsinki 25 px apart are one mark.
  const phone = (scale: number) => ({ radius: 18 / scale, reach: () => [{ dx: 0, dy: 0, r: 22 / scale }] });
  const chain = [spot("lon", 100, 100), spot("fsn", 125, 100), spot("hel", 150, 100)];
  assert.equal(clusterPoints(chain, phone(1).radius, phone(1).reach).length, 1);
  const zoom = zoomToSplit(chain, phone, 1);
  assert.ok(zoom !== undefined && zoom <= 5);
  assert.ok(clusterPoints(chain, phone(zoom).radius, phone(zoom).reach).length > 1, `still one mark at ${zoom}`);
  // Two nodes 0.2 apart: no zoom up to the limit splits them, so the page lists them.
  assert.equal(zoomToSplit([spot("a", 0, 0), spot("b", 0.2, 0)], phone, 1), undefined);
});

test("twelve on one point and one nearby: a zoom splits off the neighbour, then nothing splits the twelve", () => {
  // Los Angeles at 1440: 18 px merge radius and 11 px mouse targets at 1.39 px per map unit, x8.28 at the deepest.
  const desk = (scale: number) => ({ radius: 18 / 1.392 / scale, reach: () => [{ dx: 0, dy: 0, r: 11 / 1.392 / scale }] });
  const la = Array.from({ length: 12 }, (_, i) => spot(`la${String(i).padStart(2, "0")}`, 171.6, 155.4));
  const sanJose = spot("sj", 161.4, 146.3);
  const zoom = zoomToSplit([...la, sanJose], desk, 1, 8.28);
  assert.ok(zoom !== undefined, "San Jose parts from Los Angeles by zooming");
  const parts = clusterPoints([...la, sanJose], desk(zoom).radius, desk(zoom).reach);
  assert.deepEqual(parts.map((part) => part.ids.length).sort((a, b) => a - b), [1, 12]);
  assert.equal(zoomToSplit(la, desk, zoom, 8.28), undefined, "the twelve on one point are spread instead");
});

test("one zoom splits a pile as far as the deepest zoom will, not one neighbour per tap", () => {
  // A 343 px phone: 18 px merge radius, 44 px targets, 0.343 px per map unit at x1, x33.6 at the deepest.
  const phone = (scale: number) => ({ radius: 18 / 0.343 / scale, reach: () => [{ dx: 0, dy: 0, r: 22 / 0.343 / scale }] });
  const six = Array.from({ length: 6 }, (_, i) => spot(`la${i}`, 171.6, 155.4));
  // Neighbours 1.2 to 3.7 degrees from Los Angeles (3.3 to 10.3 map units).
  const region = [spot("sb", 167.5, 154.3), spot("bk", 169.4, 151.7), spot("ps", 176.2, 156.0), spot("sd", 174.6, 159.6), spot("lv", 180.2, 149.5), spot("bs", 177.7, 153.1)];
  const max = 33.6;
  const zoom = zoomToSplit([...six, ...region], phone, 1.5, max);
  assert.ok(zoom !== undefined);
  const deepest = clusterPoints([...six, ...region], phone(max).radius, phone(max).reach).length;
  assert.equal(clusterPoints([...six, ...region], phone(zoom).radius, phone(zoom).reach).length, deepest, `one tap reaches the ${deepest} marks the deepest zoom shows`);
  assert.equal(zoomToSplit(six, phone, zoom, max), undefined, "then the six spread");
});

test("a cluster's place comes from all its members", () => {
  assert.deepEqual(clusterPlace([{ city: "Los Angeles", country: "US" }, { city: "Los Angeles", country: "US" }]), { kind: "city", city: "Los Angeles", country: "US" });
  assert.deepEqual(clusterPlace([{ city: "Osaka", country: "JP" }, { city: "Tokyo", country: "JP" }, { city: "Tokyo", country: "JP" }]), { kind: "country", country: "JP" });
  assert.deepEqual(clusterPlace([{ city: "Frankfurt", country: "DE" }, { city: "Amsterdam", country: "NL" }]), { kind: "places", count: 2 });
  assert.deepEqual(clusterPlace([undefined, {}]), { kind: "unknown" });
});

test("clusters whose targets would overlap merge, so a tap cannot land on a neighbour", () => {
  // London and a two-node cluster 18 px apart on a phone, each with a 44 px target.
  const points: MapPoint[] = [
    { id: "lon", x: 100, y: 100, status: "online" },
    { id: "fsn", x: 118, y: 100, status: "online" },
  ];
  assert.equal(clusterPoints(points, 12).length, 2, "the merge radius alone keeps them apart");
  const merged = clusterPoints(points, 12, () => [{ dx: 0, dy: 0, r: 22 }]);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0]!.ids, ["fsn", "lon"]);
  assert.equal(merged[0]!.x, 109);
  // Reaches that only meet at the edge leave both.
  assert.equal(clusterPoints(points, 12, () => [{ dx: 0, dy: 0, r: 9 }]).length, 2);
});

test("a merge that grows a cluster's reach keeps merging until nothing touches", () => {
  const points: MapPoint[] = [
    { id: "a", x: 0, y: 0, status: "online" },
    { id: "b", x: 10, y: 0, status: "offline" },
    { id: "c", x: 26.5, y: 0, status: "online" },
  ];
  // Six per member and four for a down one: a and b overlap (10 apart, reach 6 + 10); c clears b (16.5 apart,
  // reach 10 + 6) but not the merged a and b (21.5 from their centre, reach 16 + 6).
  const reach = (count: number, down: number) => [{ dx: 0, dy: 0, r: 6 * count + 4 * down }];
  assert.equal(clusterPoints(points.slice(1), 1, reach).length, 2, "b and c alone stay apart");
  const clusters = clusterPoints(points, 1, reach);
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0]!.down, 1);
  assert.equal(clusters[0]!.tone, "destructive");
});

test("no two clusters' reaches overlap, whatever the points", () => {
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let round = 0; round < 40; round += 1) {
    const points: MapPoint[] = Array.from({ length: 30 }, (_, i) => ({
      id: `n${i}`,
      x: random() * 1000,
      y: random() * 500,
      status: random() < 0.2 ? "offline" : "online",
    }));
    // A target at the centre and, with a member down, a badge at the upper right.
    const reach = (count: number, down: number) => [
      { dx: 0, dy: 0, r: 20 + Math.sqrt(count) * 4 },
      ...(down ? [{ dx: 14, dy: -14, r: 6 }] : []),
    ];
    const clusters = clusterPoints(points, 15, reach);
    assert.equal(clusters.reduce((sum, c) => sum + c.ids.length, 0), 30);
    for (let i = 0; i < clusters.length; i += 1) {
      for (let j = i + 1; j < clusters.length; j += 1) {
        const a = clusters[i]!;
        const b = clusters[j]!;
        for (const p of reach(a.ids.length, a.down)) {
          for (const q of reach(b.ids.length, b.down)) {
            assert.ok(Math.hypot(a.x + p.dx - b.x - q.dx, a.y + p.dy - b.y - q.dy) >= p.r + q.r - 1e-9);
          }
        }
      }
    }
  }
});

test("a mark's one red number is its machines that need a hand, and a lone offline machine needs none", () => {
  const at = (id: string, status: MapPoint["status"], failing = false): MapPoint => ({ id, x: 10, y: 10, status, failing });
  const [mixed] = clusterPoints([at("a", "online", true), at("b", "offline", true), at("c", "never_reported"), at("d", "online")], 5);
  assert.deepEqual({ down: mixed!.down, trouble: mixed!.trouble, red: redNumber(mixed!) }, { down: 2, trouble: 3, red: 3 }, "a machine that is offline with a failed service counts once");
  assert.equal(redNumber(clusterPoints([at("a", "online", true)], 5)[0]!), 1);
  assert.equal(redNumber(clusterPoints([at("a", "offline", true)], 5)[0]!), 0);
  assert.equal(redNumber(clusterPoints([at("a", "degraded")], 5)[0]!), 0);
});

test("a badge counts only where it is drawn: up and right of its mark", () => {
  const withBadge = (count: number, down: number) => [
    { dx: 0, dy: 0, r: 8 },
    ...(down ? [{ dx: 9, dy: -9, r: 6 }] : []),
  ];
  const big: MapPoint[] = [
    { id: "a1", x: 100, y: 100, status: "offline" },
    { id: "a2", x: 100, y: 100, status: "online" },
  ];
  // 20 below and left of the badge: clear of the marks (16 needed), and the badge is on the other side.
  assert.equal(clusterPoints([...big, { id: "sw", x: 86, y: 114, status: "online" }], 1, withBadge).length, 2);
  // The same distance up and right lands under the badge.
  assert.equal(clusterPoints([...big, { id: "ne", x: 114, y: 86, status: "online" }], 1, withBadge).length, 1);
});

test("500 nodes separate in one pass: each reach is computed once per cluster and once per merge", () => {
  // 500 nodes 3 units apart in a row: the merge radius keeps them apart and every reach overlaps its neighbour's, so
  // the separation pass merges them pair by pair. Rescanning every pair after each merge took 1.7 s and 40 million
  // reach calls here, and the map ran it on every pinch frame.
  const row: MapPoint[] = Array.from({ length: 500 }, (_, i) => ({ id: `n${String(i).padStart(3, "0")}`, x: i * 3, y: 250, status: i % 9 ? "online" : "offline" }));
  let calls = 0;
  const reach = (count: number, down: number) => {
    calls += 1;
    return [{ dx: 0, dy: 0, r: 2.5 + Math.sqrt(count) * 0.5 }, ...(down && count > 1 ? [{ dx: 3, dy: -3, r: 2 }] : [])];
  };
  const started = cpuMs();
  const clusters = clusterPoints(row, 1, reach);
  const elapsed = cpuMs() - started;
  const merges = row.length - clusters.length;
  assert.equal(clusters.reduce((sum, c) => sum + c.ids.length, 0), 500);
  assert.equal(calls, row.length + merges, "one reach per starting cluster and one per merge");
  // About 20 ms on a laptop; the budget only catches a return to the cubic pass.
  assert.ok(elapsed < 250, `${elapsed.toFixed(0)} ms`);
});

/* ----------------------------- view, spread, keys, arcs ----------------------------- */

const DESK: Frame = { width: 1080, height: 844 };
const WIDE: Frame = { width: 2320, height: 1000 };
const PHONE: Frame = { width: 375, height: 760 };

/** Where a map point is drawn, in px: the copy copyOf picks in a frame of `width` px (one world wide unless told). */
function drawnAt(view: Viewport, point: { x: number; y: number }, width = MAP_WIDTH * view.scale - 0.001): { x: number; y: number } {
  const world = MAP_WIDTH * view.scale;
  return { x: view.x + point.x * view.scale + copyOf(point.x * view.scale, view.x, world, { left: 0, right: width }) * world, y: view.y + point.y * view.scale };
}

test("the deepest zoom gives a phone the ground detail a desktop gets", () => {
  for (const frame of [DESK, WIDE, PHONE]) assert.ok(Math.abs(pxPerDegree(maxScaleFor(frame)) - MAX_PX_PER_DEGREE) < 1e-9);
  // A frame so large that its smallest zoom is past that still has room to zoom in, and one not measured yet has a zoom.
  const wall: Frame = { width: 60_000, height: 30_000 };
  assert.ok(maxScaleFor(wall) > minScaleFor(wall));
  assert.equal(minScaleFor({ width: 0, height: 0 }), 1);
});

test("the smallest zoom leaves no band above or below, whatever the frame's shape, and no zoom goes under it", () => {
  const north = project(0, 88.01).y;
  const south = project(0, -85.01).y;
  for (const frame of [DESK, WIDE, PHONE, WORLD_FRAME]) {
    const min = minScaleFor(frame);
    for (const zoom of [min / 3, min, 1, 3]) {
      for (const y of [-99_999, -10, 0, 50, 99_999]) {
        const view = clampViewport({ scale: zoom, x: 123, y }, 46, frame);
        assert.ok(view.scale >= min);
        const top = -view.y / view.scale;
        const foot = (frame.height - view.y) / view.scale;
        assert.ok(top >= north && foot <= south, `past the ends of the world: ${top.toFixed(0)} to ${foot.toFixed(0)}`);
        // 78 N to 58 S covers the frame, or, where the frame is taller, is all in it.
        const covers = top >= -1e-6 && foot <= MAP_HEIGHT + 1e-6;
        const holds = top <= 1e-6 && foot >= MAP_HEIGHT - 1e-6;
        assert.ok(covers || holds, `${frame.width}x${frame.height} at ${view.scale}: ${top.toFixed(1)} to ${foot.toFixed(1)}`);
      }
    }
    assert.ok(MAP_WIDTH * min >= frame.width * 0.7 - 1e-9, "never a row of small worlds");
  }
});

test("the map moves sideways without end at every zoom, the smallest one included", () => {
  assert.equal(clampViewport({ scale: 1, x: -250, y: 0 }, 8).x, -250);
  assert.equal(clampViewport({ scale: 1, x: 250, y: 0 }, 8).x, -750);
  assert.equal(wrapX(-1000, 1), 0);
  assert.equal(wrapX(4300, 2), -1700);
  // A whole world further is the same place.
  for (const x of [-1999, -3.5, 0, 17, 760]) assert.ok(Math.abs(wrapX(x, 1.7) - wrapX(x + 3 * 1700, 1.7)) < 1e-6);
});

test("a wrapped position survives zoom: the point under the pointer stays, on every copy", () => {
  // Dragged two worlds to the west, the pointer over the Pacific.
  const start = clampViewport({ scale: 2, x: -4900, y: -200 }, 46, DESK);
  const pointer = { x: 700, y: 300 };
  const under = (view: Viewport) => {
    const x = (pointer.x - view.x) / view.scale;
    return ((x % MAP_WIDTH) + MAP_WIDTH) % MAP_WIDTH;
  };
  let view = start;
  for (const scale of [2.5, 4, 9, 20, 7, 2]) {
    view = zoomAround(view, scale, pointer, 46, DESK);
    assert.ok(Math.abs(under(view) - under(start)) < 1e-6, `at x${scale}`);
  }
});

test("a glide goes the short way round: Tokyo to Los Angeles crosses the Pacific", () => {
  const tokyo = project(139.69, 35.68);
  const la = project(-118.24, 34.05);
  const from = centreOn(tokyo.x, tokyo.y, 6, 46, DESK);
  const to = centreOn(la.x, la.y, 6, 46, DESK);
  for (const t of [0.25, 0.5, 0.75]) {
    const view = viewportBetween(from, to, t, DESK);
    const x = (DESK.width / 2 - view.x) / view.scale;
    const lon = ((((x / MAP_WIDTH) * 360) % 360) + 360) % 360 - 180;
    assert.ok(lon > 139 || lon < -118, `at ${t} the middle is ${lon.toFixed(0)}`);
  }
});

test("a mark is drawn once, in the copy that is in the frame", () => {
  const la = project(-118.24, 34.05);
  // The view begins at 160 E: Los Angeles is in the second copy.
  const view = clampViewport({ scale: 2, x: -project(160, 0).x * 2, y: -100 }, 46, DESK);
  const world = MAP_WIDTH * view.scale;
  assert.equal(copyOf(la.x * 2, view.x, world, { left: 0, right: DESK.width }), 1);
  assert.equal(copyOf(project(170, 0).x * 2, view.x, world, { left: 0, right: DESK.width }), 0);
  // Half past the left edge it stays there instead of moving to the far side.
  assert.equal(copyOf(-view.x - 10, view.x, world, { left: 0, right: DESK.width }), 0);
  assert.equal(copyOf(-view.x - 31, view.x, world, { left: 0, right: DESK.width }), 1);
});

test("a mark 20 px inside the right edge is drawn there, not outside the left one", () => {
  // A world exactly as wide as the frame: at the left edge the same mark is 20 px outside, within what is still drawn there.
  assert.equal(copyOf(1980, 0, 2000, { left: 0, right: 2000 }), 0);
  for (const world of [2000, 2010, 1700]) {
    for (let x = 0; x < world; x += 7) {
      for (const viewX of [0, -3, -640, -world + 5]) {
        const drawn = (copy: number) => x + viewX + copy * world;
        const at = drawn(copyOf(x, viewX, world, { left: 0, right: 2000 }));
        if ([-1, 0, 1, 2].some((copy) => drawn(copy) >= 0 && drawn(copy) <= 2000)) assert.ok(at >= 0 && at <= 2000, `${x} at view ${viewX} in a world of ${world} is drawn at ${at}`);
      }
    }
  }
});

test("a view of a mark's drawn places covers one world", () => {
  const view = clampViewport({ scale: 2, x: -project(160, 0).x * 2, y: -100 }, 46, DESK);
  const world = MAP_WIDTH * view.scale;
  for (let lon = -179; lon < 180; lon += 7) {
    const at = drawnAt(view, project(lon, 0)).x;
    assert.ok(at >= 0 && at < world);
  }
});

test("a line is drawn in every copy it shows in, and only there", () => {
  assert.deepEqual(copiesInView(100, 300, 0, 2000, 1080), [0]);
  assert.deepEqual(copiesInView(1900, 2300, 0, 2000, 1080), [-1], "it comes in from the left, and its own end is right of the frame");
  assert.deepEqual(copiesInView(1200, 1300, 0, 2000, 1080), []);
  assert.deepEqual(copiesInView(900, 1100, -1000, 2000, 2200), [0, 1]);
});

test("where two copies of a place are in the frame, the mark is in the one the panel does not cover", () => {
  const clear = { left: 0, right: 748 };
  // A world of 800 px in a frame of 1080, the panel from 748 on.
  assert.equal(copyOf(760, 0, 800, clear), 0, "under the panel, where its other copy is out of the frame");
  assert.equal(copyOf(760, -100, 800, clear), 0);
  assert.equal(copyOf(10, -20, 800, clear), 0, "half past the left edge, its other copy under the panel");
  assert.equal(copyOf(10, -80, 800, clear), 1);
  assert.equal(copyOf(780, -30, 800, { left: 200, right: 1080 }), 0);
  assert.equal(copyOf(100, 0, 800, { left: 200, right: 1080 }), 1, "a panel on the left works the same way");
});

test("every piece of a line ends on the mark of its end or at the frame's edge, and each mark in the frame has its line", () => {
  const width = 1080;
  const spans = [[100, 790], [790, 100], [100, 300], [20, 420], [300, 760], [5, 795]] as const;
  for (const world of [800, 1000, 2000]) {
    for (const viewX of [0, -60, -400, 250]) {
      for (const [from, to] of spans) {
        for (const a of [-1, 0, 1]) {
          for (const b of [-1, 0, 1]) {
            const base = linkCurve({ x: from, y: 50 }, { x: to, y: 60 }, world)!;
            const shows = (x: number) => x > 0 && x < width;
            const marks = { from: from + viewX + a * world, to: to + viewX + b * world };
            const pieces = linePieces(base, a, b, viewX, world, width);
            const ends = pieces.map(({ copy, shift }) => ({ from: from + viewX + copy * world, to: to + viewX + (copy + shift) * world }));
            const name = `${from}-${to} in ${a},${b}, world ${world} at ${viewX}`;
            for (const end of ends) {
              assert.ok(!shows(end.from) || Math.abs(end.from - marks.from) < 1e-6, `${name}: starts in open sea at ${end.from}`);
              assert.ok(!shows(end.to) || Math.abs(end.to - marks.to) < 1e-6, `${name}: ends in open sea at ${end.to}`);
            }
            if (shows(marks.from)) assert.ok(ends.some((end) => Math.abs(end.from - marks.from) < 1e-6), `${name}: no line at its first mark`);
            if (shows(marks.to)) assert.ok(ends.some((end) => Math.abs(end.to - marks.to) < 1e-6), `${name}: no line at its second mark`);
          }
        }
      }
    }
  }
  // The review's case: the short way round would end at 900, where no mark is, so the two are joined across the map.
  assert.deepEqual(linePieces(linkCurve({ x: 100, y: 50 }, { x: 790, y: 60 }, 800)!, 0, 0, 0, 800, width), [{ copy: 0, shift: 0 }]);
  // Where the world fills the frame the short way round stays, in two pieces.
  assert.deepEqual(linePieces(linkCurve({ x: 100, y: 50 }, { x: 990, y: 60 }, 1080)!, 0, 0, 0, 1080, width), [{ copy: 0, shift: -1 }, { copy: 1, shift: -1 }]);
});

test("places on both sides of the 180th meridian are neighbours", () => {
  const fiji = { id: "fiji", ...project(178.4, -18.1) };
  const samoa = { id: "samoa", ...project(-171.8, -13.8) };
  const sydney = { id: "sydney", ...project(151.2, -33.9) };
  const row = unrollPoints([fiji, samoa, sydney]);
  const x = new Map(row.map((point) => [point.id, point.x]));
  assert.ok(Math.abs(x.get("samoa")! - x.get("fiji")!) < 30);
  assert.ok(x.get("fiji")! > x.get("sydney")!);
  assert.deepEqual(unrollPoints([sydney]), [sydney]);
});

test("a zoom at the pointer keeps the map point under it in place", () => {
  const start: Viewport = { scale: 2, x: -300, y: -100 };
  const pointer = { x: 412, y: 233 };
  const under = { x: (pointer.x - start.x) / start.scale, y: (pointer.y - start.y) / start.scale };
  const next = zoomAround(start, 3, pointer, 8);
  assert.equal(next.scale, 3);
  assert.ok(Math.abs(next.x + under.x * next.scale - pointer.x) < 1e-9);
  assert.ok(Math.abs(next.y + under.y * next.scale - pointer.y) < 1e-9);
  // Past the limits it stops there.
  assert.equal(zoomAround(start, 50, pointer, 8).scale, 8);
  assert.equal(zoomAround(start, 0.1, pointer, 8).scale, minScaleFor(WORLD_FRAME));
  assert.deepEqual(clampViewport({ scale: 4, x: 900, y: -99_999 }, 8), { scale: 4, x: 900 - 4 * MAP_WIDTH, y: MAP_HEIGHT * (1 - 4) });
});

test("an animated zoom moves the centre in a straight line and the zoom by equal ratios", () => {
  const from: Viewport = { scale: 1, x: 0, y: 0 };
  const to = centreOn(171, 155, 8, 8);
  assert.deepEqual(viewportBetween(from, to, 0), from);
  assert.deepEqual(viewportBetween(from, to, 1), to);
  const half = viewportBetween(from, to, 0.5);
  assert.ok(Math.abs(half.scale - Math.sqrt(8)) < 1e-9);
  const centre = (v: Viewport) => ({ x: (MAP_WIDTH / 2 - v.x) / v.scale, y: (MAP_HEIGHT / 2 - v.y) / v.scale });
  const a = centre(from);
  const b = centre(to);
  const m = centre(half);
  assert.ok(Math.abs(m.x - (a.x + b.x) / 2) < 1e-9 && Math.abs(m.y - (a.y + b.y) / 2) < 1e-9);
});

test("fit fleet holds every node; one spot alone gets a close view", () => {
  const fleet = [project(-118.24, 34.05), project(139.69, 35.68), project(151.2, -33.87), project(24.94, 60.17)];
  const view = fitViewport(fleet, 8);
  // Across the Pacific the four span 217 degrees of longitude, so they get a closer view than the whole world.
  assert.ok(view.scale > 1.25 && view.scale < 2, String(view.scale));
  for (const point of fleet) {
    const { x, y } = drawnAt(view, point);
    assert.ok(x >= 0 && x <= MAP_WIDTH && y >= 0 && y <= MAP_HEIGHT, `${x},${y}`);
  }
  const everywhere = [0, 45, 90, 135, 179, -135, -90, -45].map((lon) => project(lon, 20));
  const world = fitViewport(everywhere, 8).scale;
  assert.ok(world > 1 && world < 1.1, `machines on every side of the world are about the whole world, not ${world}`);
  const europe = fitViewport([project(-0.12, 51.5), project(12.37, 50.48), project(24.94, 60.17)], 8);
  assert.ok(europe.scale > 4, String(europe.scale));
  assert.equal(fitViewport([project(103.82, 1.35), project(103.82, 1.35)], 8).scale, 4);
  assert.deepEqual(fitViewport([], 8), { scale: 1, x: 0, y: 0 });
});

/** Where the harness fleet is: machines on every side of the world, the widest gap (48 degrees) between Helsinki and Mumbai. */
const EVERYWHERE = (
  [[-118.24, 34.05], [-74.01, 40.71], [-157.86, 21.31], [-123.12, 49.28], [-46.63, -23.55], [139.69, 35.68], [103.82, 1.35], [151.21, -33.87], [178.44, -18.14], [-171.77, -13.83], [8.68, 50.11], [24.94, 60.17], [-21.94, 64.15], [72.88, 19.08], [18.42, -33.92]] as const
).map(([lon, lat]) => project(lon, lat));

test("the opening view holds the whole fleet beside the panel and under the toolbar on every desktop", () => {
  const inset = { left: 0, top: 104, right: 332, bottom: 0 };
  for (const [width, height] of [[1080, 844], [1560, 1024], [2200, 1384], [1000, 712], [900, 800], [800, 800]] as const) {
    const frame = { width, height };
    const view = fitViewport(EVERYWHERE, 46, frame, inset);
    const world = MAP_WIDTH * view.scale;
    for (const point of EVERYWHERE) {
      const x = point.x * view.scale;
      const at = view.x + x + copyOf(x, view.x, world, { left: 0, right: width - inset.right }) * world;
      const y = view.y + point.y * view.scale;
      assert.ok(at >= 20 && at <= width - inset.right - 20 && y >= inset.top + 10 && y <= height - 20, `${width}x${height}: ${JSON.stringify(unproject(point.x, point.y))} at ${at.toFixed(0)},${y.toFixed(0)}`);
    }
    // The row starts and ends in the widest gap: Mumbai is the leftmost machine, Helsinki the rightmost.
    const middle = unproject((width - inset.right) / 2 / view.scale - view.x / view.scale, 0).lon;
    assert.ok(Math.abs(((middle % 360) + 360) % 360 - 228.9) < 1, `the middle is ${middle.toFixed(0)}`);
  }
});

test("a machine anywhere up to the poles can be brought into the clear area, at every zoom", () => {
  const frame = { width: 1440, height: 800 };
  const inset = { left: 0, top: 110, right: 332, bottom: 28 };
  const berlin = project(13.4, 52.5);
  for (const lat of [77, 78, 80, 89, 90, -57, -58, -70, -90]) {
    const far = project(15.6, lat);
    const clearOf = (view: Viewport, what: string) => {
      const y = view.y + far.y * view.scale;
      assert.ok(y >= inset.top + 20 && y <= frame.height - inset.bottom - 20, `${what} at ${lat}: ${y.toFixed(0)}`);
    };
    clearOf(fitViewport([far], 46, frame, inset), "fit alone");
    clearOf(fitViewport([far, berlin], 46, frame, inset), "fit with another");
    const within: Frame = { ...frame, reach: reachFor([far, berlin], inset) };
    for (const scale of [minScaleFor(within), 2, 8, 46]) clearOf(centreOn(far.x, far.y, scale, 46, within, inset), `shown at ${scale}`);
  }
  // A fleet inside the map's stretch leaves its limits as they were.
  const usual = clampViewport({ scale: 2, x: 0, y: 500 }, 46, frame);
  assert.deepEqual(clampViewport({ scale: 2, x: 0, y: 500 }, 46, { ...frame, reach: reachFor([berlin], inset) }), usual);
});

test("Home's fixed picture draws a machine past its edge at the edge, and knows it is one", () => {
  const far = project(15.6, 80).y;
  assert.ok(beyondStretch(far) && beyondStretch(project(0, -70).y) && !beyondStretch(project(0, 77).y));
  assert.equal(insideStretch(far, 14), 14);
  assert.equal(insideStretch(project(0, -70).y, 14), MAP_HEIGHT - 14);
  assert.equal(insideStretch(300, 14), 300);
});

test("a phone, too narrow for a fleet on every side, opens at its smallest zoom on the busiest stretch", () => {
  const view = fitViewport(EVERYWHERE, 46, PHONE, { left: 0, top: 130, right: 0, bottom: 0 });
  assert.equal(view.scale, minScaleFor(PHONE));
  const seen = EVERYWHERE.filter((point) => drawnAt(view, point).x <= PHONE.width).length;
  assert.ok(seen >= 9, `${seen} of ${EVERYWHERE.length}`);
});

test("fit frames a fleet around the Pacific across it, clear of the panel", () => {
  const fleet = [project(-118.24, 34.05), project(-157.86, 21.31), project(139.69, 35.68), project(103.82, 1.35)];
  const inset = { left: 0, top: 100, right: 330, bottom: 0 };
  const view = fitViewport(fleet, 46, DESK, inset);
  for (const point of fleet) {
    const { x, y } = drawnAt(view, point);
    assert.ok(x >= 0 && x <= DESK.width - inset.right && y >= inset.top && y <= DESK.height, `${x.toFixed(0)},${y.toFixed(0)}`);
  }
});

test("a fleet wider than the frame opens on the stretch that holds the most of it", () => {
  // Ten in California, one each in London, Mumbai and Sydney: more than a phone shows at the smallest zoom.
  const fleet = [...Array.from({ length: 10 }, () => project(-118.24, 34.05)), project(-0.12, 51.5), project(72.88, 19.08), project(151.21, -33.87)];
  const view = fitViewport(fleet, 46, PHONE);
  const { x } = drawnAt(view, fleet[0]!);
  assert.ok(x >= 27 && x <= PHONE.width - 27, String(x));
});

function pairwiseClear(slots: readonly SpreadSlot[], spacing: number): boolean {
  for (let i = 0; i < slots.length; i += 1) {
    if (Math.hypot(slots[i]!.dx, slots[i]!.dy) < spacing - 0.02) return false;
    for (let j = i + 1; j < slots.length; j += 1) {
      if (Math.hypot(slots[i]!.dx - slots[j]!.dx, slots[i]!.dy - slots[j]!.dy) < spacing - 0.02) return false;
    }
  }
  return true;
}

test("six nodes on one spot spread into one ring, the first at twelve o'clock", () => {
  const slots = spreadSlots(6, { x: 500, y: 300 }, { width: 1392, height: 696 }, 26, 13)!;
  assert.equal(slots.length, 6);
  assert.deepEqual(slots[0], { dx: 0, dy: -26 });
  for (const slot of slots) assert.ok(Math.abs(Math.hypot(slot.dx, slot.dy) - 26) < 0.01);
  assert.ok(pairwiseClear(slots, 26));
  // Clockwise: the second is up and to the right.
  assert.ok(slots[1]!.dx > 0 && slots[1]!.dy < 0);
});

test("twelve on one spot take the next ring's nearest cells, between the first six", () => {
  const slots = spreadSlots(12, { x: 500, y: 300 }, { width: 1392, height: 696 }, 26, 13)!;
  assert.equal(slots.length, 12);
  assert.ok(pairwiseClear(slots, 26));
  const outer = slots.slice(6).map((slot) => Math.hypot(slot.dx, slot.dy));
  for (const distance of outer) assert.ok(Math.abs(distance - 26 * Math.sqrt(3)) < 0.01, String(distance));
});

test("on a 343 px phone a pile of twelve at the map's edge still fits with 44 px targets", () => {
  // Los Angeles on a 343 by 171.5 px map at x1, 44 px targets 46 px apart.
  const frame = { width: 343, height: 171.5 };
  const anchor = { x: (171 / 1000) * 343, y: (155 / 500) * 171.5 };
  const slots = spreadSlots(12, anchor, frame, 46, 22)!;
  assert.equal(slots.length, 12);
  assert.ok(pairwiseClear(slots, 46));
  for (const slot of slots) {
    const x = anchor.x + slot.dx;
    const y = anchor.y + slot.dy;
    assert.ok(x >= 22 && x <= frame.width - 22 && y >= 22 && y <= frame.height - 22, `${x},${y}`);
  }
  // More than the frame holds: undefined, and the page lists them.
  assert.equal(spreadSlots(40, anchor, frame, 46, 22), undefined);
  assert.deepEqual(spreadSlots(0, anchor, frame, 46, 22), []);
});

test("a spread's box holds its targets", () => {
  const box = spreadBox({ x: 100, y: 100 }, [{ dx: 0, dy: -26 }, { dx: 22.52, dy: 13 }], 11);
  assert.deepEqual({ ...box, right: Math.round(box.right * 100) / 100 }, { left: 89, top: 63, right: 133.52, bottom: 124 });
});

test("an arrow key moves to the nearest marker on that side", () => {
  const marks = [
    { key: "la", x: 237, y: 216 },
    { key: "hnl", x: 86, y: 302 },
    { key: "lon", x: 696, y: 196 },
    { key: "fsn", x: 744, y: 198 },
    { key: "hel", x: 793, y: 141 },
    { key: "syd", x: 1281, y: 574 },
  ];
  assert.equal(nearestInDirection({ x: 237, y: 216 }, marks, "right"), "lon");
  assert.equal(nearestInDirection({ x: 237, y: 216 }, marks, "left"), "hnl");
  assert.equal(nearestInDirection({ x: 744, y: 198 }, marks, "up"), "hel");
  assert.equal(nearestInDirection({ x: 744, y: 198 }, marks, "down"), "syd");
  assert.equal(nearestInDirection({ x: 86, y: 302 }, marks, "left"), undefined);
});

test("a probe arc goes the short way round, bowed north", () => {
  const shanghai = project(121.47, 31.23);
  const la = project(-118.24, 34.05);
  const sydney = project(151.2, -33.87);
  const falkenstein = project(12.37, 50.48);
  const pacific = linkCurve(shanghai, la)!;
  // It leaves east past the right edge, so it shows in the copy to the left as well, where it arrives from the left.
  assert.match(pacific.d, /^M837\.4 /);
  assert.equal(pacific.shift, 1);
  assert.ok(pacific.max > MAP_WIDTH && pacific.min > 0);
  assert.deepEqual(copiesInView(pacific.min, pacific.max, 0, MAP_WIDTH, MAP_WIDTH), [-1, 0]);
  const south = linkCurve(shanghai, sydney)!;
  assert.ok(south.max < MAP_WIDTH);
  const europe = linkCurve(shanghai, falkenstein)!;
  assert.ok(europe.min > 0 && europe.max < MAP_WIDTH);
  // Bowed north: the control point sits above the chord's middle, whichever end it starts from.
  for (const curve of [europe, linkCurve(falkenstein, shanghai)!, pacific, linkCurve(la, shanghai)!]) {
    const [, y1, , cy, , y2] = curve.d.replace(/[MQ]/g, "").split(" ").map(Number);
    assert.ok(cy! < (y1! + y2!) / 2, curve.d);
  }
  assert.equal(linkCurve(la, la), undefined);
});

test("a cluster's arc is its worst member, and nothing heard is never a colour", () => {
  const measured = (band: ArcReading["band"], loss = 0): ArcReading => ({ kind: "measured", band, loss });
  assert.deepEqual(clusterArcTone([measured("success"), measured("warning"), measured("chart-2")], 0.2), { tone: "warning", lossy: false });
  assert.deepEqual(clusterArcTone([measured("success"), { kind: "failing" }], 0.2), { tone: "failing", lossy: false });
  assert.deepEqual(clusterArcTone([measured("success", 0.25)], 0.2), { tone: "success", lossy: true });
  assert.deepEqual(clusterArcTone([{ kind: "unknown" }], 0.2), { tone: "unknown", lossy: false });
  assert.equal(clusterArcTone([{ kind: "paused" }, { kind: "notProbeable" }, undefined], 0.2), undefined);
});

test("an arc stands only for the machines that were probed", () => {
  const readings = new Map<string, ArcReading>([["a", { kind: "measured", band: "success" }], ["b", { kind: "notProbeable" }], ["c", { kind: "failing" }], ["d", { kind: "paused" }], ["e", { kind: "unknown" }]]);
  assert.deepEqual(arcPairs("s", ["a", "b", "c", "d", "e", "f"], readings), ["a", "c", "e"].map((toNodeId) => ({ fromNodeId: "s", toNodeId })));
});

test("500 nodes: clustering at every zoom step, a spread, the arrow keys and the arcs stay inside a frame's budget", () => {
  let seed = 11;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // Half on 40 city spots (GeoIP centroids), half scattered: the shape that piles nodes up.
  const spots = Array.from({ length: 40 }, () => ({ x: random() * 1000, y: 60 + random() * 360 }));
  const points: MapPoint[] = Array.from({ length: 500 }, (_, i) => {
    const spot = spots[i % spots.length]!;
    const piled = i % 2 === 0;
    return { id: `n${String(i).padStart(3, "0")}`, x: piled ? spot.x : random() * 1000, y: piled ? spot.y : 40 + random() * 420, status: i % 23 ? "online" : "offline" };
  });
  const width = 1392;
  const reachAt = (scale: number) => (count: number) => [{ dx: 0, dy: 0, r: (clusterRadius(count) + 4) / scale }];
  const started = cpuMs();
  const frame = { width, height: width / 2 };
  const max = maxScaleFor(frame);
  let clusters: ReturnType<typeof clusterPoints> = [];
  for (let scale = minScaleFor(frame); scale <= max; scale *= 1.5) clusters = clusterPoints(points, 18 / scale, reachAt(scale));
  const clusterMs = cpuMs() - started;
  const spreadStarted = cpuMs();
  const slots = spreadSlots(200, { x: width / 2, y: width / 4 }, { width, height: width / 2 }, 26, 13);
  const marks = points.map((point) => ({ key: point.id, x: point.x, y: point.y }));
  for (const point of points) nearestInDirection(point, marks, "right");
  for (const point of points) linkCurve(spots[0]!, point);
  const restMs = cpuMs() - spreadStarted;
  assert.equal(slots?.length, 200);
  assert.ok(clusters.length > 1);
  // About 20 ms (nine zoom steps) and 5 ms on a laptop; the budgets catch a return to a cubic pass or a quadratic spread.
  assert.ok(clusterMs < 600, `clustering ${clusterMs.toFixed(0)} ms`);
  assert.ok(restMs < 250, `spread, keys and arcs ${restMs.toFixed(0)} ms`);
});

test("a click's zoom keeps every member in the frame, and splits as far as that allows", () => {
  const phone = (scale: number) => ({ radius: 18 / 0.343 / scale, reach: () => [{ dx: 0, dy: 0, r: 22 / 0.343 / scale }] });
  const max = 33.6;
  const margin = 28 / 0.343;
  const six = Array.from({ length: 6 }, (_, i) => spot(`la${i}`, 171.6, 155.4));
  const region = [spot("sb", 167.5, 154.3), spot("bk", 169.4, 151.7), spot("ps", 176.2, 156.0), spot("sd", 174.6, 159.6), spot("lv", 180.2, 149.5), spot("bs", 177.7, 153.1)];
  const honolulu = [spot("h1", 61.5, 191.2), spot("h2", 61.5, 191.2), spot("h3", 61.5, 191.2)];
  const pile = [...six, ...region, ...honolulu];
  const view = splitView(pile, phone, 1, max, margin)!;
  assert.ok(view.scale > 1.25 && view.scale < max, String(view.scale));
  for (const member of pile) {
    const x = view.x + member.x * view.scale;
    const y = view.y + member.y * view.scale;
    assert.ok(x >= margin - 1e-6 && x <= MAP_WIDTH - margin + 1e-6 && y >= margin - 1e-6 && y <= MAP_HEIGHT - margin + 1e-6, `${member.id} at ${x.toFixed(0)},${y.toFixed(0)}`);
  }
  assert.ok(clusterPoints(pile, phone(view.scale).radius, phone(view.scale).reach).length > 1);
  // The region alone nearly fits at the deepest split: the next click goes about that deep, and then the six spread.
  const next = splitView([...six, ...region], phone, view.scale, max, margin)!;
  assert.ok(next.scale > 30, String(next.scale));
  assert.equal(splitView(six, phone, max, max, margin), undefined);
  // Members too far apart for the first split to hold: the view centres on the biggest mark (the pair at 450), not on
  // the members' middle (500, which would put x at -125), and the pan is not clamped here, so the centring shows.
  const wide = splitView(
    [spot("d", 10, 250), spot("a", 450, 250), spot("b", 450, 250), spot("c", 990, 250)],
    (s) => ({ radius: 300 / s, reach: () => [{ dx: 0, dy: 0, r: 1 / s }] }),
    1,
    8,
    20,
  )!;
  assert.deepEqual(wide, { scale: 1.25, x: -62.5, y: MAP_HEIGHT / 2 - 250 * 1.25 });
});

/** How far a point is from the segment from the origin to (x, y). */
function offLeader(point: SpreadSlot, end: SpreadSlot): number {
  const length2 = end.dx * end.dx + end.dy * end.dy;
  const t = Math.max(0, Math.min(1, (point.dx * end.dx + point.dy * end.dy) / length2));
  return Math.hypot(point.dx - t * end.dx, point.dy - t * end.dy);
}

/** Leader lines that run within `clear` px of another leg's mark. */
function linesThroughMarks(slots: readonly SpreadSlot[], clear: number): number {
  return slots.filter((end, i) => slots.some((mark, j) => i !== j && offLeader(mark, end) < clear)).length;
}

test("near the frame's edge no leader line runs through another leg's mark", () => {
  // A leg's mark is 7 px across the radius with a 1.5 px stroke; the map asks for 8 px of clearance.
  const phone = { width: 343, height: 171.5 };
  const cases = [
    { name: "phone, Los Angeles at x1", anchor: { x: (171 / 1000) * 343, y: (155 / 500) * 171.5 }, frame: phone, spacing: 46, inset: 23 },
    { name: "phone, mid frame", anchor: { x: 171.5, y: 85.75 }, frame: phone, spacing: 46, inset: 23 },
    { name: "1440, left edge", anchor: { x: 40, y: 200 }, frame: { width: 1392, height: 696 }, spacing: 26, inset: 13 },
  ];
  for (const { name, anchor, frame, spacing, inset } of cases) {
    // Taking the nearest cells alone ran lines straight through inner marks.
    assert.ok(linesThroughMarks(spreadSlots(12, anchor, frame, spacing, inset)!, 8) > 0, `${name}: the nearest cells alone cross marks`);
    const slots = spreadSlots(12, anchor, frame, spacing, inset, 8)!;
    assert.equal(slots.length, 12, name);
    assert.equal(linesThroughMarks(slots, 8), 0, name);
    assert.ok(pairwiseClear(slots, spacing), name);
    for (const slot of slots) {
      const x = anchor.x + slot.dx;
      const y = anchor.y + slot.dy;
      assert.ok(x >= inset && x <= frame.width - inset && y >= inset && y <= frame.height - inset, `${name}: ${x},${y}`);
    }
    // Still inner first: no slot is nearer the spot than one before it.
    const distances = slots.map((slot) => Math.hypot(slot.dx, slot.dy));
    assert.ok(distances.every((distance, i) => i === 0 || distance >= distances[i - 1]! - 0.01), name);
  }
  // Open ground keeps the compact layout: one ring of six, then the six between them.
  assert.deepEqual(spreadSlots(12, { x: 500, y: 300 }, { width: 1392, height: 696 }, 26, 13, 8), spreadSlots(12, { x: 500, y: 300 }, { width: 1392, height: 696 }, 26, 13));
  // The map glides a spot toward the middle when its spread here would cross a leg: leadersClear says which.
  assert.equal(leadersClear(spreadSlots(12, { x: 500, y: 300 }, { width: 1392, height: 696 }, 26, 13)!, 8), true);
  assert.equal(leadersClear([{ dx: 0, dy: -26 }, { dx: 0, dy: -52 }], 8), false, "a leg straight behind another");
  assert.equal(leadersClear([{ dx: 0, dy: -26 }, { dx: 22.52, dy: -65 }], 8), true, "8.5 px clear of the inner mark");
  // When only blocked cells are left they are still taken: twelve still fit wherever they fitted before.
  const tight = { width: 120, height: 120 };
  assert.equal(spreadSlots(6, { x: 60, y: 60 }, tight, 26, 13, 8)?.length, 6);
  assert.equal(spreadSlots(12, { x: 60, y: 60 }, tight, 26, 13, 8)?.length, spreadSlots(12, { x: 60, y: 60 }, tight, 26, 13)?.length);
});

test("a spread's capacity is exactly how many legs spreadSlots can place there", () => {
  const phone = { width: 343, height: 171.5 };
  for (const anchor of [{ x: 58.6, y: 53.2 }, { x: 171.5, y: 85.75 }, { x: 330, y: 160 }]) {
    const capacity = spreadCapacity(anchor, phone, 46, 23);
    assert.ok(capacity > 0, JSON.stringify(anchor));
    assert.equal(spreadSlots(capacity, anchor, phone, 46, 23)?.length, capacity);
    assert.equal(spreadSlots(capacity + 1, anchor, phone, 46, 23), undefined);
  }
  assert.equal(spreadCapacity({ x: 10, y: 10 }, { width: 20, height: 20 }, 46, 23), 0);
});

test("a click opens one node, zooms while a zoom splits, spreads a pile, and lists one the frame cannot hold", () => {
  const desk = (scale: number) => ({ radius: 18 / 1.392 / scale, reach: () => [{ dx: 0, dy: 0, r: 11 / 1.392 / scale }] });
  const la = Array.from({ length: 12 }, (_, i) => spot(`la${String(i).padStart(2, "0")}`, 171.6, 155.4));
  const sanJose = spot("sj", 161.4, 146.3);
  const fits = () => true;
  assert.deepEqual(clusterAction([sanJose], desk, 1, 8.28, 12, fits), { action: "open" });
  const zoom = clusterAction([...la, sanJose], desk, 1, 8.28, 12, fits);
  assert.equal(zoom.action, "zoom");
  assert.ok(zoom.action === "zoom" && zoom.view.scale > 1);
  assert.deepEqual(clusterAction(la, desk, 8.28, 8.28, 12, fits), { action: "spread" });
  // The frame cannot hold twelve apart: the click lists them, and the card says so.
  const asked: number[] = [];
  assert.deepEqual(clusterAction(la, desk, 8.28, 8.28, 12, (count) => (asked.push(count), false)), { action: "list" });
  assert.deepEqual(asked, [12]);
});

test("a leg's card sits clear of the spread and of the page's list", () => {
  const card = { width: 256, height: 220 };
  const frame = { width: 1392, height: 696 };
  const meets = (place: { left: number; top?: number; bottom?: number }, box: { left: number; top: number; right: number; bottom: number }) => {
    const top = place.top ?? frame.height - place.bottom! - card.height;
    return place.left < box.right && place.left + card.width > box.left && top < box.bottom && top + card.height > box.top;
  };
  // Los Angeles after one click at 1440: the spread at the left edge and the list to its right. The left side does not
  // fit, and the right side used to put the card on the list.
  const spread = { left: 20, top: 150, right: 130, bottom: 260 };
  const list = { left: 146, top: 150, right: 466, bottom: 510 };
  const beside = cardBesideSpread(spread, { y: 180 }, list, frame, card);
  assert.equal(beside.left, 476, "past the list's far edge");
  assert.ok(!meets(beside, spread) && !meets(beside, list));
  // Room on the side away from the list: there.
  const middle = { left: 600, top: 150, right: 710, bottom: 260 };
  const away = cardBesideSpread(middle, { y: 180 }, { left: 726, top: 150, right: 1046, bottom: 510 }, frame, card);
  assert.equal(away.left, 600 - 10 - 256);
  // The list on the left: the right side, clear of both.
  const right = cardBesideSpread(middle, { y: 180 }, { left: 264, top: 150, right: 584, bottom: 510 }, frame, card);
  assert.equal(right.left, 720);
  // A frame too narrow for any side: above the spread when it is low enough, inside the frame.
  const low = { left: 20, top: 400, right: 130, bottom: 510 };
  const narrow = { width: 700, height: 696 };
  const above = cardBesideSpread(low, { y: 420 }, { left: 146, top: 400, right: 466, bottom: 560 }, narrow, card);
  assert.ok(above.bottom !== undefined && narrow.height - above.bottom! <= low.top - 10, JSON.stringify(above));
  assert.ok(!meets({ ...above }, low));
  // No list (a phone lists the members under the map): the right side first, as before.
  assert.equal(cardBesideSpread(middle, { y: 180 }, null, frame, card).left, 720);
  // In the frame's lower half the card ends just below the leg.
  assert.deepEqual(cardBesideSpread(middle, { y: 600 }, null, frame, card), { left: 720, bottom: 696 - 616 });
});

test("an arc from a western source to Asia also goes the short way, west across the edge", () => {
  const la = project(-118.24, 34.05);
  const tokyo = project(139.69, 35.68);
  const curve = linkCurve(la, tokyo)!;
  // It leaves west past the left edge, so it also shows in the copy to the right, where it arrives from beyond the right edge.
  assert.ok(curve.min < 0 && curve.max < MAP_WIDTH, curve.d);
  assert.deepEqual(copiesInView(curve.min, curve.max, 0, MAP_WIDTH, MAP_WIDTH), [0, 1]);
});

test("an arrow key falls back to the nearest mark on that side when none lies within the cone", () => {
  const from = { x: 100, y: 100 };
  // Only a mark far off to the side on the right: still reachable with the right arrow.
  assert.equal(nearestInDirection(from, [{ key: "off", x: 120, y: 300 }, { key: "behind", x: 40, y: 100 }], "right"), "off");
  // A mark in the cone wins over a nearer one off the cone.
  assert.equal(nearestInDirection(from, [{ key: "off", x: 110, y: 160 }, { key: "cone", x: 200, y: 110 }], "right"), "cone");
});

test("no mark, target or red number lies on a neighbour, for the marks as they are drawn", () => {
  let seed = 5;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const statuses = ["online", "offline", "degraded"] as const;
  for (const target of [11, 22]) {
    for (let round = 0; round < 40; round += 1) {
      const points: MapPoint[] = Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, x: random() * 400, y: random() * 300, status: statuses[Math.floor(random() * 3)]!, failing: random() < 0.4 }));
      const reach = (count: number, red: number) => markCircles(count, red, Math.max(target, clusterRadius(count) + 4));
      const drawn = clusterPoints(points, 18, reach).map((cluster) => reach(cluster.ids.length, redNumber(cluster)).map(({ dx, dy, r }) => ({ x: cluster.x + dx, y: cluster.y + dy, r })));
      for (const [i, a] of drawn.entries())
        for (const b of drawn.slice(i + 1)) for (const p of a) for (const q of b) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) >= p.r + q.r - 1e-6, "two marks overlap");
    }
  }
});

test("one machine's red number keeps its room: a neighbour under it joins", () => {
  const at = (id: string, x: number, y: number, failing = false): MapPoint => ({ id, x, y, status: "online", failing });
  const reach = (count: number, red: number) => markCircles(count, red, 11);
  // 24 px apart to the upper right: the targets are clear, the number is not.
  const pair = (failing: boolean) => clusterPoints([at("a", 100, 100, failing), at("b", 117, 83)], 1, reach).length;
  assert.equal(pair(false), 2);
  assert.equal(pair(true), 1);
});

test("clusters that a projection lays on each other are joined, and keep every member", () => {
  const points: MapPoint[] = ["a", "b", "c"].map((id, i) => ({ id, x: i * 100, y: 0, status: i === 1 ? "offline" : "online" }));
  const placed = clusterPoints(points, 1).map((cluster) => ({ cluster, x: cluster.key === "c" ? 200 : cluster.key === "b" ? 294.9 : 298.7, y: 0 }));
  const joined = joinOverlapping(placed, new Map(points.map((point) => [point.id, point])), (count, red) => markCircles(count, red, 11));
  assert.deepEqual(joined.map((cluster) => cluster.ids).sort(), [["a", "b"], ["c"]]);
  const pile = joined.find((cluster) => cluster.key === "a")!;
  assert.deepEqual({ down: pile.down, tone: pile.tone }, { down: 1, tone: "destructive" });
  assert.ok(Math.abs(pile.x - 296.8) < 1e-9, "where it is drawn, not where it is on the ground");
});

test("next and previous go through every mark once, where the arrows leave one out", () => {
  // Four corners and a middle: every arrow from a corner leads to a corner.
  const marks = [[0, 0, "nw"], [80, 0, "ne"], [0, 80, "sw"], [80, 80, "se"], [40, 40, "middle"]].map(([x, y, key]) => ({ x: x as number, y: y as number, key: key as string }));
  for (const by of [1, -1] as const) {
    const seen = new Set<string>();
    let at = stepMark(undefined, marks, by)!;
    for (let i = 0; i < marks.length; i += 1) {
      seen.add(at);
      at = stepMark(at, marks, by)!;
    }
    assert.equal(seen.size, 5);
    assert.ok(at === stepMark(undefined, marks, by), "and round again");
  }
  assert.equal(stepMark("nw", marks, 1), "sw");
  assert.equal(stepMark("gone", marks, 1), "nw");
  assert.equal(stepMark(undefined, [], 1), undefined);
});

test("a card never covers the strip with the cables' credit, and stays in the frame", () => {
  const frame = { width: 1080, height: 844 };
  const clear = { left: 0, top: 104, right: 332, bottom: 0 };
  for (const x of [10, 300, 740]) {
    for (let y = 104; y <= 840; y += 8) {
      const place = cardBesideSpot({ x, y }, 12, frame, clear, 288, 38);
      const top = place.top ?? 4;
      const bottom = place.bottom === undefined ? top + place.maxHeight : frame.height - place.bottom;
      assert.ok(bottom <= frame.height - 38 && bottom - place.maxHeight >= 4 - 1e-9, `at ${x},${y}: down to ${bottom}`);
      assert.ok(place.maxHeight >= 300, "and there is room for it to be read");
      assert.ok(place.left >= 4 && place.left + 288 <= frame.width - clear.right, `at ${x}`);
    }
  }
});
