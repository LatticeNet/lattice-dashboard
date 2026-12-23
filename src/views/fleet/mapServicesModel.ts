/**
 * Pure model for the map's service layer: what each machine provides, from
 * GET /api/services (design 35). Categories with counts, the failed ones
 * apart, and the few services worth naming on a card.
 *
 * A machine that never reported its services is "silent", not empty: the map
 * says nothing about it rather than zero.
 */
import { healthOf, sortServices } from "@/components/services/serviceRosterModel";
import type { FleetService, ServiceReport } from "@/lib/api/sovereignTypes";

export interface CategoryCount {
  category: string;
  count: number;
  failed: number;
}

export interface MachineServices {
  /** reported: the numbers are current; stale: the machine went quiet, so its states are unknown; silent: it never sent a list. */
  state: "reported" | "stale" | "silent";
  total: number;
  /** Failed or restarting over and over. */
  failed: number;
  categories: CategoryCount[];
  /** The services a card names, broken ones first, plumbing last. */
  main: FleetService[];
  /** What the map writes beside the mark: the titles of its two or three main services, never plumbing. */
  label: string[];
  /** Services not in `main`. */
  more: number;
}

const MAIN_SHOWN = 4;
const LABEL_SHOWN = 3;

/**
 * Categories nearly every machine has: its agent, SSH, its metrics exporter.
 * They are what runs the machine, not what it provides, so they are named
 * only when nothing else is there or when they are broken.
 */
const PLUMBING = new Set(["lattice", "access", "monitoring", "system"]);

export function isBroken(service: Pick<FleetService, "health">): boolean {
  const health = healthOf(service.health);
  return health === "failed" || health === "flapping";
}

/** What a machine is there for, most telling first: its proxy (sing-box), its databases, its web servers. */
const PURPOSE = ["proxy", "database", "web"];

/**
 * Broken ones, then what the machine is there for, then the rest, then what
 * was stopped, and its agent, SSH and exporters at the end. A broken service
 * leads whatever it is: it is why the mark carries a red number.
 */
function mainFirst(services: readonly FleetService[]): FleetService[] {
  const rank = (service: FleetService) => {
    if (isBroken(service)) return 0;
    if (PLUMBING.has(service.category)) return 9;
    if (healthOf(service.health) === "stopped") return 8;
    const purpose = PURPOSE.indexOf(service.category);
    return purpose < 0 ? 7 : 1 + purpose;
  };
  // sortServices settles ties by title and id, and Array.sort is stable.
  return sortServices(services).sort((a, b) => rank(a) - rank(b));
}

/** Categories by how many services they hold; those with a broken one first. */
export function countCategories(services: readonly FleetService[]): CategoryCount[] {
  const byName = new Map<string, CategoryCount>();
  for (const service of services) {
    const held = byName.get(service.category) ?? { category: service.category, count: 0, failed: 0 };
    held.count += 1;
    if (isBroken(service)) held.failed += 1;
    byName.set(service.category, held);
  }
  return [...byName.values()].sort((a, b) => Number(b.failed > 0) - Number(a.failed > 0) || b.count - a.count || (a.category < b.category ? -1 : 1));
}

/** What every machine in the report provides, by node id. Operating-system parts are never counted. */
export function servicesByMachine(report: Pick<ServiceReport, "services" | "coverage">, shown = MAIN_SHOWN): Map<string, MachineServices> {
  const rows = new Map<string, FleetService[]>();
  for (const service of report.services) {
    if (service.system) continue;
    const held = rows.get(service.node_id);
    if (held) held.push(service);
    else rows.set(service.node_id, [service]);
  }
  const states = new Map<string, MachineServices["state"]>();
  for (const row of report.coverage) {
    // Units are the source every reporting agent has; containers can go quiet alone, and their own rows then read unknown.
    if (row.source !== "units") continue;
    states.set(row.node_id, row.status === "never" ? "silent" : row.status === "stale" ? "stale" : "reported");
  }
  const out = new Map<string, MachineServices>();
  for (const id of new Set([...states.keys(), ...rows.keys()])) {
    const services = rows.get(id) ?? [];
    const ordered = mainFirst(services);
    const main = ordered.slice(0, shown);
    out.set(id, {
      state: states.get(id) ?? "reported",
      total: services.length,
      failed: services.filter(isBroken).length,
      categories: countCategories(services),
      main,
      // A stopped service is not what the machine provides now.
      label: [...new Set(ordered.filter((service) => !PLUMBING.has(service.category) && healthOf(service.health) !== "stopped").map((service) => service.title || service.name))].slice(0, LABEL_SHOWN),
      more: services.length - main.length,
    });
  }
  return out;
}

export interface ServiceCount {
  total: number;
  failed: number;
}

/** The services of a mark's machines together, for its spoken label, or undefined when none of them reported one. */
export function servicesOf(ids: readonly string[], byMachine: ReadonlyMap<string, MachineServices>): ServiceCount | undefined {
  let total = 0;
  let failed = 0;
  for (const id of ids) {
    const machine = byMachine.get(id);
    total += machine?.total ?? 0;
    failed += machine?.failed ?? 0;
  }
  return total > 0 ? { total, failed } : undefined;
}

/** Fleet totals for the panel, over the machines the filters leave. */
export function serviceTotals(report: Pick<ServiceReport, "services" | "coverage">, visible: ReadonlySet<string>): { total: number; failed: number; silent: number; categories: CategoryCount[] } {
  const services = report.services.filter((service) => !service.system && visible.has(service.node_id));
  const silent = report.coverage.filter((row) => row.source === "units" && row.status === "never" && visible.has(row.node_id)).length;
  return { total: services.length, failed: services.filter(isBroken).length, silent, categories: countCategories(services) };
}

/** Where the layer stands; missing: a server from before GET /api/services. */
export type ServiceLayerState = "ready" | "loading" | "failed" | "denied" | "missing";

export function serviceLayerState(input: { canRead: boolean; hasData: boolean; error: { status?: number } | undefined }): ServiceLayerState {
  if (!input.canRead) return "denied";
  // A failed refresh over an answer still shows the answer.
  if (input.hasData) return "ready";
  if (!input.error) return "loading";
  if (input.error.status === 404 || input.error.status === 405) return "missing";
  return input.error.status === 403 ? "denied" : "failed";
}
