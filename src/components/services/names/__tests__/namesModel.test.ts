import assert from "node:assert/strict";
import { test } from "node:test";

import type { NameRow, NamesImport, NamesImportPart } from "@/lib/api";
import { applyQuery, compileQuery } from "@/lib/query/engine";
import en from "@/i18n/locales/en/names";
import zh from "@/i18n/locales/zh-CN/names";

import { IMPORT_PARTS, NAME_CLASSES, OFF_CODES, PART_PROBLEMS, REFUSED_CODES, SCOPES, accessesOf, allOld, classCounts, classOf, destinations, drawnWays, importNotes, isImportBusy, nameEntries, onlyService, zoneCount } from "../namesModel";
import { NAMES_SCHEMA, NAME_QUERY_EXAMPLES, NAME_QUERY_SAMPLES } from "../namesQuery";

const AT = "2026-12-24T09:20:02Z";
const BARK = "service:node_a1/systemd/bark-server.service";
const row = (name: string, over: Partial<NameRow> = {}): NameRow => ({
  name,
  type: "A",
  zone: "example.org",
  content: "203.0.113.10",
  proxied: false,
  end: "service",
  service_id: BARK,
  node_id: "node_a1",
  access: { state: "no_effect" },
  path: [
    { kind: "name", label: name, record: "A", proxied: false },
    { kind: "machine", id: "node_a1", label: "edge-01", how: "cloudflare", at: AT },
    { kind: "service", id: BARK, label: "Bark", port: 7001, how: "configured", at: AT },
  ],
  ...over,
});
const stopped = (name: string, end: string, reason: string, over: Partial<NameRow> = {}): NameRow => row(name, { end, reason, service_id: undefined, node_id: undefined, path: [{ kind: "name", label: name, record: "A", proxied: false }], ...over });

test("a name is one entry with all its ways, and the first to look at come first", () => {
  const entries = nameEntries([
    row("a.example.org"),
    stopped("b.example.org", "outside", "host_elsewhere"),
    stopped("c.example.org", "not_known", "permission"),
    stopped("d.example.org", "outside", "address_unknown"),
    row("e.example.org"),
    stopped("e.example.org", "nowhere", "tunnel_no_rule", { url_path: "^/api" }),
    stopped("f.example.org", "machine", "no_rule"),
  ]);
  assert.deepEqual(entries.map((entry) => entry.name[0]), ["e", "d", "c", "a", "f", "b"]);
  assert.equal(entries[0]!.ways.length, 2);
  assert.deepEqual(entries[0]!.ends, ["nowhere", "service"]);
  const counts = classCounts(entries);
  assert.deepEqual([counts.nowhere, counts.address, counts.not_known, counts.service, counts.machine, counts.outside], [1, 1, 1, 2, 1, 1]);
});

test("an end the console does not know is not known, and never nowhere", () => {
  assert.equal(classOf({ end: "a_later_end" }), "not_known");
  assert.equal(classOf({ end: "outside", reason: "a_later_reason" }), "outside");
});

test("each place is said once, and where the reason is about a record it is told apart", () => {
  const twelve = Array.from({ length: 12 }, (_, index) => row("push.example.org", { service_id: `${BARK}-${index}` }));
  assert.equal(destinations({ ways: twelve }).length, 12);
  assert.equal(destinations({ ways: [row("push.example.org"), row("push.example.org", { type: "AAAA" })] }).length, 1);
  const [place] = destinations({ ways: [stopped("old.example.org", "not_known", "withheld")] });
  assert.equal(place!.causes[0]!.ofRecord, true);
  const [onMachine] = destinations({ ways: [row("old.example.org", { end: "not_known", reason: "withheld", service_id: undefined, path: row("old.example.org").path.slice(0, 2) })] });
  assert.equal(onMachine!.causes[0]!.ofRecord, false, "the machine keeps its services to itself");
});

