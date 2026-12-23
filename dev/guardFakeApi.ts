/**
 * The whole console, shell included, for what stands in front of an order:
 * the second factor, the switch that stops orders, tokens that end, and
 * machines that report less. Served by the shared config:
 *
 *   LATTICE_HARNESS=guard LATTICE_HARNESS_PORT=5477 pnpm exec vite --config vite.harness.config.ts
 *   open http://127.0.0.1:5477/settings/security
 *
 * Pages read dev/frameFakeApi.ts, and the services and generic machine names
 * of dev/servicesFakeApi.ts. Everything about orders goes through the real
 * `api` and the real client to dev/guardServer.ts behind window.fetch, so the
 * second request, Retry-After and the refusal of unknown fields are the real
 * code paths. Switches, in the query string, read once per load:
 *
 *   ?server=old             a server from before all of this: the console is as it was
 *   ?factor=code|passkey|none   what the account has; none is never asked
 *   ?ask=open               sends an order once the page is up: the dialog
 *   ?ask=wrong              the same, with a wrong code
 *   ?ask=limit              the same, with one wrong code too many (429)
 *   ?ask=cancel             the same, closed again: nothing was sent
 *                           by hand: 000000 is wrong, 999999 is one too many, any other code works once
 *   ?stop=fleet|node|both|file|start   orders are stopped: by a person, for edge-01, by both, by the file, by a start option
 *   ?stop=unread            the state of the switch cannot be read
 *   ?waiting=some|none|unknown    the server counts the tasks that wait (3 for edge-02, 2 for edge-01), and refuses
 *                           settings while orders are stopped; left out, it does neither
 *   ?save=fail|refused|lost turning the switch on: on but not saved, refused, or no answer at all
 *   ?lift=lost|refused|unread  turning it off: done with the answer lost, not done, or lost and unread after it
 *   ?level=frozen|observe|private|less|all   edge-01's own level; all sets it on edge-01 to edge-04
 *   ?accept=conflict        edge-01 withholds more by the time it is accepted
 *   ?theme=light|dark  ?lang=en|zh-CN
 */
import { toast } from "@/lib/toast";
import { api as real } from "@/lib/api/index";
import type { ApprovalView, Node, PathsResponse, Principal, ServiceReport, TerminalSession } from "@/lib/api/index";

import { state } from "./fixtureState";
import { api as frame } from "./frameFakeApi";
import { api as services } from "./servicesFakeApi";
import { FLAGS, ME, OLD_SERVER, ORDER_STEP_UP, TOTP_ENABLED, answer, fleetStopped, withLevel, withholds, type Workers } from "./guardServer";

export * from "@/lib/api/index";

type Namespace = Record<string, unknown>;
type Call = (...args: unknown[]) => Promise<unknown>;
const base = frame as unknown as Record<string, Record<string, Call>>;
/** One level down: api.nodes.beacon, api.monitors.latency, api.monitors.definitions. */
const inner = (space: string, name: string) => base[space]![name] as unknown as Record<string, Call>;

const onSshGuard = () => location.pathname.startsWith("/network/ssh-guard");

async function listNodes(): Promise<{ nodes: Node[] }> {
  const got = (onSshGuard() ? await base.nodes!.list!() : await services.nodes.list()) as { nodes: Node[] } | Node[];
  return { nodes: (Array.isArray(got) ? got : got.nodes).map(withLevel) };
}

/** An SSH Guard plan with a knock sequence: its ports from an older server, ***** from one that masks them. */
function withKnock(approval: ApprovalView): ApprovalView {
  if (approval?.plugin !== "sshguard" || !approval.plan) return approval;
  const ports = OLD_SERVER ? "41011,42022,43033,44044" : "*****,*****,*****,*****";
  return { ...approval, plan: `${approval.plan}\n\n[openSSH]\n    sequence = ${ports}\n    seq_timeout = 15` };
}

// SSH Guard reads its snapshots past `api` (dev/fakeGuardReality.ts): one that is withheld has a status and no reading.
for (const summary of state.summaries) {
  if (!withholds(summary.node_id, "guard_reality")) continue;
  Object.assign(summary, { snapshot_status: "withheld", drift_state: "withheld", collected_at: undefined, stale_after: undefined });
  state.details.delete(summary.node_id);
}

