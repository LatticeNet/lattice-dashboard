/**
 * API tokens: how long they live, where they are accepted from, and which of
 * them an account change should end. Pure: no Vue, no i18n.
 *
 *   last_used>90d -is:revoked      nobody used these for a quarter
 *   is:endless scope:task:run      can run something and never ends
 */
import type { TokenView, UserView } from "@/lib/api/types";
import { ApiError } from "@/lib/api/client";
import { isZeroTime } from "@/lib/format";
import { allowsRuntimeScope } from "@/lib/scopes";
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
 * The server's sentence when it refuses the networks: how many there may be,
 * or one beyond the caller's own. It counts them as it stores them, several
 * spellings of one network as one, so the console does not count.
 */
export function networksRefusal(error: unknown): string {
  return error instanceof ApiError && /^allowed_networks\b/.test(error.field ?? "") ? error.serverMessage : "";
}

/** One entry as a text that sorts like the address: IPv4 before IPv6, each group in full width. */
function networkKey(entry: string): string {
  const [address = "", bits] = entry.split("/");
  if (isIPv4(address)) return `4:${address.split(".").map((part) => part.padStart(3, "0")).join(".")}/${(bits ?? "32").padStart(3, "0")}`;
  if (!isIPv6(address)) return `9:${entry}`;
  const [head = "", tail] = new URL(`http://[${address}]/`).hostname.slice(1, -1).split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  return `6:${groups.map((group) => group.padStart(4, "0")).join(":")}/${(bits ?? "128").padStart(3, "0")}`;
}

/** What the networks of a token sort by, in the table and in the query: its lowest one. Undefined when it is accepted from everywhere. */
export function networkOrder(token: Pick<TokenView, "allowed_networks">): string | undefined {
  return (token.allowed_networks ?? []).map(networkKey).sort()[0];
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

/** The one word for a token. */
export function tokenStatus(token: TokenView, now: number = Date.now()): "active" | "ended" | "revoked" {
  const { kind } = tokenEnd(token, now);
  return kind === "revoked" || kind === "ended" ? kind : "active";
}

/** How many rows say that they have no end: every one that still works, whatever its tier. */
export function endlessCount(tokens: readonly TokenView[], now: number = Date.now()): number {
  return tokens.filter((token) => tokenEnd(token, now).kind === "endless").length;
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

/** The machines of an allowlist, or null for all of them: the server reads an empty list and a star the same way. */
function machinesOf(allowlist: readonly string[] | undefined): Set<string> | null {
  const names = (allowlist ?? []).map((name) => name.trim()).filter(Boolean);
  return !names.length || names.includes("*") ? null : new Set(names);
}

/**
 * What an edit does to an account's rights. "lowered" only when something goes
 * and nothing comes. One right for another is "unsure": the edit may be a
 * move as well as a demotion, and revoking tokens cannot be taken back, so it
 * is then offered and not chosen.
 */
export type RightsChange = "none" | "lowered" | "unsure";

export function rightsChange(before: Pick<UserView, "scopes" | "server_allowlist">, scopes: readonly string[], allowlist: readonly string[]): RightsChange {
  const had = machinesOf(before.server_allowlist);
  const has = machinesOf(allowlist);
  const machineGone = has !== null && (had === null || [...had].some((name) => !has.has(name)));
  const machineNew = had !== null && (has === null || [...has].some((name) => !had.has(name)));
  const scopeGone = before.scopes.some((scope) => !allowsRuntimeScope(scopes, scope));
  const scopeNew = scopes.some((scope) => !allowsRuntimeScope(before.scopes, scope));
  if (!machineGone && !scopeGone) return "none";
  return machineNew || scopeNew ? "unsure" : "lowered";
}

/**
 * Whether to offer revoking an account's tokens with the change, from what is
 * known of the list. A session confined to some machines is shown the tokens
 * within them only (`confined`), so its empty list is no proof of none.
 */
export function tokenOffer(state: "reading" | "read" | "denied" | "failed", count: number, confined: boolean): { shown: boolean; partial: boolean } {
  const read = state === "read";
  return { shown: !read || count > 0 || confined, partial: read && confined };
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
    { key: "network", aliases: ["networks", "from"], type: "list", hint: hint("network"), get: (token) => token.allowed_networks ?? [], suggest: (rows) => rows.flatMap((token) => token.allowed_networks ?? []), sort: networkOrder },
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
