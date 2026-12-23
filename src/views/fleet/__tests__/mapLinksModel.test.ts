import assert from "node:assert/strict";
import { test } from "node:test";

import { linkEmphasis, linkWidth, linksBetweenMarks, machineLinks } from "../mapLinksModel.ts";

const edge = (from: string, to: string, lines: number) => ({ from_node_id: from, to_node_id: to, line_count: lines });
const chain = (from: string, to?: string) => ({ source_node_id: from, current: to ? { target_node_id: to } : null });

test("a chain adds a link the topology did not name, and never counts one twice", () => {
  assert.deepEqual(machineLinks([edge("a", "b", 3)], [chain("a", "b"), chain("b", "c"), chain("c")]), [
    { fromNodeId: "a", toNodeId: "b", lineCount: 3 },
    { fromNodeId: "b", toNodeId: "c", lineCount: 1 },
  ]);
});

test("two topology rows of one direction add up, and a machine is not linked to itself", () => {
  assert.deepEqual(machineLinks([edge("a", "b", 3), edge("a", "b", 2), edge("a", "a", 9), edge("b", "a", 0)], []), [
    { fromNodeId: "a", toNodeId: "b", lineCount: 5 },
    { fromNodeId: "b", toNodeId: "a", lineCount: 1 },
  ]);
});

const marks = new Map([["a1", "A"], ["a2", "A"], ["b1", "B"], ["c1", "C"]]);

test("lines between the same two marks are one line with both directions counted", () => {
  const { links } = linksBetweenMarks(machineLinks([edge("a1", "b1", 4), edge("b1", "a2", 2), edge("a2", "b1", 1)], []), marks);
  assert.equal(links.length, 1);
  assert.deepEqual({ a: links[0]!.a, b: links[0]!.b, forward: links[0]!.forward, back: links[0]!.back }, { a: "A", b: "B", forward: 5, back: 2 });
  assert.deepEqual(links[0]!.pairs.map((pair) => pair.lineCount), [4, 2, 1], "the busiest pair of machines first");
});

test("what is not drawn is counted: lines inside one mark, and lines with an end off the map", () => {
  const summary = linksBetweenMarks(machineLinks([edge("a1", "a2", 7), edge("a1", "nowhere", 2), edge("c1", "b1", 1)], []), marks);
  assert.deepEqual({ drawn: summary.links.length, inside: summary.inside, offMap: summary.offMap }, { drawn: 1, inside: 7, offMap: 2 });
});

test("bundles are painted first, so a single line stays on top of them", () => {
  const { links } = linksBetweenMarks(machineLinks([edge("a1", "b1", 1), edge("a1", "c1", 30)], []), marks);
  assert.deepEqual(links.map((link) => link.forward + link.back), [30, 1]);
});

test("a line grows with its count and never becomes a band", () => {
  assert.equal(linkWidth(1), 1.25);
  assert.ok(linkWidth(2) > linkWidth(1) && linkWidth(30) > linkWidth(8));
  assert.equal(linkWidth(100_000), 6);
});

test("the line or the mark under the pointer lights its lines and the rest step back", () => {
  const link = { key: "A|B", a: "A", b: "B" };
  assert.equal(linkEmphasis(link, null), "plain");
  assert.equal(linkEmphasis(link, { link: "A|B" }), "lit");
  assert.equal(linkEmphasis(link, { link: "A|C" }), "dim");
  assert.equal(linkEmphasis(link, { mark: "B" }), "lit");
  assert.equal(linkEmphasis(link, { mark: "C" }), "dim");
});
