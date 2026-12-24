/**
 * The page of one service as a reader gets it, with its real buttons and the
 * real client: what each state says, what it must never say, and what it asks
 * the server for.
 */
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { createPinia, setActivePinia, type Pinia } from "pinia";
import { effectScope, ref } from "vue";

import en from "@/i18n/locales/en/fleet";
import type { FleetService, ServiceItem, ServiceProposal, ServiceReport } from "@/lib/api";
import type { clearGetCache as ClearGetCache } from "@/lib/api/client";
import type * as Routes from "@/components/services/serviceRoutes";
import type * as Capability from "@/composables/useCapabilityRefresh";
import type { useAuthStore as UseAuth } from "@/stores/auth";
import { textOf, viewMounter, type Mounted, type TestNode } from "@/testing/mountView";

const view = await viewMounter();
const find = (root: TestNode, is: (node: TestNode) => boolean): TestNode[] => [...(is(root) ? [root] : []), ...root.children.flatMap((child) => find(child, is))];
const { useAuthStore } = await view.load<{ useAuthStore: typeof UseAuth }>("/src/stores/auth.ts");
const { clearGetCache } = await view.load<{ clearGetCache: typeof ClearGetCache }>("/src/lib/api/client.ts");
const { forgetServicePages, noteNoServicePages } = await view.load<typeof Routes>("/src/components/services/serviceRoutes.ts");

const BARK = "service:n1/systemd/bark-server.service";
const NGINX = "service:n1/systemd/nginx.service";
const AS_OF = "2026-12-24T09:30:00Z";
const AT = "2026-12-24T09:29:20Z";

const proposed: ServiceProposal = { supervisor: "systemd", exe: "bark-server", listen: ["tcp/127.0.0.1:7001"] };
const bark = (over: Partial<FleetService> = {}): FleetService => ({
  id: BARK,
  node_id: "n1",
  node_name: "edge-02",
  name: "bark-server.service",
  title: "Bark",
  local_name: "bark-server.service",
  kind: "bark",
  category: "app",
  system: false,
  supervisor: "systemd",
  health: "running",
  ports: ["tcp/127.0.0.1:7001"],
  exposure: "local",
  ownership: "observed",
  observed_at: AT,
  links: [],
  balance: "undeclared",
  signable: true,
  proposed,
  observed_hash: "h1",
  ...over,
});
const item = (over: Partial<ServiceItem> = {}): ServiceItem => ({
  as_of: AS_OF,
  service: bark(),
  coverage: [{ source: "units", status: "fresh", observed_at: AT }],
  reached_by: {
    state: "ok",
    paths: [
      {
        name: "push.example.org",
        end: "service",
        hops: [
          { kind: "name", label: "push.example.org" },
          { kind: "machine", id: "n1", label: "edge-02", reason: "dns_not_read" },
          { kind: "service", id: NGINX, label: "nginx", listen: "443", how: "configured", at: AT },
          { kind: "service", id: BARK, port: 7001, how: "configured", at: AT },
        ],
      },
    ],
    machines: [],
    forwards: [],
    not_visible: ["clients", "other_fronts"],
  },
  reaches: { state: "not_known", reason: "not_visible", not_visible: ["outgoing"] },
  certificates: { state: "none" },
  firewall: { state: "ok", managed: true, default: "drop", confirmed_at: AT, not_visible: ["provider_firewall"], listeners: [{ listen: "tcp/127.0.0.1:7001", applies: "no", reason: "loopback", rules: [] }] },
  ssh_gate: { state: "none" },
  machine: { node_id: "n1", name: "edge-02", online: true, services: 31, cost: { state: "ok", monthly_cents: 500, currency: "USD", next_renewal: "2027-01-10", how: "stated" } },
  checks: { state: "none" },
  incidents: { state: "none" },
  ...over,
});

const realFetch = globalThis.fetch;
let pinia: Pinia;
let sent: string[] = [];
let page: Mounted | undefined;
/** What the item route answers: a body, or a status with the raw text of the answer. */
let answer: ServiceItem | ServiceReport | [status: number, body: string];
let bodies: Record<string, unknown>[] = [];

beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  useAuthStore().principal = { actor_id: "me", scopes: ["*"], server_allowlist: [], csrf_token: "" };
  clearGetCache();
  forgetServicePages();
  sent = [];
  bodies = [];
  answer = item();
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    sent.push(`${init?.method ?? "GET"} ${decodeURIComponent(String(path))}`);
    if (init?.body) {
      bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return new Response(JSON.stringify({ results: [{ id: BARK, status: 200 }] }), { status: 200 });
    }
    if (path === "/api/me") return new Response(JSON.stringify({ actor_id: "me", scopes: ["*"], server_allowlist: [], csrf_token: "" }), { status: 200 });
    const [status, body] = Array.isArray(answer) ? answer : [200, JSON.stringify(answer)];
    return new Response(body, { status });
  }) as typeof fetch;
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  globalThis.fetch = realFetch;
});
after(() => view.close());

