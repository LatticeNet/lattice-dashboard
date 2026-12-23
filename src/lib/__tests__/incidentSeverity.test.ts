import assert from "node:assert/strict";
import test from "node:test";

import {
  CRITICAL_ALERT_EVENTS,
  ESCALATING_KINDS,
  HELD_KINDS,
  INCIDENT_KINDS,
  RAISED_KINDS,
  eventSeverity,
  incidentSeverity,
  reachEscalates,
  ruleIncidentReach,
  ruleRoutes,
} from "../incidentSeverity.ts";

// lattice-server incidents.go (incidentKinds) at a108: node.offline and
// service.down are critical, monitor.down and agent.stalled warnings; design 29
// D13 adds path.degraded as a warning, recovered by path.recovered. Design 35
// S2 adds a missing protection as critical, and services and certificates as
// warnings; S3 adds what differs from a signature, and a port nobody signed.
test("the table mirrors the server's incident kinds", () => {
  assert.deepEqual(INCIDENT_KINDS, [
    "node.offline",
    "service.down",
    "monitor.down",
    "agent.stalled",
    "path.degraded",
    "policy.changed",
    "control.lost",
    "service.failed",
    "service.crash_loop",
    "cert.renewal_failing",
    "ledger.drift",
    "exposure.unexpected",
  ]);
  assert.deepEqual(ESCALATING_KINDS, ["node.offline", "service.down", "control.lost"]);
  assert.deepEqual(HELD_KINDS, ["monitor.down", "agent.stalled", "path.degraded", "policy.changed", "service.failed", "service.crash_loop", "ledger.drift", "exposure.unexpected"]);
  assert.deepEqual(RAISED_KINDS, ["cert.renewal_failing"]);
});

test("path.degraded is a warning quiet hours hold; its recovery takes its severity; nothing reaches a fallback (D13)", () => {
  assert.equal(eventSeverity("path.degraded"), "warning");
  assert.equal(eventSeverity("path.recovered"), "warning");
  assert.equal(CRITICAL_ALERT_EVENTS.includes("path.degraded"), false);
  assert.deepEqual(ruleIncidentReach(["path.degraded", "path.recovered"]), { critical: [], raised: [], warning: ["path.degraded"] });
});

test("a recovery takes its incident's severity, and other events are warnings", () => {
  assert.equal(eventSeverity("node.online"), "critical");
  assert.equal(eventSeverity("service.recovered"), "critical");
  assert.equal(eventSeverity("monitor.recovered"), "warning");
  assert.equal(eventSeverity("agent.recovered"), "warning");
  assert.equal(eventSeverity("control.restored"), "critical");
  for (const recovery of ["service.fixed", "service.stable", "cert.renewed", "ledger.balanced", "exposure.closed"]) assert.equal(eventSeverity(recovery), "warning");
  assert.equal(eventSeverity("ssh.compromise_suspected"), "critical");
  assert.equal(eventSeverity("inventory.renewal"), "warning");
});

// notify_channel_fallback.go notifyCriticalEventList, in its order.
test("a channel's fallback carries the critical opening events", () => {
  assert.deepEqual(CRITICAL_ALERT_EVENTS, ["node.offline", "service.down", "control.lost", "ssh.compromise_suspected"]);
});

test("rule routing matches the server: empty and * route everything", () => {
  assert.equal(ruleRoutes([], "node.offline"), true);
  assert.equal(ruleRoutes(["*"], "monitor.down"), true);
  assert.equal(ruleRoutes(["monitor.down"], "node.offline"), false);
});

test("a rule's reach splits what it re-sends from what quiet hours hold", () => {
  assert.deepEqual(ruleIncidentReach(["monitor.down", "node.offline", "inventory.renewal"]), { critical: ["node.offline"], raised: [], warning: ["monitor.down"] });
  assert.deepEqual(ruleIncidentReach(["monitor.down", "monitor.recovered"]), { critical: [], raised: [], warning: ["monitor.down"] });
  assert.deepEqual(ruleIncidentReach(["*"]), { critical: ESCALATING_KINDS, raised: RAISED_KINDS, warning: HELD_KINDS });
  assert.deepEqual(ruleIncidentReach(["ssh.login"]), { critical: [], raised: [], warning: [] });
});

test("a server that opens fewer kinds is promised no message for the others", () => {
  const older = new Set(["node.offline", "service.down", "monitor.down", "agent.stalled", "path.degraded"]);
  assert.deepEqual(
    ruleIncidentReach(["*"], (kind) => older.has(kind)),
    { critical: ["node.offline", "service.down"], raised: [], warning: ["monitor.down", "agent.stalled", "path.degraded"] },
  );
});

test("an incident's severity is its record's, else its kind's", () => {
  assert.equal(incidentSeverity({ kind: "monitor.down", severity: "critical" }), "critical");
  assert.equal(incidentSeverity({ kind: "node.offline" }), "critical");
  assert.equal(incidentSeverity({ kind: "agent.stalled", severity: "info" }), "warning");
  // A certificate in use, close to its end, on a kind that opens as a warning.
  assert.equal(incidentSeverity({ kind: "cert.renewal_failing", severity: "critical" }), "critical");
});

// incidents.go: a certificate in use turns critical five days before it
// expires. That message ignores quiet hours, and it is re-sent.
test("a rule for certificates can re-send, and is not promised that quiet hours hold everything", () => {
  const certificates = ruleIncidentReach(["cert.renewal_failing"]);
  assert.deepEqual(certificates, { critical: [], raised: ["cert.renewal_failing"], warning: [] });
  assert.equal(reachEscalates(certificates), true);
  assert.equal(reachEscalates(ruleIncidentReach(["node.offline"])), true);
  assert.equal(reachEscalates(ruleIncidentReach(["service.failed", "monitor.down"])), false);
});
