import assert from "node:assert/strict";
import { test } from "node:test";

import enFleet from "../../../i18n/locales/en/fleet.ts";
import zhFleet from "../../../i18n/locales/zh-CN/fleet.ts";
import { orderRows, selectAll, selectedInOrder, selectionCounts, selectionState } from "../../common/tableRowsModel.ts";
import type { FleetService, ServiceBaseline, ServiceDeclaration, ServiceProposal, ServiceReport, ServiceSnapshot, ServiceTotals, SigningTotals } from "../../../lib/api/sovereignTypes.ts";
import {
  acceptsChange,
  MAX_SIGNED,
  REASONS,
  REFUSALS,
  baselinePlan,
  changesOf,
  differencesOf,
  firstListeners,
  homeCounts,
  keptSelection,
  listenLines,
  mainAction,
  planChanges,
  portColumns,
  oldRecords,
  portsMinus,
  resultsInError,
  rowActions,
  signBlock,
  signItems,
  serviceIdentity,
  signatureChanges,
  signatureMoved,
  signingOf,
  snapshotOf,
  sortResults,
  unexpectedPorts,
  withProposal,
} from "../serviceBalanceModel.ts";

const declared: ServiceDeclaration = { name: "web", state: "declared", version: 1, signed_by: "me", signed_at: "2026-12-23T08:00:00Z" };
const retired: ServiceDeclaration = { ...declared, state: "retired" };

let seq = 0;
function svc(over: Partial<FleetService> = {}): FleetService {
  seq += 1;
  const name = over.name ?? `svc-${seq}.service`;
  const can = !over.signable_reason && over.balance !== "gone";
  return {
    id: `service:n1/systemd/${name}`,
    node_id: "n1",
    node_name: "edge-1",
    name,
    title: name,
    kind: "",
    category: "other",
    system: false,
    supervisor: "systemd",
    health: "running",
    ports: [],
    exposure: "none",
    ownership: over.declaration ? "declared" : "observed",
    observed_at: "2026-12-23T08:30:00Z",
    links: [],
    balance: "undeclared",
    signable: can,
    ...(can ? { observed_hash: `h${seq}`, proposed: { supervisor: "systemd", listen: over.ports ?? [] } } : over.signable_reason ? {} : { signable_reason: "not_found" }),
    ...over,
  };
}

const listen = (before: string[] | null, after: string[] | null) => changesOf([{ field: "listen", declared: before, observed: after }]);

/* ------------------------------- ports ------------------------------- */

test("port lists compare as sets, whatever their order and the way ranges are cut", () => {
  assert.deepEqual(portsMinus(["tcp/0.0.0.0:80-90"], ["tcp/0.0.0.0:86-90", "tcp/0.0.0.0:80-85"]), []);
  assert.deepEqual(portsMinus(["tcp/0.0.0.0:80-90"], ["tcp/0.0.0.0:83-84", "udp/0.0.0.0:80"]), ["tcp/0.0.0.0:80-82", "tcp/0.0.0.0:85-90"]);
  assert.deepEqual(portsMinus(["tcp/[::]:443"], ["tcp/0.0.0.0:443"]), ["tcp/[::]:443"]);
  // An entry that is not a listener differs from a list without it, and from nothing else.
  assert.deepEqual([portsMinus(["odd"], []), portsMinus(["odd"], ["odd"])], [["odd"], []]);
});

test("a port that was signed on another address is not called new", () => {
  assert.deepEqual(listen(["tcp/0.0.0.0:80"], ["tcp/0.0.0.0:80", "tcp/0.0.0.0:8080", "tcp/[::]:8080"]), [{ kind: "portNew", port: "8080" }]);
  assert.deepEqual(listen(["tcp/127.0.0.1:5432"], ["tcp/0.0.0.0:5432"]), [{ kind: "portMoved", port: "5432", from: "local", to: "any" }]);
  assert.deepEqual(listen(["tcp/127.0.0.1:5432"], ["tcp/127.0.0.1:5432", "tcp/10.0.0.4:5432"]), [{ kind: "portAlso", port: "5432", reach: "private" }]);
  assert.deepEqual(listen(["tcp/127.0.0.1:5432", "tcp/10.0.0.4:5432"], ["tcp/127.0.0.1:5432"]), [{ kind: "portLeft", port: "5432", reach: "private" }]);
  assert.deepEqual(listen(["tcp/10.0.0.4:22"], ["tcp/10.0.0.5:22"]), [{ kind: "portAddress", port: "22" }]);
  assert.deepEqual(listen(["tcp/0.0.0.0:80"], ["tcp/0.0.0.0:80", "tcp/[::]:80"]), [{ kind: "portAddress", port: "80" }]);
  assert.deepEqual(listen(["tcp/0.0.0.0:80", "tcp/0.0.0.0:21"], ["tcp/0.0.0.0:80"]), [{ kind: "portClosed", port: "21" }]);
  assert.deepEqual(listen(null, ["tcp/0.0.0.0:80"]), [{ kind: "portsUnknown" }]);
});

