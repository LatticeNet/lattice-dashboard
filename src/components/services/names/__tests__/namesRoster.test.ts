/**
 * The tab of names in the real services page, with its real buttons and the
 * real client: when it is there, what the import and each row say, and what is
 * asked of the server.
 */
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { createPinia, setActivePinia, type Pinia } from "pinia";

import type { NameRow, NamesImport, NamesReport, ServiceReport } from "@/lib/api";
import type { clearGetCache as ClearGetCache } from "@/lib/api/client";
import type { useAuthStore as UseAuth } from "@/stores/auth";
import { textOf, viewMounter, type Mounted, type TestNode } from "@/testing/mountView";

import type * as Model from "../namesModel";
import type * as Routes from "../namesRoutes";
import type * as Words from "../namesWords";

const view = await viewMounter();
const { useAuthStore } = await view.load<{ useAuthStore: typeof UseAuth }>("/src/stores/auth.ts");
const { clearGetCache } = await view.load<{ clearGetCache: typeof ClearGetCache }>("/src/lib/api/client.ts");
const { forgetNoNames } = await view.load<typeof Routes>("/src/components/services/names/namesRoutes.ts");

const AS_OF = "2026-12-24T09:30:00Z";
const AT = "2026-12-24T09:20:00Z";
const BARK = "service:node_a1/systemd/bark-server.service";
const whole: NamesImport = { status: "ok", running: false, read_at: AT, next_at: "2026-12-24T09:35:00Z", parts: [{ part: "zones", status: "ok", read_at: AT, count: 2 }] };
const push = (over: Partial<NameRow> = {}): NameRow => ({
  name: "push.example.org", type: "A", zone: "example.org", content: "203.0.113.10", proxied: true, end: "service", service_id: BARK, node_id: "node_a1", doubt: ["proxied"], access: { state: "none" },
  path: [{ kind: "name", label: "push.example.org", record: "A", proxied: true }, { kind: "machine", id: "node_a1", label: "edge-01", how: "cloudflare", at: AT }, { kind: "service", id: BARK, label: "Bark", port: 7001, how: "configured", at: AT }],
  ...over,
});
const old: NameRow = { name: "old.example.org", type: "A", zone: "example.org", content: "198.51.100.7", proxied: false, end: "nowhere", reason: "address_released", was: { node_id: "node_b7", label: "edge-07", until: "2026-11-30T04:10:00Z" }, access: { state: "no_effect" }, path: [{ kind: "name", label: "old.example.org", record: "A", proxied: false }] };
const report = (names: NameRow[] = [old, push()], state: NamesImport = whole): NamesReport => ({ as_of: AS_OF, import: state, names });
const services: ServiceReport = { services: [], coverage: [], totals: { services: 0, running: 0, failed: 0, flapping: 0, stopped: 0, unknown: 0, loose: 0, system: 0, declared: 0, declared_unknown: 0 } } as unknown as ServiceReport;

type Answer = [status: number, body: unknown, headers?: Record<string, string>];
const realFetch = globalThis.fetch;
const realSetInterval = globalThis.setInterval;
const clocks: ReturnType<typeof setInterval>[] = [];
let pinia: Pinia;
let page: Mounted | undefined;
let sent: string[] = [];
let names: Answer;
let readNow: Answer;

const signIn = (over: object = {}) => {
  useAuthStore().principal = { actor_id: "me", scopes: ["*"], server_allowlist: [], csrf_token: "", ...over };
};
beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  signIn();
  clearGetCache();
  forgetNoNames();
  sent = [];
  globalThis.setInterval = ((...given: Parameters<typeof realSetInterval>) => {
    const clock = realSetInterval(...given);
    clocks.push(clock);
    return clock;
  }) as typeof setInterval;
  names = [200, report()];
  readNow = [202, { import: { ...whole, next_at: undefined } }];
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    const line = `${init?.method ?? "GET"} ${path}`;
    sent.push(line);
    const [status, body, headers] = line === "GET /api/names" ? names : line === "POST /api/names/read" ? readNow : ([200, path.startsWith("/api/services") ? services : []] as Answer);
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });
  }) as typeof fetch;
});
afterEach(() => {
  try {
    close();
  } finally {
    globalThis.fetch = realFetch;
    // A view that failed while it was drawn cannot be unmounted, and its clock would keep this file from ending.
    for (const one of clocks.splice(0)) clearInterval(one);
    globalThis.setInterval = realSetInterval;
  }
});
after(() => view.close());

