/**
 * The part of lattice-server that orders go through, in memory: the second
 * factor in front of an order, the switches that stop orders, tokens with a
 * lifetime and networks, and what a machine withholds by its own setting.
 *
 * It answers HTTP, not calls: dev/guardFakeApi.ts puts it behind
 * window.fetch, so the console's real client and lib/api/orders run in the
 * harness. Like the server it refuses a body with a field it does not know,
 * so `?server=old` shows whether anything new is sent to a server that
 * predates it. Switches: dev/guardFakeApi.ts.
 */
import type { Node, TokenView, UserView } from "@/lib/api/index";

export const FLAGS = new URLSearchParams(window.location.search);
export const OLD_SERVER = FLAGS.get("server") === "old";
// Before the console reads them: this module runs ahead of its i18n and theme.
for (const [flag, key, allowed] of [["theme", "lattice.theme", ["light", "dark"]], ["lang", "lattice.locale", ["en", "zh-CN"]]] as const) {
  const value = FLAGS.get(flag);
  if (value && (allowed as readonly string[]).includes(value)) localStorage.setItem(key, value);
}

const FACTOR = FLAGS.get("factor") ?? "code";
export const ORDER_STEP_UP = FACTOR === "none" ? "no_second_factor" : "required";
export const TOTP_ENABLED = FACTOR === "code";
export const ME = "operator";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const iso = (offset: number) => new Date(Date.now() + offset).toISOString();