/** A path from a machine that runs no checks measured nothing and says why. */
async function listPaths(...args: unknown[]): Promise<PathsResponse> {
  const got = (await base.monitors!.paths!(...args)) as PathsResponse;
  return { ...got, paths: got.paths.map((path) => (withholds(path.source, "monitors") ? { ...path, state: "unknown", reason: "source_withheld", p50_ms: null, loss: null, samples: 0 } : path)) };
}

const workers: Workers = {
  node: async (id) => (await listNodes()).nodes.find((node) => node.id === id),
  work: {
    "/api/tasks": (body) => base.tasks!.create!(body),
    "/api/tasks/rerun": (body) => base.tasks!.rerun!(body.id),
    "/api/tasks/rerun-node": (body) => base.tasks!.rerunNode!(body.id, body.node_id),
    "/api/network/approvals/approve": (body) => base.approvals!.approve!(body.approval_id, body.queue_apply, body.plan_sha256),
    "/api/nodes/enroll-token": (body) => base.nodes!.enrollToken!(body),
    "/api/nodes/rotate-token": (body) => base.nodes!.rotateToken!(body.node_id),
    "/api/nodes/ip-config": (body) => base.nodes!.ipConfig!(body),
    "/api/monitors": (body) => base.monitors!.create!(body),
    "/api/monitors/update": (body) => base.monitors!.update!(body),
    "/api/monitors/delete": (body) => base.monitors!.delete!(body.id),
    "/api/monitors/latency": (body) => inner("monitors", "latency").save!(body),
    "/api/monitors/definitions": (body) => inner("monitors", "definitions").create!(body),
    "/api/monitors/definitions/update": (body) => inner("monitors", "definitions").update!(body),
    "/api/monitors/definitions/delete": (body) => inner("monitors", "definitions").delete!(body),
    "/api/nodes/beacon/plan": (body) => inner("nodes", "beacon").plan!(body),
    "/api/nodes/beacon/rotate": (body) => inner("nodes", "beacon").rotate!(body.node_id),
    "/api/terminal/sessions": (body): Partial<TerminalSession> => ({ id: "term_harness", node_id: String(body.node_id), status: "pending", created_at: new Date().toISOString() }) as Partial<TerminalSession>,
  },
};

const through = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
  if (url.pathname.startsWith("/api/")) {
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    const got = await answer(init?.method ?? "GET", url.pathname, body, workers);
    if (got) {
      await new Promise((resolve) => setTimeout(resolve, 180));
      return new Response(JSON.stringify(got.body), { status: got.status, headers: { "Content-Type": "application/json", ...got.headers } });
    }
  }
  return through(input, init);
};