/** Lets go of the page first, so one that does not unmount fails its own case only. */
function close(): void {
  const before = page;
  page = undefined;
  before?.unmount();
}
const open = async (url = "/services?view=names", locale: "en" | "zh-CN" = "en") => {
  close();
  clearGetCache();
  return (page = await view.mount("/src/views/platform/CloudServicesView.vue", {}, { pinia, locale, url }));
};
const asked = () => sent.filter((line) => line === "GET /api/names").length;
const find = (root: TestNode, is: (node: TestNode) => boolean): TestNode[] => [...(is(root) ? [root] : []), ...root.children.flatMap((child) => find(child, is))];
/** The rows of the table; the cards of a phone are in the page as well. */
const rows = () => find(page!.root, (node) => node.tag === "tr" && !!node.props["data-row-key"]);
const tabs = () => textOf(page!.all("layer-tabs")[0]!);

test("a server without the route is asked once, and nothing of the names is there", async () => {
  names = [404, "404 page not found\n"];
  await open("/services");
  assert.doesNotMatch(tabs(), /Names/);
  await open("/services?view=names");
  assert.doesNotMatch(tabs(), /Names/);
  assert.equal(page!.all("names-roster").length, 0);
  assert.equal(page!.all("service-roster").length, 1, "the services take its place");
  assert.equal(asked(), 1);
});

test("an account that may not read names has no tab, whether the console knows it or the server says it", async () => {
  signIn({ scopes: ["node:read", "workload:read"] });
  await open();
  assert.doesNotMatch(tabs(), /Names/);
  signIn({ server_allowlist: ["node_a1"] });
  await open();
  assert.doesNotMatch(tabs(), /Names/);
  assert.equal(asked(), 0, "nothing is asked for to be refused");
  signIn();
  names = [403, { error: { code: "capability_denied", message: "forbidden" } }];
  await open();
  assert.doesNotMatch(tabs(), /Names/);
  await open();
  assert.equal(asked(), 1);
});

test("the tab counts names and not rows, and what leads nowhere comes first with its reason", async () => {
  names = [200, report([old, push(), push({ type: "AAAA", content: "2001:db8::10" })])];
  await open();
  assert.match(tabs(), /Names 2/);
  assert.deepEqual(rows().map((row) => row.props["data-row-key"]), ["old.example.org", "push.example.org"]);
  const [first, second] = rows().map(textOf);
  assert.match(first!, /Leads nowhere The address belonged to a machine of yours earlier|Leads nowhere the address belonged to a machine of yours earlier/);
  assert.match(first!, /It belonged to edge-07, last seen there on /);
  assert.match(second!, /A, AAAA record, proxied Bark on edge-01 No Access application covers it/);
  assert.match(textOf(page!.all("names-proxied")[0]!), /Cloudflare answers for the name/);
});

test("a row opens its path in place, and stays open while the list is read again", async () => {
  await open();
  const toggles = () => rows().map((row) => find(row, (node) => node.props["data-testid"] === "name-toggle")[0]!);
  assert.deepEqual(toggles().map((button) => button.props["aria-expanded"]), [false, false]);
  await page!.press("name-toggle", 1);
  assert.deepEqual(toggles().map((button) => button.props["aria-expanded"]), [false, true]);
  assert.match(textOf(page!.all("name-ways")[0]!), /A record 203\.0\.113\.10 .*push\.example\.org.*edge-01.*Bark ?:7001.*Proxied: Cloudflare answers/);
  names = [200, report([push(), old, { ...old, name: "aaa.example.org" }])];
  clearGetCache();
  await page!.pressLabel("Read now");
  await new Promise((resolve) => setTimeout(resolve, 4500));
  assert.equal(rows().length, 3, "read again while Cloudflare is read");
  assert.deepEqual(toggles().map((button) => button.props["aria-expanded"]), [false, false, true]);
});

test("the button of an open row names the region it opens, and no id is there twice", async () => {
  await open();
  const toggles = () => page!.all("name-toggle");
  assert.ok(toggles().every((button) => !button.props["aria-controls"]), "what is not there is not named");
  await page!.press("name-toggle", 1);
  const ids = page!.all("name-ways").map((region) => region.props.id);
  assert.ok(ids.length > 0 && ids.every(Boolean));
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(toggles().map((button) => button.props["aria-controls"]).filter(Boolean), ids);
});

test("a chip keeps the names that end there, and a link to a hidden name clears what hides it and opens it", async () => {
  await open();
  const chip = (name: string) => find(page!.root, (node) => node.props["data-class"] === name)[0]!;
  await (chip("nowhere").props.onClick as () => void)();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(rows().map((row) => row.props["data-row-key"]), ["old.example.org"]);
  assert.match(page!.address(), /names\.end=nowhere/);
  await open("/services?view=names&names.end=nowhere&names.row=push.example.org");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(rows().length, 2);
  assert.ok(page!.all("name-ways").length > 0);
  await open("/services?view=names&names.row=gone.example.org");
  assert.match(textOf(page!.all("names-missing")[0]!), /gone\.example\.org is not in this list\.$/);
});

