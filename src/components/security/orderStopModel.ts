/**
 * What the switches that stop orders mean for a page: who turned one on and
 * why, whether it can be lifted here, and which switch holds a machine.
 * Pure: no Vue, no i18n.
 */
import type { OrdersLifted, OrderStop, OrderStops, OrderStopScope } from "@/lib/api/orders";

/** The machine's own switch, or the one for all machines, which outranks it. */
export type StopHold = "fleet" | "node";

export function holdOn(stops: OrderStops | undefined, nodeId?: string): StopHold | null {
  if (!stops) return null;
  if (stops.fleet) return "fleet";
  return nodeId && stops.nodes.some((stop) => stop.node_id === nodeId) ? "node" : null;
}

/** One switch as far as the console can say. "unknown" is neither: no read that succeeded says so now. */
export type StopState = "on" | "off" | "unknown";

function asStop(raw: unknown): OrderStop | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const stop = raw as Partial<OrderStop>;
  if (typeof stop.source !== "string" || typeof stop.at !== "string") return undefined;
  const known: OrderStop = { ...stop, source: stop.source, at: stop.at, reason: typeof stop.reason === "string" ? stop.reason : "" };
  // A field that is there and no number is a number nobody knows; one that is not there is a server that does not count.
  if ("waiting_tasks" in stop) known.waiting_tasks = Number.isInteger(stop.waiting_tasks) && stop.waiting_tasks! >= 0 ? stop.waiting_tasks : null;
  return known;
}

/** The server's answer, or undefined when it is not one: a page of a proxy, or a field that is missing, says nothing about the switches. */
export function asStops(raw: unknown): OrderStops | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { fleet, nodes } = raw as Record<string, unknown>;
  if (!Array.isArray(nodes) || fleet === undefined) return undefined;
  const all = fleet === null ? null : asStop(fleet);
  const single = nodes.map(asStop);
  if (all === undefined || single.some((stop) => !stop?.node_id)) return undefined;
  return { fleet: all, nodes: single as OrderStop[] };
}

/** The switch for all machines, or the own one of `nodeId`. One that was on stays on until a read says otherwise; off needs a read that holds now. */
export function switchState(stops: OrderStops | undefined, sure: boolean, nodeId?: string): StopState {
  if (nodeId ? stops?.nodes.some((stop) => stop.node_id === nodeId) : stops?.fleet) return "on";
  return stops && sure ? "off" : "unknown";
}

/**
 * What turning a switch on came to. The server turns it on first and writes it
 * down after, and an answer can get lost on the way, so an error decides
 * nothing: the state read after it does.
 *   done        it is on
 *   unsaved     it is on, and the server could not write it down
 *   underFleet  the machine's own did not go on; the one for all machines is on
 *   off         it is not on
 *   unknown     nobody can say
 */
export type StopOutcome = "done" | "unsaved" | "underFleet" | "off" | "unknown";

export function stopOutcome(stops: OrderStops | undefined, sure: boolean, status: number, nodeId?: string): StopOutcome {
  if (!sure) return "unknown";
  if (switchState(stops, sure, nodeId) === "on") return status === 500 ? "unsaved" : "done";
  return nodeId && stops?.fleet ? "underFleet" : "off";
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

/** The account's name where the list of accounts has it, else the id. */
export function nameOfPerson(id: string, users: readonly { id: string; username: string }[]): string {
  return users.find((user) => user.id === id)?.username || id;
}

/**
 * What to ask before a switch is turned off: null when there is nothing to
 * choose (no task waits, or the server does not count them), else the number,
 * itself null when it is not known. A number from a read that is not `sure`
 * is not known either.
 */
export function liftQuestion(stop: OrderStop | null | undefined, sure: boolean): { waiting: number | null } | null {
  if (stop?.waiting_tasks === undefined) return null;
  if (!sure) return { waiting: null };
  return stop.waiting_tasks === 0 ? null : { waiting: stop.waiting_tasks };
}

/** Machines whose own switch is on and may hold tasks: those wait on when the switch for all machines goes off. */
export function heldApart(stops: OrderStops | undefined): string[] {
  return (stops?.nodes ?? []).filter((stop) => stop.node_id && stop.waiting_tasks !== undefined && stop.waiting_tasks !== 0).map((stop) => stop.node_id!);
}

export type LiftedPart =
  | { key: "cancelled" | "released"; n: number }
  | { key: "cancelledUnknown" | "releasedUnknown" | "noneLeft" }
  /** These machines keep their own switch on. */
  | { key: "stillWaiting"; nodes: string[] }
  /** The switch for all machines still holds this one. */
  | { key: "stillStopped" };

/** What to say after a switch was turned off. `keep` is the choice, undefined when none was offered. */
export function liftedParts(answer: OrdersLifted, scope: OrderStopScope, keep: boolean | undefined): LiftedPart[] {
  const held = scope.scope === "node" && !!answer.fleet;
  const n = keep ? answer.tasks_released : answer.tasks_cancelled;
  const word = keep ? "released" : "cancelled";
  const out: LiftedPart[] = [];
  if (n) out.push({ key: word, n });
  else if (n === null && keep !== undefined && !(keep && held)) out.push({ key: `${word}Unknown` });
  if (keep && scope.scope === "fleet") {
    const nodes = heldApart(answer);
    if (nodes.length) out.push({ key: "stillWaiting", nodes });
  }
  if (held) out.push({ key: "stillStopped" });
  if (n === 0 && keep !== undefined && !out.length) out.push({ key: "noneLeft" });
  return out;
}

/** The heading after a switch was turned off, a key of orders.stop. A machine under the switch for all gets no orders yet. */
export function liftedTitle(scope: OrderStopScope, fleet: OrderStop | null): "lifted" | "liftedNode" | "liftedNodeOwn" {
  if (scope.scope === "fleet") return "lifted";
  return fleet ? "liftedNodeOwn" : "liftedNode";
}

/** The sentence after a lift that failed, a key of orders.stop, by the state read since; null when the switch is off all the same. `held`: the server said that it can only be lifted there. */
export function liftFailureKey(state: StopState, stop: OrderStop | null, held: boolean): "liftFailed" | "heldByFile" | "liftUnknown" | null {
  if (state === "off") return null;
  if (state === "unknown") return "liftUnknown";
  return held || (stop && !canLiftHere(stop)) ? "heldByFile" : "liftFailed";
}
