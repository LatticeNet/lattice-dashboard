/**
 * Why an order to a machine cannot go out right now, in one sentence for the
 * button that is off. Every page with such a button asks here, so the same
 * cause reads the same everywhere.
 */
import { useI18n } from "vue-i18n";

import type { Node } from "@/lib/api";
import { refusal, type LevelFields } from "@/lib/nodeLevel";
import { useOrderStopsStore } from "@/stores/orderStops";

/** What the order needs from the machine. */
export type OrderNeed = "tasks" | "terminal";
export type OrderBlock = "fleet" | "node" | "frozen" | "level";
/** A machine as far as this asks: its id, and what it says about itself when the page knows. */
export type OrderTarget = Pick<Node, "id"> & LevelFields;

export function useOrderBlock() {
  const { t } = useI18n();
  const stops = useOrderStopsStore();

  /** The cause, or null when nothing the console knows is in the way. Without a node: orders in general. */
  function blockOf(node?: OrderTarget | null, need: OrderNeed = "tasks"): OrderBlock | null {
    return stops.hold(node?.id) ?? refusal(node, need);
  }

  /** Why the machine itself would not run a task, whatever the switches say: a plan can still be made and wait for them. */
  const refusedByMachine = (node?: OrderTarget | null): string => textOf(refusal(node, "tasks"));

  const textOf = (block: OrderBlock | null): string => (block ? t(`orders.block.${block}`) : "");

  return { blockOf, textOf, refusedByMachine, reason: (node?: OrderTarget | null, need?: OrderNeed) => textOf(blockOf(node, need)) };
}
