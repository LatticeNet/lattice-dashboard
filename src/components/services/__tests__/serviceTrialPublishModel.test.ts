import assert from "node:assert/strict";
import test from "node:test";

import {
  buildTrialProposalPayload,
  canTrialService,
  defaultLoopbackPort,
  formatLocalCheckTarget,
  placementCpuQuotaPct,
  placementMemoryMaxMb,
  remainingTrialSeconds,
  showsTrialStrip,
  trialRemainingPercent,
  validateTrialUnitName,
} from "../serviceTrialModel.ts";
import { buildPublishProposalPayload, isValidPublishHostname } from "../servicePublishModel.ts";

test("unit guard refuses empty, invalid, and protected systemd units", () => {
  assert.equal(validateTrialUnitName(""), "empty");
  assert.equal(validateTrialUnitName("   "), "empty");
  assert.equal(validateTrialUnitName("lattice-agent.service"), "protected");
  assert.equal(validateTrialUnitName("ssh.service"), "protected");
  assert.equal(validateTrialUnitName("sshd.service"), "protected");
  assert.equal(validateTrialUnitName("worker"), "invalid");
  assert.equal(validateTrialUnitName("../evil.service"), "invalid");
  assert.equal(validateTrialUnitName("worker@2.service"), null);
  assert.equal(validateTrialUnitName("bark-server.service"), null);

  assert.equal(canTrialService({ supervisor: "systemd", name: "bark-server.service", balance: "ok" }), true);
  assert.equal(canTrialService({ supervisor: "systemd", name: "sshd.service", balance: "ok" }), false);
  assert.equal(canTrialService({ supervisor: "compose", name: "web.service", balance: "ok" }), false);
  assert.equal(canTrialService({ supervisor: "systemd", name: "bark-server.service", balance: "gone" }), false);
});

test("showsTrialStrip hides promoted or absent trials and shows pending, active, reverted, failed", () => {
  assert.equal(showsTrialStrip(undefined), false);
  assert.equal(
    showsTrialStrip({ trial_id: "t1", approval_id: "a1", status: "promoted", mode: "unit", trial_sec: 180 }),
    false,
  );
  for (const status of ["pending_approval", "active", "reverted", "failed"] as const) {
    assert.equal(
      showsTrialStrip({ trial_id: "t1", approval_id: "a1", status, mode: "dropin", trial_sec: 180 }),
      true,
      status,
    );
  }
});

test("remainingTrialSeconds and trialRemainingPercent count down cleanly and clamp at zero", () => {
  const expiresAt = "2026-12-24T10:03:00Z";
  const active = { status: "active" as const, trial_sec: 180, expires_at: expiresAt };
  assert.equal(remainingTrialSeconds(active, Date.parse("2026-12-24T10:00:30Z")), 150);
  assert.equal(trialRemainingPercent(active, Date.parse("2026-12-24T10:01:30Z")), 50);
  assert.equal(remainingTrialSeconds(active, Date.parse("2026-12-24T10:05:00Z")), 0);
  assert.equal(remainingTrialSeconds({ status: "pending_approval", expires_at: expiresAt }, Date.parse("2026-12-24T10:00:00Z")), null);
});

