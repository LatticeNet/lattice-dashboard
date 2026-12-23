/**
 * Pure model for the lines the map draws between machines: the VPN topology
 * joined into one line per pair of marks, how thick each is, what it touches,
 * and what cannot be drawn.
 *
 * A line is a straight connection between two points on the map. It says that
 * a VPN line runs from one machine to the other, never which way the traffic
 * takes, so nothing here knows about cables or routes.
 */

/**
 * How the server knows of a link, the surest first: a route committed in
 * Lattice, one the machine's own configuration declares, or one inferred from
 * matching the two ends. The server names the surest of a direction's lines.
 */
export const LINE_KINDS = ["committed", "declared", "inferred"] as const;
export type LineKind = (typeof LINE_KINDS)[number];

/** One direction between two machines, as the topology or the line chains name it. */
export interface MachineLink {
  fromNodeId: string;
  toNodeId: string;
  /** VPN lines that run this way. */
  lineCount: number;
  /** Undefined where the server says something this console does not know. */
  kind?: LineKind;
  /** Of these lines, those whose route is known to have failed, or to differ from what was committed. */
  failed: number;
  drifted: number;
}

export interface TopologyEdge {
  from_node_id: string;
  to_node_id: string;
  line_count: number;
  kind?: string;
}

/** A line chain as the map needs it; `state` is topologyModel.chainState. */
export interface ChainEnds {
  source_line_uuid: string;
  source_node_id: string;
  current?: { target_node_id?: string } | null;
  state: "converged" | "pending" | "drifted" | "failed";
}

/**
 * Every link between two different machines, once per direction. The topology
 * counts its lines. Where it does not name a direction (a server without the
 * route), the chains do, one line per source line. A chain never adds to what
 * the topology counted, but what it knows of a failure is kept either way.
 */
export function machineLinks(edges: readonly TopologyEdge[], chains: readonly ChainEnds[]): MachineLink[] {
  const byDirection = new Map<string, MachineLink>();
  const linkOf = (fromNodeId: string, toNodeId: string): MachineLink | undefined => {
    if (!fromNodeId || !toNodeId || fromNodeId === toNodeId) return undefined;
    const key = `${fromNodeId}\n${toNodeId}`;
    let held = byDirection.get(key);
    if (!held) byDirection.set(key, (held = { fromNodeId, toNodeId, lineCount: 0, failed: 0, drifted: 0 }));
    return held;
  };
  const surer = (a: LineKind | undefined, b: LineKind | undefined) => LINE_KINDS.find((kind) => kind === a || kind === b);
  for (const edge of edges) {
    const link = linkOf(edge.from_node_id, edge.to_node_id);
    if (!link) continue;
    link.lineCount += Math.max(1, edge.line_count);
    link.kind = surer(link.kind, LINE_KINDS.find((kind) => kind === edge.kind));
  }
  const counted = new Set(byDirection.values());
  const seen = new Set<string>();
  for (const chain of chains) {
    const link = linkOf(chain.source_node_id, chain.current?.target_node_id ?? "");
    const line = chain.source_line_uuid.trim().toLowerCase();
    if (!link || seen.has(line)) continue;
    seen.add(line);
    if (!counted.has(link)) {
      link.lineCount += 1;
      link.kind = "committed";
    }
    if (chain.state === "failed") link.failed += 1;
    if (chain.state === "drifted") link.drifted += 1;
  }
  return [...byDirection.values()];
}

/** One machine another one has VPN lines with, for the machine's card. */
export interface Connection {
  nodeId: string;
  /** Lines from the card's machine to that one, and back. */
  out: number;
  back: number;
  kinds: LineKind[];
  failed: number;
  drifted: number;
}

/** Whom a machine has VPN lines with: what failed first, then the most lines. */
export function connectionsOf(id: string, links: readonly MachineLink[]): Connection[] {
  const byPeer = new Map<string, Connection>();
  for (const link of links) {
    const outward = link.fromNodeId === id;
    if (!outward && link.toNodeId !== id) continue;
    const nodeId = outward ? link.toNodeId : link.fromNodeId;
    const held = byPeer.get(nodeId) ?? { nodeId, out: 0, back: 0, kinds: [], failed: 0, drifted: 0 };
    if (outward) held.out += link.lineCount;
    else held.back += link.lineCount;
    held.kinds = LINE_KINDS.filter((kind) => kind === link.kind || held.kinds.includes(kind));
    held.failed += link.failed;
    held.drifted += link.drifted;
    byPeer.set(nodeId, held);
  }
  return [...byPeer.values()].sort((a, b) => b.failed - a.failed || b.drifted - a.drifted || b.out + b.back - (a.out + a.back) || (a.nodeId < b.nodeId ? -1 : 1));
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

/**
 * What the lines answer to: the line or the mark under the pointer or the
 * keyboard, or machines: one of a pile, or those that are open. A machine
 * lights its own lines only, not those of the others in its mark.
 */
export type LinkFocus = { link: string } | { mark: string } | { machines: ReadonlySet<string> } | null;

/** The open machines as the lines' focus while nothing is pointed at; those not on the map (`markOf`) do not count. */
export function openFocus(ids: readonly string[], markOf: ReadonlyMap<string, string>): LinkFocus {
  const machines = new Set(ids.filter((id) => markOf.has(id)));
  return machines.size ? { machines } : null;
}

/** Whether a line is lit, steps back, or rests. A mark lights every line that ends in it, a machine those it is an end of. */
export function linkEmphasis(link: Pick<MarkLink, "key" | "a" | "b"> & { pairs: readonly Pick<MachineLink, "fromNodeId" | "toNodeId">[] }, focus: LinkFocus): "lit" | "dim" | "plain" {
  if (!focus) return "plain";
  if ("link" in focus) return focus.link === link.key ? "lit" : "dim";
  if ("machines" in focus) return link.pairs.some((pair) => focus.machines.has(pair.fromNodeId) || focus.machines.has(pair.toNodeId)) ? "lit" : "dim";
  return focus.mark === link.a || focus.mark === link.b ? "lit" : "dim";
}