/* ------------------------------ the list ----------------------------- */

const list = (...services: FleetService[]): ServiceReport => ({
  services,
  coverage: [{ node_id: "n1", node_name: "edge-02", source: "units", status: "fresh", observed_at: AT, services: services.length }],
  totals: { services: services.length, running: services.length, failed: 0, flapping: 0, stopped: 0, unknown: 0, loose: 0, system: 0, declared: 0, declared_unknown: 0, drifted: 0, gone: 0, returned: 0, undeclared: services.length },
  baselines: [],
  pending: [],
});
const openList = async (query = "") => {
  answer = list(bark(), bark({ id: NGINX, name: "nginx.service", title: "nginx", local_name: "nginx.service", ports: ["tcp/0.0.0.0:443"] }));
  return (page = await view.mount("/src/components/services/ServiceRoster.vue", {}, { pinia, url: `/services${query}` }));
};
/** Enter in the search field, as the bar tells its page. */
const enter = async () => {
  (find(page!.root, (node) => !!node.props.onEnter)[0]!.props.onEnter as () => void)();
  await new Promise((resolve) => setTimeout(resolve, 20));
};

test("the name in the list leads to the page, and Enter opens the one row a search left", async () => {
  await openList();
  assert.deepEqual(page!.all("service-name").map((link) => link.props.href), ["/services/n1/systemd/bark-server.service", "/services/n1/systemd/nginx.service"]);
  await enter();
  assert.equal(page!.address(), "/services", "two rows: nothing changes");
  page!.unmount();
  await openList("?services.q=:7001");
  await enter();
  assert.equal(page!.address(), "/services/n1/systemd/bark-server.service");
});

test("host: reads the names of the services when a query asks for them, and not before", async () => {
  await openList();
  assert.equal(sent.filter((line) => line.includes("/api/services/index")).length, 0);
  page!.unmount();
  sent = [];
  clearGetCache();
  const services = list(bark(), bark({ id: NGINX, name: "nginx.service", title: "nginx" }));
  const inner = globalThis.fetch;
  let index: () => Response = () => new Response(JSON.stringify({ as_of: AS_OF, services: [{ id: BARK, names: ["push.example.org"] }, { id: NGINX }] }), { status: 200 });
  globalThis.fetch = (async (path: string, init?: RequestInit) => (String(path).startsWith("/api/services/index") ? (sent.push(`GET ${path}`), index()) : inner(path, init))) as typeof fetch;
  answer = services;
  page = await view.mount("/src/components/services/ServiceRoster.vue", {}, { pinia, url: "/services?services.q=host:push" });
  assert.ok(sent.some((line) => line.includes("/api/services/index")));
  assert.deepEqual(page.all("service-name").map((link) => link.props.href), ["/services/n1/systemd/bark-server.service"]);
  assert.equal(page.all("service-machines-note").length, 0);
  for (const [locale, words] of [["en", /There are more names than one answer holds, so names are missing and host does not know all of them\./], ["zh-CN", /缺少一些域名，host 条件不知道全部域名。/]] as const) {
    index = () => new Response(JSON.stringify({ as_of: AS_OF, cut: true, services: [{ id: BARK, names: ["push.example.org"] }, { id: NGINX }] }), { status: 200 });
    for (const text of ["host:push", "-host:push", "host:nothing"]) {
      page.unmount();
      clearGetCache();
      page = await view.mount("/src/components/services/ServiceRoster.vue", {}, { pinia, locale, url: `/services?services.q=${text}` });
      assert.match(page.text(), words, text);
    }
  }
  page.unmount();
  clearGetCache();
  page = await view.mount("/src/components/services/ServiceRoster.vue", {}, { pinia, url: "/services?services.q=bark" });
  assert.doesNotMatch(page.text(), /names are missing/, "only a query for a host");
  page.unmount();
  clearGetCache();
  index = () => new Response(JSON.stringify({ error: { code: "internal", message: "index failed" } }), { status: 500 });
  page = await view.mount("/src/components/services/ServiceRoster.vue", {}, { pinia, url: "/services?services.q=host:push" });
  assert.match(page.text(), /Names were not read, so host cannot be answered: index failed/);
});

/** Types in the search field, as the bar hands it on. */
const search = (text: string) => (find(page!.root, (node) => !!node.props.onEnter)[0]!.props["onUpdate:modelValue"] as (value: string) => void)(text);

