/**
 * API tokens: how long they live, where they are accepted from, and which of
 * them an account change should end. Pure: no Vue, no i18n.
 *
 *   last_used>90d -is:revoked      nobody used these for a quarter
 *   is:endless scope:task:run      can run something and never ends
 */
import type { TokenView, UserView } from "@/lib/api/types";
import { isZeroTime } from "@/lib/format";
import type { QueryField, QuerySchema } from "@/lib/query/engine";

export const TOKEN_LIFETIME_DAYS = [7, 30, 90] as const;
export type TokenLifetime = (typeof TOKEN_LIFETIME_DAYS)[number] | "endless";
export const DEFAULT_TOKEN_LIFETIME: TokenLifetime = 30;

/**
 * The scopes a token without an end may not hold (the server's automation
 * tier, rbac.AutomationForbidden): they reach root on a machine or new access.
 */
const ENDLESS_FORBIDDEN = ["network:apply", "secrets:reveal", "task:run", "terminal:open", "token:admin", "user:admin", "oidc:admin", "plugin:admin", "backup:admin"];

/** The chosen scopes that keep a token from being endless. */
export function endlessBlockers(scopes: readonly string[]): string[] {
  return scopes.filter((scope) => {
    if (scope === "*" || ENDLESS_FORBIDDEN.includes(scope)) return true;
    return scope.endsWith(":*") && ENDLESS_FORBIDDEN.some((forbidden) => forbidden.startsWith(scope.slice(0, -1)));
  });
}

/** What the lifetime adds to the create request. */
export function lifetimeFields(lifetime: TokenLifetime): { ttl_hours: number } | { tier: "automation" } {
  return lifetime === "endless" ? { tier: "automation" } : { ttl_hours: lifetime * 24 };
}

/** The server's limit on the entries of one list. */
export const MAX_NETWORKS = 64;

function isIPv4(text: string): boolean {
  const parts = text.split(".");
  return parts.length === 4 && parts.every((part) => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255);
}

function isIPv6(text: string): boolean {
  if (!text.includes(":") || !/^[0-9a-f:.]+$/i.test(text)) return false;
  try {
    return new URL(`http://[${text}]/`).hostname.length > 2;
  } catch {
    return false;
  }
}

/** An address, or an address with a prefix length. */
export function isNetwork(text: string): boolean {
  const slash = text.indexOf("/");
  const address = slash < 0 ? text : text.slice(0, slash);
  const v4 = isIPv4(address);
  if (!v4 && !isIPv6(address)) return false;
  if (slash < 0) return true;
  const bits = text.slice(slash + 1);
  return /^(0|[1-9]\d{0,2})$/.test(bits) && Number(bits) <= (v4 ? 32 : 128);
}

/** The field's text as a list: one per line, or separated by commas or spaces. */
export function parseNetworks(text: string): { networks: string[]; invalid: string[] } {
  const entries = [...new Set(text.split(/[\s,]+/).filter(Boolean))];
  return { networks: entries.filter(isNetwork), invalid: entries.filter((entry) => !isNetwork(entry)) };
}

/**
 * Revoked only with a real time: Go writes a zero time where there is none,
 * and reading that as truthy would show every active token as revoked.
 */
export function isRevoked(token: TokenView): boolean {
  return !isZeroTime(token.revoked_at);
}

export type TokenEnd =
  | { kind: "revoked"; at: string }
  | { kind: "ended"; at: string }
  /** Ends within three days. */
  | { kind: "soon"; at: string }
  | { kind: "date"; at: string }
  /** `expected`: an automation token, which may live until it is revoked. */
  | { kind: "endless"; expected: boolean }
  /** A server that says nothing about it. */
  | { kind: "unknown" };

export const ENDS_SOON_MS = 3 * 86_400_000;

export function tokenEnd(token: TokenView, now: number = Date.now()): TokenEnd {
  if (isRevoked(token)) return { kind: "revoked", at: token.revoked_at! };
  if (!isZeroTime(token.expires_at)) {
    const at = token.expires_at!;
    const left = Date.parse(at) - now;
    return { kind: left <= 0 ? "ended" : left <= ENDS_SOON_MS ? "soon" : "date", at };
  }
  return token.no_expiry ? { kind: "endless", expected: token.tier === "automation" } : { kind: "unknown" };
}

/** It still opens something. */
export function isAlive(token: TokenView, now: number = Date.now()): boolean {
  const { kind } = tokenEnd(token, now);
  return kind !== "revoked" && kind !== "ended";
}

