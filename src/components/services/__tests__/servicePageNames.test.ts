/**
 * What the page of a service says about names from Cloudflare (design 35 S4,
 * section 11): the hops of kind name, tunnel and outside, Access in words, why
 * a name of nginx is not known to lead here, and whether the names are whole.
 */
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";

import type { FleetService, NameAccess, ServiceHop, ServicePath, ServiceReachedBy } from "@/lib/api";
import { textOf, viewMounter, type Mounted, type TestNode } from "@/testing/mountView";

const view = await viewMounter();
const BARK = "service:n1/systemd/bark-server.service";
const AT = "2026-12-24T09:29:20Z";
const NOW = Date.parse("2026-12-24T09:30:00Z");
const service: FleetService = { id: BARK, node_id: "n1", node_name: "edge-02", name: "bark-server.service", title: "Bark", kind: "bark", category: "app", system: false, supervisor: "systemd", health: "running", ports: ["tcp/127.0.0.1:7001"], exposure: "local", ownership: "observed", links: [] };

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
});
after(() => view.close());

const show = async (reached: ServiceReachedBy, locale: "en" | "zh-CN" = "en") => {
  page?.unmount();
  return (page = await view.mount("/src/components/services/page/ServiceReached.vue", { reached, service, now: NOW }, { locale }));
};
const steps = () => page!.all("service-step").map(textOf);
const self: ServiceHop = { kind: "service", id: BARK, port: 7001, how: "configured", at: AT };
const machine = (over: Partial<ServiceHop> = {}): ServiceHop => ({ kind: "machine", id: "n1", label: "edge-02", how: "cloudflare", at: AT, ...over });
const way = (over: Partial<ServicePath> = {}): ServicePath => ({ name: "push.example.org", end: "service", hops: [{ kind: "name", label: "push.example.org", record: "A", proxied: true }, machine(), self], ...over });
const ok = (...paths: ServicePath[]): ServiceReachedBy => ({ state: "ok", paths, names: { state: "ok" } });

test("a chain of names, a wildcard record and a tunnel are steps with their own words", async () => {
  await show(ok(way({
    doubt: ["proxied"],
    hops: [
      { kind: "name", label: "push.example.org", record: "CNAME", proxied: true, wildcard: "*.example.org" },
      { kind: "name", label: "in.example.net", record: "CNAME", proxied: false, how: "cloudflare", at: AT },
      { kind: "tunnel", id: "t1", label: "home", how: "cloudflare", at: AT },
      machine({ port: 7001 }),
      { ...self, how: "seen", within_s: 21600 },
    ],
  })));
  const [name, next, tunnel, on, end] = steps();
  assert.match(name!, /^push\.example\.org CNAME record, proxied it has no record of its own; this one answers for it: \*\.example\.org$/);
  assert.match(next!, /^in\.example\.net From Cloudflare CNAME record$/);
  assert.match(tunnel!, /^home From Cloudflare Cloudflare Tunnel$/);
  assert.match(on!, /^edge-02 ?:7001 From Cloudflare$/);
  assert.match(end!, /Seen, in the last 6h$/);
  assert.match(page!.text(), /Proxied: Cloudflare answers for the name/);
  assert.doesNotMatch(page!.text(), /given by the server/);
});

test("a tunnel through a machine that may not be read is neither named nor called by its kind alone", async () => {
  await show(ok(way({ hops: [{ kind: "name", label: "push.example.org", record: "CNAME", proxied: true }, { kind: "tunnel", how: "cloudflare", at: AT }, { kind: "hidden" }, self] })));
  assert.match(steps()[1]!, /^A tunnel this account may not see/);
  assert.equal(steps()[2], "A machine this account may not read Not known: this account may not read the machine");
});

test("more stations than there is room for stand below each other", async () => {
  const chain = Array.from({ length: 6 }, (_, index): ServiceHop => ({ kind: "name", label: `n${index}.example.org`, record: "CNAME", ...(index && { how: "cloudflare", at: AT }) }));
  await show(ok(way({ hops: [...chain, machine(), self] })));
  assert.equal(page!.all("service-path")[0]!.props["data-long"], true);
  await show(ok(way()));
  assert.equal(page!.all("service-path")[0]!.props["data-long"], undefined);
});

const accessText = async (access: NameAccess, locale: "en" | "zh-CN" = "en") => {
  await show(ok(way({ hops: [{ kind: "name", label: "push.example.org", record: "A", proxied: true, access }, machine(), self] })), locale);
  return textOf(page!.all("name-access")[0]!);
};

test("Access says what the server found and never that a name is open or safe", async () => {
  assert.equal(await accessText({ state: "none" }), "No Access application covers it");
  assert.equal(await accessText({ state: "none" }, "zh-CN"), "没有 Access 应用覆盖它");
  assert.equal(await accessText({ state: "no_effect" }), "Access has no effect, because requests do not pass through Cloudflare");
  assert.equal(await accessText({ state: "not_known", reason: "permission" }), "Access: not known, the Cloudflare token may not read it");
  assert.equal(await accessText({ state: "not_known", reason: "worker_app" }), "Access: not known, an application for Workers can cover the name without naming it");
  assert.equal(await accessText({ state: "app", app: "Phones", host: "push.example.org", decisions: ["allow", "non_identity"], paths: ["push.example.org/health"] }), "The Access application Phones covers it Its policies decide: allow, non_identity Paths with a rule of their own, or public: push.example.org/health");
  assert.match(await accessText({ state: "app", app: "All", host: "*.example.org" }), /The application is for \*\.example\.org/);
  const bypass = await accessText({ state: "bypass", app: "Phones", decisions: ["bypass"] });
  assert.match(bypass, /one of its policies lets requests through without a login: some or all, Lattice does not read which/);
  assert.doesNotMatch(bypass, /everyone|everybody/);
  assert.equal(await accessText({ state: "paths", paths: ["push.example.org/admin"] }), "Access applications cover single paths of it, and none covers the name These paths: push.example.org/admin");
  const classes = JSON.stringify(page!.all("service-path"), (key, value: unknown) => (key === "parent" ? undefined : value));
  assert.doesNotMatch(classes, /success|check|green|emerald/i);
});

