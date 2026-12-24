/**
 * Services in the command palette (design 35 S4, section 5): which ones a query
 * finds, in which order, and the way to the list of all of them.
 *
 *   :7001   ports only, also inside a range
 *   7001    ports and text
 *   nginx   the title first, then the unit, then the machine and hostnames
 *
 * The first entry is the one Enter opens, so what is broken comes before what
 * runs, and a part of the operating system comes after everything else.
 *
 * Free of Vue so `node --test` covers it directly.
 */
import type { ServiceIndexEntry } from "@/lib/api";
import { healthRank, parseListener, serviceListParams } from "@/components/services/serviceRosterModel";
import { SERVICES_PATH } from "@/components/services/serviceRoutes";

import { normalizeSearch, paletteMatchScore } from "./commandPaletteModel";

/** How many services the palette lists before it leads to the list. */
export const PALETTE_SERVICES = 8;

const PORT_ONLY = /^:(\d{1,5})$/;
/** Only a port was asked for, so nothing else in the palette answers. */
export const isPortQuery = (query: string): boolean => PORT_ONLY.test(query.trim());

function listensOn(ports: readonly string[], port: number): boolean {
  return ports.some((raw) => {
    const listener = parseListener(raw);
    return !!listener && listener.first <= port && port <= listener.last;
  });
}

export interface ServiceHit {
  service: ServiceIndexEntry;
  /** As paletteMatchScore counts, so the group can stand among the others. */
  score: number;
}

/** A port that was typed is as good a match as a whole name. */
const PORT_SCORE = 100;

/** How well a service answers, and by what: 3 its title, 2 its unit, 1 anything else. */
function match(service: ServiceIndexEntry, query: string): { tier: number; score: number } | undefined {
  const only = PORT_ONLY.exec(query);
  const port = only?.[1] ?? (/^\d{1,5}$/.test(query) ? query : undefined);
  if (port && listensOn(service.ports, Number(port))) return { tier: 3, score: PORT_SCORE };
  if (only) return undefined;
  const title = service.title || service.name;
  const byTitle = paletteMatchScore({ label: title }, query);
  if (byTitle) return { tier: 3, score: byTitle };
  const byUnit = paletteMatchScore({ label: title, terms: [service.name] }, query);
  if (byUnit) return { tier: 2, score: byUnit };
  const rest = paletteMatchScore({ label: title, terms: [service.name, service.node_name, service.node_id, ...(service.names ?? [])] }, query);
  return rest ? { tier: 1, score: rest } : undefined;
}

const BROKEN = 2; // failed and flapping lead the order of healths
const isBroken = (service: ServiceIndexEntry): boolean => healthRank(service.health) < BROKEN;
const byText = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Every service that answers the query, the best one first. */
export function serviceHits(services: readonly ServiceIndexEntry[], text: string): ServiceHit[] {
  const query = normalizeSearch(text);
  if (!query) return [];
  return services
    .flatMap((service) => {
      const found = match(service, query);
      return found ? [{ service, ...found }] : [];
    })
    .sort(
      (a, b) =>
        Number(a.service.system) - Number(b.service.system) ||
        b.tier - a.tier ||
        b.score - a.score ||
        Number(isBroken(b.service)) - Number(isBroken(a.service)) ||
        byText.compare(a.service.node_name || a.service.node_id, b.service.node_name || b.service.node_id) ||
        (a.service.id < b.service.id ? -1 : 1),
    )
    .map(({ service, score }) => ({ service, score }));
}

/**
 * The list with the same question, for more than the palette shows. A word that
 * no service has in its own names was found by the machine, which the list asks
 * for by its field. System parts are asked for when some were found.
 */
export function serviceListTarget(hits: readonly ServiceHit[], text: string): { path: string; query: Record<string, string> } {
  const params = serviceListParams("services");
  const some = (word: string, texts: (service: ServiceIndexEntry) => string[]) => hits.some(({ service }) => paletteMatchScore({ label: "", terms: texts(service) }, word) > 0);
  const words = normalizeSearch(text).split(" ").map((word) => {
    if (/^:?\d+$/.test(word)) return word;
    const safe = /[^\p{L}\p{N}._@-]|^-/u.test(word) ? `"${word.replace(/"/g, "")}"` : word;
    const byMachine = !some(word, (service) => [service.title, service.name]) && some(word, (service) => [service.node_name, service.node_id]);
    return byMachine ? `node:${safe}` : safe;
  });
  return { path: SERVICES_PATH, query: { [params.q]: words.join(" "), ...(hits.some(({ service }) => service.system) ? { [params.system]: "1" } : {}) } };
}
