import assert from "node:assert/strict";
import { test } from "node:test";

import type { TokenView } from "../../../lib/api/types.ts";
import { applyQuery, compileQuery } from "../../../lib/query/engine.ts";
import en from "../../../i18n/locales/en/orders.ts";
import { ApiError } from "../../../lib/api/client.ts";
import { TOKEN_QUERY_EXAMPLES, TOKEN_QUERY_SAMPLES, endOrder, endlessBlockers, endlessCount, isNetwork, lifetimeFields, networkOrder, networksRefusal, parseNetworks, rightsChange, tokenEnd, tokenOffer, tokenQuerySchema, tokenStatus, tokensOf } from "../tokenModel.ts";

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

test("rights: lowered only when something goes and nothing comes, by the server's meaning of both lists", () => {
  const some = { scopes: ["node:read", "task:run"], server_allowlist: ["n1", "n2"] };
  const cases: [string, { scopes: string[]; server_allowlist?: string[] }, string[], string[], string][] = [
    ["more of either", some, ["node:read", "task:run", "audit:read"], ["n1", "n2", "n3"], "none"],
    ["nothing changed, in another order and with blanks", some, ["task:run", "node:read"], [" n2", "n1", "n1"], "none"],
    ["one machine to all, written as a star", { scopes: ["node:read"], server_allowlist: ["n1"] }, ["node:read"], ["*"], "none"],
    ["one machine to all, written as nothing", { scopes: ["node:read"], server_allowlist: ["n1"] }, ["node:read"], [], "none"],
    ["all to all, written the other way", { scopes: ["node:read"], server_allowlist: ["*"] }, ["node:read"], [], "none"],
    ["a star beside a name is still all", { scopes: ["node:read"], server_allowlist: ["n1", "*"] }, ["node:read"], ["*"], "none"],
    ["to full rights", some, ["*"], [], "none"],
    ["one scope to its whole family", { scopes: ["task:run"] }, ["task:*"], [], "none"],
    ["a scope goes", some, ["node:read"], ["n1", "n2"], "lowered"],
    ["a machine goes", some, ["node:read", "task:run"], ["n1"], "lowered"],
    ["full rights to one scope", { scopes: ["*"] }, ["node:read"], [], "lowered"],
    ["all machines to one, however all was written", { scopes: ["*"], server_allowlist: ["*"] }, ["*"], ["n1"], "lowered"],
    ["one scope for another", some, ["node:read", "audit:read"], ["n1", "n2"], "unsure"],
    ["one machine for another", some, ["node:read", "task:run"], ["n1", "n3"], "unsure"],
    ["fewer scopes on more machines", some, ["node:read"], [], "unsure"],
  ];
  for (const [name, before, scopes, allowlist, expected] of cases) assert.equal(rightsChange(before, scopes, allowlist), expected, name);
});

test("the offer to revoke: a list that may be cut short never takes it away, a whole and empty one does", () => {
  assert.deepEqual(tokenOffer("read", 2, false), { shown: true, partial: false });
  assert.deepEqual(tokenOffer("read", 0, false), { shown: false, partial: false });
  assert.deepEqual(tokenOffer("read", 0, true), { shown: true, partial: true });
  assert.deepEqual(tokenOffer("read", 1, true), { shown: true, partial: true });
  for (const state of ["reading", "denied", "failed"] as const) assert.equal(tokenOffer(state, 0, false).shown, true, state);
});

test("a token is active, ended or revoked, and only the active ones count", () => {
  const rows = [token({}), token({ no_expiry: true }), token({ expires_at: iso(DAY) }), token({ expires_at: iso(-DAY) }), token({ revoked_at: iso(-DAY) })];
  assert.deepEqual(rows.map((row) => tokenStatus(row)), ["active", "active", "active", "ended", "revoked"]);
});

test("the count of tokens without an end is the number of rows that say so", () => {
  const rows = [token({ no_expiry: true }), token({ no_expiry: true, tier: "automation" }), token({ no_expiry: true, revoked_at: iso(-1) }), token({ expires_at: iso(DAY) }), token({})];
  assert.equal(endlessCount(rows), 2);
});

test("how many networks are too many is the server's to say, and its sentence belongs to the field", () => {
  const same = Array.from({ length: 65 }, (_, i) => `198.51.100.${i}/24`);
  assert.deepEqual(parseNetworks(same.join("\n")).invalid, []);
  const refusal = (field: string) => new ApiError(400, "400", "at most 64 entries", "req_1", { error: { field } });
  assert.equal(networksRefusal(refusal("allowed_networks")), "at most 64 entries");
  assert.equal(networksRefusal(refusal("allowed_networks[3]")), "at most 64 entries");
  assert.equal(networksRefusal(refusal("ttl_hours")), "");
  assert.equal(networksRefusal(new Error("x")), "");
});

test("networks sort by address, not by spelling, the same in the table and in the query", () => {
  const rows = [["2001:db8::/64"], ["198.51.100.0/24"], undefined, ["10.0.0.0/8", "9.0.0.0/8"], ["2001:DB8:0:0::1"], ["20.0.0.1"]].map((allowed_networks, i) => token({ id: String(i), allowed_networks }));
  const byKey = [...rows].sort((a, b) => { const x = networkOrder(a) ?? "~", y = networkOrder(b) ?? "~"; return x < y ? -1 : x > y ? 1 : 0; }).map((row) => row.id);
  assert.deepEqual(byKey, ["3", "5", "1", "0", "4", "2"]);
  assert.deepEqual(find("sort:network", rows), byKey);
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