test("Back after a fast Enter, or a fast press on a name, finds the search as it was typed", async () => {
  await openList();
  search(":7001");
  await enter();
  assert.equal(page!.address(), "/services/n1/systemd/bark-server.service");
  await page!.back();
  assert.equal(page!.address(), "/services?services.q=:7001");
  page!.unmount();
  await openList();
  search("nginx");
  await new Promise((resolve) => setTimeout(resolve, 5));
  const press = page!.all("service-name")[0]!.props.onClickCapture as (event: object) => void;
  let taken = 0;
  const event = { button: 0, preventDefault: () => (taken += 1) };
  press({ ...event, metaKey: true });
  assert.equal(taken, 0, "a new tab is the browser's");
  press(event);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(taken, 1);
  assert.equal(page!.address(), "/services/n1/systemd/nginx.service");
  await page!.back();
  assert.equal(page!.address(), "/services?services.q=nginx");
});

test("on a server without pages the list is as it was: a name is a name, and Enter opens nothing", async () => {
  noteNoServicePages();
  await openList("?services.q=:7001");
  assert.equal(page!.all("service-name").length, 0);
  assert.match(page!.text(), /Bark/);
  await enter();
  assert.equal(page!.address(), "/services?services.q=:7001");
});

/* ------------------------------ the page ----------------------------- */

const open = async (body: typeof answer = answer, locale: "en" | "zh-CN" = "en") => {
  answer = body;
  return (page = await view.mount("/src/views/platform/ServiceView.vue", {}, { pinia, locale, url: "/services/n1/systemd/bark-server.service" }));
};
const steps = () => page!.all("service-step");

test("one request fills the page, and the path says for each step where it was learned from", async () => {
  await open();
  assert.deepEqual(sent, [`GET /api/services/item?id=${BARK}`]);
  assert.equal(steps().length, 4);
  const [name, machine, front, self] = steps().map(textOf);
  assert.equal(name, "push.example.org");
  assert.match(machine!, /^edge-02 Not known: Lattice does not read the DNS of this name$/);
  assert.match(front!, /^nginx ?:443 From a configuration$/);
  assert.match(self!, /^Bark ?:7001 ?\(this service\) From a configuration$/);
  assert.deepEqual(steps().map((step) => step.props["data-gap"] !== undefined), [false, true, false, false]);
  assert.match(page!.text(), /Not visible: clients; front servers other than nginx and realm/);
  assert.match(page!.text(), /Not visible: outgoing connections/);
  assert.match(page!.text(), /Not visible: a firewall of the provider/);
});

test("the header has one age, when the machine reported", async () => {
  await open();
  const line = textOf(page!.all("proof-line")[0]!);
  assert.match(line, /reported 4\ds ago/);
  assert.equal(line.match(/ago/g)?.length, 1, line);
  assert.doesNotMatch(line, /observed/);
});

test("nothing on a path is drawn as proven", async () => {
  await open();
  const classes = JSON.stringify(page!.all("service-path"), (key, value: unknown) => (key === "parent" ? undefined : value));
  assert.doesNotMatch(classes, /success|check|green|emerald/i);
});

test("the age of a source is said when its label is pressed, and unasked when it is old", async () => {
  await open();
  const [front] = page!.all("service-source");
  assert.equal(front!.props["aria-label"], "When this was learned: From a configuration, 40s ago");
  await page!.press("service-source");
  assert.equal(textOf(page!.all("service-source")[0]!), "From a configuration, 40s ago");
  page!.unmount();
  const old = item();
  for (const hop of old.reached_by!.paths![0]!.hops) if (hop.at) hop.at = "2026-12-24T07:30:00Z";
  clearGetCache();
  await open(old);
  assert.equal(textOf(page!.all("service-source")[0]!), "From a configuration, 2h ago");
});

test("a handshake is said to be from the last six hours and never from a minute", async () => {
  await open(item({ certificates: { state: "ok", items: [{ id: "cert:n1/lineage/certbot/push.example.org", names: ["push.example.org"], not_after: "2027-02-24T00:00:00Z", renewal: { manager: "certbot", scheduled: true }, used_by: NGINX, port: 443, current: true, how: "seen", at: "2026-12-24T09:28:00Z", within_s: 21600 }] } }));
  assert.match(page!.text(), /Presented by nginx on port 443/);
  assert.match(page!.text(), /Seen, in the last 6h/);
  assert.match(page!.text(), /in 61 days.*certbot has a renewal scheduled/);
  assert.doesNotMatch(textOf(page!.all("service-certificates")[0]!), /2m/);
});

test("a handshake from an old report keeps its hours beside the age of the report", async () => {
  const certificates = { state: "ok", items: [{ id: "cert:n1/lineage/certbot/push.example.org", names: ["push.example.org"], used_by: NGINX, port: 443, how: "seen", at: "2026-12-24T02:30:00Z", within_s: 21600 }] };
  await open(item({ certificates }));
  assert.match(textOf(page!.all("service-certificates")[0]!), /Seen, in the 6h before a report from 7h ago/);
  page!.unmount();
  clearGetCache();
  await open(item({ certificates }), "zh-CN");
  assert.match(textOf(page!.all("service-certificates")[0]!), /看到的，在 7 小时前那次上报之前的 6 小时内/);
});

