/**
 * An in-memory stand-in for `@/lib/api` for the service list (design 35,
 * slice S1), wired in by vite.harness.config.ts through a resolve alias so
 * the production config and bundle never see it.
 *
 *   LATTICE_HARNESS=services LATTICE_HARNESS_PORT=5475 pnpm exec vite --config vite.harness.config.ts
 *   open http://127.0.0.1:5475/dev/services.html                     (Cloud Services, the "All services" layer)
 *   open http://127.0.0.1:5475/dev/services-node.html?id=node_024    (app-2's page: 2 of 3 replicas, a failed container)
 *   open http://127.0.0.1:5475/dev/services-node.html?id=node_013    (edge-13, which never reported)
 *   open http://127.0.0.1:5475/dev/services-home.html                (Home, with the incidents)
 *   open http://127.0.0.1:5475/dev/services-monitoring.html?view=incidents   (all of them)
 *
 * It stands on the fleet fake (dev/fleetFakeApi.ts), so the node page has
 * everything else it reads; nodes are renamed to the generic names of
 * dev/servicesFixture.ts. Switches, all in the query string:
 *
 *   ?services=prod|empty|never|many|healthy   the shape of the data (servicesFixture.ts)
 *   ?fail=services          the read answers 502
 *   ?fail=incidents:later   Home says how old its count of unexpected ports is
 *   ?fail=services:later    the first read lands, every later one fails (last good rows, with a retry)
 *   ?deny=services          the server refuses the read (403)
 *   ?role=reader            no workload:admin: everything is shown and nothing can be signed
 *   ?role=noread            no node:read: the list is not read at all
 *   ?confined=6             a session that reads the first 6 machines only
 *   ?slow=4000              every services read takes that long
 *   ?attention=kinds|withheld|many|old|none   the incidents (attentionFixture.ts)
 *   ?cleanup=some|many|empty|fail|fail:later|missing   the leftovers under All services
 *   ?fail=nodes | groups    the machines, or the group names, were not read
 *
 * What was signed, and the answers to a signature (servicesLedger.ts):
 *
 *   ?server=old             a server from before signing: the old list, query and Home card, and no word about signatures
 *   ?signed=mix|none|all    every balance (default), nothing signed, or everything signed and as it was
 *   ?records=none           without the old records above the list
 *   ?records=many           an old record for every service; with &services=many more than one request signs
 *   ?records=taken          someone else decides on a record just before it is removed from the list: 404
 *   ?sign=conflict          the service changes just before it is signed: 409, new values in the dialog
 *   ?sign=settling          on a changed service: the change goes back and a port opens in one report: 409, and the button is off
 *   ?sign=moved             someone else signs or retires it just before: 409, and the dialog offers only to open it again
 *   ?sign=partial           select several and sign: some are refused, each by name
 *   ?sign=refused | fail    every one refused; or 502
 *   ?baseline=none|conflict|fail
 *   ?stepup=1               the server asks for the second factor before each of these; with &sign=conflict the
 *                           409 comes after the check, and signing the new values does not ask again
 *   ?services.balance=drifted|gone|returned|undeclared|ok|unknown   the chips
 *   ?services=many&signed=none   about 520 rows (1,500 with system parts) to select at once
 *   ?services=healthy&signed=all&attention=none   on services-home.html: the quiet line
 *
 * The query field (services.q, spaces as + or %20), on either page:
 *
 *   ?services.q=name:nginx -node:edge sort:node    the operator's own question
 *   ?services.q=tag:edge port:443,8080 -is:failed  a field of the node record; the last ten machines have none
 *   ?services.q=port:26000                         inside the pool's range on relay-2
 *   ?services.q=stte:failed                        an invalid query: the error, a suggestion, dimmed rows
 *   ?services.q=node:edge kind:postgres            no match
 *   ?services.q=node:edge&services.health=stopped&services.category=web   the query and the shortcuts leave nothing
 *   ?services.q=is:system                          hidden system parts, with the action; &slow=4000 to see them on their way,
 *                                                  &fail=services:later to see them not come
 *   ?services.q=is:failed OR is:system             the same as a line above rows
 *   ?services.q=postgres:16                        an old plain-text link, quoted on arrival
 *   ?services=many&services.system=1               about 1,500 rows, to type over
 *
 *   ?theme=light|dark  ?lang=en|zh-CN        (dev/servicesSetup.js)
 */
