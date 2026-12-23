import assert from "node:assert/strict";
import { test } from "node:test";

import { placeLabels, type LabelledMark } from "../mapLabelsModel.ts";

const mark = (key: string, x: number, y: number, over: Partial<LabelledMark> = {}): LabelledMark => ({ key, x, y, radius: 7, name: key, ...over });

test("a label stands right of its mark, the name over its services", () => {
  const [label] = placeLabels([mark("edge-1", 100, 100, { services: ["sing-box", "nginx"] })]);
  assert.deepEqual({ anchor: label!.anchor, name: label!.name, services: label!.services }, { anchor: "start", name: "edge-1", services: "sing-box, nginx" });
  assert.ok(label!.x > 107 && label!.y < 100);
});

test("a label moves to the left when a mark is in its way, and is left out when both sides are taken", () => {
  assert.deepEqual(placeLabels([mark("edge-1", 100, 100), mark("pile", 125, 100, { name: undefined })]).map((label) => label.anchor), ["end"]);
  assert.deepEqual(placeLabels([mark("edge-1", 100, 100), mark("right", 125, 100, { name: undefined }), mark("left", 75, 100, { name: undefined })]), []);
});

test("no two labels touch: the first in the list keeps its place", () => {
  const row = placeLabels([mark("edge-1", 100, 100), mark("edge-2", 102, 116), mark("edge-3", 101, 108, { radius: 1 })]);
  assert.deepEqual(row.map((label) => label.key), ["edge-1", "edge-2"]);
  // Two dots 8 px apart: neither is in the other's way, only their names are.
  const dots = placeLabels([mark("edge-1", 100, 100, { radius: 1 }), mark("edge-2", 100, 108, { radius: 1 })]);
  assert.deepEqual(dots.map((label) => label.anchor), ["start", "end"]);
});

test("a long name and a long list are cut, not run across the map", () => {
  const [label] = placeLabels([mark("a", 0, 0, { name: "x".repeat(60), services: ["y".repeat(60)] })]);
  assert.ok(label!.name.length <= 26 && label!.name.endsWith("…"));
  assert.ok(label!.services.length <= 36);
});

test("a Chinese name takes the room it needs", () => {
  const other = mark("other", 100 + 7 + 6 + 75, 100, { name: undefined });
  assert.equal(placeLabels([mark("a", 100, 100, { name: "abcdefgh" }), other])[0]!.anchor, "start");
  assert.equal(placeLabels([mark("a", 100, 100, { name: "东京边缘节点一号" }), other])[0]!.anchor, "end");
});