test("ports are told first, a new one before a closed one, then the image and the rest", () => {
  const changes = changesOf([
    { field: "origin", declared: "package", observed: "local" },
    { field: "image", declared: "ghcr.io/example/shop:1.4", observed: "ghcr.io/example/shop:1.5" },
    { field: "listen", declared: ["tcp/0.0.0.0:21"], observed: ["tcp/0.0.0.0:8080"] },
  ]);
  assert.deepEqual(changes, [
    { kind: "portNew", port: "8080" },
    { kind: "portClosed", port: "21" },
    { kind: "value", field: "image", from: "shop:1.4", to: "shop:1.5" },
    { kind: "value", field: "origin", from: "package", to: "local" },
  ]);
});

test("an image is shortened only as long as the two still differ", () => {
  const image = (from: string, to: string) => changesOf([{ field: "image", declared: from, observed: to }])[0];
  assert.deepEqual(image("a.example/shop:1", "b.example/shop:1"), { kind: "value", field: "image", from: "a.example/shop:1", to: "b.example/shop:1" });
  assert.deepEqual(image(`x/shop@sha256:${"a".repeat(64)}`, `x/shop@sha256:${"b".repeat(64)}`), { kind: "value", field: "image", from: `shop@sha256:${"a".repeat(12)}`, to: `shop@sha256:${"b".repeat(12)}` });
  assert.deepEqual(image("x/a-rather-long-image-name:1.4", "x/a-rather-long-image-name:1.5"), { kind: "value", field: "image", from: "1.4", to: "1.5" });
  const near = [`shop@sha256:${"a".repeat(63)}1`, `shop@sha256:${"a".repeat(63)}2`] as const;
  assert.deepEqual(image(...near), { kind: "value", field: "image", from: near[0], to: near[1] });
});

test("a thousand single ports are compared at once, and both columns say what is the same", (t) => {
  const ports = Array.from({ length: 1000 }, (_, i) => `tcp/0.0.0.0:${30001 + 2 * i}`);
  const start = performance.now();
  const columns = portColumns(ports, [...ports.slice(1), "tcp/0.0.0.0:80"]);
  const changes = listen(ports, [...ports.slice(1), "tcp/0.0.0.0:80"]);
  t.diagnostic(`${(performance.now() - start).toFixed(1)} ms`);
  assert.deepEqual(columns, { from: [{ address: "tcp/0.0.0.0", reach: "any", ports: ["30001"] }], to: [{ address: "tcp/0.0.0.0", reach: "any", ports: ["80"] }], same: 999 });
  assert.deepEqual(changes, [{ kind: "portNew", port: "80" }, { kind: "portClosed", port: "30001" }]);
});

/* ------------------------------- values ------------------------------ */

test("each address stays its own line, so two of one kind are told apart", () => {
  const at = (list: string[]) => listenLines(list).map((line) => `${line.address} ${line.ports.join()} ${line.reach}`);
  assert.deepEqual(at(["tcp/10.0.0.4:22"]), ["tcp/10.0.0.4 22 private"]);
  assert.notDeepEqual(at(["tcp/10.0.0.4:22"]), at(["tcp/10.0.0.5:22"]));
  assert.deepEqual(at(["tcp/127.0.0.1:1", "tcp/0.0.0.0:80", "tcp/[::]:80", "tcp/0.0.0.0:443", "udp/[fe80::1%eth0]:53"]), ["tcp/[::] 80 any", "tcp/0.0.0.0 80,443 any", "udp/[fe80::1%eth0] 53 private", "tcp/127.0.0.1 1 local"]);
  assert.deepEqual(listenLines(["odd"]), [{ address: "odd", ports: [] }]);
  const moved = portColumns(["tcp/10.0.0.4:22"], ["tcp/10.0.0.5:22"]);
  assert.deepEqual([moved.from[0]!.address, moved.to[0]!.address, moved.same], ["tcp/10.0.0.4", "tcp/10.0.0.5", 0]);
});