const lineOf = async (state: Partial<NamesImport>, rowsHeld: NameRow[] = [old, push()], locale: "en" | "zh-CN" = "en") => {
  names = [200, report(rowsHeld, { ...whole, ...state })];
  await open(undefined, locale);
  return textOf(page!.all("names-import")[0]!);
};

test("all well, the import is one quiet line", async () => {
  const text = await lineOf({});
  assert.match(text, /Read from Cloudflare 10m ago\. This token can read 2 zones\. Read now$/);
  assert.doesNotMatch(text, /proves nothing/);
});

test("off, refused and the time before the first read say what to do, and show no empty table", async () => {
  for (const [code, words] of [["not_configured", /LATTICE_CLOUDFLARE_TOKEN_FILE/], ["token_file_missing", /Put it back/], ["token_file_empty", /Write the token into it/]] as const) {
    assert.match(await lineOf({ status: "off", code, read_at: undefined, next_at: undefined, parts: undefined }, []), words);
    assert.equal(rows().length, 0);
    assert.doesNotMatch(page!.text(), /No names/);
    assert.equal(page!.all("names-read-now").length, 0, "it would be refused");
    assert.doesNotMatch(tabs(), /Names 0/);
  }
  assert.match(await lineOf({ status: "refused", code: "token_file_mode", next_at: undefined }), /Set its mode to 0400\. What is listed was read 10m ago.*A name that is missing here proves nothing/);
  assert.equal(rows().length, 2, "what was read before stays");
  assert.match(await lineOf({ status: "refused", code: "a_later_code", next_at: undefined }), /The token file is not used\. Reason given by the server: a_later_code/);
  assert.match(await lineOf({ status: "never", read_at: undefined, next_at: undefined, parts: undefined }, []), /The first read from Cloudflare has not ended/);
});

test("each part that is not whole is one sentence, with Cloudflare's own text as text", async () => {
  const text = await lineOf({
    status: "partial",
    parts: [
      whole.parts![0]!,
      { part: "records", zones: ["example.net"], status: "failed", read_at: "2026-12-24T08:20:00Z", tried_at: AT, old: true, count: 12, code: 502, message: "<b>status 502</b>" },
      { part: "records", zones: ["example.org"], status: "cut", read_at: AT, count: 5000 },
      { part: "tunnels", zones: ["example.org"], status: "ok", read_at: "2026-12-24T08:20:00Z", old: true, count: 1 },
      { part: "access", zones: ["example.org"], status: "denied", tried_at: AT, code: 10000, message: "Authentication error", count: 0 },
      { part: "a_later_part", status: "a_later_status" },
    ],
  });
  assert.match(text, /Records of example\.net: the last read failed, and what is shown is from 1h ago\. Error: 502 <b>status 502<\/b>/);
  assert.match(text, /Records of example\.org: the list is not whole, so what is missing from it can still exist\./);
  assert.match(text, /Tunnels of example\.org: last read 1h ago, which is too old to prove that something is missing\./);
  assert.match(text, /Access applications of example\.org: Cloudflare refused this to the token, so nothing is known\. It takes the permission Access: Apps and Policies Read\. Error: 10000 Authentication error/);
  assert.match(text, /A part of the import: not whole\. Kind given by the server: a_later_part State given by the server: a_later_status/);
  assert.match(text, /A name that is missing here proves nothing\.$/);
  assert.match(await lineOf({ status: "failed", parts: [{ part: "zones", status: "denied", tried_at: AT, code: 9109, message: "Invalid access token", count: 0 }] }), /Nothing here is newer than 10m\..*The list of zones: Cloudflare refused this/);
});

const reading: NamesImport = { ...whole, next_at: undefined };
const live = () => page!.all("names-import-live")[0]!;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Holds each GET of the names until it is let go, and answers with what the names were when it was sent. */
const holdNames = () => {
  const held: { signal?: AbortSignal | null; letGo: () => void }[] = [];
  const answerNow = globalThis.fetch;
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    const answer = await answerNow(path, init);
    if (path === "/api/names") await new Promise<void>((letGo) => held.push({ signal: init?.signal, letGo }));
    return answer;
  }) as typeof fetch;
  return held;
};
/** Moves the clock on; the timers run as before. */
const later = async (ms: number, during: () => Promise<void>) => {
  const realNow = Date.now;
  Date.now = () => realNow() + ms;
  try {
    await during();
  } finally {
    Date.now = realNow;
  }
};

