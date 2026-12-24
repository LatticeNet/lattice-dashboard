import assert from "node:assert/strict";
import { test } from "node:test";

import type { Incident, IncidentAffected } from "../../../lib/api/types.ts";
import { TRANSIENT_VIEW_KEYS } from "../../../router/viewMemory.ts";
import {
  activeIncidentsQuery,
  affectsNames,
  attentionAdvice,
  attentionClaim,
  attentionTarget,
  marksNotice,
  readAttention,
  serviceMarks,
  serviceListTarget,
  serviceRowTarget,
  splitUser,
  unexpectedServices,
  type Attention,
} from "../attentionModel.ts";
import { forgetServicePages, noteNoServicePages } from "../../../components/services/serviceRoutes.ts";

const NGINX = "service:n1/systemd/nginx.service";
const CERT = "cert:n1/lineage/certbot/shop.example";

function incident(over: Partial<Incident> = {}): Incident {
  return {
    id: "inc_1",
    key: "k",
    kind: "service.failed",
    severity: "warning",
    state: "open",
    node_id: "n1",
    node_name: "edge-1",
    subject: "nginx.service on edge-1",
    subject_kind: "service",
    subject_id: NGINX,
    affects: { status: "unknown", items: [] },
    advice: "unit_failed",
    ...over,
  };
}

const control = (name: string, over: Partial<Incident> = {}) =>
  incident({ kind: "control.lost", severity: "critical", subject: `SSH knock gate on edge-1`, subject_kind: "control", subject_id: `control:n1/${name}`, advice: "gate_missing", ...over });
const certificate = (over: Partial<Incident> = {}) =>
  incident({ kind: "cert.renewal_failing", subject: "Certificate shop.example on edge-1", subject_kind: "certificate", subject_id: CERT, advice: "renewal_failed", ...over });
const service = (id: string, name: string): IncidentAffected => ({ kind: "service", name, id });
const host = (name: string): IncidentAffected => ({ kind: "hostname", name, id: NGINX });
const read = (over: Partial<Incident> = {}): Attention => readAttention(incident(over))!;

test("an incident without a readable subject has nothing to add, so its row stays as it was", () => {
  // A server from before the fields, or a kind without a subject.
  assert.equal(readAttention({ id: "i", key: "k", kind: "node.offline", severity: "critical", state: "open" }), undefined);
  // A caller who may not read it: the server clears the subject and still answers affects "unknown".
  assert.equal(readAttention(incident({ subject: "edge-1", subject_kind: undefined, subject_id: undefined })), undefined);
  // A subject kind from a later server.
  assert.equal(readAttention(incident({ subject_kind: "tunnel" })), undefined);
});

test("the name is the subject without its node, whatever the node is called", () => {
  assert.equal(read().name, "nginx.service");
  assert.equal(read({ node_name: "web on call", subject: "nginx.service on web on call" }).name, "nginx.service");
  // Renamed since the text was written.
  assert.equal(read({ node_name: "edge-new" }).name, "nginx.service");
  assert.equal(readAttention(certificate())!.name, "shop.example");
  assert.equal(readAttention(control("knock-gate"))!.name, "knock-gate");
  assert.equal(read({ subject: "" }).name, "systemd/nginx.service");
});

test("the uid in front of a user unit or a process is told apart from a Compose project", () => {
  assert.deepEqual(splitUser("service:n1/systemd-user/1000/sync.service", "1000/sync.service"), { name: "sync.service", uid: "1000" });
  assert.deepEqual(splitUser("service:n1/process/0/relay", "0/relay"), { name: "relay", uid: "0" });
  assert.deepEqual(splitUser("service:n1/compose/2048/web", "2048/web"), { name: "2048/web" });
});

test("who depends on it: only the server's none says nobody, and named without a name is not known", () => {
  assert.deepEqual(read({ affects: { status: "none", items: [] } }).affects, { status: "none" });
  assert.deepEqual(read({ affects: { status: "unknown", items: [] } }).affects, { status: "unknown" });
  assert.deepEqual(read({ affects: { status: "named", items: [] } }).affects, { status: "unknown" });
  assert.deepEqual(read({ affects: { status: "later", items: [] } }).affects, { status: "unknown" });
  assert.equal(read({ affects: undefined }).affects, undefined);
});

test("three names are shown and the rest counted; a capability has words of its own", () => {
  const items = [host("git.example.org"), service("service:n1/process/0/relay", "0/relay"), { kind: "capability", name: "SSH login", id: "sshd" }, host("d.example.org"), host("e.example.org")];
  assert.deepEqual(affectsNames({ status: "named", items }), {
    shown: [{ name: "git.example.org" }, { name: "relay" }, { name: "SSH login", key: "capability.sshLogin" }],
    more: 2,
  });
  assert.equal(affectsNames({ status: "named", items: items.slice(0, 3) }).more, 0);
  // A capability the console has no words for, and a hostname that reads like one.
  assert.deepEqual(affectsNames({ status: "named", items: [{ kind: "capability", name: "print jobs", id: "cups" }, host("SSH login")] }).shown, [{ name: "print jobs" }, { name: "SSH login" }]);
});