test("a short line says how many port entries it leaves out", () => {
  const ports = [80, 443, 465, 587, 993].map((port) => `tcp/0.0.0.0:${port}`);
  assert.deepEqual(firstListeners(ports, 4), { lines: [{ address: "tcp/0.0.0.0", ports: ["80", "443", "465", "587"], reach: "any" }], more: 1 });
  assert.equal(firstListeners([...ports, "tcp/127.0.0.1:1", "tcp/127.0.0.1:3"], 4).more, 3);
  assert.equal(firstListeners(ports.slice(0, 4), 4).more, 0);
  // Two lists that differ in the fifth port only read alike up to there, and never without the count.
  const [a, b] = [[...ports], [...ports.slice(0, 4), "tcp/0.0.0.0:995"]].map((list) => firstListeners(list, 4));
  assert.deepEqual(a, b);
  assert.equal(a!.more, 1);
});

const running: ServiceSnapshot = { supervisor: "systemd", origin: "local", enabled: "enabled", exe: "worker", listen: ["tcp/0.0.0.0:80"] };
const replaces = { state: "declared", version: 1, revision: 4 } as const;

test("signing a stopped service changes only what can be seen, and names what is kept", () => {
  // Signed while it ran on port 80; stopped and disabled since. The server keeps its program and port.
  const proposed: ServiceProposal = { ...running, enabled: "disabled", carried_over: ["exe", "listen"], replaces };
  const row = svc({ health: "stopped", balance: "drifted", declaration: { ...declared, snapshot: running }, proposed });
  assert.deepEqual(signatureChanges(row, proposed), [{ field: "enabled", declared: "enabled", observed: "disabled" }]);
});

test("what a signature changes includes what the comparison skipped", () => {
  // Signed while it did not run, so without a port or a program; the server finds no difference in a program it had no name for.
  const row = svc({ balance: "ok", declaration: { ...declared, snapshot: { ...running, exe: undefined, listen: [] } }, proposed: { ...running, replaces } });
  assert.deepEqual(signatureChanges(row, row.proposed!).map((entry) => entry.field), ["listen", "exe"]);
});

test("a signature that someone replaced meanwhile is not compared as if it were still there", () => {
  const row = svc({ balance: "drifted", declaration: { ...declared, snapshot: running }, proposed: { ...running, exe: "worker2", replaces } });
  assert.equal(signatureMoved(row, row.proposed!), false);
  for (const next of [{ state: "retired", version: 2, revision: 5 }, { state: "declared", version: 2, revision: 6 }, { state: "undeclared", revision: 5 }] as const) {
    const answer: ServiceProposal = { ...running, exe: "worker2", replaces: next };
    assert.equal(signatureMoved(row, answer), true);
    assert.deepEqual(signatureChanges(row, answer), []);
  }
  const first = svc();
  assert.equal(signatureMoved(first, { ...running }), false);
  assert.equal(signatureMoved(first, { ...running, replaces }), true, "someone signed it first");
});

test("a list the machine cut is not compared as if it were whole", () => {
  const whole: ServiceSnapshot = { supervisor: "systemd", listen: [] };
  assert.equal(snapshotOf(svc({ truncated: true, ports: ["tcp/0.0.0.0:80"] })).listen, null);
  assert.deepEqual(differencesOf({ ...whole, listen: null }, { ...whole, listen: null }), []);
  assert.deepEqual(differencesOf(whole, { ...whole, listen: null }), [{ field: "listen", declared: [], observed: null }]);
});

/* ------------------------------ actions ------------------------------ */

const actionsOf = (row: FleetService) => rowActions(row).map((entry) => (entry.blocked ? `${entry.action}:${entry.blocked}` : entry.action));