test("while Cloudflare is read, the next look waits for the one that is out", async () => {
  names = [200, report([push()], reading)];
  await open();
  clearGetCache();
  names = [200, report()];
  const held = holdNames();
  await later(10_000, () => pause(1300));
  assert.equal(held.length, 1);
  await later(30_000, () => pause(1300));
  assert.equal(held.length, 1, "no second one beside it");
  assert.equal(held[0]!.signal?.aborted, false);
  held[0]!.letGo();
  await pause(20);
  assert.equal(rows().length, 2, "the slow answer is taken");
});

test("a look from before Read now does not hide that Cloudflare is read", async () => {
  await open();
  clearGetCache();
  const held = holdNames();
  await later(70_000, () => pause(1300));
  assert.equal(held.length, 1, "the look of the minute is out, and knows of no read");
  names = [200, report(undefined, reading)];
  await page!.press("names-read-now");
  assert.deepEqual(sent.slice(-2), ["POST /api/names/read", "GET /api/names"], "asked again after the answer");
  for (const one of held) one.letGo();
  await pause(20);
  assert.equal(textOf(live()), "Cloudflare is being read.");
});

test("the status stays in the page, and the end of a read is said once", async () => {
  await open();
  const region = live();
  assert.equal(textOf(region), "", "nothing to say, and the region is there");
  clearGetCache();
  names = [200, report(undefined, reading)];
  await page!.press("names-read-now");
  assert.equal(textOf(region), "Cloudflare is being read.");
  clearGetCache();
  names = [200, report()];
  const said: string[] = [];
  await later(10_000, () => pause(1300));
  said.push(textOf(region));
  clearGetCache();
  await later(90_000, () => pause(1300));
  said.push(textOf(region));
  assert.deepEqual(said, ["The reading of Cloudflare has ended.", "The reading of Cloudflare has ended."], "the next look changes no text");
  assert.equal(live(), region, "the same node all along");
  await open();
  assert.equal(textOf(live()), "", "an end that nobody saw is not said");
});

test("what became of Read now is said as far as it is known", async () => {
  const cases: [Answer, en: string, zh: string][] = [
    [[429, { error: { code: "rate_limited", message: "later" } }], "Not yet. Cloudflare was not asked now.", "还不行，这次没有向 Cloudflare 请求。"],
    [[403, { error: { code: "capability_denied", message: "forbidden" } }], "Cloudflare was not asked now: forbidden", "这次没有向 Cloudflare 请求：forbidden"],
    [[500, { error: { code: "internal", message: "no luck" } }], "It is not known whether the reading began: no luck", "不知道读取是否已经开始：no luck"],
    [[202, {}], "It is not known whether the reading began.", "不知道读取是否已经开始。"],
  ];
  for (const [answer, en, zh] of cases) {
    for (const [locale, words] of [["en", en], ["zh-CN", zh]] as const) {
      readNow = answer;
      await open(undefined, locale);
      await page!.press("names-read-now");
      assert.equal(textOf(live()), words);
      assert.equal(rows().length, 2);
    }
  }
  await open();
  const answerNow = globalThis.fetch;
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    if (init?.method === "POST") throw new TypeError("Failed to fetch");
    return answerNow(path, init);
  }) as typeof fetch;
  await page!.press("names-read-now");
  assert.equal(textOf(live()), "It is not known whether the reading began: Cannot reach the control plane. Check your connection.");
});

test("Read now asks once, and says why when the server does not take it", async () => {
  await open();
  clearGetCache();
  names = [200, report(undefined, reading)];
  await page!.press("names-read-now");
  assert.match(textOf(page!.all("names-import-live")[0]!), /Cloudflare is being read/);
  assert.equal(page!.all("names-read-now")[0]!.props["aria-disabled"], true);
  await page!.press("names-read-now");
  assert.equal(sent.filter((line) => line.startsWith("POST")).length, 1);
  names = [200, report()];
  readNow = [429, { error: { code: "rate_limited", message: "later" } }, { "Retry-After": "41" }];
  await open();
  await page!.press("names-read-now");
  assert.equal(textOf(page!.all("names-import-live")[0]!), "Not yet. Cloudflare can be read again in 41 seconds.");
  assert.equal(page!.all("names-read-now")[0]!.props["aria-disabled"], true);
  readNow = [409, { error: { code: "conflict", message: "names are not read from Cloudflare now" } }];
  await open();
  await page!.press("names-read-now");
  assert.equal(textOf(page!.all("names-import-live")[0]!), "Nothing was read: there is no token that can be used.");
  signIn({ scopes: ["inventory:read", "node:read"] });
  await open();
  assert.equal(page!.all("names-read-now").length, 0);
  assert.equal(rows().length, 2);
});

test("a state that is not whole is told, also without a part or a word for it", async () => {
  for (const status of ["partial", "a_later_state"]) assert.match(await lineOf({ status }), /A name that is missing here proves nothing/, status);
  assert.doesNotMatch(await lineOf({ status: "off", code: "not_configured", read_at: undefined, next_at: undefined, parts: undefined }, []), /proves nothing/, "there is no list");
});