const refusedAll: Partial<ServiceItem> = {
  reached_by: { state: "refused", scope: "proxy:read" },
  reaches: { state: "refused", scope: "proxy:read" },
  certificates: { state: "refused", scope: "node:read" },
  firewall: { state: "refused", scope: "netguard:read" },
  ssh_gate: { state: "refused", scope: "sshguard:read" },
  checks: { state: "refused", scope: "monitor:read" },
  incidents: { state: "refused", scope: "monitor:read" },
  machine: { node_id: "n1", name: "edge-02", online: true, cost: { state: "refused", scope: "inventory:read" } },
};

test("a refused section is one line that names the scope", async () => {
  await open(item(refusedAll));
  const notes = page!.all("service-section-note").map(textOf);
  assert.equal(notes.length, 8);
  for (const scope of ["netguard:read", "sshguard:read", "monitor:read", "inventory:read"]) assert.ok(notes.includes(`Not shown. This account does not have ${scope} on this machine.`), scope);
  assert.equal(page!.all("service-not-visible").length, 0);
});

test("not known has its reason, and a reason without a sentence is printed after one", async () => {
  await open(
    item({
      reached_by: { state: "not_known", reason: "node_silent" },
      reaches: { state: "not_known" },
      certificates: { state: "not_known", reason: "no_use_seen" },
      firewall: { state: "not_known", reason: "a_later_reason" },
      checks: { state: "ok", items: [] },
      incidents: { state: "not_known", reason: "confined" },
      machine: undefined,
    }),
  );
  const text = page!.text();
  assert.match(text, /Not known: the machine sent no current report\./);
  assert.match(text, /Not known: no handshake showed one, which does not prove that there is none\./);
  assert.match(text, /Not known\. Reason given by the server: a_later_reason/);
  assert.match(text, /Not known: this account reads some machines only/);
  assert.match(text, /Not visible: clients; front servers other than nginx and realm/);
  // An empty list without "none", and a section the server left out.
  assert.equal(page!.all("service-section-note").map(textOf).filter((note) => note === "Not known. The server gave no reason.").length, 3);
  assert.doesNotMatch(text, /No check in Monitoring/);
});

test("a code the console does not know is printed also when another one stands beside it", async () => {
  await open(
    item({
      service: bark({ ports: ["tcp/0.0.0.0:443"] }),
      reaches: { state: "a_later_state", reason: "node_silent" },
      certificates: { state: "a_later_state" },
      checks: { state: "none", reason: "a_later_reason" },
      firewall: { state: "ok", managed: true, default: "drop", listeners: [{ listen: "tcp/0.0.0.0:443", applies: "a_later_answer", reason: "a_later_cause" }] },
    }),
  );
  const text = page!.text();
  assert.match(text, /Not known: the machine sent no current report\. State given by the server: a_later_state/);
  assert.match(text, /Not known\. State given by the server: a_later_state/);
  assert.match(text, /No check in Monitoring is aimed at it\. Reason given by the server: a_later_reason/);
  assert.match(text, /State given by the server: a_later_answer Reason given by the server: a_later_cause/);
});

test("in Chinese a code follows its sentence without a space", async () => {
  await open(item({ service: bark({ ports: ["tcp/0.0.0.0:443"] }), firewall: { state: "ok", managed: true, default: "drop", listeners: [{ listen: "tcp/0.0.0.0:443", applies: "not_known", reason: "a_later_cause" }] } }), "zh-CN");
  assert.match(page!.text(), /不知道防火墙对它是否适用。服务器给出的原因：a_later_cause/);
});

test("nothing found is not nothing there", async () => {
  await open(item({ reached_by: { state: "not_known", reason: "not_visible", not_visible: ["clients", "other_fronts", "a_later_code"] } }));
  assert.match(page!.text(), /No configuration that Lattice reads leads to it\. Something that Lattice cannot see still may\./);
  assert.match(page!.text(), /Also given by the server: a_later_code/);
});

