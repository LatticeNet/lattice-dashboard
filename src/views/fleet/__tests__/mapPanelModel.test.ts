import assert from "node:assert/strict";
import { test } from "node:test";

import { cableChoiceCodec, cablesShown, listPlace, panelOpenAtStart, regionsOf, sheetCloses, toggleCables, type PlacedNode } from "../mapPanelModel.ts";

test("cables are on from 768 px and off on a phone until someone says otherwise", () => {
  assert.equal(cablesShown("auto", true), true);
  assert.equal(cablesShown("auto", false), false);
  assert.equal(cablesShown("on", false), true);
  assert.equal(cablesShown("off", true), false);
});

test("the switch writes only a choice that differs from the screen's own, and the address reads back", () => {
  assert.equal(toggleCables(true, true), "off");
  assert.equal(toggleCables(false, true), "auto");
  assert.equal(toggleCables(false, false), "on");
  assert.equal(toggleCables(true, false), "auto");
  for (const choice of ["on", "off", "auto"] as const) assert.equal(cableChoiceCodec.parse(cableChoiceCodec.format(choice)), choice);
  assert.equal(cableChoiceCodec.parse("yes"), "auto");
});

test("the panel remembers how it was left, and starts closed only on a phone", () => {
  assert.equal(panelOpenAtStart(null, true), true);
  assert.equal(panelOpenAtStart(null, false), false);
  assert.equal(panelOpenAtStart("closed", true), false);
  assert.equal(panelOpenAtStart("open", false), true);
});

const node = (id: string, country: string | undefined, city: string | undefined, status: PlacedNode["status"] = "online", lat: number | undefined = 10): PlacedNode => ({ id, status, geo: { lat, lon: 20, country, city } });

test("regions put trouble first, then the fullest, name their cities, and leave out machines without a place", () => {
  const regions = regionsOf([
    node("a", "US", "Los Angeles"),
    node("b", "US", "San Jose"),
    node("c", "us", "Los Angeles"),
    node("d", "DE", "Falkenstein", "offline"),
    node("e", undefined, undefined, "never_reported"),
    { id: "f", status: "offline" },
  ]);
  assert.deepEqual(regions.map((region) => [region.country, region.ids.length, region.down]), [["", 1, 1], ["DE", 1, 1], ["US", 3, 0]]);
  assert.deepEqual(regions[2]!.cities, ["Los Angeles", "San Jose"]);
  assert.equal(regions[2]!.points.length, 3);
});

test("a region holds each of its machines to choose from, those that need a hand first, then by name", () => {
  const [region] = regionsOf([{ ...node("a", "US", "x"), name: "web-2" }, { ...node("b", "US", "x"), name: "web-1" }, { ...node("c", "US", "x", "offline"), name: "web-3" }]);
  assert.deepEqual(region!.machines.map((machine) => machine.name), ["web-3", "web-1", "web-2"]);
});

test("a disabled machine is not counted as down", () => {
  assert.equal(regionsOf([node("a", "US", "Los Angeles", "disabled")])[0]!.down, 0);
});

test("a sheet closes by where the flick was going, not by where it was let go", () => {
  assert.equal(sheetCloses(40, 0, 400), false);
  assert.equal(sheetCloses(260, 0, 400), true);
  assert.equal(sheetCloses(40, 2500, 400), true, "a short fast flick down");
  assert.equal(sheetCloses(260, -1500, 400), false, "pulled back up at the end");
});

test("an open list stays above the credit strip when the cables come on under it", () => {
  const low = { left: 60, right: 200, top: 700, bottom: 860 };
  const height = 900;
  const before = listPlace(low, { width: 1000, height });
  assert.equal(before.top + before.maxHeight, height - 8);
  const credit = 28;
  const after = listPlace(low, { width: 1000, height: height - credit });
  assert.ok(after.top + after.maxHeight <= height - credit, `${after.top + after.maxHeight}`);
  assert.equal(after.side, "right");
  assert.equal(listPlace({ ...low, left: 700, right: 840 }, { width: 1000, height }).side, "left");
});
