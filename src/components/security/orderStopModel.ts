/**
 * What the switches that stop orders mean for a page: who turned one on and
 * why, whether it can be lifted here, and which switch holds a machine.
 * Pure: no Vue, no i18n.
 */
import type { OrderStop, OrderStops } from "@/lib/api/orders";

/** The machine's own switch, or the one for all machines, which outranks it. */
export type StopHold = "fleet" | "node";

export function holdOn(stops: OrderStops | undefined, nodeId?: string): StopHold | null {
  if (!stops) return null;
  if (stops.fleet) return "fleet";
  return nodeId && stops.nodes.some((stop) => stop.node_id === nodeId) ? "node" : null;
}

/** Turned on by a person or a token, by a file on the server's own disk, or by how the server was started. */
export type StopOrigin = "person" | "server_file" | "server_start";

export function stopOrigin(stop: OrderStop): StopOrigin {
  if (stop.source === "file") return "server_file";
  if (stop.source === "start_option") return "server_start";
  return "person";
}

/** The switch in a file is lifted where the file is, never here. */
export function canLiftHere(stop: OrderStop): boolean {
  return stopOrigin(stop) !== "server_file";
}

/** What the server writes when nobody gave a reason; the console has its own words for each. */
const NO_REASON = new Set(["no reason given", "the cut-off file is present", "the server was started with task execution disabled"]);

/** The reason somebody wrote, or "" when there is none. */
export function stopReason(stop: OrderStop): string {
  const reason = stop.reason.trim();
  return NO_REASON.has(reason) ? "" : reason;
}

/** What to say after a switch was turned on: how much ended with it. */
export function endedParts(ended: { terminals_closed?: number; sessions_ended?: number }): { key: "terminals" | "sessions"; n: number }[] {
  return [
    { key: "terminals" as const, n: ended.terminals_closed ?? 0 },
    { key: "sessions" as const, n: ended.sessions_ended ?? 0 },
  ].filter((part) => part.n > 0);
}