test("ports without a rule say what happens to the rest, and what the server did not say is not made up", async () => {
  const ports = ["tcp/0.0.0.0:8080", "tcp/0.0.0.0:443", "tcp/127.0.0.1:7001"];
  const listeners = [
    { listen: ports[0]!, applies: "yes" as const, rules: [] },
    { listen: ports[1]!, applies: "yes" as const, rules: [{ id: "r1", action: "allow" as const, protocol: "tcp", ports: ["443"], remote: "any", group: { id: "g1", name: "Web" } }, { action: "deny" as const, protocol: "any", remote: "withheld" }] },
    { listen: ports[2]!, applies: "no" as const, reason: "loopback" as const, rules: [] },
  ];
  await open(item({ service: bark({ ports }), firewall: { state: "ok", managed: true, default: "drop", confirmed_at: AT, listeners } }));
  assert.match(page!.text(), /No rule names this port; everything else is dropped\./);
  assert.deepEqual(page!.all("service-rule").map(textOf), ["Allow tcp 443 from anywhere security group Web", "Deny everything from a source this account may not see"]);
  assert.match(page!.text(), /Rules are tried from the top\. What no rule matches is dropped\./);
  assert.match(page!.text(), /Only this machine can connect/);
  assert.match(page!.text(), /confirmed by the machine 40s ago/);
  page!.unmount();
  clearGetCache();
  await open(item({ service: bark({ ports: [ports[0]!] }), firewall: { state: "ok", managed: true, confirmed_at: AT, listeners: [listeners[0]!] } }));
  assert.match(page!.text(), /No rule names this port, and what happens to everything else is not known\./);
  assert.doesNotMatch(page!.text(), /dropped|let in/);
});

test("rules that the machine did not confirm are told as rules, and never as what it does", async () => {
  const ports = ["tcp/0.0.0.0:8080", "tcp/0.0.0.0:443"];
  const listeners = [
    { listen: ports[0]!, applies: "yes", rules: [] },
    { listen: ports[1]!, applies: "yes", rules: [{ action: "allow", protocol: "tcp", ports: ["443"], remote: "any" }] },
  ];
  const firewall = { state: "ok", managed: true, default: "drop", listeners };
  const section = () => textOf(page!.all("service-ports")[0]!) + textOf(page!.all("service-firewall")[0]!);
  await open(item({ service: bark({ ports }), firewall }));
  assert.match(section(), /By the rules in Lattice, no rule names this port, so it would be dropped\. The machine has not confirmed them\./);
  assert.match(section(), /By the rules in Lattice, which the machine has not confirmed: Allow tcp 443 from anywhere/);
  assert.match(section(), /what none of them matches would be dropped\. The machine has not confirmed them\./);
  assert.doesNotMatch(section(), /is dropped|are dropped|Rules are tried/);
  page!.unmount();
  clearGetCache();
  await open(item({ service: bark({ ports }), firewall }), "zh-CN");
  assert.match(section(), /按 Lattice 里的规则，没有规则提到这个端口，到它的连接会被丢弃。机器还没有确认这些规则。/);
  assert.doesNotMatch(section(), /一律丢弃/);
  page!.unmount();
  clearGetCache();
  await open(item({ service: bark({ ports }), firewall: { ...firewall, managed: undefined } }));
  assert.match(section(), /The server does not say whether Lattice manages the firewall of this machine\./);
  assert.doesNotMatch(section(), /drop|Allow/);
  page!.unmount();
  clearGetCache();
  await open(item({ service: bark({ ports }), firewall: { ...firewall, listeners: [] } }));
  assert.match(textOf(page!.all("service-firewall")[0]!), /^Not known\. The server gave no reason/);
});

test("firewall tables that Lattice did not make are named, and not visible when the machine does not report them", async () => {
  const ports = ["tcp/0.0.0.0:443"];
  const firewall = { state: "ok", managed: true, default: "drop", confirmed_at: AT, listeners: [{ listen: ports[0]!, applies: "yes", rules: [] }] };
  const show = async (over: object, locale: "en" | "zh-CN" = "en") => {
    page?.unmount();
    clearGetCache();
    await open(item({ service: bark({ ports }), firewall: { ...firewall, ...over } }), locale);
    return textOf(page!.all("service-firewall")[0]!);
  };
  assert.match(await show({ other_tables: ["inet filter", "ip nat"] }), /Other firewall tables on this machine: inet filter, ip nat\. They can block what is allowed here\./);
  assert.match(await show({ other_tables: ["inet filter"] }, "zh-CN"), /这台机器上还有别的防火墙表：inet filter。它们可能拦住这里放行的连接。/);
  assert.doesNotMatch(await show({ other_tables: ["inet filter"], managed: false }), /allowed here/, "without rules nothing is allowed here");
  const unread = await show({ not_visible: ["provider_firewall", "other_tables"] });
  assert.match(unread, /Not visible: .*other firewall tables on the machine/);
  assert.doesNotMatch(unread, /They can block/);
});

test("a service with nothing but high UDP ports is not said to listen on none", async () => {
  await open(item({ service: bark({ ports: [], udp_high: ["udp/0.0.0.0:55001"] }), firewall: { state: "refused", scope: "netguard:read" } }));
  assert.match(page!.text(), /High UDP ports: 55001/);
  assert.doesNotMatch(page!.text(), /listens on no port/);
});