test("a code of Access without a sentence is printed as it is, and a text from Cloudflare stays text", async () => {
  assert.equal(await accessText({ state: "a_later_state" }), "Cloudflare Access, given by the server: a_later_state");
  assert.equal(await accessText({ state: "not_known", reason: "a_later_reason" }), "Access: not known. Reason given by the server: a_later_reason");
  assert.match(await accessText({ state: "app", app: "<img src=x> {name} | @:x" }), /The Access application <img src=x> \{name\} \| @:x covers it/);
  const asMarkup = (node: TestNode): boolean => "innerHTML" in node.props || node.children.some(asMarkup);
  assert.ok(!asMarkup(page!.root));
});

test("a name of nginx that does not provably lead here says why, about the records and not about services", async () => {
  const why = async (reason: string, locale: "en" | "zh-CN" = "en") => {
    await show(ok(way({ hops: [{ kind: "name", label: "push.example.org" }, { kind: "machine", id: "n1", label: "edge-02", reason }, self] })), locale);
    return steps()[1]!;
  };
  assert.equal(await why("dns_elsewhere"), "edge-02 Not known: the records of the name lead somewhere else");
  assert.equal(await why("no_record"), "edge-02 Not known: a name on this path has no record that leads on");
  assert.equal(await why("withheld"), "edge-02 Not known: a machine of yours does not say which addresses it has, and it may be that one");
  assert.equal(await why("node_silent"), "edge-02 Not known: the machine that had the address last reports none now, so it may still have it");
  assert.match(await why("not_visible"), /interfaces of the machine that had the address last show no public one of this kind, as behind NAT, so it may still have it$/);
  assert.equal(await why("address_unknown"), "edge-02 Not known: a record of the name has an address that Lattice finds on no machine, and it can be the address of this one, for example behind NAT");
  assert.match(await why("address_unknown", "zh-CN"), /它可能就是这台机器的，例如在 NAT 之后$/);
  assert.equal(await why("unfollowed"), "edge-02 Not known: Lattice did not follow every name to its end, so this one may lead here");
  assert.match(await why("unfollowed", "zh-CN"), /这个域名可能通向这里$/);
  assert.match(await why("rule_unnamed"), /no rule of the web server names the host, but one by a regular expression or without a name can take the request$/);
  assert.match(await why("too_many_ways"), /too many records to follow them all/);
  assert.match(await why("a_later_reason"), /Not known\. Reason given by the server: a_later_reason/);
});

test("a name that is missing proves nothing unless the names are whole", async () => {
  const gap = async (names: ServiceReachedBy["names"]) => {
    await show({ ...ok(way()), names });
    return page!.all("service-names-gap").map(textOf).join();
  };
  assert.equal(await gap({ state: "ok" }), "");
  assert.equal(await gap(undefined), "", "a server that reads no names");
  assert.equal(await gap({ state: "refused", scope: "inventory:read" }), "Names from Cloudflare. Not shown. This account does not have inventory:read on this machine. A name that is missing here proves nothing.");
  assert.equal(await gap({ state: "not_known", reason: "unfollowed" }), "Names from Cloudflare. Not known: some name could not be followed to its end, so it may lead here. A name that is missing here proves nothing.");
  for (const reason of ["off", "never", "permission", "part_failed", "part_cut", "part_old"]) {
    const text = await gap({ state: "not_known", reason });
    assert.match(text, /proves nothing/);
    assert.doesNotMatch(text, /given by the server/, reason);
  }
});

test("the note about names reads as one line in Chinese", async () => {
  await show({ ...ok(way()), names: { state: "not_known", reason: "unfollowed" } }, "zh-CN");
  const text = textOf(page!.all("service-names-gap")[0]!);
  assert.match(text, /^来自 Cloudflare 的域名。未知：有域名没能追踪到终点/);
  await show({ ...ok(way()), names: { state: "not_known", reason: "a_later_reason" } }, "zh-CN");
  assert.match(textOf(page!.all("service-names-gap")[0]!), /^来自 Cloudflare 的域名。未知。服务器给出的原因：a_later_reason/);
});

test("the doubts about a tunnel and an address stand under their own path", async () => {
  await show(ok(way({ doubt: ["tunnel_not_proxied", "address_withheld", "a_later_doubt"] })));
  const doubts = page!.all("service-doubt").map(textOf);
  assert.equal(doubts.length, 3);
  assert.match(doubts[0]!, /its proxy is off, so this way may not work/);
  assert.match(doubts[2]!, /Doubt given by the server: a_later_doubt/);
});
