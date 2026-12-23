import assert from "node:assert/strict";
import { test } from "node:test";

import enFleet from "../../../i18n/locales/en/fleet.ts";
import zhFleet from "../../../i18n/locales/zh-CN/fleet.ts";
import type { FleetService, ServiceBaseline, ServiceDeclaration, ServiceSnapshot, ServiceTotals } from "../../../lib/api/sovereignTypes.ts";
import {
  REFUSALS,
  baselinePlan,
  changesOf,
  differencesOf,
  homeCounts,
  keptSelection,
  mainAction,
  planChanges,
  portColumns,
  portsMinus,
  resultsInError,
  rowActions,
  signBlock,
  signItems,
  signedSnapshot,
  signedShare,
  snapshotOf,
  sortResults,
  unexpectedPorts,
  unknownReason,
} from "../serviceBalanceModel.ts";

const declared: ServiceDeclaration = { name: "web", state: "declared", version: 1, signed_by: "me", signed_at: "2026-12-23T08:00:00Z" };
const retired: ServiceDeclaration = { ...declared, state: "retired" };

let seq = 0;
function svc(over: Partial<FleetService> = {}): FleetService {
  seq += 1;
  const name = over.name ?? `svc-${seq}.service`;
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
    observed_hash: `h${seq}`,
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
  assert.deepEqual(columns, { from: { own: [{ reach: "any", ports: ["30001"] }], unread: [] }, to: { own: [{ reach: "any", ports: ["80"] }], unread: [] }, same: 999 });
  assert.deepEqual(changes, [{ kind: "portNew", port: "80" }, { kind: "portClosed", port: "30001" }]);
});

/* ------------------------------- values ------------------------------ */

test("the signed values are what runs with the difference put back", () => {
  const row = svc({
    image: "shop:1.5",
    ports: ["tcp/0.0.0.0:80", "tcp/0.0.0.0:8080"],
    balance: "drifted",
    declaration: declared,
    drift: [{ field: "listen", declared: ["tcp/0.0.0.0:80"], observed: ["tcp/0.0.0.0:80", "tcp/0.0.0.0:8080"] }, { field: "image", declared: "shop:1.4", observed: "shop:1.5" }],
  });
  const signed = signedSnapshot(row);
  assert.deepEqual([signed.image, signed.listen], ["shop:1.4", ["tcp/0.0.0.0:80"]]);
  assert.deepEqual(row.ports.length, 2, "the row itself is left alone");
  assert.deepEqual(differencesOf(signed, snapshotOf(row)).map((entry) => entry.field), ["listen", "image"]);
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
    ["not signed, no report", { observed_hash: undefined, health: "unknown" }, ["sign:unreported"], "view"],
    ["as signed", { balance: "ok", declaration: declared }, ["view", "retire", "undeclare"], "view"],
    ["changed", { balance: "drifted", declaration: declared }, ["accept", "retire", "undeclare"], "accept"],
    ["missing", { balance: "gone", declaration: declared, observed_hash: undefined }, ["retire", "undeclare"], "retire"],
    ["back again", { balance: "returned", declaration: retired }, ["signAgain", "undeclare"], "signAgain"],
    ["retired and at rest", { balance: "ok", health: "stopped", declaration: retired }, ["signAgain", "undeclare"], "signAgain"],
    ["silent", { balance: "unknown", declaration: declared, observed_hash: undefined, health: "unknown" }, ["view", "retire", "undeclare"], "view"],
    ["not comparable", { balance: "unknown", declaration: declared }, ["signAgain", "retire", "undeclare"], "signAgain"],
  ];
  for (const [label, over, actions, main] of cases) {
    assert.deepEqual(actionsOf(svc(over)), actions, label);
    assert.equal(mainAction(svc(over), true), main, label);
    assert.equal(mainAction(svc(over), false), "view", `${label}: a session that may not sign only looks`);
  }
});