test("each row offers what applies to it", () => {
  const cases: [string, Partial<FleetService>, string[], string][] = [
    ["not signed", {}, ["sign"], "sign"],
    ["not signed, no report", { signable_reason: "node_silent", health: "unknown" }, ["sign:node_silent"], "view"],
    ["not signed, ports cut", { signable_reason: "listen_cut" }, ["sign:listen_cut"], "view"],
    ["not signed, a job", { signable_reason: "packaged_job" }, ["sign:packaged_job"], "view"],
    ["as signed", { balance: "ok", declaration: declared }, ["view", "retire", "undeclare"], "view"],
    ["changed", { balance: "drifted", declaration: declared }, ["accept", "retire", "undeclare"], "accept"],
    ["missing", { balance: "gone", declaration: declared }, ["retire", "undeclare"], "retire"],
    ["back again", { balance: "returned", declaration: retired }, ["signAgain", "undeclare"], "signAgain"],
    ["retired and at rest", { balance: "ok", health: "stopped", declaration: retired }, ["signAgain", "undeclare"], "signAgain"],
    ["silent", { balance: "unknown", balance_reason: "node_silent", signable_reason: "node_silent", declaration: declared, health: "unknown" }, ["view", "retire", "undeclare"], "view"],
    ["withheld", { balance: "unknown", balance_reason: "withheld", signable_reason: "withheld", declaration: declared, health: "unknown" }, ["view", "retire", "undeclare"], "view"],
    ["changed, and settling", { balance: "drifted", signable_reason: "starting", declaration: declared }, ["accept:starting", "view", "retire", "undeclare"], "view"],
    ["on a list that is cut", { balance: "unknown", balance_reason: "list_cut", declaration: declared }, ["signAgain", "retire", "undeclare"], "signAgain"],
  ];
  for (const [label, over, actions, main] of cases) {
    assert.deepEqual(actionsOf(svc(over)), actions, label);
    assert.equal(mainAction(svc(over), true), main, label);
    assert.equal(mainAction(svc(over), false), "view", `${label}: a session that may not sign only looks`);
  }
});

test("a change that only one report shows cannot be accepted yet, and is not called accepted", () => {
  const snapshot: ServiceSnapshot = { supervisor: "systemd", listen: ["tcp/0.0.0.0:80"] };
  const drift = [{ field: "listen", declared: ["tcp/0.0.0.0:80"], observed: ["tcp/0.0.0.0:80", "tcp/0.0.0.0:4000"] }];
  const proposed: ServiceProposal = { ...snapshot, seen_once: ["tcp/0.0.0.0:4000"], replaces: { state: "declared", version: 1, revision: 4 } };
  const row = svc({ balance: "drifted", declaration: { ...declared, snapshot }, drift, proposed });
  assert.deepEqual([signBlock(row), mainAction(row, true), acceptsChange(row)], ["starting", "view", false]);
  assert.deepEqual(actionsOf(row), ["accept:starting", "view", "retire", "undeclare"]);
  const more = { ...row, proposed: { ...proposed, exe: "web" } };
  assert.deepEqual([signBlock(more), acceptsChange(more)], [undefined, true], "what else changed can be accepted");
});

/* ------------------------------- several ----------------------------- */

test("only what can be signed is sent, with the hash of what was shown", () => {
  const rows = [svc({ id: "a", observed_hash: "ha" }), svc({ id: "b", balance: "ok", declaration: declared }), svc({ id: "c", signable_reason: "field_missing" }), svc({ id: "d", balance: "drifted", declaration: declared, observed_hash: "hd" })];
  assert.deepEqual(signItems(rows), [{ id: "a", observed_hash: "ha" }, { id: "d", observed_hash: "hd" }]);
  assert.deepEqual(rows.map(signBlock), [undefined, "signed", "field_missing", undefined]);
});

test("a selection drops what left the list or was signed meanwhile, and stays the same set otherwise", () => {
  const rows = [svc({ id: "a" }), svc({ id: "b", balance: "ok", declaration: declared }), svc({ id: "c", signable_reason: "listen_cut" })];
  const same = new Set(["a"]);
  assert.equal(keptSelection(same, rows), same);
  assert.deepEqual([...keptSelection(new Set(["a", "b", "c", "left"]), rows)], ["a"]);
});

