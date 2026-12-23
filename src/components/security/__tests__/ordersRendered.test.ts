import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { createPinia, setActivePinia, type Pinia } from "pinia";

import type { useOrderStopsStore as UseStops } from "@/stores/orderStops";
import type { useAuthStore as UseAuth } from "@/stores/auth";
import { viewRenderer } from "@/testing/renderView";

const view = await viewRenderer();
const { useAuthStore } = await view.load<{ useAuthStore: typeof UseAuth }>("/src/stores/auth.ts");
const { useOrderStopsStore } = await view.load<{ useOrderStopsStore: typeof UseStops }>("/src/stores/orderStops.ts");
const realFetch = globalThis.fetch;
let pinia: Pinia;
let answer: () => Response;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const switchOn = (node_id?: string) => ({ node_id, source: "api", reason: "drill", actor_id: "usr_second", at: "2026-01-01T00:00:00Z" });
const OFF = { fleet: null, nodes: [] };

beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  useAuthStore().principal = { actor_id: "u1", scopes: ["*"], server_allowlist: [], csrf_token: "", order_step_up: "required" };
  globalThis.fetch = (async (path: string) => (path === "/api/users" ? json({ users: [{ id: "usr_second", username: "robin" }] }) : answer())) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});
after(() => view.close());

const PANEL = "/src/components/security/OrderStopPanel.vue";
const buttons = (html: string) => [...html.matchAll(/data-testid="(stop-orders|allow-orders|read-stops)"/g)].map((match) => match[1]);

test("the switch says on, off or not known, and offers to stop in each unless it is certainly on", async () => {
  const stops = useOrderStopsStore();
  const states: [string, () => Response, RegExp, string[]][] = [
    ["off", () => json(OFF), /Orders are going out/, ["stop-orders"]],
    ["off, then a failure", () => json({}, 502), /It is not known whether orders are going out/, ["read-stops", "stop-orders"]],
    ["on", () => json({ fleet: switchOn(), nodes: [] }), /Orders are stopped/, ["allow-orders"]],
    ["on, then a failure", () => json({}, 403), /last known state/, ["read-stops", "allow-orders", "stop-orders"]],
  ];
  for (const [name, next, says, offers] of states) {
    answer = next;
    await stops.read(true);
    const { html, text, warnings } = await view.render(PANEL, { pinia });
    assert.match(text, says, name);
    if (name !== "off") assert.doesNotMatch(text, /(?<!whether )orders are going out/i, name);
    assert.deepEqual(buttons(html), offers, name);
    assert.deepEqual(warnings, [], name);
  }
});

test("one machine under the switch for all does not read as if orders went to it", async () => {
  answer = () => json({ fleet: switchOn(), nodes: [] });
  await useOrderStopsStore().read(true);
  assert.equal(useOrderStopsStore().stateOf("n1"), "off");
  const { text, html } = await view.render(PANEL, { pinia, props: { nodeId: "n1", nodeName: "edge-01" } });
  assert.doesNotMatch(text, /Orders go to this machine/);
  assert.match(text, /The switch of this machine itself is off.*Orders are stopped for all machines, this one included/);
  assert.deepEqual(buttons(html), ["stop-orders"]);
});

test("a failed switch-on stands on the page with both ways to deal with it, in both languages", async () => {
  answer = () => json({ error: { code: "x", message: "no disk" } }, 403);
  const stops = useOrderStopsStore();
  await stops.turnOn({ scope: "node", node_id: "n1" }, "edge-01", "");
  for (const [locale, says] of [["en", /not known whether orders to edge-01/], ["zh-CN", /不知道是否已停止向 edge-01/]] as const) {
    const { text, html } = await view.render("/src/components/security/StopFailureNotice.vue", { pinia, locale });
    assert.match(text, says);
    assert.match(html, /role="alert"/);
    assert.equal((html.match(/<button/g) ?? []).length, 2);
  }
});

test("the level label takes a class, reads without a stray sign, and is nothing for an open machine", async () => {
  const LABEL = "/src/components/common/NodeLevelLabel.vue";
  const marked = await view.render(LABEL, { props: { node: { agent_level: "private", agent_frozen: true }, class: "from-the-page" } });
  assert.deepEqual(marked.warnings, []);
  assert.match(marked.html, /^<span class="[^"]*from-the-page/);
  assert.match(marked.text, /^Orders stopped there Orders are stopped on the machine itself\. Private This machine reports only that it is online\./);
  assert.doesNotMatch(marked.text, /(^|\s)[.,;:](\s|$)/);
  const open = await view.render(LABEL, { props: { node: {}, class: "from-the-page" } });
  assert.equal(open.text, "");
  assert.deepEqual(open.warnings, []);
});

const CHOICE = "/src/components/security/WaitingTasksChoice.vue";

test("the question before lifting: the number, both choices, cancel chosen, in both languages", async () => {
  const cases: [string, "en" | "zh-CN", number | null, RegExp][] = [
    ["some", "en", 5, /5 tasks were waiting when orders were stopped/],
    ["one", "en", 1, /1 task was waiting when orders were stopped/],
    ["not known", "en", null, /It is not known how many tasks are waiting/],
    ["some", "zh-CN", 5, /停止下发命令时有 5 个任务在等待/],
    ["not known", "zh-CN", null, /不知道有多少任务在等待/],
  ];
  for (const [name, locale, waiting, says] of cases) {
    const { html, text, warnings } = await view.render(CHOICE, { locale, props: { waiting, keep: false } });
    assert.match(text, says, name);
    assert.equal((html.match(/type="radio"/g) ?? []).length, 2, name);
    assert.match(html, /value="cancel"[^>]*checked|checked[^>]*value="cancel"/, name);
    assert.doesNotMatch(html, /value="keep"[^>]*checked|checked[^>]*value="keep"/, name);
    assert.deepEqual(warnings, [], name);
  }
});

test("a machine with its own switch on is named where its tasks go on waiting", async () => {
  const { text } = await view.render(CHOICE, { props: { waiting: 5, keep: true, held: ["edge-01", "edge-02"] } });
  assert.match(text, /edge-01, edge-02.*go on waiting/);
});

test("while the choice is on its way it cannot be changed", async () => {
  const { html } = await view.render(CHOICE, { props: { waiting: 5, keep: true, disabled: true } });
  assert.match(html, /<fieldset[^>]*\sdisabled[\s>]/);
  assert.doesNotMatch((await view.render(CHOICE, { props: { waiting: 5, keep: true } })).html, /<fieldset[^>]*\sdisabled[\s>]/);
});
