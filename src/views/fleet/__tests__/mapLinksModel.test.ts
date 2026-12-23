import assert from "node:assert/strict";
import { test } from "node:test";

import { ARC_OPACITY, LINE_OPACITY, connectionsOf, linkEmphasis, linkWidth, linksBetweenMarks, machineLinks, openFocus, type ChainEnds } from "../mapLinksModel.ts";

const edge = (from: string, to: string, lines: number, kind?: string) => ({ from_node_id: from, to_node_id: to, line_count: lines, kind });
let line = 0;
const chain = (from: string, to?: string, over: Partial<ChainEnds> = {}): ChainEnds => ({ source_line_uuid: `line-${(line += 1)}`, source_node_id: from, current: to ? { target_node_id: to } : null, state: "converged", ...over });

test("without a topology every distinct source line counts, and a line named twice counts once", () => {
  const links = machineLinks([], [chain("a", "b"), chain("a", "b"), chain("a", "b", { source_line_uuid: "SAME" }), chain("a", "b", { source_line_uuid: "same " }), chain("c")]);
  assert.deepEqual(links, [{ fromNodeId: "a", toNodeId: "b", lineCount: 3, kind: "committed", failed: 0, drifted: 0 }]);
});

test("where the topology counted a direction a chain adds no line, but what it knows of a failure stays", () => {
  const links = machineLinks([edge("a", "b", 3, "declared")], [chain("a", "b", { state: "failed" }), chain("a", "b", { state: "drifted" }), chain("b", "a", { state: "failed" })]);
  assert.deepEqual(links, [
    { fromNodeId: "a", toNodeId: "b", lineCount: 3, kind: "declared", failed: 1, drifted: 1 },
    { fromNodeId: "b", toNodeId: "a", lineCount: 1, kind: "committed", failed: 1, drifted: 0 },
  ]);
});

test("two topology rows of one direction add up under the surest kind, and a machine is not linked to itself", () => {
  const links = machineLinks([edge("a", "b", 3, "inferred"), edge("a", "b", 2, "committed"), edge("a", "a", 9), edge("b", "a", 0, "something new")], []);
  assert.deepEqual(links.map(({ fromNodeId, lineCount, kind }) => [fromNodeId, lineCount, kind]), [["a", 5, "committed"], ["b", 1, undefined]]);
  assert.equal(machineLinks([edge("a", "b", 1, "committed"), edge("a", "b", 1, "inferred")], [])[0]!.kind, "committed", "whichever row comes first");
});

test("a machine's connections name the other end once, both ways counted, what failed first", () => {
  const links = machineLinks([edge("a", "b", 9, "committed"), edge("b", "a", 2, "inferred"), edge("c", "a", 1, "declared"), edge("b", "c", 4)], [chain("c", "a", { state: "failed" })]);
  assert.deepEqual(connectionsOf("a", links), [
    { nodeId: "c", out: 0, back: 1, kinds: ["declared"], failed: 1, drifted: 0 },
    { nodeId: "b", out: 9, back: 2, kinds: ["committed", "inferred"], failed: 0, drifted: 0 },
  ]);
  assert.deepEqual(connectionsOf("nobody", links), []);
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

test("a line is 1 to 2 px, thicker the more it stands for", () => {
  assert.equal(linkWidth(1), 1);
  assert.ok(linkWidth(2) > linkWidth(1) && linkWidth(30) > linkWidth(8));
  assert.equal(linkWidth(100_000), 2);
});

test("lines rest at a third of the strength they used to have, and only a lit one is full", () => {
  assert.ok(LINE_OPACITY.plain <= 0.62 / 3 && LINE_OPACITY.plain >= 0.15);
  assert.ok(LINE_OPACITY.dim < LINE_OPACITY.plain && LINE_OPACITY.lit === 1 && ARC_OPACITY.lit === 1);
});

test("an open machine, or one of a spread pile, lights its own lines and not its neighbours'", () => {
  // a1 and a2 share the mark A; only a1 has a line to B.
  const link = { key: "A|B", a: "A", b: "B", pairs: [{ fromNodeId: "a1", toNodeId: "b1" }] };
  assert.equal(linkEmphasis(link, openFocus(["a1"], marks)), "lit");
  assert.equal(linkEmphasis(link, openFocus(["b1"], marks)), "lit");
  assert.equal(linkEmphasis(link, openFocus(["a2"], marks)), "dim");
  assert.equal(linkEmphasis(link, { mark: "A" }), "lit");
  assert.equal(openFocus([], marks), null);
  assert.equal(openFocus(["nowhere"], marks), null, "a machine that is not on the map dims nothing");
});

test("the line or the mark under the pointer lights its lines and the rest step back", () => {
  const link = { key: "A|B", a: "A", b: "B", pairs: [] };
  assert.equal(linkEmphasis(link, null), "plain");
  assert.equal(linkEmphasis(link, { link: "A|B" }), "lit");
  assert.equal(linkEmphasis(link, { link: "A|C" }), "dim");
  assert.equal(linkEmphasis(link, { mark: "B" }), "lit");
  assert.equal(linkEmphasis(link, { mark: "C" }), "dim");
});