test("nowhere and not known are said once, with each reason once", () => {
  const silent = stopped("a", "not_known", "node_silent");
  const onMachine = row("a", { type: "AAAA", end: "not_known", reason: "node_silent", service_id: undefined, path: row("a").path.slice(0, 2) });
  const places = destinations({ ways: [silent, silent, onMachine, stopped("a", "nowhere", "tunnel_down"), stopped("a", "nowhere", "no_record")] });
  assert.deepEqual(places.map((place) => [place.end, place.causes.map((cause) => [cause.reason, cause.ofRecord])]), [
    ["nowhere", [["tunnel_down", true], ["no_record", true]]],
    ["not_known", [["node_silent", true], ["node_silent", false]]],
  ]);
});

test("a doubt about an end is in the closed row, except the one that every proxied name has", () => {
  const [place] = destinations({ ways: [stopped("a", "outside", "address_unknown", { doubt: ["address_withheld"] }), stopped("a", "outside", "address_unknown", { doubt: ["proxied"] })] });
  assert.deepEqual(place!.doubts, ["address_withheld"]);
});

test("a name opens a service only when every way of it ends there", () => {
  assert.equal(onlyService({ ways: [row("a"), row("a", { type: "AAAA" })] }), BARK);
  assert.equal(onlyService({ ways: [row("a"), stopped("a", "outside", "address_unknown")] }), undefined);
  assert.equal(onlyService({ ways: [row("a"), row("a", { service_id: "service:node_b/systemd/x" })] }), undefined);
});

test("a way is drawn with Access on its name, the end with its reason, and the machine that had the address", () => {
  const was = { node_id: "node_b7", label: "edge-07", until: "2026-11-30T04:10:00Z" };
  const [way] = drawnWays({ ways: [stopped("old.example.org", "nowhere", "address_released", { was })] });
  assert.deepEqual(way!.steps.map((step) => [step.kind, step.access?.state, step.end, step.gap, step.was?.label]), [["name", "no_effect", undefined, undefined, undefined], ["end", undefined, "nowhere", "address_released", "edge-07"]]);
  assert.equal(drawnWays({ ways: [row("a", { url_path: "^/api" }), row("a")] }).map((entry) => entry.key).filter((key, at, all) => all.indexOf(key) === at).length, 2);
});

test("records that differ in Access give each answer once", () => {
  assert.deepEqual(accessesOf({ ways: [row("a"), row("a"), row("a", { access: { state: "none" } })] }).map((access) => access.state), ["no_effect", "none"]);
});

/* ------------------------------- the import ------------------------------ */

const part = (over: Partial<NamesImportPart>): NamesImportPart => ({ part: "records", zones: ["example.org"], status: "ok", read_at: AT, count: 3, ...over });

test("parts that are whole say nothing, and those that say the same are one note", () => {
  const rules = Array.from({ length: 40 }, (_, index) => part({ part: "tunnel_rules", tunnel: { id: `t${index}`, label: `tunnel-${index}` }, status: "denied", read_at: undefined, code: 10000, message: "Authentication error" }));
  const notes = importNotes({ parts: [part({}), part({ old: true, zones: ["example.net"] }), part({ status: "failed", code: 502, message: "bad" }), ...rules] });
  assert.deepEqual(notes.map((note) => [note.part, note.problem, note.tunnels.length]), [["records", "old", 0], ["records", "failed", 0], ["tunnel_rules", "denied", 40]]);
  assert.deepEqual(importNotes({}), []);
  const early = "2026-12-24T06:00:00Z";
  assert.equal(allOld({ parts: [part({ old: true }), part({ part: "access", old: true, read_at: early })] }), early);
  assert.equal(allOld({ parts: [part({ old: true }), part({ status: "failed", old: true })] }), undefined, "one of them has more to say");
});

test("a read is due or running until the server names the next one, and never without a token", () => {
  const state = (over: Partial<NamesImport>): NamesImport => ({ status: "ok", running: false, next_at: AT, ...over });
  assert.equal(isImportBusy(state({})), false);
  assert.equal(isImportBusy(state({ running: true })), true);
  assert.equal(isImportBusy(state({ next_at: undefined })), true);
  assert.equal(isImportBusy(state({ status: "off", next_at: undefined })), false);
  assert.equal(isImportBusy(state({ status: "refused", next_at: undefined })), false);
  assert.deepEqual(zoneCount({ parts: [part({ part: "zones", count: 2 })] }), { n: 2, atLeast: false });
  assert.equal(zoneCount({ parts: [part({ part: "zones", status: "denied", read_at: undefined, count: 0 })] }), undefined);
});

