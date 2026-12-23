/**
 * Pure model for the map's service layer: what each machine provides, from
 * GET /api/services (design 35). Categories with counts, the failed ones
 * apart, and the few services worth naming on a card.
 *
 * Whether a machine's list can be trusted to be whole is the service list's
 * own judgement (summarizeCoverage), so the map and the list never disagree:
 * a machine that never reported, went quiet, or sent a list cut short is
 * incomplete, and its numbers say so instead of passing for all there is.
 */
import { healthOf, isListed, sortServices, summarizeCoverage, type CoverageSummary } from "@/components/services/serviceRosterModel";
import type { FleetService, ServiceCoverage, ServiceReport } from "@/lib/api/sovereignTypes";

export interface CategoryCount {
  category: string;
  count: number;
  failed: number;
}

export interface MachineServices {
  /** What the service list says of this machine's reports. */
  coverage: CoverageSummary;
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

/** Counted on the map: no part of the operating system, and no signed service that is on no list of its machine. */
const isRunHere = (service: FleetService): boolean => !service.system && isListed(service);

/** What every machine in the report provides, by node id. Operating-system parts are never counted. */
export function servicesByMachine(report: Pick<ServiceReport, "services" | "coverage">, shown = MAIN_SHOWN): Map<string, MachineServices> {
  const rows = new Map<string, FleetService[]>();
  for (const service of report.services) {
    if (!isRunHere(service)) continue;
    const held = rows.get(service.node_id);
    if (held) held.push(service);
    else rows.set(service.node_id, [service]);
  }
  const sources = new Map<string, ServiceCoverage[]>();
  for (const row of report.coverage) sources.set(row.node_id, [...(sources.get(row.node_id) ?? []), row]);
  const out = new Map<string, MachineServices>();
  for (const id of new Set([...sources.keys(), ...rows.keys()])) {
    const services = rows.get(id) ?? [];
    const ordered = mainFirst(services);
    const main = ordered.slice(0, shown);
    out.set(id, {
      coverage: summarizeCoverage(sources.get(id) ?? []),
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
  machines: number;
  /** Machines whose every source answered recently (CoverageSummary.reporting). */
  reporting: number;
  /** Machines that sent a list cut short. */
  cut: number;
  /** Machines that do not report their services by their own setting; in no other count here. */
  withheld: number;
  /** False when a machine is quiet or its list was cut short: there may be more, or less. */
  complete: boolean;
}

/** The services of a mark's machines together, for its spoken label, or undefined when the report knows none of them. */
export function servicesOf(ids: readonly string[], byMachine: ReadonlyMap<string, MachineServices>): ServiceCount | undefined {
  const sum: ServiceCount = { total: 0, failed: 0, machines: 0, reporting: 0, cut: 0, withheld: 0, complete: true };
  for (const id of ids) {
    const machine = byMachine.get(id);
    if (!machine) continue;
    if (machine.coverage.withheld.length) {
      sum.withheld += 1;
      continue;
    }
    sum.total += machine.total;
    sum.failed += machine.failed;
    sum.machines += 1;
    sum.reporting += machine.coverage.silent.length ? 0 : 1;
    sum.cut += machine.coverage.cut.length;
    sum.complete &&= machine.coverage.complete;
  }
  return sum.machines + sum.withheld > 0 ? sum : undefined;
}

/** Fleet totals for the panel, over the machines the filters leave. */
export function serviceTotals(report: Pick<ServiceReport, "services" | "coverage">, visible: ReadonlySet<string>): { total: number; failed: number; coverage: CoverageSummary; categories: CategoryCount[] } {
  const services = report.services.filter((service) => isRunHere(service) && visible.has(service.node_id));
  const coverage = summarizeCoverage(report.coverage.filter((row) => visible.has(row.node_id)));
  return { total: services.length, failed: services.filter(isBroken).length, coverage, categories: countCategories(services) };
}
