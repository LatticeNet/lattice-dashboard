import assert from "node:assert/strict";
import { test } from "node:test";

import type { FleetService, ServiceFirewall, ServiceHop, ServicePath, ServiceReachedBy } from "@/lib/api";

import en from "../../../i18n/locales/en/servicePage.ts";
import zh from "../../../i18n/locales/zh-CN/servicePage.ts";
import {
  ACCESS_STATES,
  NOT_VISIBLE,
  PATH_ENDS,
  PAGE_REASONS,
  DOUBTS,
  PLANNED_VERDICTS,
  RECORD_REASONS,
  PORT_VERDICTS,
  SOURCES,
  asksDecision,
  certificateLeft,
  columnsOf,
  isAnyProxied,
  ownDoubts,
  drawnPaths,
  isOld,
  notVisible,
  placeSteps,
  portRows,
  portVerdict,
  reasonGroup,
  sectionView,
  showsCertificates,
  showsGate,
} from "../servicePageModel.ts";

const BARK = "service:n1/systemd/bark-server.service";
const NGINX = "service:n1/systemd/nginx.service";
const AT = "2026-12-24T09:29:20Z";
const NOW = Date.parse("2026-12-24T09:30:00Z");

const service = (over: Partial<FleetService> = {}): FleetService => ({
  id: BARK,
  node_id: "n1",
  node_name: "edge-02",
  name: "bark-server.service",
  title: "Bark",
  kind: "bark",
  category: "app",
  system: false,
  supervisor: "systemd",
  health: "running",
  ports: ["tcp/127.0.0.1:7001"],
  exposure: "local",
  ownership: "observed",
  links: [],
  ...over,
});
const front: ServiceHop[] = [
  { kind: "service", id: NGINX, label: "nginx", listen: "443", how: "configured", at: AT },
  { kind: "service", id: BARK, port: 7001, how: "configured", at: AT },
];
const named = (over: Partial<ServicePath> = {}, machine: Partial<ServiceHop> = { reason: "dns_not_read" }): ServicePath => ({
  name: "push.example.org",
  end: "service",
  hops: [{ kind: "name", label: "push.example.org" }, { kind: "machine", id: "n1", label: "edge-02", ...machine }, ...front],
  ...over,
});
const reached = (paths: ServicePath[], over: Partial<ServiceReachedBy> = {}): ServiceReachedBy => ({ state: "ok", paths, ...over });

test("a section never claims more than the server said", () => {
  assert.deepEqual(sectionView({ state: "none" }), { state: "none", reason: undefined });
  assert.deepEqual(sectionView({ state: "refused", scope: "monitor:read" }), { state: "refused", scope: "monitor:read" });
  assert.deepEqual(sectionView({ state: "not_known", reason: "node_silent" }), { state: "not_known", reason: "node_silent" });
  assert.deepEqual(sectionView({ state: "ok" }, false), { state: "not_known" }, "an empty list without none is not none");
  assert.deepEqual(sectionView(undefined), { state: "not_known", reason: undefined, code: undefined }, "a section that was left out");
  assert.deepEqual(sectionView({ state: "a_later_state", reason: "node_silent" }), { state: "not_known", reason: "node_silent", code: "a_later_state" });
});

test("what is not visible is said also when the server left it out", () => {
  assert.deepEqual(notVisible("reached", undefined), ["clients", "other_fronts"]);
  assert.deepEqual(notVisible("reaches", { state: "none", not_visible: [] }), ["outgoing"]);
  assert.deepEqual(notVisible("firewall", { state: "ok", not_visible: ["provider_firewall", "a_later_code"] }), ["provider_firewall", "a_later_code"]);
});