test("every code of the import and every end has a sentence in both languages", () => {
  for (const [locale, { names }] of Object.entries({ en, zh })) {
    const has = (group: object, codes: readonly string[]) => codes.forEach((code) => assert.equal(typeof (group as Record<string, unknown>)[code], "string", `${locale}: ${code}`));
    has(names.class, NAME_CLASSES);
    has(names.partly.nowhere, SCOPES);
    has(names.partly.not_known, SCOPES);
    has(names.import.off, OFF_CODES);
    has(names.import.refused, REFUSED_CODES);
    has(names.import.part, IMPORT_PARTS.flatMap((entry) => [entry, `${entry}Bare`]));
    has(names.import.permission, IMPORT_PARTS);
    has(names.import.problem, PART_PROBLEMS);
    has(names.query.fields, NAMES_SCHEMA.fields.map((field) => field.key));
    has(names.query.examples, NAME_QUERY_EXAMPLES.map((example) => example.key));
  }
});

/* -------------------------------- the query ------------------------------ */

const find = (text: string, rows: NameRow[]): string[] => {
  const compiled = compileQuery(text, NAMES_SCHEMA);
  assert.ok(compiled.ok, text);
  return applyQuery(nameEntries(rows), compiled.query).map((entry) => entry.name.split(".")[0]!);
};

test("names are found by end, zone and machine, and by a part of a name or an address", () => {
  const rows = [row("push.example.org"), stopped("old.example.org", "nowhere", "address_released", { content: "198.51.100.7" }), stopped("blog.example.net", "outside", "host_elsewhere", { zone: "example.net", type: "CNAME", content: "pages.example.com" })];
  assert.deepEqual(find("end:nowhere", rows), ["old"]);
  assert.deepEqual(find("end:没有去处", rows), ["old"], "the word of the list");
  assert.deepEqual(find("end:别处", rows), ["blog"]);
  assert.deepEqual(find("zone:example.net", rows), ["blog"]);
  assert.deepEqual(find("machine:edge-01", rows), ["push"]);
  assert.deepEqual(find("machine:=node_a1", rows), ["push"]);
  assert.deepEqual(find("-end:service", rows), ["old", "blog"]);
  assert.deepEqual(find("198.51", rows), ["old"]);
  assert.deepEqual(find("bark", rows), ["push"]);
  assert.deepEqual(find("reason:address_released", rows), ["old"]);
  assert.deepEqual(find("sort:-name", rows), ["push", "old", "blog"]);
  assert.deepEqual(find("sort:end", rows), ["old", "push", "blog"]);
});

test("an end or an answer of Access that the console does not know is found as not known", () => {
  const rows = [row("push.example.org"), stopped("later.example.org", "a_later_end", "a_later_reason", { access: { state: "a_later_state" } })];
  assert.deepEqual(find("end:not_known", rows), ["later"]);
  assert.deepEqual(find("access:not_known", rows), ["later"]);
  assert.deepEqual(find("-end:not_known", rows), ["push"]);
});

test("every example and sample of the help reads on this page", () => {
  for (const text of [...NAME_QUERY_EXAMPLES.map((example) => example.query), ...Object.values(NAME_QUERY_SAMPLES).filter(Boolean)]) assert.ok(compileQuery(text, NAMES_SCHEMA).ok, text);
});

test("ten thousand names are grouped once and searched within a keystroke", () => {
  const rows = Array.from({ length: 10_000 }, (_, index) => (index % 9 ? row(`n${index}.example.org`) : stopped(`n${index}.example.org`, "nowhere", "tunnel_down")));
  const started = performance.now();
  const entries = nameEntries(rows);
  const grouped = performance.now();
  const compiled = compileQuery("n99 end:nowhere", NAMES_SCHEMA);
  assert.ok(compiled.ok);
  applyQuery(entries, compiled.query);
  const first = performance.now();
  applyQuery(entries, compiled.query);
  const next = performance.now();
  // Far above what it takes, so a busy machine does not fail it; quadratic work would.
  assert.ok(grouped - started < 1000 && first - grouped < 1000 && next - first < 300, `${grouped - started} ${first - grouped} ${next - first}`);
});
