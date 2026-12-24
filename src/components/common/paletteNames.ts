/**
 * Names from Cloudflare in the command palette (design 35 S4, part 4): which
 * ones a text finds, in which order, and the way to the list of all of them.
 *
 * A name is found by itself only. A machine or a service on its way has a
 * group of its own, and would bring every name that leads through it.
 *
 * Free of Vue so `node --test` covers it directly.
 */
import type { NameEntry } from "@/components/services/names/namesModel";
import { nameListTarget, type NamesTarget } from "@/components/services/names/namesRoutes";

import { normalizeSearch, paletteMatchScore } from "./commandPaletteModel";

/** How many names the palette lists before it leads to the list. */
export const PALETTE_NAMES = 8;

export interface NameHit {
  entry: NameEntry;
  /** As paletteMatchScore counts, so the group can stand among the others. */
  score: number;
}

const wordsOf = (text: string): string[] => normalizeSearch(text).split(" ").filter(Boolean);

/** Every name that has all the words in it, the best one first. Of two as good, what leads nowhere comes first, as in the list. */
export function nameHits(entries: readonly NameEntry[], text: string): NameHit[] {
  const words = wordsOf(text);
  if (!words.length) return [];
  return entries
    .filter((entry) => words.every((word) => entry.name.includes(word)))
    .map((entry) => ({ entry, score: paletteMatchScore({ label: entry.name }, text) }))
    .sort((a, b) => b.score - a.score);
}

/** A word as `name:` takes it. A star would stand for anything there. */
const asked = (word: string): string => `name:${/^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(word) ? word : `"${word.replace(/[\\"]/g, "\\$&")}"`}`;

/** The way to the list when the palette found more than it shows, with exactly the names it counted. */
export function nameListOf(hits: readonly NameHit[], text: string): { count: number; to: NamesTarget } | undefined {
  return hits.length > PALETTE_NAMES ? { count: hits.length, to: nameListTarget(wordsOf(text).map(asked).join(" ")) } : undefined;
}