test("buildTrialProposalPayload handles runtime numbers from type=number inputs without throwing", () => {
  // Vue hands back numbers on type="number" inputs (`memoryMaxMb: 512`, `cpuQuotaPct: 150`, `trialSec: 240`, `checkPort: 7001`).
  const res = buildTrialProposalPayload({
    nodeId: "node_idle1",
    unit: "bark-server.service",
    mode: "dropin",
    memoryMaxMb: 512,
    cpuQuotaPct: 150,
    trialSec: 240,
    checkKind: "http",
    checkPort: 7001,
    checkPath: "/ping",
    reason: "  tune worker limits ",
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.deepEqual(res.payload, {
      node_id: "node_idle1",
      unit: "bark-server.service",
      mode: "dropin",
      memory_max_mb: 512,
      cpu_quota_pct: 150,
      trial_sec: 240,
      local_check: { kind: "http", port: 7001, path: "/ping" },
      reason: "tune worker limits",
    });
  }

  // Default trial_sec is 180 when left blank; out-of-range values fail cleanly.
  const blankSec = buildTrialProposalPayload({
    nodeId: "n1",
    unit: "worker.service",
    mode: "unit",
    execStart: "/usr/local/bin/worker",
    trialSec: "",
    checkKind: "none",
  });
  assert.equal(blankSec.ok, true);
  if (blankSec.ok) assert.equal(blankSec.payload.trial_sec, 180);

  assert.deepEqual(
    buildTrialProposalPayload({
      nodeId: "n1",
      unit: "worker.service",
      mode: "unit",
      execStart: "/usr/local/bin/worker",
      trialSec: 15,
      checkKind: "none",
    }),
    { ok: false, error: "invalid_trial_sec" },
  );
  assert.deepEqual(
    buildTrialProposalPayload({
      nodeId: "n1",
      unit: "worker.service",
      mode: "dropin",
      checkKind: "none",
    }),
    { ok: false, error: "missing_dropin_spec" },
  );
});

test("placement prefill helpers and loopback check formatting", () => {
  assert.equal(placementMemoryMaxMb(1024), 1024);
  assert.equal(placementMemoryMaxMb("512"), 512);
  assert.equal(placementMemoryMaxMb(""), undefined);
  assert.equal(placementCpuQuotaPct(1.5), 150);
  assert.equal(placementCpuQuotaPct("2"), 200);
  assert.equal(placementCpuQuotaPct(0), undefined);
  assert.equal(defaultLoopbackPort({ ports: ["udp/0.0.0.0:51820", "tcp/127.0.0.1:7001"] }), 7001);
  assert.equal(formatLocalCheckTarget({ kind: "http", port: 7001, path: "/ping" }), "http://127.0.0.1:7001/ping");
  assert.equal(formatLocalCheckTarget({ kind: "tcp", port: 9000 }), "tcp://127.0.0.1:9000");
});

test("buildPublishProposalPayload validates FQDNs, fronts, access modes, and health paths", () => {
  assert.equal(isValidPublishHostname("push.example.org"), true);
  assert.equal(isValidPublishHostname("sub.api-2.example.co.uk"), true);
  assert.equal(isValidPublishHostname("localhost"), false);
  assert.equal(isValidPublishHostname("https://push.example.org"), false);
  assert.equal(isValidPublishHostname("*.example.org"), false);
  assert.equal(isValidPublishHostname("198.51.100.7"), false);

  const ok = buildPublishProposalPayload({
    serviceId: "service:n1/systemd/bark-server.service",
    hostname: "  Push.Example.Org ",
    front: "caddy",
    accessMode: "bearer_header",
    bearerSecretRef: "sec_bark_token",
    dnsMode: "manual_diff",
    healthPath: "/ping",
    reason: "expose push gateway",
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.deepEqual(ok.payload, {
      service_id: "service:n1/systemd/bark-server.service",
      hostname: "push.example.org",
      front: "caddy",
      access_mode: "bearer_header",
      bearer_secret_ref: "sec_bark_token",
      dns_mode: "manual_diff",
      health_path: "/ping",
      reason: "expose push gateway",
    });
  }

  assert.deepEqual(
    buildPublishProposalPayload({
      serviceId: "service:n1/systemd/bark-server.service",
      hostname: "bad host",
      front: "nginx",
      accessMode: "public",
      dnsMode: "auto",
      healthPath: "no-leading-slash",
    }),
    { ok: false, error: "hostname_invalid" },
  );

  assert.deepEqual(
    buildPublishProposalPayload({
      serviceId: "service:n1/systemd/bark-server.service",
      hostname: "ok.example.org",
      front: "nginx",
      accessMode: "public",
      dnsMode: "auto",
      healthPath: "relative",
    }),
    { ok: false, error: "invalid_health_path" },
  );
});