test("every row that was not signed is named, also one the server did not answer for", () => {
  const rows = ["a", "b", "c", "d"].map((id) => svc({ id }));
  const now: ServiceSnapshot = { supervisor: "systemd", listen: [] };
  const { signed, failed } = sortResults(rows, [
    { id: "a", status: 200, declaration: declared },
    { id: "b", status: 409, error: "changed", observed_hash: "h2", proposed: now },
    { id: "c", status: 409, error: "changed" },
  ]);
  assert.deepEqual(signed.map((row) => row.id), ["a"]);
  assert.deepEqual(failed.map((entry) => [entry.row.id, entry.result.status, entry.retry?.observed_hash]), [["b", 409, "h2"], ["c", 409, undefined], ["d", 0, undefined]]);
});

test("the results are found in the error when every item was refused", () => {
  const results = [{ id: "a", status: 409, error: "changed" }];
  assert.deepEqual(resultsInError({ status: 409, body: { results, error: { code: "changed" } } }), results);
  for (const error of [new Error("offline"), { body: undefined }, { body: { results: [] } }, undefined]) assert.equal(resultsInError(error), undefined);
});

test("the new values of a 409 are judged as a freshly opened row is", () => {
  const snapshot: ServiceSnapshot = { supervisor: "systemd", listen: ["tcp/0.0.0.0:80"] };
  const row = svc({ balance: "drifted", declaration: { ...declared, snapshot }, proposed: { ...snapshot, listen: ["tcp/0.0.0.0:81"], replaces } });
  const judged = (over: Partial<ServiceProposal>, from: FleetService = row) => signBlock(withProposal(from, { ...snapshot, replaces, ...over }, "h2"));
  assert.equal(judged({ seen_once: ["tcp/0.0.0.0:4000"] }), "starting", "only a port in one report is left");
  assert.equal(judged({}), "signed", "it runs as signed again");
  assert.equal(judged({ exe: "web", seen_once: ["tcp/0.0.0.0:4000"] }), undefined, "the rest can be accepted");
  // Nothing was signed, or it was retired: a signature stores something in any case.
  assert.equal(judged({ replaces: undefined, seen_once: ["tcp/0.0.0.0:4000"] }, svc()), undefined);
  assert.equal(judged({ replaces: { ...replaces, state: "retired" } }, svc({ balance: "returned", declaration: { ...retired, snapshot }, proposed: { ...snapshot, replaces: { ...replaces, state: "retired" } } })), undefined);
  const { failed } = sortResults([row], [{ id: row.id, status: 409, error: "changed", observed_hash: "h2", proposed: { ...snapshot, replaces, seen_once: ["tcp/0.0.0.0:4000"] } }]);
  assert.deepEqual([failed[0]!.retry, failed[0]!.block], [undefined, "starting"]);
  const other = sortResults([row], [{ id: row.id, status: 409, error: "changed", observed_hash: "h2", proposed: { ...snapshot, exe: "web", replaces: { ...replaces, revision: 9 } } }]).failed[0]!;
  assert.deepEqual([other.moved, other.retry, other.block], [true, undefined, undefined], "a signature somebody changed is decided on again, never signed from here");
});

/* -------------------------- several in a table ----------------------- */

/** 1,200 services on 40 machines; every tenth cannot be signed. */
const many = Array.from({ length: 1200 }, (_, i) => svc({ id: `s${i}`, node_name: `edge-${i % 40}`, title: `svc ${(i * 7919) % 1200}`, ports: ["tcp/0.0.0.0:80"], ...(i % 10 ? {} : { signable_reason: "node_silent" }) }));
const ids = (rows: readonly FleetService[]) => rows.map((row) => row.id);
const signable = (rows: readonly FleetService[]) => rows.filter((row) => !signBlock(row));

