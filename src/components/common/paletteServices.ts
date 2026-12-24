/**
 * Services in the command palette (design 35 S4, section 5): which ones a query
 * finds, in which order, and the way to the list of all of them.
 *
 *   :7001   ports only, also inside a range
 *   7001    ports and text
 *   nginx   the title or the name an operator gave it first, then the unit,
 *           then the machine and hostnames
 *
 * The first entry is the one Enter opens, so what is broken comes before what
 * runs, and a part of the operating system comes after everything else.
 *
 * Free of Vue so `node --test` covers it directly.
 */
import type { ServiceIndexEntry } from "@/lib/api";
import { healthRank, isFoundBy, isPortOf, localNameOf, serviceListParams } from "@/components/services/serviceRosterModel";
import { SERVICES_PATH } from "@/components/services/serviceRoutes";

import { normalizeSearch, paletteMatchScore } from "./commandPaletteModel";

/** How many services the palette lists before it leads to the list. */
export const PALETTE_SERVICES = 8;

const PORT_ONLY = /^:(\d{1,5})$/;
/** Only a port was asked for, so nothing else in the palette answers. */
export const isPortQuery = (query: string): boolean => PORT_ONLY.test(query.trim());

export interface ServiceHit {
  service: ServiceIndexEntry;
  /** As paletteMatchScore counts, so the group can stand among the others. */
  score: number;
  /** The list finds it too. It has no hostnames, so a service that only those found is not there. */
  listed: boolean;
  /** Its first line: the title, or the name an operator gave it where that is what the text found. */
  label: string;
}

/** A port that was typed is as good a match as a whole name. */
const PORT_SCORE = 100;

/**
 * Whether a service answers every word, how well, and by what: 3 its first line
 * or a port, 2 its other names, 1 anything else. What finds it is isFoundBy, which
 * the list shares; only the order is the palette's own.
 */
function match(service: ServiceIndexEntry, words: readonly string[]): (Omit<ServiceHit, "service"> & { tier: number }) | undefined {
  const missed = words.filter((word) => !isFoundBy(service, word, service.signed_name));
  if (missed.some((word) => !service.names?.some((name) => normalizeSearch(name).includes(word)))) return undefined;
  const listed = !missed.length;
  const texts = words.filter((word) => !isPortOf(service, word));
  const title = service.title || service.name;
  const signed = service.signed_name ?? "";
  const label = texts.some((word) => normalizeSearch(signed).includes(word) && !normalizeSearch(title).includes(word)) ? signed : title;
  if (!texts.length) return { tier: 3, score: PORT_SCORE, listed, label };
  const text = texts.join(" ");
  const byLabel = paletteMatchScore({ label }, text);
  if (byLabel) return { tier: 3, score: byLabel, listed, label };
  const own = [title, service.name, localNameOf(service.id), signed];
  const byName = paletteMatchScore({ label, terms: own }, text);
  if (byName) return { tier: 2, score: byName, listed, label };
  return { tier: 1, score: paletteMatchScore({ label, terms: [...own, service.node_name, service.node_id, ...(service.names ?? [])] }, text) || LEAST_SCORE, listed, label };
}
/** Of a hit that the palette's own scale gives nothing, such as one letter inside a machine's name. */
const LEAST_SCORE = 1;

const BROKEN = 2; // failed and flapping lead the order of healths
const isBroken = (service: ServiceIndexEntry): boolean => healthRank(service.health) < BROKEN;
const byText = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

const wordsOf = (text: string): string[] => normalizeSearch(text).split(" ").filter(Boolean);

/** Every service that answers the query, the best one first. */
export function serviceHits(services: readonly ServiceIndexEntry[], text: string): ServiceHit[] {
  const words = wordsOf(text);
  if (!words.length) return [];
  return services
    .flatMap((service) => {
      const found = match(service, words);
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
    .map(({ tier: _tier, ...hit }) => hit);
}

/** A word as `any:` takes it. A bare word there reads more, such as a program and an image, and no machine. */
const asked = (word: string): string => `any:${/^[\p{L}\p{N}][\p{L}\p{N}._@-]*$/u.test(word) ? word : `"${word.replace(/[\\"]/g, "\\$&")}"`}`;

/**
 * The way to the list when the palette found more than it shows: how many
 * services stand there, and the address that keeps just those. System parts are
 * asked for when some were found. Undefined when the list has nothing more.
 */
export function serviceListOf(hits: readonly ServiceHit[], text: string): { count: number; to: { path: string; query: Record<string, string> } } | undefined {
  if (!hits.slice(PALETTE_SERVICES).some((hit) => hit.listed)) return undefined;
  const params = serviceListParams("services");
  const there = hits.filter((hit) => hit.listed);
  return {
    count: there.length,
    to: { path: SERVICES_PATH, query: { [params.q]: wordsOf(text).map(asked).join(" "), ...(there.some(({ service }) => service.system) ? { [params.system]: "1" } : {}) } },
  };
}
