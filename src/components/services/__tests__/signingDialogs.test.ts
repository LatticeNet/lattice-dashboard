import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { createPinia, setActivePinia, type Pinia } from "pinia";

import type { FleetService, PendingWorkload, ServiceBaseline, ServiceDeclaration, ServiceProposal, ServiceReport, ServiceSnapshot } from "@/lib/api/sovereignTypes";
import type { clearGetCache as ClearGetCache } from "@/lib/api/client";
import type { useAuthStore as UseAuth } from "@/stores/auth";
import { textOf, viewMounter, type Mounted, type TestNode } from "@/testing/mountView";

const view = await viewMounter();
const { useAuthStore } = await view.load<{ useAuthStore: typeof UseAuth }>("/src/stores/auth.ts");
const { clearGetCache } = await view.load<{ clearGetCache: typeof ClearGetCache }>("/src/lib/api/client.ts");

interface Sent {
  method: string;
  path: string;
  body?: Record<string, unknown>;
}
const realFetch = globalThis.fetch;
let pinia: Pinia;
let sent: Sent[] = [];
let page: Mounted | undefined;
let answer: (request: Sent) => [status: number, body: unknown];

beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  useAuthStore().principal = { actor_id: "me", scopes: ["*"], server_allowlist: [], csrf_token: "" };
  clearGetCache();
  sent = [];
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    const request = { method: init?.method ?? "GET", path: String(path), body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined };
    sent.push(request);
    const [status, body] = answer(request);
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  globalThis.fetch = realFetch;
});
after(() => view.close());

const D = "/src/components/services/";
const open = async (file: string, props: Record<string, unknown>, options: { locale?: "en" | "zh-CN"; url?: string } = {}) => (page = await view.mount(`${D}${file}`, { open: true, returnFocus: () => null, ...props }, { pinia, ...options }));
const isOff = (entry: TestNode | undefined) => entry?.props.disabled !== undefined && entry.props.disabled !== false;

const SIGNED: ServiceSnapshot = { supervisor: "systemd", exe: "web", listen: ["tcp/0.0.0.0:80"] };
const by = (revision: number, state: "declared" | "retired" = "declared") => ({ state, version: 1, revision });
const NOW: ServiceProposal = { ...SIGNED, exe: "web2", replaces: by(4) };
const declaration: ServiceDeclaration = { name: "web", state: "declared", version: 1, signed_by: "me", signed_at: "2026-12-23T08:00:00Z", note: "note A", snapshot: SIGNED };
const changed = (name: string, over: Partial<FleetService> = {}): FleetService => ({
  id: `service:n1/systemd/${name}`,
  node_id: "n1",
  node_name: "edge-1",
  name,
  title: name,
  local_name: name,
  kind: "",
  category: "other",
  system: false,
  supervisor: "systemd",
  health: "running",
  ports: ["tcp/0.0.0.0:80"],
  exposure: "public",
  ownership: "declared",
  links: [],
  balance: "drifted",
  drift: [{ field: "exe", declared: "web", observed: "web2" }],
  declaration,
  signable: true,
  proposed: NOW,
  observed_hash: `${name}-1`,
  ...over,
});
const refused = (id: string, proposed: ServiceProposal, observed_hash: string) => ({ id, status: 409, error: "changed", observed_hash, proposed });
const all409 = (...results: { error: string }[]): [number, unknown] => [409, { results, error: { code: results[0]!.error, message: "no service was declared" } }];
const REPORT: ServiceReport = {
  services: [],
  coverage: [{ node_id: "n1", node_name: "edge-1", source: "units", status: "fresh", services: 1 }],
  totals: { services: 0, running: 0, failed: 0, flapping: 0, stopped: 0, unknown: 0, loose: 0, system: 0, declared: 0, declared_unknown: 0, drifted: 0, gone: 0, returned: 0, undeclared: 0 },
  baselines: [],
  pending: [],
};
const ONCE = "tcp/0.0.0.0:4000";

