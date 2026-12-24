/**
 * An in-memory stand-in for `@/lib/api` for the names from Cloudflare (design
 * 35 S4, part 4), over the one of the service harness: the real router, frame,
 * palette and lists. Wired in by vite.harness.config.ts through a resolve
 * alias, so the production config and bundle never see it.
 *
 *   LATTICE_HARNESS=names LATTICE_HARNESS_PORT=5477 pnpm exec vite --config vite.harness.config.ts
 *   open http://127.0.0.1:5477/dev/names.html
 *
 * The switches stay in the address, so reloading keeps the state:
 *
 *   ?import=<state>      IMPORTS in namesFixture.ts; with &code= for off, refused and failed
 *   ?shape=ends|long|overlap|codes|empty   every end and reason; the longest texts; rules by path that overlap; unknown codes; no name
 *   ?count=10000         that many names
 *   ?cut=1               the answer does not hold every name, and neither does the index of the services (?page=list)
 *   ?moving=1            every other read turns a name around, takes one away and adds one
 *   ?read=409|429|early|fail|lost   what "Read now" answers: no token, too early with and without a time, 502, no answer;
 *                        without it a read takes five seconds
 *   ?server=old          the server that is live before names: 404
 *   ?server=refuses      403 for an account whose scopes would allow it
 *   ?server=broken       502 from the second read on; ?server=down from the first
 *   ?server=flaky        502 for the first read only, so Retry brings the list
 *   ?server=slow         each read of the list takes four seconds
 *   ?server=shapeless    200 with a body that has no names
 *   ?role=reader         reads names and may not ask for a read; none: may not read names; confined: some machines only;
 *                        nonodes: may not read the machines
 *   ?names.q=, ?names.end=, ?names.row=   the list's own address
 *   ?page=service&item=names|gaps|refused   the page of a service with the new hops; &reason= for gaps
 *   ?page=list&services.q=host:push         the list of services
 *   ?palette=push        opens the command palette with that text
 *   ?lang=en|zh-CN  ?theme=light|dark
 *
 * window.__namesReads counts the reads and the requests for one.
 */
import { NAMES_SWITCHES, restoreNamesAddress } from "./namesSwitches";
import { ApiError, type RequestOptions } from "@/lib/api/client";
import type { NamesImport, NamesReport, Principal, ServiceIndex, ServiceItem } from "@/lib/api/index";

import { api as service } from "./serviceFakeApi";
import { importState, nameRows, namesByService, withNames } from "./namesFixture";

export * from "@/lib/api/index";

restoreNamesAddress();

const SERVER = NAMES_SWITCHES.get("server");
const ROLE = NAMES_SWITCHES.get("role");
const reads = { list: 0, asked: 0 };
Object.assign(window, { __namesReads: reads });
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const READ_TAKES_MS = 5_000;
let readAt = Date.now() - 9 * 60_000;
let askedAt = 0;
function state(): NamesImport {
  const running = askedAt > 0 && Date.now() - askedAt < READ_TAKES_MS;
  if (askedAt && !running) {
    readAt = askedAt + READ_TAKES_MS;
    askedAt = 0;
  }
  return importState(readAt, running);
}

async function list(options: RequestOptions = {}): Promise<NamesReport> {
  reads.list += 1;
  const mine = reads.list;
  await wait(SERVER === "slow" ? 4_000 : 160);
  options.signal?.throwIfAborted();
  if (SERVER === "old") throw new ApiError(404, "404", "404 page not found");
  if (SERVER === "refuses") throw new ApiError(403, "capability_denied", "names are listed for the whole fleet; this token is restricted to specific nodes", "req-harness-names");
  if (SERVER === "down" || (SERVER === "broken" && mine > 1) || (SERVER === "flaky" && mine === 1)) throw new ApiError(502, "bad_gateway", "names read failed: upstream timed out after 10s", "req-harness-names");
  if (SERVER === "shapeless") return {} as NamesReport;
  return { as_of: new Date().toISOString(), import: state(), names: nameRows(mine), ...(NAMES_SWITCHES.has("cut") && { cut: true }) };
}

async function readNow(): Promise<{ import: NamesImport }> {
  reads.asked += 1;
  await wait(200);
  switch (NAMES_SWITCHES.get("read")) {
    case "409":
      throw new ApiError(409, "conflict", "names are not read from Cloudflare now", "req-harness-names");
    case "429":
      throw new ApiError(429, "rate_limited", "Cloudflare can be read again in 41 seconds", "req-harness-names", undefined, 41);
    case "early":
      throw new ApiError(429, "rate_limited", "later", "req-harness-names");
    case "lost":
      throw new ApiError(0, "network_error", "Cannot reach the control plane. Check your connection.");
    case "fail":
      throw new ApiError(502, "bad_gateway", "upstream timed out after 10s", "req-harness-names");
  }
  askedAt = Date.now();
  return { import: state() };
}

const overlay: Record<string, Record<string, unknown>> = {
  names: { list, readNow },
  services: {
    item: async (id: string, options?: RequestOptions): Promise<ServiceItem> => {
      const item = await service.services.item(id, options);
      return NAMES_SWITCHES.get("page") === "service" ? withNames(item) : item;
    },
    index: async (options?: RequestOptions): Promise<ServiceIndex> => {
      const index = await service.services.index(options);
      const names = SERVER === "old" ? new Map<string, string[]>() : namesByService();
      return { ...index, ...(NAMES_SWITCHES.has("cut") && { cut: true }), services: index.services.map(({ names: _names, ...entry }) => ({ ...entry, ...(names.has(entry.id) && { names: names.get(entry.id) }) })) };
    },
  },
  auth: {
    me: async (): Promise<Principal> => {
      const me = await service.auth.me();
      if (ROLE === "none") return { ...me, scopes: ["node:read", "monitor:read", "workload:read", "group:read"] };
      if (ROLE === "nonodes") return { ...me, scopes: ["inventory:read", "workload:read"] };
      return ROLE === "confined" ? { ...me, server_allowlist: ["node_001"] } : me;
    },
  },
};

export const api = new Proxy({} as typeof service, {
  get(_target, namespace: string) {
    const under = (service as unknown as Record<string, Record<string, unknown>>)[namespace];
    const over = overlay[namespace];
    return over ? new Proxy(over, { get: (own, method: string) => (method in own ? own[method] : under?.[method]) }) : under;
  },
});