const overlay: Record<string, Namespace> = {
  auth: {
    me: async (): Promise<Principal> => ({
      ...((await base.auth!.me!()) as Principal),
      actor_id: ME,
      username: "operator",
      scopes: ["*"],
      server_allowlist: [],
      totp_enabled: TOTP_ENABLED,
      ...(OLD_SERVER ? {} : { order_step_up: ORDER_STEP_UP }),
    }),
    changePassword: real.auth.changePassword,
    totpDisable: real.auth.totpDisable,
    logout: () => Promise.resolve(),
  },
  security: { ...real.security, webauthn: { ...real.security.webauthn, list: () => Promise.resolve({ credentials: FLAGS.get("factor") === "passkey" ? [{ id: "key_harness", name: "Harness key", created_at: new Date().toISOString() }] : [] }) } },
  tasks: { create: real.tasks.create, rerun: real.tasks.rerun, rerunNode: real.tasks.rerunNode },
  terminal: { create: real.terminal.create },
  approvals: {
    approve: real.approvals.approve,
    list: async (...args: unknown[]) => {
      const got = (await base.approvals!.list!(...args)) as ApprovalView[] | { approvals: ApprovalView[] };
      return Array.isArray(got) ? got.map(withKnock) : { ...got, approvals: got.approvals.map(withKnock) };
    },
    get: async (...args: unknown[]) => withKnock((await base.approvals!.get!(...args)) as ApprovalView),
  },
  tokens: real.tokens,
  users: real.users,
  nodes: {
    list: listNodes,
    enrollToken: real.nodes.enrollToken,
    rotateToken: real.nodes.rotateToken,
    ipConfig: real.nodes.ipConfig,
    acceptLevel: real.nodes.acceptLevel,
    beacon: { ...inner("nodes", "beacon"), plan: real.nodes.beacon.plan, rotate: real.nodes.beacon.rotate },
  },
  groups: { list: services.groups.list },
  monitors: {
    paths: listPaths,
    create: real.monitors.create,
    update: real.monitors.update,
    delete: real.monitors.delete,
    latency: { ...inner("monitors", "latency"), save: real.monitors.latency.save },
    definitions: { ...inner("monitors", "definitions"), create: real.monitors.definitions.create, update: real.monitors.definitions.update, delete: real.monitors.definitions.delete },
  },
  cloud: services.cloud,
  sovereign: services.sovereign,
  services: {
    ...services.services,
    list: async (query?: { node_id?: string; system?: 1 }): Promise<ServiceReport> => {
      const report = await services.services.list(query);
      const kept = report.coverage.filter((entry) => !withholds(entry.node_id, "services"));
      const withheld = [...new Map(report.coverage.filter((entry) => withholds(entry.node_id, "services")).map((entry) => [entry.node_id, entry])).values()];
      return {
        ...report,
        // As the server answers: only what was signed there is left, and nothing is said about it.
        services: report.services
          .filter((service) => !withholds(service.node_id, "services") || service.declaration)
          .map((service) =>
            withholds(service.node_id, "services")
              ? { ...service, health: "unknown" as const, ports: [], exposure: "unknown" as const, balance: "unknown" as const, balance_reason: "withheld", drift: undefined, signable: false, signable_reason: "withheld", proposed: undefined, observed_hash: undefined }
              : service,
          ),
        baselines: report.baselines?.map((entry) => (withholds(entry.node_id, "services") ? { ...entry, hash: undefined, reason: "withheld", services: 0, left_out: undefined, reactivates: undefined } : entry)),
        coverage: [...kept, ...withheld.map((entry) => ({ node_id: entry.node_id, node_name: entry.node_name, source: "service-collector", status: "withheld" as const }))] as ServiceReport["coverage"],
      };
    },
  },
};

const version: Call = async () => ({
  server_version: "alpha-0.2.2a130",
  server_commit: "0123456789abcdef0123456789abcdef01234567",
  server_date: new Date().toISOString(),
  ...(fleetStopped() ? { task_execution_disabled: true } : {}),
});

export const api = new Proxy({} as typeof real, {
  get(_target, namespace: string) {
    if (namespace === "version") return version;
    const over = overlay[namespace];
    const under = base[namespace]!;
    if (!over || (onSshGuard() && namespace === "approvals")) return under;
    return new Proxy(over, { get: (inner, method: string) => (method in inner ? inner[method] : under[method]) });
  },
});

/* ?ask= sends an order when the page is up and drives the dialog, so each of its states has an address. */
const ASK = FLAGS.get("ask");
const find = async <T extends Element>(selector: string): Promise<T> => {
  for (let tries = 0; tries < 100; tries += 1) {
    const found = document.querySelector<T>(selector);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`harness: ${selector} did not appear`);
};

async function drive(): Promise<void> {
  await find("#main-content h1, #main-content h2");
  void real.nodes
    .rotateToken("node_001")
    .then(() => toast.success("Harness: the order was sent."))
    .catch((error: Error) => toast.error(error.message));
  const code = await find<HTMLInputElement>('[data-testid="order-check-code"]');
  if (ASK === "cancel") {
    await new Promise((resolve) => setTimeout(resolve, 400));
    code.closest("form")?.querySelector<HTMLButtonElement>('button[type="button"]')?.click();
  } else if (ASK === "wrong" || ASK === "limit") {
    code.value = ASK === "wrong" ? "000000" : "999999";
    code.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    (await find<HTMLButtonElement>('[data-testid="order-check-submit"]')).click();
  }
}
if (ASK) void drive();