/* --------------------------- one service --------------------------- */

test("after a 409 the second press sends the hash of the new values, not the first one again", async () => {
  const row = changed("web");
  answer = ({ body }) => {
    const [item] = body!.items as { observed_hash: string }[];
    return item!.observed_hash === "web-2" ? [200, { results: [{ id: row.id, status: 200 }] }] : all409(refused(row.id, { ...NOW, exe: "web3" }, "web-2"));
  };
  let done = 0;
  const dialog = await open("ServiceReviewDialog.vue", { row, action: "accept", onDone: () => (done += 1) });
  await dialog.press("service-review-confirm");
  assert.match(dialog.text(), /nothing was signed\. The values below are the new ones.*web3/);
  assert.equal(done, 0);
  await dialog.press("service-review-confirm");
  assert.deepEqual(sent.map((request) => (request.body!.items as { observed_hash: string }[]).map((item) => item.observed_hash)), [["web-1"], ["web-2"]]);
  assert.equal(done, 1);
});

test("a 409 that leaves only a port seen once turns the button off and says why", async () => {
  const row = changed("web");
  answer = () => all409(refused(row.id, { ...SIGNED, seen_once: [ONCE], replaces: by(4) }, "web-2"));
  const dialog = await open("ServiceReviewDialog.vue", { row, action: "accept" });
  assert.equal(isOff(dialog.all("service-review-confirm")[0]), false);
  await dialog.press("service-review-confirm");
  assert.equal(isOff(dialog.all("service-review-confirm")[0]), true);
  assert.match(textOf(dialog.all("service-review-not-yet")[0]!), /state is still settling/);
  assert.match(dialog.text(), /4000 \(all addresses\): seen once, not signed/);
  await dialog.press("service-review-confirm");
  assert.equal(sent.length, 1);
});

test("when somebody changed the signature, the decision is over and starts again from fresh data", async () => {
  const row = changed("web");
  const theirs = changed("web", { declaration: { ...declaration, version: 2, signed_by: "robin", note: "note B" }, proposed: { ...NOW, exe: "web3", replaces: by(9) }, observed_hash: "web-3" });
  answer = ({ method, body }) => {
    if (method === "GET") return [200, { ...REPORT, services: [theirs] }];
    return (body!.items as { observed_hash: string }[])[0]!.observed_hash === "web-3" ? [200, { results: [{ id: row.id, status: 200 }] }] : all409(refused(row.id, theirs.proposed!, "web-3"));
  };
  const dialog = await open("ServiceReviewDialog.vue", { row, action: "accept", onReopen: (next: FleetService) => void dialog.set({ row: next }) });
  await dialog.type("my own note");
  await dialog.press("service-review-confirm");
  assert.match(dialog.text(), /Somebody changed its signature while this was open, so nothing was signed\./);
  assert.equal(dialog.all("service-review-confirm").length, 0);
  assert.equal(dialog.all("service-values").length, 0);
  assert.doesNotMatch(dialog.text(), /note A|web3|values below/);

  await dialog.press("service-review-reopen");
  assert.match(dialog.text(), /Signed by robin.*Note: note B/);
  assert.equal(dialog.all("service-review-moved").length, 0);
  await dialog.press("service-review-confirm");
  const posts = sent.filter((request) => request.method === "POST").map((request) => request.body!);
  assert.deepEqual(posts.map((body) => [(body.items as { observed_hash: string }[])[0]!.observed_hash, body.note]), [["web-1", "my own note"], ["web-3", undefined]], "the typed note is not carried over");
});

/* ----------------------------- several ----------------------------- */

const names = (dialog: Mounted, testid: string) => dialog.all(testid).map((entry) => /[\w-]+/.exec(textOf(entry))![0]);

