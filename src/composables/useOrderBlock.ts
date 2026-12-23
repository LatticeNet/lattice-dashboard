/**
 * Why an order to a machine cannot go out right now, in one sentence for the
 * button that is off and for the handler behind it. The decision is
 * lib/orderTarget's; this adds the switches as they are now and the words.
 */
import { useI18n } from "vue-i18n";

import { blockedTargets, orderBlock, orderTarget, type OrderBlock, type OrderNeed, type OrderTarget } from "@/lib/orderTarget";
import { useOrderStopsStore } from "@/stores/orderStops";

export type { OrderBlock, OrderNeed, OrderTarget };

export function useOrderBlock() {
  const { t } = useI18n();
  const stops = useOrderStopsStore();

  const textOf = (block: OrderBlock | null): string => (block ? t(`orders.block.${block}`) : "");
  const blockOf = (node?: OrderTarget | null, need?: OrderNeed): OrderBlock | null => orderBlock(stops.stops, node, need);
  /** The reason for one machine, "" when an order can go to it. */
  const reason = (node?: OrderTarget | null, need?: OrderNeed): string => textOf(blockOf(node, need));

  /** The reason for an order to several machines: the cause for a single one, else the names of those that cannot take it. */
  function reasonFor(ids: readonly string[], nodes: readonly (OrderTarget & { name?: string })[], need?: OrderNeed, join = (names: string[]) => names.join(", ")): string {
    const blocked = blockedTargets(stops.stops, ids, nodes, need);
    if (!blocked.length) return "";
    if (blocked[0]!.block === "fleet" || new Set(ids).size === 1) return textOf(blocked[0]!.block);
    return t("orders.block.targets", { names: join(blocked.map(({ id }) => nodes.find((node) => node.id === id)?.name || id)) });
  }

  return { blockOf, reason, reasonFor, target: orderTarget };
}
