/**
 * Pure model for the map page's controls and its panel: which layers are on
 * and how the address spells them, whether the panel is open, the regions it
 * lists, and where a dragged sheet comes to rest.
 */
import { nodeStatus, type NodeStatusInput } from "@/lib/nodeStatus";
import { project } from "@/views/fleet/fleetMapModel";

/** The cable layer in the address: `cables=on` or `cables=off`; without it, on from 768 px and off on a phone. */
export type CableChoice = "on" | "off" | "auto";

export const cableChoiceCodec = {
  parse: (raw: unknown): CableChoice => (raw === "on" || raw === "off" ? raw : "auto"),
  format: (value: CableChoice): string | undefined => (value === "auto" ? undefined : value),
};

export function cablesShown(choice: CableChoice, wide: boolean): boolean {
  return choice === "auto" ? wide : choice === "on";
}

/** The choice a press of the switch writes: nothing when the answer is what this screen does anyway. */
export function toggleCables(shown: boolean, wide: boolean): CableChoice {
  const next = !shown;
  return next === wide ? "auto" : next ? "on" : "off";
}

export const PANEL_KEY = "lattice.map.panel";

/** Open unless it was closed; on a phone, where it covers half the map, closed unless it was opened. */
export function panelOpenAtStart(stored: string | null, wide: boolean): boolean {
  if (stored === "open") return true;
  if (stored === "closed") return false;
  return wide;
}

export interface MapRegion {
  /** The country code, or "" for located nodes whose country is unknown. */
  country: string;
  ids: string[];
  /** Nodes that are not reporting. */
  down: number;
  /** The cities, most nodes first. */
  cities: string[];
  /** Map points of its nodes, for a view that holds them. */
  points: { x: number; y: number }[];
}

export interface PlacedNode extends NodeStatusInput {
  id: string;
  geo?: { lat?: number; lon?: number; city?: string; country?: string };
}

/** Located nodes by country: the ones with something down first, then the fullest. */
export function regionsOf(nodes: readonly PlacedNode[]): MapRegion[] {
  const byCountry = new Map<string, MapRegion & { count: Map<string, number> }>();
  for (const node of nodes) {
    const { lat, lon } = node.geo ?? {};
    if (typeof lat !== "number" || typeof lon !== "number") continue;
    const country = (node.geo?.country ?? "").trim().toUpperCase();
    const region = byCountry.get(country) ?? { country, ids: [], down: 0, cities: [], points: [], count: new Map<string, number>() };
    region.ids.push(node.id);
    region.points.push(project(lon, lat));
    if (["offline", "never_reported"].includes(nodeStatus(node))) region.down += 1;
    const city = node.geo?.city?.trim();
    if (city) region.count.set(city, (region.count.get(city) ?? 0) + 1);
    byCountry.set(country, region);
  }
  return [...byCountry.values()]
    .map(({ count, ...region }) => ({ ...region, cities: [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([city]) => city) }))
    .sort((a, b) => Number(b.down > 0) - Number(a.down > 0) || b.ids.length - a.ids.length || (a.country < b.country ? -1 : 1));
}

/** How far a flick carries on, in px, from its speed in px per second (the decay of a scroll). */
export function flickDistance(speed: number, decay = 0.99): number {
  return ((speed / 1000) * decay) / (1 - decay);
}

/** Whether a sheet let go `dragged` px below its open place, at `speed` px per second downward, closes. */
export function sheetCloses(dragged: number, speed: number, height: number): boolean {
  return dragged + flickDistance(speed) > height / 2;
}