test("the claim says what is wrong now, not what the incident opened as", () => {
  const claim = (over: Partial<Incident>) => attentionClaim(incident(over), read(over))?.key;
  assert.equal(claim({}), "claim.service_failedNamed");
  assert.equal(claim({ kind: "service.failed", advice: "crash_loop" }), "claim.service_crash_loopNamed");
  assert.equal(claim({ kind: "service.crash_loop", advice: "unit_failed" }), "claim.service_failedNamed");
  assert.equal(claim({ kind: "service.crash_loop", advice: "a_later_code" }), "claim.service_crash_loopNamed");
  // The core keeps its own claim.
  assert.equal(claim({ kind: "service.down" }), undefined);
});

test("a service that is not as signed says which of the three it is, and what differs", () => {
  const drift = (over: Partial<Incident>) => incident({ kind: "ledger.drift", ...over });
  const claim = (over: Partial<Incident>) => attentionClaim(drift(over), readAttention(drift(over))!)?.key;
  const advice = (over: Partial<Incident>) => attentionAdvice(drift(over), readAttention(drift(over))!);
  assert.equal(claim({ advice: "drifted" }), "claim.ledger_driftNamed");
  assert.equal(claim({ advice: "service_gone" }), "claim.ledger_driftGone");
  assert.equal(claim({ advice: "service_returned" }), "claim.ledger_driftReturned");
  assert.deepEqual(advice({ advice: "drifted", result: "listen,image" }), { key: "advice.driftedIn", fields: ["listen", "image"] });
  assert.deepEqual(advice({ advice: "drifted", result: "a_later_field" }), { key: "advice.drifted" });
  assert.deepEqual(advice({ advice: "service_gone" }), { key: "advice.service_gone" });
  assert.deepEqual(attentionTarget(readAttention(drift({ advice: "drifted" }))!, "n1"), serviceRowTarget("n1", NGINX));
});

test("an unexpected port is named with who can reach it, and marks its row", () => {
  const exposed = incident({ id: "inc_x", kind: "exposure.unexpected", advice: "port_unexpected", result: "tcp/0.0.0.0:8080, udp/127.0.0.1:53 and 2 more" });
  assert.equal(attentionClaim(exposed, readAttention(exposed)!)?.key, "claim.exposure_unexpectedNamed");
  assert.deepEqual(attentionAdvice(exposed, readAttention(exposed)!), {
    key: "advice.port_unexpectedOn",
    ports: { ports: [{ reach: "any", port: "8080" }, { reach: "local", port: "53/udp" }], more: 2 },
  });
  const bare = { ...exposed, result: "" };
  assert.deepEqual(attentionAdvice(bare, readAttention(bare)!), { key: "advice.port_unexpected" });
  assert.equal(serviceMarks([exposed]).get(NGINX)?.[0]?.unexpected, exposed.result);
  // Home counts what the list marks: an acknowledged one too, a resolved one not, and one service once.
  assert.deepEqual([...unexpectedServices([exposed, { ...exposed, id: "inc_y", state: "acknowledged" }, incident()])], [NGINX]);
  assert.equal(unexpectedServices([{ ...exposed, state: "resolved" }]).size, 0);
  assert.equal("unexpected" in serviceMarks([incident()]).get(NGINX)![0]!, false);
});

test("each protection has its claim, and one the console does not know falls back to the general one", () => {
  const claim = (name: string) => attentionClaim(control(name), readAttention(control(name))!)?.key;
  assert.equal(claim("knock-gate"), "claim.control_lostGate");
  assert.equal(claim("inbound-firewall"), "claim.control_lostFirewall");
  assert.equal(claim("disk-encryption"), undefined);
});

test("a certificate says how long is left, down to expired", () => {
  const claim = (days_left?: number) => attentionClaim(certificate(), readAttention(certificate({ days_left }))!);
  assert.deepEqual(claim(12), { key: "claim.cert_renewal_failingDays", params: { n: 12 } });
  assert.equal(claim(0)?.key, "claim.cert_renewal_failingToday");
  assert.equal(claim(-1)?.key, "claim.cert_renewal_failingExpired");
  assert.equal(claim(undefined)?.key, "claim.cert_renewal_failingNamed");
});

test("advice is a sentence of the console, with the reason when it says more than failed", () => {
  const advice = (over: Partial<Incident>) => attentionAdvice(incident(over), read(over));
  assert.deepEqual(advice({ result: "exit status 203" }), { key: "advice.unit_failedWith", reason: { kind: "exitCode", code: 203 } });
  assert.deepEqual(advice({ result: "oom-kill" }), { key: "advice.unit_failedWith", reason: { kind: "result", result: "oom-kill" } });
  assert.deepEqual(advice({ result: "exec-condition" }), { key: "advice.unit_failedWith", reason: { kind: "raw", text: "exec-condition" } });
  assert.deepEqual(advice({ result: "exit-code" }), { key: "advice.unit_failed" });
  assert.deepEqual(advice({ advice: "crash_loop", restarts: 140000 }), { key: "advice.crash_loopCount", params: { n: 140000 } });
  assert.deepEqual(advice({ advice: "crash_loop" }), { key: "advice.crash_loop" });
  assert.deepEqual(advice({ advice: "renewal_overdue" }), { key: "advice.renewal_overdue" });
  assert.equal(advice({ advice: undefined }), undefined);
});