test("of several, each one that was not signed is named with its reason, and only what can be signed is sent again", async () => {
  const rows = ["ok", "newer", "gone", "settling"].map((name) => changed(name));
  let signed: string[] = [];
  answer = ({ body }) => {
    const items = body!.items as { id: string }[];
    if (items.length === 1) return [200, { results: [{ id: items[0]!.id, status: 200 }] }];
    return [207, { results: [{ id: rows[0]!.id, status: 200 }, refused(rows[1]!.id, { ...NOW, exe: "web3" }, "newer-2"), { id: rows[2]!.id, status: 404, error: "not_found" }, refused(rows[3]!.id, { ...SIGNED, seen_once: [ONCE], replaces: by(4) }, "settling-2")] }];
  };
  const dialog = await open("ServiceBulkSignDialog.vue", { rows, onSigned: (ids: string[]) => (signed = [...signed, ...ids]) });
  await dialog.press("service-bulk-confirm");
  assert.equal(textOf(dialog.all("service-bulk-result")[0]!), "1 signed, 3 not signed");
  const listed = dialog.all("service-sign-entry").map(textOf);
  assert.deepEqual(names(dialog, "service-sign-entry"), ["newer", "gone", "settling"]);
  assert.match(listed[0]!, /changed since it was shown.*web3/);
  assert.match(listed[1]!, /no report of it/);
  assert.match(listed[2]!, /changed since it was shown\. Cannot be signed: its state is still settling/);
  assert.equal(textOf(dialog.all("service-bulk-retry")[0]!), "Sign the 1 with new values");
  await dialog.press("service-bulk-retry");
  assert.deepEqual(sent[1]!.body!.items, [{ id: rows[1]!.id, observed_hash: "newer-2" }]);
  assert.deepEqual(names(dialog, "service-sign-entry"), ["gone", "settling"]);
  assert.equal(dialog.all("service-bulk-retry").length, 0);
  assert.deepEqual(signed, [rows[0]!.id, rows[1]!.id]);
});

test("of several, a signature that somebody changed opens all that changed again, and says how many are left out", async () => {
  const rows = ["newer", "moved", "taken"].map((name) => changed(name));
  const fresh = [changed("newer", { observed_hash: "newer-2" }), changed("moved", { proposed: { ...NOW, replaces: by(9) }, observed_hash: "moved-2" }), changed("taken", { balance: "ok", drift: undefined })];
  answer = ({ method }) => (method === "GET" ? [200, { ...REPORT, services: fresh }] : all409(refused(rows[0]!.id, { ...NOW, exe: "web3" }, "newer-2"), refused(rows[1]!.id, { ...NOW, replaces: by(9) }, "moved-2"), refused(rows[2]!.id, { ...NOW, replaces: by(10) }, "taken-2")));
  const dialog = await open("ServiceBulkSignDialog.vue", { rows, onReopen: (next: FleetService[]) => void dialog.set({ rows: next }) });
  await dialog.press("service-bulk-confirm");
  assert.match(dialog.text(), /Somebody changed its signature meanwhile/);
  assert.equal(dialog.all("service-bulk-retry").length, 0);
  await dialog.press("service-bulk-reopen");
  assert.deepEqual(names(dialog, "service-sign-entry"), ["newer", "moved"]);
  assert.match(textOf(dialog.all("service-bulk-dropped")[0]!), /^1 more cannot be signed now/);
  await dialog.press("service-bulk-confirm");
  assert.deepEqual((sent.at(-1)!.body!.items as { observed_hash: string }[]).map((item) => item.observed_hash), ["newer-2", "moved-2"]);
});

/* --------------------------- old records --------------------------- */

const record = (name: string, reason: string, service_id?: string): PendingWorkload => ({ record_id: `wl_${name}`, name, node_id: "n1", service_id, reason });
const unsigned = (name: string, over: Partial<FleetService> = {}) => changed(name, { balance: "undeclared", ownership: "observed", declaration: undefined, drift: undefined, proposed: { ...SIGNED }, ...over });