test("select all takes what can be signed, and the first 500 follow the sort on screen", () => {
  const sorted = orderRows(many, (row) => row.title, "desc");
  const selected = selectAll(ids(signable(sorted)), new Set(), true);
  assert.equal(selected.size, 1080);
  assert.equal(selectionState(ids(signable(sorted)), selected), true);
  const first = selectedInOrder(selected, ids(sorted), ids(many)).slice(0, MAX_SIGNED);
  assert.deepEqual(first, ids(signable(sorted)).slice(0, MAX_SIGNED));
  assert.equal(many.find((row) => row.id === first[0])!.title, "svc 1199");
  assert.notDeepEqual(first, ids(signable(many)).slice(0, MAX_SIGNED), "not the order the page read them in");
  const rows = new Map(many.map((row) => [row.id, row]));
  assert.equal(signItems(first.map((id) => rows.get(id)!)).length, MAX_SIGNED, "one request takes them all");
});

test("a filter hides selected rows and does not drop them; the count says which are which", () => {
  const all = selectAll(ids(signable(many)), new Set(), true);
  const shown = many.filter((row) => row.node_name === "edge-1");
  assert.deepEqual(selectionCounts(ids(shown), all), { shown: 30, hidden: 1050 });
  // The header checkbox speaks for the rows on screen alone.
  const less = selectAll(ids(signable(shown)), all, false);
  assert.equal(less.size, 1050);
  assert.equal(selectionState(ids(signable(shown)), less), false);
  const one = selectAll([shown[0]!.id], less, true);
  assert.equal(selectionState(ids(signable(shown)), one), "indeterminate");
  assert.deepEqual(selectedInOrder(one, ids(shown), ids(many)).slice(0, 2), [shown[0]!.id, "s2"], "what is on screen comes first");
});

test("empty cells stay last in both directions", () => {
  const rows = [{ v: 2 }, { v: undefined }, { v: 10 }, { v: "" }];
  assert.deepEqual(orderRows(rows, (row) => row.v, "asc").map((row) => row.v), [2, 10, undefined, ""]);
  assert.deepEqual(orderRows(rows, (row) => row.v, "desc").map((row) => row.v), [10, 2, undefined, ""]);
});

/* ----------------------------- old records --------------------------- */

test("old records open the signing of exactly the services that can be signed, and name the others with the reason", () => {
  const rows = [svc({ id: "web" }), svc({ id: "new", signable_reason: "starting" }), svc({ id: "wide", signable_reason: "listen_cut" }), svc({ id: "done", balance: "ok", declaration: declared })];
  const record = (record_id: string, reason: string, service_id?: string) => ({ record_id, name: record_id, node_id: "n1", service_id, reason });
  const pending = [record("a", "needs_signature", "web"), record("b", "needs_signature", "web"), record("c", "needs_signature", "new"), record("d", "needs_signature", "journal"), record("e", "not_running", "rest"), record("f", "no_match"), record("g", "needs_signature", "done"), record("h", "needs_signature", "wide")];
  const { ready, waiting } = oldRecords({ services: rows, pending });
  assert.deepEqual(ids(ready), ["web"], "once, although two records name it");
  assert.deepEqual(waiting.map((entry) => [entry.record.record_id, entry.reason, entry.removable]), [["c", "starting", false], ["d", "system_part", false], ["e", "not_running", true], ["f", "no_match", true], ["h", "listen_cut", true]]);
  assert.deepEqual(oldRecords({ services: rows }), { ready: [], waiting: [] }, "a server that sends none");
});

/* ------------------------------ baseline ----------------------------- */

const base: ServiceBaseline = { node_id: "n1", node_name: "edge-1", hash: "hash-1", services: 3 };
const web = svc({ id: "web", title: "web", ports: ["tcp/0.0.0.0:443", "tcp/127.0.0.1:9000"], observed_hash: "w1" });
const db = svc({ id: "db", title: "db", ports: ["tcp/10.0.0.4:5432"], balance: "drifted", declaration: { ...declared, snapshot: { supervisor: "systemd", listen: [] } }, observed_hash: "d1" });
const quiet = svc({ id: "quiet", title: "quiet", ports: ["tcp/127.0.0.1:1"], supervisor: "compose", observed_hash: "q1" });
const stopped = svc({ id: "stopped", health: "stopped", observed_hash: "s1" });
const resolver = svc({ id: "resolver", title: "resolver", system: true, ports: ["udp/0.0.0.0:5353"], observed_hash: "r1" });
const other = svc({ id: "other", node_id: "n2", observed_hash: "o1" });

