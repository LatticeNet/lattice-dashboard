import assert from "node:assert/strict";
import { test } from "node:test";

import type { TokenView } from "../../../lib/api/types.ts";
import { applyQuery, compileQuery } from "../../../lib/query/engine.ts";
import en from "../../../i18n/locales/en/orders.ts";
import { TOKEN_QUERY_EXAMPLES, TOKEN_QUERY_SAMPLES, endOrder, endlessBlockers, isNetwork, lifetimeFields, lowersRights, parseNetworks, tokenEnd, tokenQuerySchema, tokensOf } from "../tokenModel.ts";

const NOW = Date.now();
const DAY = 86_400_000;
const iso = (offset: number) => new Date(NOW + offset).toISOString();
const token = (over: Partial<TokenView>): TokenView => ({ id: "t", name: "t", actor_id: "u1", scopes: ["node:read"], server_allowlist: [], created_at: iso(-DAY), ...over });

test("a lifetime is hours; without an end it is the automation tier and no hours", () => {
  assert.deepEqual(lifetimeFields(30), { ttl_hours: 720 });
  assert.deepEqual(lifetimeFields(90), { ttl_hours: 2160 });
  assert.deepEqual(lifetimeFields("endless"), { tier: "automation" });
});

test("a scope that reaches root or new access keeps a token from being endless, by wildcard too", () => {
  assert.deepEqual(endlessBlockers(["node:read", "task:read"]), []);
  assert.deepEqual(endlessBlockers(["node:read", "task:run", "*", "terminal:*", "node:*"]), ["task:run", "*", "terminal:*"]);
});

test("networks: addresses and prefixes of both families, nothing else", () => {
  for (const good of ["198.51.100.7", "198.51.100.0/24", "0.0.0.0/0", "2001:db8::1", "2001:db8:51::/64", "::ffff:198.51.100.7"]) assert.equal(isNetwork(good), true, good);
  for (const bad of ["198.51.100", "198.51.100.256", "198.51.100.07", "198.51.100.0/33", "198.51.100.0/", "2001:db8::/129", "2001:::1", "example.net", "1:2", "198.51.100.0/24/2", "[::1]"]) assert.equal(isNetwork(bad), false, bad);
  assert.deepEqual(parseNetworks("198.51.100.0/24, 2001:db8::1\n198.51.100.0/24\n nope "), { networks: ["198.51.100.0/24", "2001:db8::1"], invalid: ["nope"] });
  assert.deepEqual(parseNetworks("  "), { networks: [], invalid: [] });
});

test("how a token ends: a zero time is no time, and an older server says nothing", () => {
  assert.equal(tokenEnd(token({})).kind, "unknown");
  assert.equal(tokenEnd(token({ revoked_at: "0001-01-01T00:00:00Z", expires_at: "0001-01-01T00:00:00Z" })).kind, "unknown");
  assert.equal(tokenEnd(token({ revoked_at: iso(-1) })).kind, "revoked");
  assert.equal(tokenEnd(token({ expires_at: iso(-1000) })).kind, "ended");
  assert.equal(tokenEnd(token({ expires_at: iso(2 * DAY) })).kind, "soon");
  assert.equal(tokenEnd(token({ expires_at: iso(20 * DAY) })).kind, "date");
  assert.deepEqual(tokenEnd(token({ no_expiry: true })), { kind: "endless", expected: false });
  assert.deepEqual(tokenEnd(token({ no_expiry: true, tier: "automation" })), { kind: "endless", expected: true });
});

test("the order by end: next to end first, endless after the dated, ended and revoked last", () => {
  const rows = [token({ id: "revoked", revoked_at: iso(-DAY) }), token({ id: "endless", no_expiry: true }), token({ id: "far", expires_at: iso(60 * DAY) }), token({ id: "near", expires_at: iso(DAY) }), token({ id: "ended", expires_at: iso(-DAY / 2) })];
  assert.deepEqual(rows.sort((a, b) => endOrder(a, NOW) - endOrder(b, NOW)).map((row) => row.id), ["near", "far", "endless", "ended", "revoked"]);
});

test("an account change concerns the tokens of that account that still work", () => {
  const rows = [token({ id: "a" }), token({ id: "b", actor_id: "u2" }), token({ id: "c", revoked_at: iso(-DAY) }), token({ id: "d", expires_at: iso(-DAY) })];
  assert.deepEqual(tokensOf(rows, "u1").map((row) => row.id), ["a"]);
});

test("rights are lowered by a scope that goes or by fewer machines, not by more of either", () => {
  const user = { scopes: ["node:read", "task:run"], server_allowlist: ["n1", "n2"] };
  assert.equal(lowersRights(user, ["node:read", "task:run", "audit:read"], ["n1", "n2", "n3"]), false);
  assert.equal(lowersRights(user, ["*"], []), false);
  assert.equal(lowersRights(user, ["node:read"], ["n1", "n2"]), true);
  assert.equal(lowersRights(user, ["node:read", "task:run"], ["n1"]), true);
  assert.equal(lowersRights({ scopes: ["*"] }, ["node:read"], []), true);
  assert.equal(lowersRights({ scopes: ["*"] }, ["*"], ["n1"]), true);
});

const schema = tokenQuerySchema({ nodeName: (id) => (id === "n1" ? "edge-01" : id) });
const find = (text: string, rows: TokenView[]) => {
  const result = compileQuery(text, schema);
  assert.ok(result.ok, text);
  return applyQuery(rows, result.query).map((row) => row.id);
};

test("the list's query finds and sorts by use, end, network and address", () => {
  const rows = [
    token({ id: "a", last_used_at: iso(-DAY), last_used_address: "198.51.100.7", expires_at: iso(9 * DAY), allowed_networks: ["198.51.100.0/24"], server_allowlist: ["n1"] }),
    token({ id: "b", last_used_at: iso(-120 * DAY), no_expiry: true, scopes: ["*"] }),
    token({ id: "c", revoked_at: iso(-DAY) }),
  ];
  assert.deepEqual(find("last_used>90d", rows), ["b"]);
  assert.deepEqual(find("is:endless", rows), ["b"]);
  assert.deepEqual(find("network:198.51", rows), ["a"]);
  assert.deepEqual(find("address:198.51.100.7", rows), ["a"]);
  assert.deepEqual(find("node:edge", rows), ["a"]);
  assert.deepEqual(find("-is:revoked sort:-last_used", rows), ["a", "b"]);
});

test("every query the help shows reads, and every field has its sentence", () => {
  for (const { query } of TOKEN_QUERY_EXAMPLES) assert.ok(compileQuery(query, schema).ok, query);
  for (const sample of Object.values(TOKEN_QUERY_SAMPLES)) for (const query of sample.split(/\s{2,}/)) assert.ok(compileQuery(query, schema).ok, query);
  const sentences = en.orders.tokens.query.fields as Record<string, string>;
  for (const field of schema.fields) assert.ok(sentences[field.key], field.key);
});
