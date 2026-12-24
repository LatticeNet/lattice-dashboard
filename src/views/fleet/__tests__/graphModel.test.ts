import assert from "node:assert/strict";
import test from "node:test";

import {
  countDriftByReason,
  currencyMinorDigits,
  distinctKinds,
  distinctScopes,
  filterGraphEdges,
  filterGraphEntities,
  formatMinorCurrency,
  parseGraphTab,
  summarizeCostsByCurrency,
  totalEntityCount,
} from "../graphModel.ts";

test("parseGraphTab accepts known tabs and falls back to entities", () => {
  assert.equal(parseGraphTab("drift"), "drift");
  assert.equal(parseGraphTab(["costs"]), "costs");
  assert.equal(parseGraphTab("unknown"), "entities");
  assert.equal(parseGraphTab(undefined), "entities");
});

test("formatMinorCurrency honors per-currency minor digits (JPY 0, USD/CNY 2, KWD 3)", () => {
  assert.equal(currencyMinorDigits("JPY"), 0);
  assert.equal(currencyMinorDigits("USD"), 2);
  assert.equal(currencyMinorDigits("KWD"), 3);
  assert.equal(formatMinorCurrency(88000, "cny"), "CNY 880.00");
  assert.equal(formatMinorCurrency(35425, "USD"), "USD 354.25");
  assert.equal(formatMinorCurrency(1500, "JPY"), "JPY 1,500");
  assert.equal(formatMinorCurrency(12345, "KWD"), "KWD 12.345");
  assert.equal(totalEntityCount({ node: 33, service: 90, cert: 12 }, 50), 135);
});

test("filterGraphEntities matches kind, scope, labels, and text", () => {
  const entities = [
    {
      id: "service:node-hk/nginx",
      kind: "service",
      name: "nginx",
      scope: "team-b",
      labels: { process: "nginx", service_kind: "nginx" },
      origin: "observed",
      source: "agent:node-hk/services",
      observed_at: "2026-12-01T00:00:00Z",
    },
    {
      id: "cert:node-eb/ab12",
      kind: "cert",
      name: "notes.example.com",
      scope: "team-a",
      origin: "observed",
      source: "agent:node-eb/certs",
      observed_at: "2026-12-01T00:00:00Z",
    },
  ];
  assert.deepEqual(distinctKinds(entities), ["cert", "service"]);
  assert.deepEqual(distinctScopes(entities), ["team-a", "team-b"]);
  assert.equal(filterGraphEntities(entities, { kind: "cert" }).length, 1);
  assert.equal(filterGraphEntities(entities, { scope: "team-b" }).length, 1);
  assert.equal(filterGraphEntities(entities, { query: "notes" }).length, 1);
  assert.equal(filterGraphEntities(entities, { query: "nginx" }).length, 1);
});

test("filterGraphEdges and drift/cost helpers summarize cleanly", () => {
  const edges = [
    {
      from: "service:node-hk/nginx",
      to: "service:node-hk/xray",
      rel: "proxies_to",
      origin: "observed",
      source: "agent:node-hk/services",
      observed_at: "2026-12-01T00:00:00Z",
    },
    {
      from: "cert:node-eb/ab12",
      to: "node:node-eb",
      rel: "terminates_tls",
      origin: "observed",
      source: "agent:node-eb/certs",
      observed_at: "2026-12-01T00:00:00Z",
    },
  ];
  assert.equal(filterGraphEdges(edges, { rel: "proxies_to" }).length, 1);
  assert.equal(filterGraphEdges(edges, { query: "xray" }).length, 1);

  const driftCounts = countDriftByReason([
    { entity: "e1", key: "socket.skmem", reason: "mismatch" },
    { entity: "e2", key: "tls.not_after", reason: "expired" },
    { entity: "e3", key: "socket.skmem", reason: "mismatch" },
  ]);
  assert.deepEqual(driftCounts, { mismatch: 2, expired: 1, missing_observed: 0 });

  const totals = summarizeCostsByCurrency([
    { entity: "node:old", period: "2026-11", amount_minor: 9999, currency: "USD", basis: "invoice", source: "op", updated_at: "" },
    { entity: "node:a", period: "2026-12", amount_minor: 1000, currency: "usd", basis: "declared", source: "op", updated_at: "" },
    { entity: "node:b", period: "2026-12", amount_minor: 500, currency: "USD", basis: "declared", source: "op", updated_at: "" },
    { entity: "node:b", period: "2026-12", amount_minor: 700, currency: "USD", basis: "estimate", source: "aws", updated_at: "" },
    { entity: "node:c", period: "2026-12", amount_minor: 88000, currency: "CNY", basis: "declared", source: "op", updated_at: "" },
  ]);
  assert.deepEqual(totals, [
    { period: "2026-12", currency: "CNY", basis: "declared", total_minor: 88000, line_count: 1 },
    { period: "2026-12", currency: "USD", basis: "declared", total_minor: 1500, line_count: 2 },
    { period: "2026-12", currency: "USD", basis: "estimate", total_minor: 700, line_count: 1 },
  ]);
});