test("why nobody knows whether it runs as signed", () => {
  const now = Date.parse("2026-12-23T09:00:00Z");
  const unknown = (over: Partial<FleetService>) => unknownReason(svc({ balance: "unknown", declaration: declared, observed_hash: undefined, ...over }), now);
  assert.equal(unknown({ expires_at: "2026-12-23T08:00:00Z" }), "unreported");
  assert.equal(unknown({ observed_at: undefined }), "unreported");
  assert.equal(unknown({ expires_at: "2026-12-23T10:00:00Z" }), "idle");
  assert.equal(unknown({ truncated: true, observed_hash: "h" }), "cut");
  assert.equal(unknown({ observed_hash: "h" }), "values");
  assert.equal(unknownReason(svc({ balance: "ok" }), now), undefined);
});

/* ------------------------------- several ----------------------------- */

test("only what can be signed is sent, with the hash of what was shown", () => {
  const rows = [svc({ id: "a", observed_hash: "ha" }), svc({ id: "b", balance: "ok", declaration: declared }), svc({ id: "c", observed_hash: undefined }), svc({ id: "d", balance: "drifted", declaration: declared, observed_hash: "hd" })];
  assert.deepEqual(signItems(rows), [{ id: "a", observed_hash: "ha" }, { id: "d", observed_hash: "hd" }]);
  assert.deepEqual(rows.map(signBlock), [undefined, "signed", "unreported", undefined]);
});

test("a selection drops what left the list or was signed meanwhile, and stays the same set otherwise", () => {
  const rows = [svc({ id: "a" }), svc({ id: "b", balance: "ok", declaration: declared })];
  const same = new Set(["a"]);
  assert.equal(keptSelection(same, rows), same);
  assert.deepEqual([...keptSelection(new Set(["a", "b", "left"]), rows)], ["a"]);
});