test("of a list of zones that is cut the number is only the least", async () => {
  const cut = { status: "partial", parts: [{ ...whole.parts![0]!, status: "cut", count: 50 }] };
  assert.match(await lineOf(cut), /This token can read at least 50 zones\./);
  assert.match(await lineOf(cut, undefined, "zh-CN"), /此令牌至少能读取 50 个区域。/);
});

test("while Cloudflare asked to wait, the button is off and says until when", async () => {
  const text = await lineOf({ wait_until: "2026-12-24T09:34:00Z" });
  assert.match(text, /Cloudflare asked to wait\. The next read is not before \d\d:\d\d/);
  assert.equal(page!.all("names-read-now")[0]!.props["aria-disabled"], true);
});

test("an address of a removed machine is not told as free, in the closed row and in the open one", async () => {
  const vps: NameRow = { ...old, name: "vps.example.org", end: "outside", reason: "address_unknown", path: [old.path[0]!, { kind: "outside", label: "198.51.100.7", how: "cloudflare", at: AT }] };
  names = [200, report([vps])];
  await open();
  await page!.press("name-toggle");
  for (const testid of ["name-was", "service-was"]) assert.match(textOf(page!.all(testid)[0]!), /^It belonged to edge-07, last seen there on .*\. That machine was removed from Lattice and may still run and answer\.$/, testid);
  assert.doesNotMatch(textOf(rows()[0]!), /nowhere|remove the record|delete/i);
  names = [200, report([old])];
  await open();
  assert.doesNotMatch(page!.text(), /removed from Lattice/);
});

test("the reasons of the review have sentences, and are not known", async () => {
  const reasons = { rule_by_wildcard: /another rule may name it exactly; Lattice sees only the first name/, front_not_listening: /does not listen for this kind of address/, rule_unnamed: /one by a regular expression or without a name can take the request/, too_many_ways: /too many records/ };
  names = [200, report(Object.keys(reasons).map((reason) => ({ ...old, was: undefined, name: `${reason}.example.org`, end: "not_known", reason })))];
  await open();
  for (const row of rows()) {
    const text = textOf(row);
    assert.match(text, /Not known/);
    assert.match(text, reasons[String(row.props["data-row-key"]).split(".")[0] as keyof typeof reasons]);
    assert.doesNotMatch(text, /given by the server/);
  }
});

const stuck = (over: Partial<NameRow> = {}): NameRow => push({ end: "nowhere", reason: "nobody_listens", service_id: undefined, path: push().path.slice(0, 2), ...over });
const tunnelled = { type: "CNAME", content: "t1.cfargotunnel.com" };
/** Names that work for a part of their requests, and what the first line says of the other part. */
const MIXED: Record<string, [ways: NameRow[], en: string, zh: string]> = {
  "a rule by path leads nowhere": [[push(tunnelled), stuck({ ...tunnelled, url_path: "^/api" })], "Requests to ^/api lead nowhere", "匹配 ^/api 的请求没有去处"],
  "one of two rules by path does, and the other may take some of its requests": [[push({ ...tunnelled, url_path: "/api/public" }), stuck({ ...tunnelled, url_path: "/api" }), push(tunnelled)], "Some requests lead nowhere", "部分请求没有去处"],
  "one of two rules by path is not known": [[push({ ...tunnelled, url_path: "/api/public" }), stuck({ ...tunnelled, url_path: "/api", end: "not_known", reason: "port_shared" }), push(tunnelled)], "Where some requests lead is not known", "部分请求去向未知"],
  "a rule by path and the rest do, and another path does not": [[push({ ...tunnelled, url_path: "/api/public" }), stuck({ ...tunnelled, url_path: "/api" }), stuck(tunnelled)], "Some requests lead nowhere", "部分请求没有去处"],
  "two rules by path do": [[push(tunnelled), stuck({ ...tunnelled, url_path: "^/a" }), stuck({ ...tunnelled, url_path: "^/b" })], "Requests to ^/a, ^/b lead nowhere", "匹配 ^/a、^/b 的请求没有去处"],
  "everything but a path does": [[push({ ...tunnelled, url_path: "^/api" }), stuck(tunnelled)], "All requests except those to ^/api lead nowhere", "除匹配 ^/api 的以外，所有请求都没有去处"],
  "a rule by path is not known": [[push(tunnelled), stuck({ ...tunnelled, url_path: "^/api", end: "not_known", reason: "port_shared" })], "Where requests to ^/api lead is not known", "匹配 ^/api 的请求去向未知"],
  "the AAAA record does": [[push(), stuck({ type: "AAAA", content: "2001:db8::10" })], "Its AAAA record leads nowhere", "它的 AAAA 记录没有去处"],
  "the AAAA record is not known": [[push(), stuck({ type: "AAAA", content: "2001:db8::10", end: "not_known", reason: "front_not_listening" })], "Where its AAAA record leads is not known", "它的 AAAA 记录去向未知"],
  "one of two A records does": [[push(), stuck({ content: "198.51.100.7" })], "Its record A 198.51.100.7 leads nowhere", "它的记录 A 198.51.100.7 没有去处"],
  "one target of a front is not known": [[push(), stuck({ end: "not_known", reason: "port_shared" })], "Where some requests lead is not known", "部分请求去向未知"],
  "one target of a front leads nowhere": [[push(), stuck()], "Some requests lead nowhere", "部分请求没有去处"],
};