test("only the step that nobody saw is a gap; the others are drawn as in any path", () => {
  const [path] = drawnPaths(reached([named()]), service());
  assert.deepEqual(path!.steps.map((step) => [step.label, step.at, step.source?.how, step.gap, step.self]), [
    ["push.example.org", undefined, undefined, undefined, false],
    ["edge-02", undefined, undefined, "dns_not_read", false],
    ["nginx", ":443", "configured", undefined, false],
    ["Bark", ":7001", "configured", undefined, true],
  ]);
  const [imported] = drawnPaths(reached([named({}, { how: "cloudflare", at: AT })]), service());
  assert.deepEqual(imported!.steps[1]!.source, { how: "cloudflare", at: AT, within_s: undefined });
  assert.deepEqual(imported!.steps.slice(2), path!.steps.slice(2));
});

test("what a path is keyed by does not move when another one comes before it, and twins stay apart", () => {
  const keys = (paths: ServicePath[]) => drawnPaths(reached(paths), service()).map((path) => path.key);
  const first = named();
  const other = { ...named(), name: "bark.example.org" };
  const [before] = keys([first]);
  assert.equal(keys([other, first])[1], before);
  assert.equal(new Set(keys([first, first, other])).size, 3);
  assert.equal(keys([named({}, { how: "cloudflare", at: AT })])[0], before, "how a step is known is not what it is");
});

test("a step without a source and without a reason is still a gap, and an unknown code is handed on", () => {
  const gap = (machine: Partial<ServiceHop>) => drawnPaths(reached([named({}, machine)]), service())[0]!.steps[1]!.gap;
  assert.equal(gap({}), "");
  assert.equal(gap({ reason: "a_later_reason" }), "a_later_reason");
  assert.equal(reasonGroup("a_later_reason"), undefined);
  assert.equal(reasonGroup("dns_not_read"), "page");
  assert.equal(reasonGroup("node_silent"), "service");
});

test("a path that does not get to a service says where it stops and why", () => {
  const [path] = drawnPaths(reached([named({ end: "nowhere", reason: "tunnel_down", hops: [{ kind: "name", label: "old.example.org" }] })]), service());
  assert.deepEqual(path!.steps.map((step) => [step.kind, step.end, step.gap]), [["name", undefined, undefined], ["end", "nowhere", "tunnel_down"]]);
  assert.equal(drawnPaths(reached([named({ end: "machine", hops: [] })]), service())[0]!.steps[0]!.gap, "");
});

test("a machine that may not be read has no name, and what leads on from it is not called known", () => {
  const paths = drawnPaths(reached([named({ hops: [{ kind: "name", label: "push.example.org" }, { kind: "hidden" }, front[1]!] })], { machines: [{ kind: "hidden" }] }), service());
  assert.deepEqual([paths[0]!.steps[1]!.kind, paths[0]!.steps[1]!.label], ["hidden", ""]);
  assert.equal(paths[1]!.title, "");
  assert.equal(paths[1]!.steps[1]!.source, undefined);
});

test("forwarded ports and VPN lines are ways like the names, after them", () => {
  const paths = drawnPaths(
    reached([named()], {
      forwards: [{ protocol: "tcp", host: "2001:db8::7", external_port: 20001, port: 7001, how: "stated" }],
      machines: [{ id: "n2", label: "relay-02", lines: 3, how: "configured", at: AT }],
    }),
    service(),
  );
  assert.deepEqual(paths.map((path) => path.title), ["push.example.org", "[2001:db8::7]:20001", "relay-02"]);
  assert.deepEqual(paths[1]!.steps.map((step) => [step.at, step.source?.how, step.self]), [[undefined, undefined, false], [":7001", "stated", true]]);
  assert.equal(paths[2]!.steps[0]!.lines, 3);
  assert.deepEqual(drawnPaths({ state: "refused", paths: [named()] }, service()), []);
});