test("twelve names fold to three with a button that shows them all", async () => {
  const [path] = item().reached_by!.paths!;
  const paths = Array.from({ length: 12 }, (_, index) => ({ ...path!, name: `n${index}.example.org`, hops: [{ kind: "name", label: `n${index}.example.org` }, ...path!.hops.slice(1)] }));
  await open(item({ reached_by: { state: "ok", paths } }));
  assert.equal(page!.all("service-path").length, 3);
  assert.equal(textOf(page!.all("service-paths-all")[0]!), "Show all 12 ways");
  await page!.press("service-paths-all");
  assert.equal(page!.all("service-path").length, 12);
  await page!.press("service-paths-all");
  assert.equal(page!.all("service-path").length, 3);
  page!.unmount();
  clearGetCache();
  await open(item({ reached_by: { state: "ok", paths: paths.slice(0, 4) } }));
  assert.equal(page!.all("service-path").length, 3, "the fourth folds too");
  assert.equal(textOf(page!.all("service-paths-all")[0]!), "Show all 4 ways");
});

test("an incident is one line in the console's words that leads to it on Monitoring", async () => {
  const base = { node_id: "n1", node_name: "edge-02", severity: "warning", state: "open", key: "k", opened_at: "2026-12-24T09:16:00Z" };
  await open(
    item({
      checks: { state: "ok", items: [{ id: "monitor_x1", name: "Push", type: "http", target: "https://push.example.org/ping", matched: "name" }] },
      incidents: {
        state: "ok",
        items: [
          { ...base, id: "inc_1", kind: "service.failed", subject_kind: "service", subject_id: BARK, subject: "bark-server.service on edge-02", advice: "unit_failed" },
          { ...base, id: "inc_2", kind: "monitor.down", monitor_id: "monitor_x1", subject: "Push on edge-02", title: "Monitor failing", state: "acknowledged" },
          { ...base, id: "inc_3", kind: "a.later.kind", title: "Something new" },
          { ...base, id: "inc_4", kind: "service.failed", title: "Over", state: "resolved" },
        ],
      },
    }),
  );
  const text = textOf(page!.all("service-incidents")[0]!);
  assert.match(text, /bark-server\.service failed on edge-02 ?14m/);
  assert.match(text, /Push is failing ?acknowledged · 14m/);
  assert.match(text, /Something new/);
  assert.doesNotMatch(text, /Over/);
  assert.match(page!.text(), /Push ?no result/);
});

/* ------------------------------ signing ------------------------------ */

const signed = { name: "bark", state: "declared" as const, version: 1, signed_by: "me", signed_at: "2026-12-23T08:00:00Z", snapshot: { ...proposed, exe: "bark" } };
const drifted = bark({ balance: "drifted", ownership: "declared", declaration: signed, drift: [{ field: "exe", declared: "bark", observed: "bark-server" }], proposed: { ...proposed, replaces: { state: "declared", version: 1, revision: 4 } } });
const order = () => {
  const text = page!.text();
  return ["What differs", "How it is reached"].map((title) => text.indexOf(title));
};

test("a difference stands before the path, and the page's button opens the dialog of the lists with the row's hash", async () => {
  await open(item({ service: drifted }));
  const [difference, path] = order();
  assert.ok(difference! < path!);
  assert.match(textOf(page!.all("service-main-action")[0]!), /See and accept the change/);
  assert.equal(page!.all("service-review").length, 0);
  await page!.press("service-main-action");
  assert.equal(page!.all("service-review")[0]!.props["data-action"], "accept");
  await page!.press("service-review-confirm");
  assert.deepEqual(bodies.map((body) => body.items), [[{ id: BARK, observed_hash: "h1" }]]);
  assert.deepEqual(sent.map((line) => line.split("?")[0]), ["GET /api/services/item", "POST /api/services/declare", "GET /api/services/item"], "the page reads itself again, once");
});

test("signing from the section sends the hash of the row on the page", async () => {
  await open();
  await page!.press("service-signed-act");
  assert.equal(page!.all("service-review")[0]!.props["data-action"], "sign");
  await page!.press("service-review-confirm");
  assert.deepEqual(bodies.map((body) => body.items), [[{ id: BARK, observed_hash: "h1" }]]);
});

test("a retired and stopped service is not said to match what was signed", async () => {
  await open(item({ service: bark({ balance: "ok", ownership: "retired", health: "stopped", active: "inactive", exe: "something-else", declaration: { ...signed, state: "retired" } }) }));
  assert.equal(textOf(page!.all("service-signed-verdict")[0]!), "It was retired, and nothing shows that it runs. What it is now is not compared with what was signed.");
  assert.doesNotMatch(page!.text(), /No difference/);
});

