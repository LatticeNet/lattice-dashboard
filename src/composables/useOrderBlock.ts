/**
 * Why an order to a machine cannot go out right now, in one sentence for the
 * button that is off. Every page with such a button asks here, so the same
 * cause reads the same everywhere.
 */
import { useI18n } from "vue-i18n";

import type { Node } from "@/lib/api";
import { useOrderStopsStore } from "@/stores/orderStops";

/** What the order needs from the machine. */
export type OrderNeed = "tasks" | "terminal";
export type OrderBlock = "fleet" | "node";

export function useOrderBlock() {
  const { t } = useI18n();
  const stops = useOrderStopsStore();

  /** The cause, or null when nothing the console knows is in the way. Without a node: orders in general. */
  function blockOf(node?: Pick<Node, "id"> | null, _need: OrderNeed = "tasks"): OrderBlock | null {
    return stops.hold(node?.id);
  }

  const textOf = (block: OrderBlock | null): string => (block ? t(`orders.block.${block}`) : "");

  return { blockOf, textOf, reason: (node?: Pick<Node, "id"> | null, need?: OrderNeed) => textOf(blockOf(node, need)) };
}