test("the service stands in the last column under every path that gets there", () => {
  const paths = drawnPaths(reached([named(), named({ name: undefined, hops: front }), named({ end: "machine", reason: "no_rule", hops: named().hops.slice(0, 2) })]), service());
  const columns = columnsOf(paths);
  assert.equal(columns, 4);
  assert.deepEqual(placeSteps(paths[0]!.steps, columns), [1, 2, 3, 4].map((at) => ({ at, span: 1 })));
  assert.deepEqual(placeSteps(paths[1]!.steps, columns), [{ at: 1, span: 3 }, { at: 4, span: 1 }]);
  assert.deepEqual(placeSteps(paths[2]!.steps, columns), [{ at: 1, span: 1 }, { at: 2, span: 1 }, { at: 3, span: 2 }], "an end is where the path stops, not where the service is");
  assert.deepEqual(placeSteps(paths[1]!.steps.slice(1), 1), [{ at: 1, span: 1 }]);
});

test("what a proxy may do is said once for all paths, and any other doubt under its own path", () => {
  const paths = drawnPaths(reached([named({ doubt: ["proxied"] }), named({ doubt: ["proxied", "front_not_running", "a_later_doubt"] }), named()]), service());
  assert.equal(isAnyProxied(paths), true);
  assert.equal(isAnyProxied(paths.slice(2)), false);
  assert.deepEqual(paths.map(ownDoubts), [[], ["front_not_running", "a_later_doubt"], []]);
});

test("an age is said unasked only when it is old for its source", () => {
  const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
  assert.equal(isOld({ how: "configured", at: ago(3) }, NOW), false);
  assert.equal(isOld({ how: "configured", at: ago(11) }, NOW), true);
  assert.equal(isOld({ how: "cloudflare", at: ago(20) }, NOW), false);
  assert.equal(isOld({ how: "cloudflare", at: ago(46) }, NOW), true);
  assert.equal(isOld({ how: "seen", at: ago(300), within_s: 21600 }, NOW), true, "the report is old, however long before it the handshake may be");
  assert.equal(isOld({ how: "stated" }, NOW), false);
});

/* ------------------------------- ports ------------------------------- */

const rule = { id: "r1", action: "allow", protocol: "tcp", ports: ["443"], remote: "any" };
const firewall = (over: Partial<ServiceFirewall> = {}): ServiceFirewall => ({ state: "ok", managed: true, default: "drop", ...over });

test("forty ports with one answer are one row, and one with another answer stands apart", () => {
  const ports = Array.from({ length: 40 }, (_, index) => `tcp/0.0.0.0:${20000 + 2 * index}`);
  const answers = ports.map((listen, index) => ({ listen, applies: "yes", rules: index === 5 ? [rule] : [] }));
  const rows = portRows(service({ ports }), firewall({ listeners: answers }));
  assert.deepEqual(rows.map((row) => row.ports.length).sort((a, b) => a - b), [1, 39]);
  assert.deepEqual(rows.find((row) => row.ports.length === 1)!.ports, ["20010"]);
});

test("the widest reach leads, an IPv6 address stays whole, and an entry that does not read is kept", () => {
  const rows = portRows(service({ ports: ["tcp/127.0.0.1:7001", "tcp/[2001:db8::7]:443", "tcp/0.0.0.0:80", "odd"] }), undefined);
  assert.deepEqual(rows.map((row) => [row.address, row.ports, row.reach]), [
    ["odd", [], undefined],
    ["tcp/0.0.0.0", ["80"], "any"],
    ["tcp/[2001:db8::7]", ["443"], "public"],
    ["tcp/127.0.0.1", ["7001"], "local"],
  ]);
});