test("a name that also works never says bare that it leads nowhere or is not known", async () => {
  const { i18n } = await view.load<{ i18n: { global: { t: Parameters<typeof Words.endText>[0]; locale: { value: string } } } }>("/src/i18n/index.ts");
  const { endText } = await view.load<typeof Words>("/src/components/services/names/namesWords.ts");
  const { destinations } = await view.load<typeof Model>("/src/components/services/names/namesModel.ts");
  for (const [what, [ways, en, zh]] of Object.entries(MIXED)) {
    for (const [locale, sentence] of [["en", en], ["zh-CN", zh]] as const) {
      names = [200, report(ways)];
      await open(undefined, locale);
      assert.deepEqual(find(rows()[0]!, (node) => node.props["data-testid"] === "name-end").map(textOf), [sentence], `${what}: ${locale}`);
      assert.match(textOf(rows()[0]!), /Bark/, "and where the others go");
      // The palette says it with the same words.
      assert.equal(endText(i18n.global.t, destinations({ ways })[0]!), sentence);
      const chip = find(page!.root, (node) => node.props["data-class"] === ways.find((way) => way.end !== "service")!.end)[0]!;
      assert.match(textOf(chip), / 1$/, "the filter counts it");
    }
  }
});

test("a name with no other end says it bare, however many ways it has", async () => {
  names = [200, report([stuck({ ...tunnelled, url_path: "^/api" }), stuck({ ...tunnelled, reason: "tunnel_no_rule" })])];
  await open();
  assert.deepEqual(find(rows()[0]!, (node) => node.props["data-testid"] === "name-end").map(textOf), ["Leads nowhere"]);
});

test("the open row says above each path which requests it is for, spoken as well", async () => {
  const opened = async (ways: NameRow[]) => {
    names = [200, report(ways)];
    await open();
    await page!.press("name-toggle");
    const [first] = page!.all("name-ways");
    const inside = (testid: string) => find(first!, (node) => node.props["data-testid"] === testid);
    return { records: inside("name-record").map(textOf), labels: inside("service-path").map((node) => String(node.props["aria-label"])) };
  };
  const rest = await opened(MIXED["everything but a path does"]![0]);
  assert.match(rest.records[0]!, /Only requests whose path matches \^\/api$/);
  assert.match(rest.records[1]!, /All requests except those to \^\/api$/);
  const overlap = await opened(MIXED["one of two rules by path does, and the other may take some of its requests"]![0]);
  for (const [at, path] of [[0, "/api/public"], [1, "/api"]] as const) {
    assert.ok(overlap.records[at]!.endsWith(`Only requests whose path matches ${path} An earlier rule of the tunnel can take some of them.`), overlap.records[at]);
    assert.ok(overlap.labels[at]!.endsWith(`Only requests whose path matches ${path}; An earlier rule of the tunnel can take some of them.`), overlap.labels[at]);
  }
  assert.match(overlap.records[2]!, /All requests except those to \/api\/public, \/api$/);
  assert.equal(new Set(rest.labels).size, 2, rest.labels.join());
  assert.match(rest.labels[1]!, /^Path from push\.example\.org: CNAME record t1\.cfargotunnel\.com; All requests except those to \^\/api$/);
  const targets = await opened(MIXED["one target of a front is not known"]![0]);
  for (const record of targets.records) assert.match(record, /Only some of these requests go this way\.$/);
  const records = await opened(MIXED["the AAAA record does"]![0]);
  assert.match(records.labels[1]!, /: AAAA record 2001:db8::10$/);
  const alone = await opened([push()]);
  assert.deepEqual(alone.labels, ["Path from push.example.org"]);
});

