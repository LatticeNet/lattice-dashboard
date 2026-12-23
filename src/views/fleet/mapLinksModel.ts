/**
 * Pure model for the lines the map draws between machines: the VPN topology
 * joined into one line per pair of marks, how thick each is, what it touches,
 * and what cannot be drawn.
 *
 * A line is a straight connection between two points on the map. It says that
 * a VPN line runs from one machine to the other, never which way the traffic
 * takes, so nothing here knows about cables or routes.
 */

/** One direction between two machines, as the topology or a line chain names it. */
export interface MachineLink {
  fromNodeId: string;
  toNodeId: string;
  /** VPN lines that run this way. */
  lineCount: number;
}

export interface TopologyEdge {
  from_node_id: string;
  to_node_id: string;
  line_count: number;
}

export interface ChainEnds {
  source_node_id: string;
  current?: { target_node_id?: string } | null;
}

/**
 * Every link between two different machines, once per direction. The topology
 * counts its lines; a chain only says that one exists, so it adds a link the
 * topology did not name and never a second count for one it did.
 */
export function machineLinks(edges: readonly TopologyEdge[], chains: readonly ChainEnds[]): MachineLink[] {
  const byDirection = new Map<string, MachineLink>();
  const add = (fromNodeId: string, toNodeId: string, lines: number, counted: boolean) => {
    if (!fromNodeId || !toNodeId || fromNodeId === toNodeId) return;
    const key = `${fromNodeId}\n${toNodeId}`;
    const held = byDirection.get(key);
    if (!held) byDirection.set(key, { fromNodeId, toNodeId, lineCount: Math.max(1, lines) });
    else if (counted) held.lineCount += Math.max(1, lines);
  };
  for (const edge of edges) add(edge.from_node_id, edge.to_node_id, edge.line_count, true);
  for (const chain of chains) add(chain.source_node_id, chain.current?.target_node_id ?? "", 1, false);
  return [...byDirection.values()];
}

/** The lines between two marks, drawn as one. */
export interface MarkLink {
  /** Both marks' keys, in a fixed order, so both directions are one line. */
  key: string;
  a: string;
  b: string;
  /** VPN lines from a to b, and back. */
  forward: number;
  back: number;
  /** The machines the lines join, for the card. */
  pairs: MachineLink[];
}

export interface LinkSummary {
  links: MarkLink[];
  /** Lines whose two machines share one mark at this zoom. */
  inside: number;
  /** Lines with an end that is not on the map: filtered out, or without a place. */
  offMap: number;
}

/**
 * Join the machines' links by the marks they are drawn in at this zoom.
 * Thirty lines from one city to another are one line that says thirty, not
 * thirty on top of each other. What is not drawn is counted, so the page can
 * say so.
 */
export function linksBetweenMarks(links: readonly MachineLink[], markOf: ReadonlyMap<string, string>): LinkSummary {
  const byPair = new Map<string, MarkLink>();
  let inside = 0;
  let offMap = 0;
  for (const link of links) {
    const from = markOf.get(link.fromNodeId);
    const to = markOf.get(link.toNodeId);
    if (from === undefined || to === undefined) {
      offMap += link.lineCount;
      continue;
    }
    if (from === to) {
      inside += link.lineCount;
      continue;
    }
    const [a, b] = from < to ? [from, to] : [to, from];
    const key = `${a}|${b}`;
    const held = byPair.get(key) ?? { key, a, b, forward: 0, back: 0, pairs: [] };
    if (from === a) held.forward += link.lineCount;
    else held.back += link.lineCount;
    held.pairs.push(link);
    byPair.set(key, held);
  }
  // Thin ones last, so a single line is not buried under a bundle that crosses it.
  const out = [...byPair.values()].sort((x, y) => y.forward + y.back - (x.forward + x.back) || (x.key < y.key ? -1 : 1));
  for (const link of out) link.pairs.sort((x, y) => y.lineCount - x.lineCount || (x.fromNodeId + x.toNodeId < y.fromNodeId + y.toNodeId ? -1 : 1));
  return { links: out, inside, offMap };
}

/** A line's thickness in px: 1 for one VPN line, a little more each time the number doubles, 2 from 32 on. Two hundred of them must leave the map readable. */
export function linkWidth(lines: number): number {
  return Math.min(2, 1 + Math.log2(Math.max(1, lines)) * 0.2);
}
/** What a lit line gains in width, so it stands out from the ones it crosses. */
export const LIT_EXTRA_PX = 0.75;

/** How strong a VPN line is drawn: a hint at rest, so land, cables and marks stay readable under two hundred of them, and full when asked about. */
export const LINE_OPACITY = { plain: 0.2, dim: 0.07, lit: 1 } as const;
/** The latency layer's arcs: one per place and switched on to be read, so they rest strong. */
export const ARC_OPACITY = { plain: 0.8, dim: 0.12, lit: 1 } as const;

/** What the lines answer to: the line or the mark under the pointer or the keyboard, or the marks of the machines that are open. */
export type LinkFocus = { link: string } | { mark: string } | { marks: ReadonlySet<string> } | null;

/** The marks of the open machines, as the lines' focus while nothing is pointed at. */
export function openFocus(ids: readonly string[], markOf: ReadonlyMap<string, string>): LinkFocus {
  const marks = new Set(ids.map((id) => markOf.get(id)).filter((key): key is string => key !== undefined));
  return marks.size ? { marks } : null;
}

/** Whether a line is lit, steps back, or rests. A mark lights every line that ends in it. */
export function linkEmphasis(link: Pick<MarkLink, "key" | "a" | "b">, focus: LinkFocus): "lit" | "dim" | "plain" {
  if (!focus) return "plain";
  if ("link" in focus) return focus.link === link.key ? "lit" : "dim";
  if ("marks" in focus) return focus.marks.has(link.a) || focus.marks.has(link.b) ? "lit" : "dim";
  return focus.mark === link.a || focus.mark === link.b ? "lit" : "dim";
}
