/**
 * Whether an order can go to a machine, and why not. The one place that
 * decides it: a button, a menu entry, the command palette, a confirmation and
 * the handler behind each ask here, so none of them sends what another would
 * hold back. The causes in the order they are told: the switch for all
 * machines, the machine's own switch, orders stopped on the machine, and the
 * level it set for itself.
 *
 * Pure: no Vue, no i18n. Words are under orders.block (composables/useOrderBlock).
 */
import type { OrderStops } from "@/lib/api/orders";
import type { Node } from "@/lib/api/types";
import { holdOn } from "@/components/security/orderStopModel";
import { refusal, type LevelFields } from "@/lib/nodeLevel";

/**
 * What goes to the machine. "plan" is only a plan made for it: that waits for
 * the switches, so they do not count, but a machine that takes no orders would
 * never run it.
 */
export type OrderNeed = "tasks" | "terminal" | "ip_script" | "plan";
export type OrderBlock = "fleet" | "node" | "frozen" | "level";
/** A machine as far as this asks: its id, and what it says about itself when the page knows. */
export type OrderTarget = Pick<Node, "id"> & LevelFields;

/** The cause, or null when nothing the console knows is in the way. Without a node: orders in general. */
export function orderBlock(stops: OrderStops | undefined, node: OrderTarget | null | undefined, need: OrderNeed = "tasks"): OrderBlock | null {
  if (need === "plan") return refusal(node, "tasks");
  return holdOn(stops, node?.id) ?? refusal(node, need);
}

/** The machine by its id, or the bare id for one the page has not read: its switches still count. */
export function orderTarget(id: string, nodes: readonly OrderTarget[]): OrderTarget {
  return nodes.find((node) => node.id === id) ?? { id };
}

/** Which of these machines an order cannot go to. One of them is enough for the server to refuse a task for all. */
export function blockedTargets(stops: OrderStops | undefined, ids: readonly string[], nodes: readonly OrderTarget[], need: OrderNeed = "tasks"): { id: string; block: OrderBlock }[] {
  return [...new Set(ids)].flatMap((id) => {
    const block = orderBlock(stops, orderTarget(id, nodes), need);
    return block ? [{ id, block }] : [];
  });
}