test("a baseline says how many it signs, what it accepts, and names what is open to other machines", () => {
  const plan = baselinePlan({ services: [resolver, web, db, quiet, stopped, other], baselines: [base] }, "n1")!;
  assert.deepEqual(plan.byRuns, [{ supervisor: "systemd", count: 2 }, { supervisor: "compose", count: 1 }]);
  assert.deepEqual(plan.accepts, [db]);
  assert.deepEqual(plan.open.map((entry) => [entry.row.id, entry.listen.map((line) => `${line.address}:${line.ports.join()}`).join()]), [["web", "tcp/0.0.0.0:443"], ["db", "tcp/10.0.0.4:5432"], ["resolver", "udp/0.0.0.0:5353"]]);
  assert.deepEqual(ids(plan.covered), ["web", "db", "quiet"]);
  assert.equal(plan.resting, 1);
  // A port that only the latest report has gets no signature, so the baseline does not list it as looked at.
  const once = { ...quiet, ports: ["tcp/0.0.0.0:90"], proposed: { supervisor: "compose", listen: [], seen_once: ["tcp/0.0.0.0:90"] } };
  const apart = baselinePlan({ services: [once], baselines: [base] }, "n1")!;
  assert.deepEqual([apart.open, apart.unconfirmed.map((entry) => [entry.row.id, entry.why, entry.listen[0]!.ports])], [[], [["quiet", "seenOnce", ["90"]]]]);
  assert.equal(baselinePlan({ services: [], baselines: [] }, "n1"), undefined);
});

test("what the baseline leaves out is not listed as looked at, and the ports of a job are not called covered", () => {
  const cut = { ...web, signable: false, signable_reason: "listen_cut", observed_hash: undefined, proposed: undefined };
  const job = svc({ id: "job", title: "job", health: "running", signable_reason: "packaged_job", ports: ["tcp/0.0.0.0:99"] });
  const plan = baselinePlan({ services: [cut, db, quiet, job], baselines: [{ ...base, services: 2, left_out: [{ id: "web", reason: "listen_cut" }] }] }, "n1")!;
  assert.deepEqual(ids(plan.covered), ["db", "quiet"]);
  assert.deepEqual(plan.open.map((entry) => entry.row.id), ["db"]);
  assert.deepEqual(plan.unconfirmed.map((entry) => [entry.row.id, entry.why]), [["job", "unknown"]]);
  assert.equal(plan.rows.get("web"), cut, "its name is found by the id the server lists");
  const signed = { ...stopped, id: "signed", declaration: declared };
  const rests = baselinePlan({ services: [stopped, signed], baselines: [{ ...base, left_out: [{ id: "stopped", reason: "not_running" }] }] }, "n1")!;
  assert.equal(rests.resting, 1, "one that is left out by name is not counted again");
});

test("after a refusal the names are those of what is new, different or gone", () => {
  const before = baselinePlan({ services: [web, db, quiet, stopped, resolver], baselines: [base] }, "n1")!;
  const added = svc({ id: "added", title: "added", observed_hash: "a1" });
  const after = baselinePlan({ services: [{ ...web, observed_hash: "w2" }, quiet, added, { ...stopped, observed_hash: "s2" }, { ...resolver, proposed: { supervisor: "systemd", listen: ["udp/0.0.0.0:53"] } }], baselines: [base] }, "n1")!;
  assert.deepEqual(ids(planChanges(before, after)).sort(), ["added", "db", "resolver", "web"], "a service at rest is in no baseline");
  assert.deepEqual(planChanges(before, before), []);
  const cut = baselinePlan({ services: [{ ...web, signable: false }, db, quiet, resolver], baselines: [{ ...base, left_out: [{ id: "web", reason: "listen_cut" }] }] }, "n1")!;
  assert.deepEqual(ids(planChanges(before, cut)), ["web"]);
});

/* ------------------------------- counts ------------------------------ */

const oldTotals: ServiceTotals = { services: 520, running: 510, failed: 0, flapping: 0, stopped: 10, unknown: 0, loose: 0, system: 900 };
const totals: ServiceTotals & SigningTotals = { ...oldTotals, declared: 38, declared_unknown: 3, drifted: 2, gone: 1, returned: 0, undeclared: 482 };