test("the closed row says that some paths are apart from the application that covers the name", async () => {
  const access = (state: string, paths?: string[]) => ({ state, app: "Files", host: "push.example.org", ...(paths && { paths }) });
  const cell = async (state: string, paths?: string[], locale: "en" | "zh-CN" = "en") => {
    names = [200, report([push({ access: access(state, paths) })])];
    await open(undefined, locale);
    return textOf(rows()[0]!);
  };
  assert.match(await cell("app", ["push.example.org/health"]), /The Access application Files covers it Some paths have a rule of their own, or are public$/);
  assert.match(await cell("bypass", ["push.example.org/health"]), /Some paths have a rule of their own, or are public$/);
  assert.match(await cell("app", ["push.example.org/health"], "zh-CN"), /有些路径有单独的规则，或者是公开的$/);
  assert.doesNotMatch(await cell("app"), /Some paths/);
  assert.doesNotMatch(await cell("paths", ["push.example.org/health"]), /Some paths have/, "its own sentence says it");
});

test("an address that was not found is not said to be of no machine", async () => {
  const lost: NameRow = { ...old, was: undefined, end: "outside", reason: "address_unknown", doubt: ["address_withheld"], path: [old.path[0]!, { kind: "outside", label: "198.51.100.7", how: "cloudflare", at: AT }] };
  names = [200, report([lost])];
  await open();
  await page!.press("name-toggle");
  assert.match(textOf(rows()[0]!), /no machine that tells its addresses has it A machine of yours does not say which addresses it has, so the address may be its own\./);
  assert.match(textOf(page!.all("names-filter")[0]!), /Address not found 1/);
  assert.match(textOf(page!.all("name-ways")[0]!), /Leads to an address that was not found/);
  assert.doesNotMatch(page!.text(), /none of your machines|No machine has|outside your machines/);
  await open(undefined, "zh-CN");
  await page!.press("name-toggle");
  assert.match(page!.text(), /说明自己地址的机器中，没有一台有它/);
  assert.match(textOf(page!.all("names-filter")[0]!), /地址未找到 1/);
  assert.doesNotMatch(page!.text(), /都没有这个地址|机器之外/);
});

test("an address behind NAT is not said to be something that Lattice did not see", async () => {
  names = [200, report([{ ...old, was: undefined, end: "not_known", reason: "not_visible" }])];
  await open();
  await page!.press("name-toggle");
  for (const text of [textOf(rows()[0]!), textOf(page!.all("name-ways")[0]!)]) assert.match(text, /as behind NAT, so it may still have it/);
  assert.doesNotMatch(page!.text(), /Lattice saw nothing/);
  await open(undefined, "zh-CN");
  assert.match(textOf(rows()[0]!), /在 NAT 之后/);
});

test("an answer that is no list of names is a failure in words, and the page around it works", async () => {
  const good = report();
  const bodies: Record<string, unknown> = {
    "no field": {},
    "a page": "<!doctype html><title>Sign in</title>",
    "no names": { as_of: AS_OF, import: whole },
    "a row without access": { ...good, names: [{ ...old, access: undefined }] },
    "a row without a path": { ...good, names: [{ ...old, path: undefined }] },
    "parts that are no list": { ...good, import: { ...whole, parts: {} } },
  };
  for (const [what, body] of Object.entries(bodies)) {
    names = [200, body];
    await open("/services");
    assert.match(tabs(), /All services.*Names.*Workloads/, what);
    assert.equal(page!.all("service-roster").length, 1, what);
    await open();
    assert.match(textOf(page!.all("names-roster")[0]!), /The server answered, but not with a list of names\. Retry$/, what);
  }
  await open(undefined, "zh-CN");
  assert.match(textOf(page!.all("names-roster")[0]!), /服务器有应答，但内容不是域名列表。/);
});

test("a first read that fails leaves the tab, says so and can be tried again", async () => {
  for (const status of [401, 409, 429, 500]) {
    names = [status, { error: { code: "later", message: `no luck ${status}` } }];
    await open("/services");
    assert.match(tabs(), /Names Workloads/, `${status}: the tab, and no count`);
    await open();
    assert.match(textOf(page!.all("names-roster")[0]!), new RegExp(`no luck ${status} Retry$`));
  }
  const before = asked();
  names = [200, report()];
  await page!.pressLabel("Retry");
  assert.equal(asked(), before + 1);
  assert.equal(rows().length, 2);
  assert.match(tabs(), /Names 2/);
});

test("two reasons why a name is not known stand under one not known", async () => {
  const silent: NameRow = { ...old, was: undefined, end: "not_known", reason: "node_silent" };
  const path = push().path.slice(0, 2);
  names = [200, report([silent, { ...silent, type: "AAAA", node_id: "node_a1", path }])];
  await open();
  const cell = textOf(rows()[0]!);
  assert.equal(cell.match(/Not known/g)?.length, 1, cell);
  assert.match(cell, /reports none now, so it may still have it.*the machine sent no current report/);
  await open(undefined, "zh-CN");
  assert.equal(textOf(rows()[0]!).match(/未知/g)?.length, 1);
});

