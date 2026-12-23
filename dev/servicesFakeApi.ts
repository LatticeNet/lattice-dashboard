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
 *   ?fail=services:later    the first read lands, every later one fails (last good rows, with a retry)
 *   ?deny=services          the server refuses the read (403)
 *   ?role=reader            no workload:admin: nothing can be registered
 *   ?role=noread            no node:read: the list is not read at all
 *   ?confined=6             a session that reads the first 6 machines only
 *   ?slow=4000              every services read takes that long
 *   ?attention=kinds|withheld|many|old|none   the incidents (attentionFixture.ts)
 *   ?cleanup=some|many|empty|fail|fail:later|missing   the leftovers under All services
 *   ?fail=nodes | groups    the machines, or the group names, were not read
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
import type { CloudOverviewResponse, IncidentListQuery, ManagedDatabase, Principal, PublishedRoute, SpendSummaryResponse, WorkloadUnit } from "@/lib/api/index";

import { changeIncident, listIncidents, readCleanup } from "./attentionFixture";
import { api as fleetApi } from "./fleetFakeApi";
import { MACHINES, machineFacts, markRegistered, serviceReport } from "./servicesFixture";

export * from "@/lib/api/index";

const PARAMS = new URLSearchParams(window.location.search);
const FAIL = PARAMS.get("fail") ?? "";
const DENY = PARAMS.get("deny") === "services";
const ROLE = PARAMS.get("role") ?? "";
const CONFINED = Number(PARAMS.get("confined")) || 0;
const SLOW = Number(PARAMS.get("slow")) || 90;

const allowlist = CONFINED > 0 ? MACHINES.slice(0, CONFINED).map((machine) => machine.id) : [];
const names = new Map(MACHINES.map((machine) => [machine.id, machine.name]));
/** Two groups by role, for `group:`. */
const GROUP_NAMES = { grp_front: "front doors", grp_apps: "applications" } as const;

function delay<T>(value: T, ms = 90): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms));
}

let reads = 0;
const workloads: WorkloadUnit[] = [];

async function me(): Promise<Principal> {
  const base = await fleetApi.auth.me();
  const scopes = [...base.scopes, "workload:read", ...(ROLE === "reader" ? [] : ["workload:admin"])].filter((scope) => ROLE !== "noread" || !scope.startsWith("node:"));
  return { ...base, scopes, server_allowlist: allowlist };
}

export const api = {
  ...fleetApi,
  auth: { ...fleetApi.auth, me },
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
      return serviceReport(query, (nodeId) => allowlist.length === 0 || allowlist.includes(nodeId));
    },
  },
  cloud: {
    overview: () =>
      delay<CloudOverviewResponse>({
        compute: { total_nodes: MACHINES.length, online_nodes: MACHINES.length - 3, nat_nodes: 6, total_cpu_cores: 148, total_mem_bytes: 247 * 1024 ** 3, total_disk_bytes: 4200 * 1024 ** 3 },
        services: { workloads: workloads.length, databases: 0, published_routes: 0, wg_networks: 1, wg_external_peers: 0 },
      }),
    adopt: async (body: { node_id: string; service_unit_name: string; kind?: string }) => {
      await delay(undefined, 260);
      const saved = {
        id: `wl_${Date.now().toString(36)}`,
        name: `${body.service_unit_name} (${names.get(body.node_id) ?? body.node_id})`,
        slug: body.service_unit_name.replace(/\.service$/, "").replace(/[^a-z0-9-]+/gi, "-").toLowerCase(),
        kind: body.kind ?? "systemd",
        origin: "adopted",
        service_unit_name: body.service_unit_name,
        placement: { mode: "pinned", node_id: body.node_id },
        enabled: true,
        version: 1,
      } as WorkloadUnit;
      workloads.push(saved);
      markRegistered(body.node_id, body.service_unit_name);
      return saved;
    },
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