import { ApiError } from "@/lib/api/client";
import { keepingOrderGrant, withSecondFactor, type CloudOverviewResponse, type IncidentListQuery, type ManagedDatabase, type Principal, type PublishedRoute, type ServiceSignItem, type SpendSummaryResponse, type WorkloadUnit } from "@/lib/api/index";

import { changeIncident, listIncidents, readCleanup } from "./attentionFixture";
import { api as fleetApi } from "./fleetFakeApi";
import { MACHINES, OLD_SERVER, machineFacts, serviceReport } from "./servicesFixture";
import { declare, dismissRecord, oldRecords, removeBaseline, retire, signAs, signBaseline, undeclare } from "./servicesLedger";

export * from "@/lib/api/index";

const PARAMS = new URLSearchParams(window.location.search);
const FAIL = PARAMS.get("fail") ?? "";
const DENY = PARAMS.get("deny") === "services";
const ROLE = PARAMS.get("role") ?? "";
const CONFINED = Number(PARAMS.get("confined")) || 0;
const STEP_UP = PARAMS.get("stepup") === "1";
const SLOW = Number(PARAMS.get("slow")) || 90;

const allowlist = CONFINED > 0 ? MACHINES.slice(0, CONFINED).map((machine) => machine.id) : [];
const names = new Map(MACHINES.map((machine) => [machine.id, machine.name]));
/** Two groups by role, for `group:`. */
const GROUP_NAMES = { grp_front: "front doors", grp_apps: "applications" } as const;

function delay<T>(value: T, ms = 90): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms));
}

const visible = (nodeId: string) => allowlist.length === 0 || allowlist.includes(nodeId);

const GRANT = "harness_order_grant";
/** One of the writes, sent the way the client sends every change: with the second factor when the server asks for it. */
function change<T>(endpoint: string, body: object | undefined, act: () => T, ms = 260): Promise<T> {
  if (OLD_SERVER) return Promise.reject(NOT_FOUND);
  return withSecondFactor(endpoint, body, async (sent) => {
    await delay(undefined, ms);
    if (STEP_UP && (sent as { step_up_grant?: string } | undefined)?.step_up_grant !== GRANT) throw new ApiError(403, "step_up_required", "second-factor step-up required");
    return act();
  });
}

const NOT_FOUND = new ApiError(404, "not_found", "not found");
let reads = 0;
const workloads: WorkloadUnit[] = oldRecords().map(({ id, name, node, unit }) => ({
  id,
  name,
  slug: id,
  kind: unit ? "systemd" : "docker_compose",
  origin: "adopted",
  service_unit_name: unit || undefined,
  image: unit ? undefined : "ghcr.io/example/tool:7",
  placement: { mode: "pinned", node_id: node },
  enabled: true,
  version: 1,
}) as WorkloadUnit);

async function me(): Promise<Principal> {
  const base = await fleetApi.auth.me();
  signAs(base.actor_id);
  const scopes = [...base.scopes, "workload:read", ...(ROLE === "reader" ? [] : ["workload:admin"])].filter((scope) => ROLE !== "noread" || !scope.startsWith("node:"));
  return { ...base, scopes, server_allowlist: allowlist, ...(STEP_UP && { order_step_up: "required" as const, totp_enabled: true }) };
}