test("only a record whose service cannot be signed can be removed from the list", async () => {
  const services = [unsigned("ready"), unsigned("starting", { signable: false, signable_reason: "starting" }), unsigned("wide", { signable: false, signable_reason: "listen_cut" })];
  const pending = [...services.map((row) => record(row.name, "needs_signature", row.id)), record("part", "needs_signature", "service:n1/systemd/hidden"), record("rests", "not_running", "service:n1/systemd/rests"), record("nothing", "no_match")];
  const removable = () => page!.all("service-old-record-remove").map((button) => button.props["aria-label"]);
  await open("ServiceOldRecords.vue", { report: { ...REPORT, services, pending }, maySign: true, fleet: false });
  assert.deepEqual(removable(), ["wide", "rests", "nothing"].map((name) => `Remove ${name} from this list`));
  assert.match(page!.text(), /starting: its state is still settling/);
  await page!.set({ maySign: false });
  assert.deepEqual(removable(), []);
});

test("more old records than one request signs: the button says how many it takes", async () => {
  const services = Array.from({ length: 501 }, (_, i) => unsigned(`s${i}`));
  const pending = services.map((row) => record(row.name, "needs_signature", row.id));
  let taken = 0;
  await open("ServiceOldRecords.vue", { report: { ...REPORT, services, pending }, maySign: true, fleet: false, onSign: (rows: FleetService[]) => (taken = rows.length) });
  assert.match(page!.text(), /At most 500 are signed at once.*Look and sign the first 500/);
  await page!.press("service-old-records-sign");
  assert.equal(taken, 500);
  await page!.set({ report: { ...REPORT, services: services.slice(1), pending: pending.slice(1) } });
  assert.equal(page!.all("service-old-records-limit").length, 0);
});

test("a record that somebody else decided on: the list is read past the answer cache, and only for that refusal", async () => {
  let pending = [record("nothing", "no_match")];
  let code = "not_found";
  answer = ({ method, path }) => {
    if (method === "GET") return path.startsWith("/api/services") ? [200, { ...REPORT, pending }] : [200, { incidents: [], groups: [] }];
    return [404, { error: { code, message: "no" } }];
  };
  const reads = () => sent.filter((request) => request.method === "GET" && request.path.startsWith("/api/services")).length;
  await open("ServiceRoster.vue", { nodeId: "n1" });
  const before = reads();
  await page!.press("service-old-record-remove");
  code = "no_such_route";
  await page!.pressLabel("Remove from this list");
  assert.equal(reads(), before, "another 404 is a failure, and the question stays");
  assert.match(page!.text(), /this record does not come back/);
  code = "not_found";
  pending = [];
  await page!.pressLabel("Remove from this list");
  assert.equal(reads(), before + 1);
  assert.equal(page!.all("service-old-records").length, 0);
  assert.doesNotMatch(page!.text(), /this record does not come back/);
});

/* ----------------------------- baseline ---------------------------- */

const base: ServiceBaseline = { node_id: "n1", node_name: "edge-1", hash: "b1", services: 1 };
const showBaseline = async (services: FleetService[], over: Partial<ServiceBaseline> = {}, locale: "en" | "zh-CN" = "en") => {
  answer = () => [200, { ...REPORT, services, baselines: [{ ...base, ...over }] }];
  return open("ServiceBaselineDialog.vue", { nodeId: "n1", machines: [] }, { locale });
};

test("a baseline never says that nothing listens while something unconfirmed does", async () => {
  const local = { ...SIGNED, listen: ["tcp/127.0.0.1:80"] };
  const quiet = unsigned("quiet", { ports: local.listen, proposed: local });
  const once = unsigned("once", { ports: [...local.listen, ONCE], proposed: { ...local, seen_once: [ONCE] } });
  const job = unsigned("job", { ports: ["tcp/0.0.0.0:99"], signable: false, signable_reason: "packaged_job", proposed: undefined });
  const cases: [string, FleetService[], string | undefined, boolean][] = [
    ["nothing", [quiet], undefined, true],
    ["seen once", [once], "once tcp/0.0.0.0:4000 (all addresses) seen once, not part of the baseline", false],
    ["a job", [quiet, job], "job tcp/0.0.0.0:99 (all addresses) the server does not say whether this becomes part of the baseline", false],
  ];
  for (const [label, services, apart, none] of cases) {
    clearGetCache();
    const dialog = await showBaseline(services);
    assert.equal(dialog.all("service-baseline-open").length, 0, label);
    assert.equal(dialog.all("service-baseline-open-none").length > 0, none, label);
    const list = dialog.all("service-baseline-unconfirmed")[0];
    assert.equal(list && textOf(list).replace(/^Also open now \(\d\) /, ""), apart, label);
    dialog.unmount();
    page = undefined;
  }
});