test("an advice code the console does not know shows the server's text", () => {
  const over = { advice: "disk_full", detail: "The disk of edge-1 is full.", title: "Disk full" };
  assert.deepEqual(attentionAdvice(incident(over), read(over)), { text: "The disk of edge-1 is full." });
  assert.deepEqual(attentionAdvice(incident({ ...over, detail: undefined }), read(over)), { text: "Disk full" });
});

test("one link: a service to its page, a certificate to a service using it, the gate to SSH Guard", () => {
  assert.deepEqual(attentionTarget(read(), "n1"), { path: "/services/n1/systemd/nginx.service" });
  const used = certificate({ affects: { status: "named", items: [host("shop.example"), service(NGINX, "nginx.service")] } });
  assert.deepEqual(attentionTarget(readAttention(used)!, "n1"), serviceRowTarget("n1", NGINX));
  assert.deepEqual(attentionTarget(readAttention(certificate())!, "n1"), { name: "node-detail", params: { id: "n1" }, query: { view: "services", "services.row": CERT } }, "a certificate has no page");
  // "id:=" is an exact match: n1 must not list n10 as well.
  assert.deepEqual(attentionTarget(readAttention(control("knock-gate"))!, "n1"), { name: "network-ssh-guard", query: { q: "id:=n1" } });
  assert.deepEqual(attentionTarget(readAttention(control("inbound-firewall"))!, "n1"), { name: "node-detail", params: { id: "n1" }, query: { view: "network" } });
  assert.equal(attentionTarget(read(), undefined), undefined);
});

test("on a server without pages a service leads to its row in the list, as before", () => {
  noteNoServicePages();
  try {
    assert.deepEqual(serviceRowTarget("n1", NGINX), { name: "node-detail", params: { id: "n1" }, query: { view: "services", "services.row": NGINX } });
  } finally {
    forgetServicePages();
  }
  assert.deepEqual(serviceRowTarget("n1", NGINX), { path: "/services/n1/systemd/nginx.service" });
});

test("the row key of a link is not remembered as part of a page's view", () => {
  const target = serviceListTarget("n1", NGINX);
  for (const key of Object.keys("query" in target ? target.query : {})) {
    if (key !== "view") assert.ok(TRANSIENT_VIEW_KEYS.has(key), key);
  }
});

test("a row is marked while its incident is open, and by a certificate it uses", () => {
  const marks = serviceMarks([
    incident(),
    incident({ id: "inc_2", state: "acknowledged", subject: "db.service on edge-1", subject_id: "service:n1/systemd/db.service" }),
    incident({ id: "inc_3", state: "resolved", subject_id: "service:n1/systemd/old.service" }),
    incident({ id: "inc_4", state: "pending", subject_id: "service:n1/systemd/new.service" }),
    certificate({ id: "inc_5", affects: { status: "named", items: [host("shop.example"), service(NGINX, "nginx.service")] } }),
    control("knock-gate", { id: "inc_6" }),
  ]);
  assert.deepEqual([...marks.keys()].sort(), ["service:n1/systemd/db.service", NGINX]);
  assert.deepEqual(marks.get(NGINX)!.map((mark) => [mark.incidentId, mark.about, mark.acknowledged]), [
    ["inc_1", "service", false],
    ["inc_5", "certificate", false],
  ]);
  assert.equal(marks.get("service:n1/systemd/db.service")![0]!.acknowledged, true);
  assert.deepEqual(marks.get(NGINX)![0]!.to, { name: "monitoring", query: { view: "incidents", incident: "inc_1" } });
  assert.ok(TRANSIENT_VIEW_KEYS.has("incident"));
});

test("two users' units of one name lead to their own incidents", () => {
  const sync = (uid: number) => `service:n1/systemd-user/${uid}/sync.service`;
  const marks = serviceMarks([1000, 1001].map((uid) => incident({ id: `inc_${uid}`, subject: `${uid}/sync.service on edge-1`, subject_id: sync(uid) })));
  assert.deepEqual([1000, 1001].map((uid) => marks.get(sync(uid))![0]!.to.query.incident), ["inc_1000", "inc_1001"]);
});

test("the marks are read from every active incident, as many as the server returns", () => {
  assert.deepEqual(activeIncidentsQuery("n1"), { state: "open,acknowledged", node_id: "n1", limit: 2000 });
  assert.equal(activeIncidentsQuery().node_id, undefined);
});

test("a failed or old read of the incidents says so; one that is out or good says nothing", () => {
  assert.deepEqual((["failed", "stale", "loading", "refreshing", "observed", "idle"] as const).map(marksNotice), ["failed", "stale", undefined, undefined, undefined, undefined]);
});
