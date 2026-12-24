import assert from "node:assert/strict";
import { test } from "node:test";

import type { NameRow } from "@/lib/api";
import { nameEntries } from "@/components/services/names/namesModel";
import { NAMES_SCHEMA } from "@/components/services/names/namesQuery";
import { applyQuery, compileQuery } from "@/lib/query/engine";

import { rankPaletteEntries, type PaletteEntry } from "../commandPaletteModel.ts";
import { PALETTE_NAMES, nameHits, nameListOf } from "../paletteNames.ts";

const row = (name: string, over: Partial<NameRow> = {}): NameRow => ({ name, type: "A", zone: "example.org", content: "203.0.113.10", proxied: false, end: "machine", reason: "no_rule", node_id: "n1", access: { state: "no_effect" }, path: [{ kind: "name", label: name }, { kind: "machine", id: "n1", label: "edge-01" }], ...over });
const found = (rows: NameRow[], text: string) => nameHits(nameEntries(rows), text).map((hit) => hit.entry.name);

test("a name is found by itself, and not by the machine it leads through", () => {
  const rows = [row("push.example.org"), row("old.push.example.org", { end: "nowhere", reason: "no_record" }), row("blog.example.net")];
  assert.deepEqual(found(rows, "push"), ["push.example.org", "old.push.example.org"], "the start of a name before its middle");
  assert.deepEqual(found(rows, "PUSH old"), ["old.push.example.org"], "every word has to be answered");
  assert.deepEqual(found(rows, "edge-01"), []);
  assert.deepEqual(found(rows, "  "), []);
});

test("of two as good, what leads nowhere comes first", () => {
  assert.deepEqual(found([row("api.example.org"), row("api.example.net", { end: "nowhere", reason: "no_record" })], "api"), ["api.example.net", "api.example.org"]);
});

test("past the names it shows, the palette leads to a list with exactly the ones it counted", () => {
  const rows = [...Array.from({ length: 12 }, (_, index) => row(`app-${index}.example.org`)), row("*.app.example.org"), row("other.example.org", { content: "app.example.com", type: "CNAME" })];
  const entries = nameEntries(rows);
  for (const [text, count] of [["app", 13], ["app example", 13], ["*.app", 1]] as const) {
    const hits = nameHits(entries, text);
    assert.equal(hits.length, count, text);
    const list = nameListOf(hits, text);
    assert.equal(!!list, count > PALETTE_NAMES);
    if (!list) continue;
    assert.equal(list.to.query.view, "names");
    const compiled = compileQuery(list.to.query["names.q"]!, NAMES_SCHEMA);
    assert.ok(compiled.ok);
    assert.equal(applyQuery(entries, compiled.query).length, list.count, text);
  }
});

test("a whole name stands before the service that it leads to", () => {
  const entry = (group: PaletteEntry["group"], label: string, score: number): PaletteEntry => ({ key: `${group}:${label}`, group, label, score, payload: undefined });
  const [hit] = nameHits(nameEntries([row("push.example.org")]), "push.example.org");
  assert.deepEqual(rankPaletteEntries([entry("service", "Bark", 35), entry("name", "push.example.org", hit!.score)], "push.example.org").map((ranked) => ranked.group), ["name", "service"]);
});