test("an account that may not sign reads the same and has no action", async () => {
  useAuthStore().principal = { actor_id: "me", scopes: ["node:read"], server_allowlist: [], csrf_token: "" };
  await open(item({ service: drifted }));
  assert.equal(page!.all("service-main-action").length, 0);
  assert.equal(page!.all("service-signed-act").length, 0);
  assert.match(page!.text(), /What differs/);
  await page!.press("service-signed-values");
  assert.equal(page!.all("service-review")[0]!.props["data-action"], "view");
  assert.equal(page!.all("service-review-confirm").length, 0);
});

/* ------------------------------ servers ------------------------------ */

test("a server without the page gives way to the row in the list, and is not asked twice", async () => {
  await open([404, "404 page not found\n"]);
  const row = "/nodes/n1?view=services&services.row=service:n1/systemd/bark-server.service";
  assert.equal(decodeURIComponent(page!.address()), row);
  assert.equal(page!.all("service-missing").length, 0, "it is not said to be missing");
  page!.unmount();
  sent = [];
  await open([404, "404 page not found\n"]);
  assert.equal(decodeURIComponent(page!.address()), row);
  assert.deepEqual(sent, []);
});

test("a server that is upgraded while the console is open has the pages without a reload", async () => {
  const { useCapabilityRefresh } = await view.load<typeof Capability>("/src/composables/useCapabilityRefresh.ts");
  const build = ref("alpha-14");
  const console_ = effectScope();
  try {
    console_.run(() => useCapabilityRefresh(() => build.value));
    await open([404, "404 page not found\n"]);
    page!.unmount();
    clearGetCache();
    await openList();
    assert.equal(page!.all("service-name").length, 0);
    build.value = "alpha-14";
    await page!.set({});
    assert.equal(page!.all("service-name").length, 0, "the same build is no news");
    build.value = "alpha-15";
    await page!.set({});
    assert.equal(page!.all("service-name").length, 2);
    page!.unmount();
    clearGetCache();
    await open(item());
    assert.equal(steps().length, 4);
  } finally {
    console_.stop();
  }
});

test("a service that is not there says so, and is asked for again only by the button", async () => {
  await open([404, JSON.stringify({ error: { code: "not_found", message: "service not found" } })]);
  assert.equal(page!.address(), "/services/n1/systemd/bark-server.service");
  assert.equal(page!.all("service-missing").length, 1);
  assert.equal(sent.length, 1);
  answer = item();
  await page!.pressLabel("Read again");
  assert.equal(sent.length, 2);
  assert.equal(steps().length, 4);
});

test("a failed read offers to try again", async () => {
  await open([502, JSON.stringify({ error: { code: "bad_gateway", message: "upstream timed out" } })]);
  assert.match(page!.text(), /The service was not read upstream timed out/);
  answer = item();
  await page!.pressLabel("Retry");
  assert.equal(steps().length, 4);
});

test("an age that was asked for stays unfolded when a refresh puts another path before it", async () => {
  const read = await openPolled();
  await page!.press("service-source");
  const label = page!.all("service-source")[0]!;
  assert.equal(textOf(label), "From a configuration, 40s ago");
  const next = item();
  const [path] = next.reached_by!.paths!;
  next.reached_by!.paths = [{ ...path!, name: "a.example.org", hops: [{ kind: "name", label: "a.example.org" }, ...path!.hops.slice(1)] }, path!];
  await read(next);
  assert.equal(page!.all("service-path").length, 2);
  const [added, , kept] = page!.all("service-source");
  assert.equal(textOf(added!), "From a configuration");
  assert.equal(kept, label, "the same element, so it keeps the focus as well");
  assert.equal(textOf(kept!), "From a configuration, 40s ago");
});

/* ------------------------------ its own reads ------------------------------ */

/** Opens the page and returns its half-minute read, to be run by hand. */
async function openPolled(): Promise<(body: typeof answer) => Promise<void>> {
  const real = globalThis.setInterval;
  const ticks: [() => void, number][] = [];
  globalThis.setInterval = ((run: () => void, ms: number) => (ticks.push([run, ms]), 0)) as unknown as typeof setInterval;
  try {
    await open();
  } finally {
    globalThis.setInterval = real;
  }
  const polls = ticks.filter(([, ms]) => ms === 30_000);
  assert.equal(polls.length, 1, "one read every half minute");
  return async (body) => {
    answer = body;
    clearGetCache();
    polls[0]![0]();
    await new Promise((resolve) => setTimeout(resolve, 20));
  };
}

test("a read behind an open dialog changes the page and neither the dialog nor the order of the sections", async () => {
  const read = await openPolled();
  await page!.press("service-signed-act");
  await read(item({ service: { ...drifted, observed_hash: "h2" } }));
  assert.equal(sent.length, 2);
  assert.match(textOf(page!.all("service-main-action")[0]!), /See and accept the change/, "the header says it at once");
  const [difference, path] = order();
  assert.ok(difference! > path!, "the difference stays where the signature stood, below the path");
  assert.equal(page!.all("service-review")[0]!.props["data-action"], "sign", "the dialog is on what was opened");
  await page!.press("service-review-confirm");
  assert.deepEqual(bodies.map((body) => body.items), [[{ id: BARK, observed_hash: "h1" }]], "what was read is what is signed");
});