test("each answer of the firewall has its own sentence, and none is made up", () => {
  const verdict = (listener: object | undefined, over: Partial<ServiceFirewall> = {}) => {
    const wall = firewall({ ...over, listeners: listener ? [{ listen: "tcp/0.0.0.0:443", applies: "yes", ...listener }] : [] });
    return portVerdict(portRows(service({ ports: ["tcp/0.0.0.0:443"] }), wall)[0]!, wall);
  };
  assert.deepEqual(verdict({ rules: [rule] }), { verdict: "rules" });
  assert.deepEqual(verdict({}), { verdict: "noRuleDrop" });
  assert.deepEqual(verdict({}, { default: "accept" }), { verdict: "noRuleAccept" });
  assert.deepEqual(verdict({}, { default: undefined }), { verdict: "noRuleUnknown" });
  assert.deepEqual(verdict({ applies: "no", reason: "loopback" }), { verdict: "loopback" });
  assert.deepEqual(verdict({ applies: "not_known", reason: "container" }), { verdict: "container" });
  assert.deepEqual(verdict({ applies: "no", reason: "not_managed" }, { managed: false }), { verdict: "notManaged" });
  assert.deepEqual(verdict({ applies: "not_known", reason: "a_later_reason" }), { verdict: "notKnown", reason: "a_later_reason" });
  assert.deepEqual(verdict({ applies: "a_later_answer", reason: "a_later_reason" }), { verdict: "notKnown", reason: "a_later_reason", applies: "a_later_answer" });
  assert.deepEqual(verdict({ rules: [rule] }, { managed: undefined }), { verdict: "notKnown" }, "whose firewall it is was not said");
  assert.deepEqual(verdict({ rules: [rule] }, { managed: false }), { verdict: "notManaged" });
  assert.deepEqual(verdict(undefined), { verdict: "notSaid" }, "a port the server did not answer for");
});

/* ------------------------------ sections ----------------------------- */

test("a section is left out only when it is known to be empty and has no place there", () => {
  const item = { service: service(), as_of: AT };
  assert.equal(showsGate({ ...item, ssh_gate: { state: "none" } }), false);
  assert.equal(showsGate({ ...item, ssh_gate: { state: "refused", scope: "sshguard:read" } }), true);
  assert.equal(showsGate({ ...item, ssh_gate: { state: "ok", ports: [7001] } }), true);
  assert.equal(showsGate({ service: service({ kind: "sshd" }), ssh_gate: { state: "none" } }), true);
  assert.equal(showsCertificates({ ...item, certificates: { state: "none" }, reached_by: { state: "none" } }), false);
  assert.equal(showsCertificates({ ...item, certificates: { state: "none" }, reached_by: reached([named()]) }), true, "nginx is in front");
  assert.equal(showsCertificates({ service: service({ ports: ["udp/0.0.0.0:53"] }), certificates: { state: "none" } }), false);
  assert.equal(showsCertificates({ service: service({ ports: ["tcp/0.0.0.0:443"] }), certificates: { state: "none" } }), true);
  assert.equal(showsCertificates({ ...item, certificates: { state: "not_known" } }), true);
});

test("only what asks for a decision moves the signature up", () => {
  assert.deepEqual((["drifted", "gone", "returned", "ok", "undeclared", "unknown"] as const).map((balance) => asksDecision({ balance })), [true, true, true, false, false, false]);
});

test("days are whole, and a certificate that has not two weeks left is loud", () => {
  const left = (days: number) => certificateLeft({ not_after: new Date(NOW + days * 86_400_000).toISOString() }, NOW);
  assert.deepEqual(left(62), { days: 62, expired: false, tone: "default" });
  assert.deepEqual(left(13), { days: 13, expired: false, tone: "warning" });
  assert.deepEqual(left(-1.5), { days: 1, expired: true, tone: "destructive" });
  assert.deepEqual(left(-0.5), { days: 0, expired: true, tone: "destructive" });
  assert.equal(certificateLeft({}, NOW), undefined);
});

test("every code the console says it knows has a sentence in both languages", () => {
  for (const [locale, { servicePage: page }] of Object.entries({ en, zh })) {
    const has = (group: object, codes: readonly string[]) => codes.forEach((code) => assert.equal(typeof (group as Record<string, unknown>)[code], "string", `${locale}: ${code}`));
    has(page.source, SOURCES);
    has(page.reason, PAGE_REASONS);
    has(page.recordReason, RECORD_REASONS);
    has(page.doubt, DOUBTS);
    has(page.end, PATH_ENDS);
    has(page.access, ACCESS_STATES);
    has(page.notVisible, NOT_VISIBLE);
    has(page.ports, PORT_VERDICTS);
    has(page.ports.plan, PLANNED_VERDICTS);
  }
});