export interface Answer {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

type Body = Record<string, unknown>;
type Work = (body: Body) => unknown;

const ok = (body: unknown): Answer => ({ status: 200, body });
const no = (status: number, code: string, message: string, extra: Partial<Answer> & { field?: string } = {}): Answer => ({
  status,
  body: { error: { code, message, request_id: "req_harness", ...(extra.field ? { field: extra.field } : {}) } },
  headers: extra.headers,
});

/* ------------------------------------------------------------------ */
/* The second factor                                                    */
/* ------------------------------------------------------------------ */

const grants = new Map<string, number>();
let spentCode = "";
let checks = 0;

/** 000000 is always wrong, 999999 is one try too many, anything else works once. */
function stepUp(body: Body): Answer {
  const code = String(body.code ?? "").trim();
  if (code === "999999") return no(429, "429", "too many second factor attempts; try again later", { headers: { "Retry-After": "700" } });
  if (code === "000000" || code === spentCode) return no(401, "unauthorized", "invalid second factor");
  spentCode = code;
  const grant = `harness-check-${(checks += 1)}`;
  grants.set(grant, Date.now());
  return ok({ ok: true, grant, expires_at: iso(MINUTE), ...(OLD_SERVER ? {} : { order_expires_at: iso(10 * MINUTE) }) });
}

function covered(body: Body, forMs = 10 * MINUTE): boolean {
  return ORDER_STEP_UP !== "required" || holds(body, forMs);
}

function holds(body: Body, forMs: number): boolean {
  const issued = grants.get(String(body.step_up_grant ?? ""));
  return issued !== undefined && Date.now() - issued < forMs;
}

/* ------------------------------------------------------------------ */
/* The switches                                                         */
/* ------------------------------------------------------------------ */

interface Switch {
  source: string;
  reason: string;
  actor_id?: string;
  at: string;
}

const STOP = OLD_SERVER ? "" : (FLAGS.get("stop") ?? "");
const NODE_ONE = "node_001";
const stops: { fleet: Switch | null; nodes: Map<string, Switch> } = {
  fleet:
    STOP === "fleet" || STOP === "both"
      ? { source: "api", reason: "Unknown sign-in on edge-04, checking all machines", actor_id: "usr_second", at: iso(-37 * MINUTE) }
      : STOP === "file"
        ? { source: "file", reason: "the cut-off file is present", at: iso(-12 * MINUTE) }
        : STOP === "start"
          ? { source: "start_option", reason: "the server was started with task execution disabled", at: iso(-3 * 60 * MINUTE) }
          : null,
  nodes: new Map(STOP === "node" || STOP === "both" ? [[NODE_ONE, { source: "api", reason: "Disk is being copied", actor_id: ME, at: iso(-9 * MINUTE) }]] : []),
};

export const fleetStopped = () => stops.fleet !== null;
const stoppedFor = (nodeId: unknown) => stops.fleet !== null || stops.nodes.has(String(nodeId ?? ""));

/** ?waiting=: this server counts the tasks that wait, by machine. Without it the switches carry no such field. */
const WAITING = FLAGS.get("waiting");
const COUNTS = WAITING !== null;
const tasks = new Map<string, number>(WAITING === "some" ? [[NODE_ONE, 2], ["node_002", 3]] : []);
const sum = (ids: Iterable<string>) => [...ids].reduce((n, id) => n + (tasks.get(id) ?? 0), 0);
const counted = (n: number) => (WAITING === "unknown" ? null : n);
const waitingOf = (ids: Iterable<string>) => (COUNTS ? { waiting_tasks: counted(sum(ids)) } : {});
const stopsView = () => ({
  fleet: stops.fleet && { ...stops.fleet, ...waitingOf(tasks.keys()) },
  nodes: [...stops.nodes].map(([node_id, sw]) => ({ node_id, ...sw, ...waitingOf([node_id]) })),
});

/** A switch went off: its tasks are cancelled, or run where no other switch holds them. */
function settleTasks(nodeId: string, keep: boolean): Body {
  if (!COUNTS) return {};
  const mine = (nodeId ? [nodeId] : [...tasks.keys()]).filter((id) => !keep || !stoppedFor(id));
  const n = sum(mine);
  for (const id of mine) tasks.delete(id);
  return { tasks_cancelled: counted(keep ? 0 : n), tasks_released: counted(keep ? n : 0) };
}

/** ?save=lost: the switch-on got no answer, and nothing after it does either. */
let lost = false;
function cutoff(method: string, body: Body): Answer {
  const say = FLAGS.get("save");
  const lift = FLAGS.get("lift");
  if (method === "GET") return FLAGS.get("stop") === "unread" || ((say === "lost" || lift === "unread") && lost) ? no(502, "502", "bad gateway") : ok(stopsView());
  const nodeId = body.scope === "node" ? String(body.node_id ?? "") : "";
  if (method === "POST") {
    if (say === "refused") return no(403, "forbidden", "node:admin is needed on all machines");
    if (say === "lost") return (lost = true), no(502, "502", "bad gateway");
    const sw = { source: "api", reason: String(body.reason ?? "").trim() || "no reason given", actor_id: ME, at: iso(0) };
    if (nodeId) stops.nodes.set(nodeId, stops.nodes.get(nodeId) ?? sw);
    else stops.fleet ??= sw;
    if (FLAGS.get("save") === "fail") return no(500, "500", "the cut-off is on, but it could not be written to disk and may end with a restart");
    return ok({ ...stopsView(), terminals_closed: 2, sessions_ended: nodeId ? 0 : 3 });
  }
  if ("keep_waiting" in body && !COUNTS) return no(400, "400", "invalid request body (harness: unknown field keep_waiting)");
  if (!covered(body)) return no(403, "step_up_required", "second-factor step-up required");
  if (!nodeId && stops.fleet?.source === "file") return no(409, "cutoff_active", "the cut-off is held by the file in the data directory; remove the file on that machine");
  if (lift === "refused") return no(500, "500", "the state could not be written to disk");
  if (nodeId) stops.nodes.delete(nodeId);
  else stops.fleet = null;
  const settled = settleTasks(nodeId, body.keep_waiting === true);
  if (lift) return (lost = true), no(502, "502", "bad gateway");
  return ok({ ...stopsView(), ...settled });
}

/* ------------------------------------------------------------------ */
/* Accounts and tokens                                                  */
/* ------------------------------------------------------------------ */

export const USERS: UserView[] = [
  { id: ME, username: "operator", scopes: ["*"], totp_enabled: true, has_password: true, created_at: iso(-200 * DAY) },
  { id: "usr_second", username: "second-operator", scopes: ["node:read", "node:admin", "task:read", "task:run"], totp_enabled: true, has_password: true, created_at: iso(-90 * DAY) },
  { id: "usr_viewer", username: "viewer", scopes: ["node:read", "audit:read"], totp_enabled: false, has_password: true, created_at: iso(-14 * DAY) },
];

type Extra = Pick<TokenView, "tier" | "expires_at" | "no_expiry" | "allowed_networks" | "last_used_at" | "last_used_address">;

/** The new fields, or none of them from an older server. */
const token = (base: Omit<TokenView, keyof Extra>, extra: Extra): TokenView => (OLD_SERVER ? base : { ...base, allowed_networks: [], ...extra });

export const TOKENS: TokenView[] = [
  token({ id: "tok_h1", name: "ci deploy", actor_id: ME, scopes: ["node:read", "task:run", "task:read"], server_allowlist: [], created_at: iso(-20 * DAY) }, { expires_at: iso(10 * DAY), allowed_networks: ["198.51.100.0/24"], last_used_at: iso(-6 * MINUTE), last_used_address: "198.51.100.17" }),
  token({ id: "tok_h2", name: "old laptop", actor_id: ME, scopes: ["*"], server_allowlist: [], created_at: iso(-400 * DAY) }, { no_expiry: true, last_used_at: iso(-120 * DAY), last_used_address: "203.0.113.77" }),
  token({ id: "tok_h3", name: "metrics reader", actor_id: "usr_second", scopes: ["node:read", "monitor:read"], server_allowlist: [], created_at: iso(-50 * DAY) }, { tier: "automation", no_expiry: true, last_used_at: iso(-40_000), last_used_address: "2001:db8:51::9" }),
  token({ id: "tok_h4", name: "maintenance window", actor_id: "usr_second", scopes: ["node:read", "node:admin"], server_allowlist: [NODE_ONE], created_at: iso(-29 * DAY) }, { expires_at: iso(20 * 60 * MINUTE), allowed_networks: ["203.0.113.8", "2001:db8:51::/64", "192.0.2.0/28"] }),
  token({ id: "tok_h5", name: "last quarter's export", actor_id: ME, scopes: ["audit:read"], server_allowlist: [], created_at: iso(-100 * DAY) }, { expires_at: iso(-10 * DAY), last_used_at: iso(-11 * DAY), last_used_address: "198.51.100.17" }),
  token({ id: "tok_h6", name: "replaced runner", actor_id: ME, scopes: ["task:read"], server_allowlist: [], created_at: iso(-60 * DAY), revoked_at: iso(-31 * DAY) }, {}),
];

const alive = (t: TokenView) => !t.revoked_at && (!t.expires_at || Date.parse(t.expires_at) > Date.now());

function createToken(body: Body): Answer {
  const hours = Number(body.ttl_hours ?? 0);
  if (!OLD_SERVER && body.tier !== "automation" && (hours <= 0 || hours > 2160)) {
    return no(400, "400", "a token above the automation tier needs ttl_hours between 1 and 2160", { field: "ttl_hours" });
  }
  const scopes = body.scopes as string[];
  const reveals = scopes.includes("secrets:reveal");
  // An older server asks for a token that reveals, and asks an account without a second factor too.
  if (OLD_SERVER ? reveals && !holds(body, MINUTE) : !covered(body, reveals ? MINUTE : undefined)) return no(403, "step_up_required", "second-factor step-up required");
  const view = token(
    { id: `tok_new_${TOKENS.length}`, name: String(body.name), actor_id: ME, scopes, server_allowlist: (body.server_allowlist as string[]) ?? [], created_at: iso(0) },
    { tier: body.tier as string | undefined, ...(hours ? { expires_at: iso(hours * 60 * MINUTE) } : { no_expiry: true }), allowed_networks: (body.allowed_networks as string[]) ?? [] },
  );
  TOKENS.unshift(view);
  return ok({ id: view.id, token: `${view.id}.shown-once-in-the-harness`, view });
}

function settleTokens(actor: string, revoke: unknown) {
  const mine = TOKENS.filter((t) => t.actor_id === actor && alive(t));
  if (revoke) for (const t of mine) t.revoked_at = iso(0);
  return OLD_SERVER ? {} : { tokens: revoke ? [] : mine, tokens_revoked: revoke ? mine.length : 0 };
}

/* ------------------------------------------------------------------ */
/* What a machine says about itself                                     */
/* ------------------------------------------------------------------ */

const ORDERS_WITHHELD = ["beacon", "debug", "fallback_servers", "ip_resolvers", "ip_script", "log_sources", "prefetch", "tasks", "terminal", "trace"];
const ALL_WITHHELD = [...ORDERS_WITHHELD, "addresses", "config", "guard_reality", "host_facts", "hostname", "inventory", "logins", "metrics", "monitors", "services", "usage"].sort();
type Level = Pick<Node, "agent_level" | "agent_withheld" | "agent_frozen" | "agent_withheld_unaccepted">;
const LEVEL: Record<string, Level> = {
  frozen: { agent_level: "open", agent_frozen: true },
  observe: { agent_level: "observe", agent_withheld: ORDERS_WITHHELD },
  private: { agent_level: "private", agent_withheld: ALL_WITHHELD },
  less: { agent_level: "observe", agent_withheld: ORDERS_WITHHELD, agent_withheld_unaccepted: ORDERS_WITHHELD },
};
const wanted = OLD_SERVER ? "" : (FLAGS.get("level") ?? "");
const levels = new Map<string, Level>(
  wanted === "all"
    ? [["node_001", LEVEL.frozen!], ["node_002", LEVEL.observe!], ["node_003", LEVEL.private!], ["node_004", LEVEL.less!]]
    : LEVEL[wanted]
      ? [[NODE_ONE, LEVEL[wanted]!]]
      : [],
);

export function levelOf(nodeId: string): Level | undefined {
  return levels.get(nodeId);
}

export const withholds = (nodeId: string, item: string) => !!levels.get(nodeId)?.agent_withheld?.includes(item);

/** The node as the server shows it: what it withholds is not on record. */
export function withLevel(node: Node): Node {
  const level = levels.get(node.id);
  if (!level) return node;
  const out: Node = { ...node, ...level };
  if (withholds(node.id, "metrics")) out.metrics = {} as Node["metrics"];
  if (withholds(node.id, "host_facts")) out.host_facts = { os: node.host_facts?.os } as Node["host_facts"];
  if (withholds(node.id, "addresses")) {
    Object.assign(out, { public_ip: "", public_ipv6: "", internal_ip: "", internal_ipv6: "", wireguard_ip: "" });
    if (out.geo?.source === "auto") out.geo = undefined;
  }
  return out;
}

function acceptLevel(body: Body, node: Node | undefined): Answer {
  if (!node) return no(404, "404", "node not found");
  const id = node.id;
  const level = levels.get(id) ?? {};
  if (FLAGS.get("accept") === "conflict" && level.agent_level === "observe") {
    // It withholds more by the time the operator accepts.
    levels.set(id, { ...LEVEL.private, agent_withheld_unaccepted: ALL_WITHHELD });
    return no(409, "version_conflict", "the node also withholds metrics, services; read it again");
  }
  const shown = new Set(body.withheld as string[]);
  const left = (level.agent_withheld ?? []).filter((item) => !shown.has(item));
  if (left.length) return no(409, "version_conflict", `the node also withholds ${left.join(", ")}; read it again`);
  levels.set(id, { ...level, agent_withheld_unaccepted: undefined });
  return ok(withLevel(node));
}

/* ------------------------------------------------------------------ */
/* Routes                                                               */
/* ------------------------------------------------------------------ */

/** Fields each body may carry; anything else is refused, as the server does. New ones only from a new server. */
const FIELDS: Record<string, [always: string[], added?: string[]]> = {
  "/api/security/step-up": [["code"]],
  "/api/2fa/totp/disable": [["code"]],
  "/api/auth/password": [["current_password", "new_password"], ["revoke_tokens"]],
  "/api/tokens": [["name", "tier", "ttl_hours", "scopes", "server_allowlist"], ["allowed_networks"]],
  "/api/users": [["username", "scopes", "server_allowlist", "password"]],
  "/api/users/update": [["id", "scopes", "server_allowlist", "password"], ["revoke_tokens"]],
};
/** Tokens always knew the field, for the two grants that needed it before. */
const GRANT_BEFORE = new Set(["/api/tokens"]);

const ORDER_PATHS = new Set(["/api/tasks", "/api/tasks/rerun", "/api/tasks/rerun-node", "/api/terminal/sessions", "/api/network/approvals/approve", "/api/users", "/api/users/update", "/api/users/delete", "/api/nodes/enroll-token", "/api/nodes/rotate-token", "/api/nodes/ip-config"]);

/** Settings the server pushes to machines. One that counts the waiting tasks refuses them while a switch is on. */
const SETTING_PATHS = new Set(["/api/monitors", "/api/monitors/update", "/api/monitors/delete", "/api/monitors/latency", "/api/monitors/definitions", "/api/monitors/definitions/update", "/api/monitors/definitions/delete", "/api/nodes/beacon/plan", "/api/nodes/beacon/rotate"]);
const pushesAddress = (path: string, body: Body) => path === "/api/nodes/ip-config" && body.mode !== "script";

export interface Workers {
  /** What the page's own fake does with an order that was let through. */
  work: Record<string, Work>;
  node: (id: string) => Promise<Node | undefined>;
}

export async function answer(method: string, path: string, body: Body, workers: Workers): Promise<Answer | undefined> {
  const fields = FIELDS[path];
  if (method !== "GET" && (fields || ORDER_PATHS.has(path))) {
    const known = fields && new Set([...fields[0], ...(OLD_SERVER ? [] : [...(fields[1] ?? []), "step_up_grant"]), ...(GRANT_BEFORE.has(path) ? ["step_up_grant"] : [])]);
    const stranger = known ? Object.keys(body).find((key) => !known.has(key)) : OLD_SERVER && "step_up_grant" in body ? "step_up_grant" : undefined;
    if (stranger) return no(400, "400", `invalid request body (harness: unknown field ${stranger})`);
  }
  if (path === "/api/security/step-up") return stepUp(body);
  if (path === "/api/security/cutoff") return OLD_SERVER ? no(404, "404", "404 page not found") : cutoff(method, body);
  if (path === "/api/nodes/agent-level/accept") return acceptLevel(body, await workers.node(String(body.node_id)));
  if (path === "/api/tokens" && method === "GET") return ok(TOKENS);
  if (path === "/api/tokens") return createToken(body);
  if (path === "/api/tokens/revoke" || path === "/api/tokens/delete") {
    const found = TOKENS.find((t) => t.id === body.token_id);
    if (!found) return no(404, "404", "token not found");
    if (path.endsWith("revoke")) return (found.revoked_at = iso(0)), ok(found);
    return TOKENS.splice(TOKENS.indexOf(found), 1), ok({ ok: true });
  }
  if (path === "/api/auth/password") return ok({ ok: true, ...settleTokens(ME, body.revoke_tokens) });
  if (path === "/api/2fa/totp/disable") {
    const check = stepUp(body);
    return check.status === 200 ? ok({ ok: true }) : check;
  }
  if (path === "/api/users" && method === "GET") return ok({ users: USERS });
  if (method !== "GET" && COUNTS && (SETTING_PATHS.has(path) || pushesAddress(path, body)) && stoppedFor(body.node_id)) return no(409, "cutoff_active", "a cut-off is on for the fleet or this node: the change is not taken until it is lifted");
  if (method !== "GET" && SETTING_PATHS.has(path)) return ok((await workers.work[path]?.(body)) ?? { ok: true });
  if (!ORDER_PATHS.has(path)) return undefined;

  const order = path === "/api/network/approvals/approve" ? body.queue_apply === true : path === "/api/nodes/ip-config" ? body.mode === "script" : true;
  if (!OLD_SERVER && order && !covered(body)) return no(403, "step_up_required", "second-factor step-up required");
  const targets = [body.node_id, ...((body.targets as string[]) ?? [])];
  if (targets.some(stoppedFor) && order) {
    if (path === "/api/terminal/sessions") return no(409, "cutoff_active", "a cut-off is on for the fleet or this node: no terminal opens until it is lifted");
    if (path.startsWith("/api/tasks") || path.endsWith("/approve")) return no(409, "task_execution_disabled", "task execution is disabled: a cut-off is on for the fleet or a target node");
  }
  if (path === "/api/users/update") {
    const user = USERS.find((u) => u.id === body.id);
    if (!user) return no(404, "404", "user not found");
    Object.assign(user, { scopes: body.scopes, ...(body.server_allowlist ? { server_allowlist: body.server_allowlist } : {}) });
    return ok({ ...user, ...settleTokens(user.id, body.revoke_tokens) });
  }
  if (path === "/api/users") {
    const user = { id: `usr_new_${USERS.length}`, username: String(body.username), scopes: body.scopes as string[], totp_enabled: false, has_password: !!body.password, created_at: iso(0) };
    USERS.push(user);
    return ok(user);
  }
  if (path === "/api/users/delete") {
    settleTokens(String(body.id), true);
    USERS.splice(USERS.findIndex((u) => u.id === body.id), 1);
    return ok({ ok: true });
  }
  const work = workers.work[path];
  return ok((await work?.(body)) ?? { ok: true });
}