test("every row that was not signed is named, also one the server did not answer for", () => {
  const rows = ["a", "b", "c", "d"].map((id) => svc({ id }));
  const now: ServiceSnapshot = { supervisor: "systemd", listen: [] };
  const { signed, failed } = sortResults(rows, [
    { id: "a", status: 200, declaration: declared },
    { id: "b", status: 409, error: "changed", observed_hash: "h2", observed: now },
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

test("selecting 1,200 rows and preparing the request takes no visible time", (t) => {
  const rows = Array.from({ length: 1200 }, (_, i) => svc({ id: `s${i}`, ports: ["tcp/0.0.0.0:80"] }));
  const start = performance.now();
  const selected = new Set(rows.filter((row) => !signBlock(row)).map((row) => row.id));
  keptSelection(selected, rows);
  signItems(rows);
  const took = performance.now() - start;
  t.diagnostic(`${took.toFixed(2)} ms`);
  assert.ok(took < 50, `${took.toFixed(1)} ms`);
});

/* ------------------------------ baseline ----------------------------- */

const base: ServiceBaseline = { node_id: "n1", node_name: "edge-1", hash: "hash-1", services: 3 };
const web = svc({ id: "web", title: "web", ports: ["tcp/0.0.0.0:443", "tcp/127.0.0.1:9000"], observed_hash: "w1" });
const db = svc({ id: "db", title: "db", ports: ["tcp/10.0.0.4:5432"], balance: "drifted", declaration: declared, observed_hash: "d1" });
const quiet = svc({ id: "quiet", title: "quiet", ports: ["tcp/127.0.0.1:1"], supervisor: "compose", observed_hash: "q1" });
const stopped = svc({ id: "stopped", health: "stopped", observed_hash: "s1" });
const resolver = svc({ id: "resolver", title: "resolver", system: true, ports: ["udp/0.0.0.0:5353"], observed_hash: "r1" });
const other = svc({ id: "other", node_id: "n2", observed_hash: "o1" });

test("a baseline says how many it signs, what it accepts, and names what is open to other machines", () => {
  const plan = baselinePlan({ services: [resolver, web, db, quiet, stopped, other], baselines: [base] }, "n1")!;
  assert.deepEqual(plan.byRuns, [{ supervisor: "systemd", count: 2 }, { supervisor: "compose", count: 1 }]);
  assert.deepEqual(plan.accepts, [db]);
  assert.deepEqual(plan.open.map((entry) => [entry.name, entry.system, entry.ports.map((group) => group.reach).join()]), [["web", false, "any"], ["db", false, "private"], ["resolver", true, "any"]]);
  assert.equal(plan.resting, 1);
  assert.equal(baselinePlan({ services: [], baselines: [] }, "n1"), undefined);
});

test("the split is left out when it does not add up to the server's count", () => {
  assert.deepEqual(baselinePlan({ services: [web, db, quiet], baselines: [{ ...base, services: 2 }] }, "n1")!.byRuns, []);
});

test("after a refusal the names are those of what is new, different or gone", () => {
  const before = baselinePlan({ services: [web, db, quiet], baselines: [base] }, "n1")!;
  const added = svc({ id: "added", title: "added", observed_hash: "a1" });
  const after = baselinePlan({ services: [{ ...web, observed_hash: "w2" }, quiet, added], baselines: [base] }, "n1")!;
  assert.deepEqual(planChanges(before, after).sort(), ["added", "db", "web"]);
  assert.deepEqual(planChanges(before, before), []);
});

/* ------------------------------- counts ------------------------------ */

const totals: ServiceTotals = { services: 520, running: 510, failed: 0, flapping: 0, stopped: 10, unknown: 0, loose: 0, system: 900, declared: 38, drifted: 2, gone: 1, returned: 0, undeclared: 482 };

test("the share is of what can be signed, and Home's counts lead to their rows", () => {
  assert.deepEqual(signedShare(totals), { signed: 38, of: 520 });
  const incidents = [{ kind: "exposure.unexpected", state: "open" }, { kind: "exposure.unexpected", state: "resolved" }, { kind: "ledger.drift", state: "open" }] as const;
  assert.deepEqual(homeCounts(totals, incidents, "services"), [
    { key: "drifted", count: 2, query: { "services.balance": "drifted" } },
    { key: "gone", count: 1, query: { "services.balance": "gone" } },
    { key: "returned", count: 0, query: { "services.balance": "returned" } },
    { key: "unexpected", count: 1, query: { "services.q": "is:unexpected", "services.system": "1" } },
  ]);
  assert.equal(homeCounts(totals, undefined, "services").length, 3, "a count that was not read is left out, not zero");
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
      ...["unreported", "cut", "idle", "values"].map((key) => `notKnown.${key}`),
      ...["sign", "accept", "signAgain", "retire", "view", "undeclare"].map((key) => `action.${key}`),
      ...["sign", "accept", "signAgain", "retire", "view"].map((key) => `dialog.${key}`),
      ...["sign", "accept", "signAgain", "retire"].flatMap((key) => [`dialog.confirm.${key}`, `done.${key}`]),
      ...["signed", "gone", "unreported"].map((key) => `blocked.${key}`),
      ...["drifted", "gone", "returned", "unexpected"].map((key) => `home.${key}`),
      ...["no_current_evidence", "list_cut", "other"].map((key) => `baseline.blocked.${key}`),
      ...["names_no_service", "node_missing", "no_current_evidence", "no_match", "several_match", "declared_by_another_record", "waits_for_second_report", "packaged_job"].map((key) => `records.pending.${key}`),
      ...REFUSALS.map((key) => `refused.${key}`),
    ];
    for (const key of keys) assert.equal(typeof at(key), "string", key);
    const text = JSON.stringify([signing, (fleet.keepalive as Tree).claim, (fleet.keepalive as Tree).advice]).replace(/"[a-zA-Z_]+":/g, "");
    assert.equal(/\b(drift|declar|ledger|undeclared|balance)/i.exec(text)?.[0], undefined);
  }
});