test("a later read that fails keeps what is known, and the next one that lands goes on", async () => {
  const read = await openPolled();
  await read([502, JSON.stringify({ error: { code: "bad_gateway", message: "upstream timed out" } })]);
  assert.equal(steps().length, 4);
  assert.equal(page!.all("service-failed").length, 0);
  assert.equal(page!.all("service-gone").length, 0);
  assert.match(textOf(page!.all("proof-line")[0]!), /last good .*upstream timed out/);
  await read(item());
  assert.doesNotMatch(textOf(page!.all("proof-line")[0]!), /last good/);
  assert.equal(sent.length, 3);
  assert.equal(steps().length, 4);
});

const menuItem = (key: string) => (find(page!.root, (node) => Array.isArray(node.props.items))[0]!.props.items as { key: string; run?: () => void }[]).find((entry) => entry.key === key);

test("a service that is gone or lost to the account stays readable, dimmed, and cannot be signed until it is read again", async () => {
  const read = await openPolled();
  assert.equal(page!.all("service-sections")[0]!.props["data-outdated"], undefined);
  await page!.press("service-signed-act");
  assert.equal(page!.all("service-review").length, 1);
  const missing: typeof answer = [404, JSON.stringify({ error: { code: "not_found", message: "service not found" } })];
  await read(missing);
  assert.match(textOf(page!.all("service-gone")[0]!), /^No such service here It is neither listed nor signed, or this account may not read its machine\./);
  assert.match(textOf(page!.all("proof-line")[0]!), /last good/);
  assert.doesNotMatch(textOf(page!.all("proof-line")[0]!), /refresh failed|service not found|no newer answer/, "the block below says it in words");
  assert.equal(page!.all("service-sections")[0]!.props["data-outdated"], true);
  assert.equal(steps().length, 4);
  assert.equal(page!.all("service-review").length, 0, "the open decision is closed");
  for (const button of ["service-main-action", "service-signed-act"]) assert.equal(page!.all(button).length, 0, button);
  assert.equal(menuItem("sign"), undefined);
  assert.ok(menuItem("list"));
  await read(missing);
  assert.equal(sent.length, 2, "the second 404 was not asked for");
  answer = item();
  await page!.pressLabel("Read again");
  assert.equal(sent.length, 3);
  assert.equal(page!.all("service-gone").length, 0);
  assert.equal(page!.all("service-sections")[0]!.props["data-outdated"], undefined);
  assert.equal(page!.all("service-signed-act").length, 1);
});

test("a signature that is removed after the page was left asks for nothing more", async () => {
  await open(item({ service: bark({ balance: "ok", ownership: "declared", declaration: signed }) }));
  const real = globalThis.fetch;
  let finish = () => {};
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    if (init?.method === "POST") await new Promise<void>((resolve) => (finish = resolve));
    return real(path, init);
  }) as typeof fetch;
  menuItem("undeclare")!.run!();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await page!.pressLabel(en.fleet.services.signing.undeclare.confirm);
  page!.unmount();
  page = undefined;
  finish();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(sent.map((line) => line.split("?")[0]), ["GET /api/services/item", "POST /api/services/undeclare"]);
});

test("a rule in Chinese has a space beside an address and none between its own words", async () => {
  const port = "tcp/0.0.0.0:443";
  const rules = [
    { action: "deny" as const, protocol: "any", remote: "203.0.113.0/24" },
    { action: "allow" as const, protocol: "tcp", ports: ["443"], remote: "any" },
    { action: "allow" as const, protocol: "tcp", remote: "withheld" },
  ];
  await open(item({ service: bark({ ports: [port] }), firewall: { state: "ok", managed: true, default: "drop", listeners: [{ listen: port, applies: "yes", rules }] } }), "zh-CN");
  assert.deepEqual(page!.all("service-rule").map(textOf), ["拒绝全部连接，来自 203.0.113.0/24", "允许 tcp 443，来自任何地址", "允许全部 tcp 端口，来自此账号无权查看的来源"]);
});

test("the page is whole in Chinese", async () => {
  await open(item({ service: drifted, ...refusedAll, reached_by: item().reached_by }), "zh-CN");
  const text = page!.text();
  assert.match(text, /如何到达它/);
  assert.match(text, /未知：Lattice 不读取这个域名的 DNS/);
  assert.match(text, /看不到：客户端；nginx 和 realm 以外的前端/);
  assert.match(text, /此账号在这台机器上没有 netguard:read 权限/);
  assert.doesNotMatch(text, /servicePage\./);
});