/** Alive first, by when they end, endless last of them; then the ended and revoked, newest first. */
export function endOrder(token: TokenView, now: number = Date.now()): number {
  const end = tokenEnd(token, now);
  if (end.kind === "soon" || end.kind === "date") return Date.parse(end.at);
  if (end.kind === "ended" || end.kind === "revoked") return Number.MAX_SAFE_INTEGER - Date.parse(end.at);
  return 9e14;
}

export function tokensOf(tokens: readonly TokenView[], actorId: string | undefined, now: number = Date.now()): TokenView[] {
  return tokens.filter((token) => token.actor_id === actorId && isAlive(token, now));
}

/** Whether an account ends up with less than it had: a scope gone, or fewer machines. */
export function lowersRights(before: Pick<UserView, "scopes" | "server_allowlist">, scopes: readonly string[], allowlist: readonly string[]): boolean {
  if (!scopes.includes("*") && before.scopes.some((scope) => !scopes.includes(scope))) return true;
  const had = before.server_allowlist ?? [];
  if (!allowlist.length) return false;
  return !had.length || had.some((node) => !allowlist.includes(node));
}

/* ------------------------------------------------------------------ */
/* The list's query                                                     */
/* ------------------------------------------------------------------ */

export const TOKEN_QUERY_EXAMPLES = [
  { key: "unused", query: "last_used>90d -is:revoked" },
  { key: "endless", query: "is:endless" },
  { key: "ending", query: "is:alive sort:ends" },
  { key: "from", query: "network:198.51.100" },
] as const;

/** What the help's syntax table shows here, in place of the node examples. */
export const TOKEN_QUERY_SAMPLES: Readonly<Record<string, string>> = {
  word: "deploy",
  contains: "name:ci",
  exact: "actor:=operator",
  wildcard: "name:ci*",
  anyOf: "scope:task:run,terminal:open",
  compare: "created>90d",
  age: "last_used>30d",
  flag: "is:endless",
  not: "-is:revoked    NOT actor:ci",
  sort: "sort:-last_used sort:name",
};

const hint = (key: string) => `orders.tokens.query.fields.${key}`;

export interface TokenQueryOptions {
  nodeName: (id: string) => string;
}

export function tokenQuerySchema(options: TokenQueryOptions): QuerySchema<TokenView> {
  const flag = (key: string, get: (token: TokenView) => boolean): QueryField<TokenView> => ({ key, type: "bool", flag: true, hint: hint(key), get, sort: false });
  const nodes = (token: TokenView) => token.server_allowlist.flatMap((id) => [options.nodeName(id), id]);
  const fields: QueryField<TokenView>[] = [
    { key: "name", type: "string", hint: hint("name"), get: (token) => token.name || token.id, suggest: (rows) => rows.map((token) => token.name), sort: (token) => (token.name || token.id).toLowerCase() },
    { key: "id", type: "string", hint: hint("id"), get: (token) => token.id },
    { key: "actor", aliases: ["user", "account"], type: "string", hint: hint("actor"), get: (token) => token.actor_id, suggest: (rows) => rows.map((token) => token.actor_id) },
    { key: "scope", aliases: ["scopes"], type: "list", hint: hint("scope"), get: (token) => token.scopes, suggest: (rows) => rows.flatMap((token) => token.scopes), sort: false },
    { key: "node", aliases: ["nodes", "machine"], type: "list", hint: hint("node"), get: nodes, sort: false },
    { key: "network", aliases: ["networks", "from"], type: "list", hint: hint("network"), get: (token) => token.allowed_networks ?? [], suggest: (rows) => rows.flatMap((token) => token.allowed_networks ?? []), sort: false },
    { key: "address", aliases: ["ip"], type: "string", hint: hint("address"), get: (token) => token.last_used_address },
    { key: "last_used", aliases: ["used"], type: "time", hint: hint("last_used"), get: (token) => token.last_used_at },
    { key: "ends", aliases: ["expires", "expiry"], type: "time", hint: hint("ends"), get: (token) => (isZeroTime(token.expires_at) ? undefined : token.expires_at) },
    { key: "created", type: "time", hint: hint("created"), get: (token) => token.created_at },
    flag("alive", (token) => isAlive(token)),
    flag("endless", (token) => tokenEnd(token).kind === "endless"),
    flag("ended", (token) => tokenEnd(token).kind === "ended"),
    flag("revoked", isRevoked),
  ];
  return { fields, text: (token) => [token.name, token.id, token.actor_id, token.last_used_address, ...token.scopes, ...(token.allowed_networks ?? [])] };
}