test("Home's counts lead to their rows, and a count that was not read is left out", () => {
  assert.deepEqual(homeCounts(totals, 1, "services"), [
    { key: "drifted", count: 2, query: { "services.balance": "drifted" } },
    { key: "gone", count: 1, query: { "services.balance": "gone" } },
    { key: "returned", count: 0, query: { "services.balance": "returned" } },
    { key: "unexpected", count: 1, query: { "services.q": "is:unexpected", "services.system": "1" } },
  ]);
  assert.equal(homeCounts(totals, undefined, "services").length, 3);
});

test("a report from before signing is told by its shape", () => {
  const old: ServiceReport = { services: [], coverage: [], totals: oldTotals };
  assert.equal(signingOf(old), undefined);
  assert.equal(signingOf(undefined), undefined);
  const report = { ...old, totals, baselines: [], pending: [] };
  assert.equal(signingOf(report), report);
  assert.equal(baselinePlan(old, "n1"), undefined);
});

/* -------------------------------- names ------------------------------ */

test("two services of one title or name on a machine are never called the same", () => {
  const compose = (project: string) => svc({ name: "web", title: "web", supervisor: "compose", compose_project: project, local_name: `${project}/web` });
  assert.deepEqual([compose("shop"), compose("admin")].map(serviceIdentity), [{ name: "shop/web", uid: undefined }, { name: "admin/web", uid: undefined }]);
  assert.equal(serviceIdentity(svc({ title: "nginx", unit: "nginx@a.service", local_name: "nginx@a.service" })).name, "nginx@a.service");
  assert.deepEqual(serviceIdentity(svc({ supervisor: "systemd-user", unit: "sync.service", local_name: "1000/sync.service" })), { name: "sync.service", uid: "1000" });
  assert.equal(serviceIdentity(svc({ name: "old", title: "old", unit: undefined, local_name: undefined })).name, "old");
});

test("the ports of an incident are read back from its result", () => {
  assert.deepEqual(unexpectedPorts("tcp/0.0.0.0:8080 and 3 more"), { ports: [{ reach: "any", port: "8080" }], more: 3 });
  assert.deepEqual(unexpectedPorts(""), { ports: [], more: 0 });
});

/* -------------------------------- words ------------------------------ */

test("every key built from a value has words in both languages, and the server's words stay off the screen", () => {
  type Tree = { [key: string]: Tree | string };
  for (const locale of [enFleet, zhFleet]) {
    const fleet = (locale as unknown as Tree).fleet as Tree;
    const signing = (fleet.services as Tree).signing as Tree;
    const at = (path: string) => path.split(".").reduce<Tree | string | undefined>((node, part) => (node as Tree | undefined)?.[part], signing);
    const keys = [
      ...["ok", "drifted", "gone", "returned", "undeclared", "unknown"].map((key) => `balance.${key}`),
      ...["listen", "image", "exe", "enabled", "origin", "supervisor"].map((key) => `field.${key}`),
      ...["portNew", "portClosed", "portAddress", "portMoved", "portAlso", "portLeft", "portsUnknown", "value"].map((key) => `change.${key}`),
      ...REASONS.map((key) => `reason.${key}`),
      "notKnown",
      "baseline.blocked",
      ...["sign", "accept", "signAgain", "retire", "view", "undeclare"].map((key) => `action.${key}`),
      ...["sign", "accept", "signAgain", "retire", "view"].map((key) => `dialog.${key}`),
      ...["sign", "accept", "signAgain", "retire"].flatMap((key) => [`dialog.confirm.${key}`, `done.${key}`]),
      ...["signed", "gone", "reason"].map((key) => `blocked.${key}`),
      ...["seenOnce", "unknown"].map((key) => `baseline.why.${key}`),
      ...["drifted", "gone", "returned", "unexpected"].map((key) => `home.${key}`),
      ...["needs_signature", "not_running", "no_match", "system_part"].map((key) => `records.pending.${key}`),
      ...REFUSALS.map((key) => `refused.${key}`),
    ];
    for (const key of keys) assert.equal(typeof at(key), "string", key);
    const text = JSON.stringify([signing, (fleet.keepalive as Tree).claim, (fleet.keepalive as Tree).advice]).replace(/"[a-zA-Z_]+":/g, "");
    assert.equal(/\b(drift|declar|ledger|undeclared|balance)/i.exec(text)?.[0], undefined);
  }
});