test("a list that is cut says so beside an import that is whole", async () => {
  names = [200, { ...report(), cut: true }];
  await open("/services?view=names&names.row=gone.example.org");
  assert.match(textOf(page!.all("names-import")[0]!), /There are more names than one answer holds, so names are missing from this list\. A name that is missing here proves nothing\.$/);
  assert.match(tabs(), /Names 2\+/);
  assert.match(textOf(page!.all("names-missing")[0]!), /proves nothing/);
});

test("for an account that may not read machines, parts without a tunnel and records without content still read", async () => {
  const hidden: NameRow = { ...push(), type: "CNAME", content: "", end: "not_known", reason: "forbidden", service_id: undefined, node_id: undefined, path: [{ kind: "name", label: "push.example.org", record: "CNAME", proxied: true }, { kind: "tunnel", how: "cloudflare", at: AT }, { kind: "hidden" }] };
  const rules = { part: "tunnel_rules", zones: ["example.org"], status: "denied" };
  const text = await lineOf({ status: "partial", parts: [whole.parts![0]!, rules, rules] }, [hidden]);
  assert.equal(text.match(/Tunnel rules of example\.org: Cloudflare refused this/g)?.length, 1);
  await page!.press("name-toggle");
  assert.match(textOf(page!.all("name-record")[0]!), /^CNAME record\. This account may not see what it says\.$/);
  assert.match(textOf(page!.all("name-ways")[0]!), /A tunnel this account may not see/);
});

test("an alias that is not proxied itself is not called proxied, and still carries the doubt", async () => {
  names = [200, report([push({ type: "CNAME", content: "www.example.org", proxied: false })])];
  await open();
  assert.match(textOf(rows()[0]!), /CNAME record, leads to a proxied one/);
  assert.equal(page!.all("names-proxied").length, 1);
});

/** The text of each line as it is written: textOf puts a blank around every block, which is what this looks for. */
const linesOf = (node: TestNode): string[] => {
  const inside = (at: TestNode): string => (at.tag === "#text" ? at.text : at.tag === "#comment" || at.tag === "svg" ? "" : at.children.map(inside).join(""));
  return find(node, (at) => (at.tag === "p" || at.tag === "li") && !find(at, (child) => child !== at && /^(p|li|ul)$/.test(child.tag)).length).map(inside);
};

test("in Chinese no space follows full-width punctuation, and no sentence ends in an ASCII stop", async () => {
  const later = { ...old, name: "later.example.org", end: "not_known", reason: "a_later_reason", access: { state: "not_known", reason: "a_later_reason" } };
  const wild = push({ name: "wild.example.org", access: { state: "app", app: "Phones", host: "*.example.org", decisions: ["allow"], paths: ["wild.example.org/health"] }, doubt: ["proxied", "a_later_doubt"], path: [{ kind: "name", label: "wild.example.org", record: "A", proxied: true, wildcard: "*.example.org" }, { kind: "machine", id: "node_a1", label: "edge-01", reason: "a_later_reason" }, push().path[2]!] });
  const states: Partial<NamesImport>[] = [
    {},
    { status: "partial", parts: [whole.parts![0]!, { part: "records", zones: ["example.net"], status: "failed", tried_at: AT, code: 502, message: "status 502" }, { part: "a_later_part", status: "a_later_status", code: 1 }] },
    { status: "refused", code: "a_later_code", next_at: undefined },
    { status: "off", code: "a_later_code", next_at: undefined },
    { status: "a_later_status" },
  ];
  for (const state of states) {
    names = [200, { ...report([old, later, wild], { ...whole, ...state }), cut: true }];
    await open("/services?view=names&names.row=gone.example.org", "zh-CN");
    for (let index = 0; index < 3; index += 1) await page!.press("name-toggle", index);
    const lines = linesOf(page!.all("names-roster")[0]!);
    assert.ok(lines.length > 20);
    for (const line of lines) {
      assert.doesNotMatch(line, /[。：；，、！？]\s+\S/, line);
      assert.doesNotMatch(line, /[\u4e00-\u9fff]\.(\s|$)/, line);
    }
  }
  const [line] = linesOf(page!.all("names-import-line")[0]!);
  assert.match(line!, /^10 分钟前从 Cloudflare 读取。此令牌能读取 2 个区域。服务器给出的状态：a_later_status$/);
});

test("the list speaks Chinese as well, and claims no more in it", async () => {
  await lineOf({}, [old, push()], "zh-CN");
  assert.match(tabs(), /域名 2/);
  const [first, second] = rows().map(textOf);
  assert.match(first!, /没有去处/);
  assert.match(textOf(page!.all("names-filter")[0]!), /没有去处/, "the filter and the row have one word for it");
  assert.match(second!, /没有 Access 应用覆盖它/);
});