test("a baseline that leaves something out does not say that it signs everything, for one and for two", async () => {
  const out = ["cut", "rests"].map((name) => ({ id: `service:n1/systemd/${name}`, reason: "listen_cut" }));
  const say = async (count: number, locale: "en" | "zh-CN") => {
    clearGetCache();
    const text = (await showBaseline([unsigned("web")], { left_out: out.slice(0, count) }, locale)).text();
    page!.unmount();
    page = undefined;
    return text;
  };
  assert.match(await say(0, "en"), /Everything on this machine is as it should be/);
  assert.match(await say(1, "en"), /Not every service on this machine can be included now.*1 service is not included\. What was signed about it before stays as it is\./);
  assert.match(await say(1, "zh-CN"), /不能全部纳入.*有 1 个服务不包括在内。以前登记过的内容保持不变。/);
  assert.match(await say(2, "en"), /2 services are not included\. What was signed about them before stays as it is\./);
  assert.match(await say(2, "zh-CN"), /有 2 个服务不包括在内。以前登记过的内容保持不变。/);
});

test("a system part that is left out and not listed now has no row: it is named by its id, with the reason in words", async () => {
  const left_out = [{ id: "service:n1/systemd/fwupd.service", reason: "not_listed_now" }];
  for (const [locale, said] of [["en", /^fwupd\.service: it is not listed right now/], ["zh-CN", /^fwupd\.service：现在的上报里没有它/]] as const) {
    clearGetCache();
    const dialog = await showBaseline([unsigned("web")], { signed_by: "me", signed_at: "2026-12-20T08:00:00Z", left_out }, locale);
    const [item] = dialog.all("service-baseline-left-out-item");
    assert.match(textOf(item!), said);
    dialog.unmount();
    page = undefined;
  }
});

/* ------------------------------ lists ------------------------------ */

test("every list that scrolls by itself can be reached with the keyboard and has a name", async () => {
  const wide = unsigned("wide", { proposed: { ...SIGNED, seen_once: [ONCE] }, ports: [...SIGNED.listen!, ONCE] });
  const check = (dialog: Mounted, least: number) => {
    const lists = dialog.scrollers();
    assert.ok(lists.length >= least, `${lists.length} lists`);
    for (const list of lists) assert.deepEqual([String(list.props.tabindex), !!list.props["aria-label"]], ["0", true], textOf(list));
    dialog.unmount();
    page = undefined;
  };
  check(await showBaseline([wide], { left_out: [{ id: "service:n1/systemd/cut", reason: "listen_cut" }] }), 3);
  check(await open("ServiceReviewDialog.vue", { row: wide, action: "sign" }), 2);
  check(await open("ServiceBulkSignDialog.vue", { rows: [wide] }), 1);
  check(await open("ServiceOldRecords.vue", { report: { ...REPORT, pending: [record("nothing", "no_match")] }, maySign: false, fleet: false }), 1);
});

test("an account confined to a machine that withholds its services reads one machine, not none", async () => {
  const coverage = { machines: 0, reporting: 0, silent: [], cut: [], withheld: [{ nodeId: "n1", nodeName: "edge-1", gaps: [{ kind: "withheld" }] }], complete: true };
  await open("ServiceCoverageLine.vue", { coverage, scope: "fleet", confined: true, now: 0 });
  assert.match(page!.text(), /Limited to the 1 machine this account can read/);
});