export const api = {
  ...fleetApi,
  auth: { ...fleetApi.auth, me },
  security: {
    ...fleetApi.security,
    orderStops: { get: () => delay({ fleet: null, nodes: [] }) },
    // Any code passes, and covers the changes of the next five minutes.
    stepUp: () => {
      const until = new Date(Date.now() + 5 * 60_000).toISOString();
      return keepingOrderGrant(() => delay({ ok: true, grant: GRANT, expires_at: until, order_expires_at: until }));
    },
  },
  nodes: {
    ...fleetApi.nodes,
    list: async () => {
      const answer = await fleetApi.nodes.list();
      const nodes = Array.isArray(answer) ? answer : answer.nodes;
      return { nodes: nodes.map((node) => {
        const name = names.get(node.id) ?? node.name;
        const { tags, group, geo } = machineFacts(name);
        return { ...node, name, display_name: undefined, tags, group_ids: group ? [group] : [], geo: { ...geo, source: "auto" as const } };
      }) };
    },
  },
  groups: {
    ...fleetApi.groups,
    list: async () => {
      const answer = await fleetApi.groups.list();
      const groups = Object.entries(GROUP_NAMES).map(([id, name]) => {
        const members = MACHINES.filter((machine) => machineFacts(machine.name).group === id).map((machine) => machine.id);
        return { ...answer.groups[0]!, id, name, slug: id, description: "", members, resolved_members: members };
      });
      return { ...answer, groups };
    },
  },
  incidents: {
    list: async (query?: IncidentListQuery) => delay(listIncidents(query)),
    ack: async (id: string) => delay(changeIncident(id, { state: "acknowledged", acked_by: "operator", acked_at: new Date().toISOString() })),
    unack: async (id: string) => delay(changeIncident(id, { state: "open", acked_by: undefined, acked_at: undefined })),
    snooze: async (id: string, minutes: number) => delay(changeIncident(id, { snoozed_until: minutes ? new Date(Date.now() + minutes * 60_000).toISOString() : undefined })),
  },
  services: {
    cleanup: async () => {
      await delay(undefined, SLOW);
      return readCleanup();
    },
    list: async (query: { node_id?: string; system?: 1 } = {}) => {
      reads += 1;
      await delay(undefined, SLOW);
      if (DENY) throw new ApiError(403, "capability_denied", "forbidden");
      if (FAIL === "services" || (FAIL === "services:later" && reads > 1)) throw new ApiError(502, "bad_gateway", "services read failed: upstream timed out after 10s");
      if (query.node_id && !names.has(query.node_id)) throw new ApiError(404, "not_found", "node not found");
      return serviceReport(query, visible);
    },
    totals: async () => {
      reads += 1;
      await delay(undefined, SLOW);
      if (DENY) throw new ApiError(403, "capability_denied", "forbidden");
      if (FAIL === "services" || (FAIL === "services:later" && reads > 1)) throw new ApiError(502, "bad_gateway", "services read failed: upstream timed out after 10s");
      return { ...serviceReport({}, visible), services: [] };
    },
    declare: (body: { items: ServiceSignItem[]; note?: string }) => change("POST /api/services/declare", body, () => declare(body.items, body.note)),
    retire: (body: { id: string; note: string }) => change("POST /api/services/retire", body, () => retire(body.id, body.note)),
    undeclare: (id: string) => change("POST /api/services/undeclare", { id }, () => undeclare(id)),
    dismissRecord: (recordId: string) => change("POST /api/services/undeclare", { record_id: recordId }, () => dismissRecord(recordId)),
    baseline: {
      sign: (body: { node_id: string; hash: string }) => change("POST /api/services/baseline", body, () => signBaseline(body.node_id, body.hash), 400),
      remove: (nodeId: string) => change(`DELETE /api/services/baseline?node_id=${nodeId}`, undefined, () => removeBaseline(nodeId)),
    },
    proposeTrial: fleetApi.services.proposeTrial,
    proposePromote: fleetApi.services.proposePromote,
    proposeRevert: fleetApi.services.proposeRevert,
    proposePublish: fleetApi.services.proposePublish,
  },
  cloud: {
    overview: () =>
      delay<CloudOverviewResponse>({
        compute: { total_nodes: MACHINES.length, online_nodes: MACHINES.length - 3, nat_nodes: 6, total_cpu_cores: 148, total_mem_bytes: 247 * 1024 ** 3, total_disk_bytes: 4200 * 1024 ** 3 },
        services: { workloads: workloads.length, databases: 0, published_routes: 0, wg_networks: 1, wg_external_peers: 0 },
      }),
    workloads: {
      list: () => delay(workloads.map((workload) => ({ ...workload }))),
      upsert: () => Promise.reject(new ApiError(501, "not_implemented", "the services harness does not create workloads")),
      remove: () => Promise.reject(new ApiError(501, "not_implemented", "the services harness does not delete workloads")),
    },
    databases: { list: () => delay<ManagedDatabase[]>([]) },
    routes: { list: () => delay<PublishedRoute[]>([]) },
  },
  sovereign: {
    spendSummary: () => delay<SpendSummaryResponse>({ monthly_cents_by_currency: { USD: 21400, CNY: 68000 }, annual_cents_by_currency: {}, annual_by_vendor: {} }),
  },
};
