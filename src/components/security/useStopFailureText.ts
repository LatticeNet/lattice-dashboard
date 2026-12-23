/** The sentence for a switch-on that did not simply work: the same in the dialog and in the notice it leaves. */
import { computed, type ComputedRef } from "vue";
import { useI18n } from "vue-i18n";

import { useOrderStopsStore } from "@/stores/orderStops";

export function useStopFailureText(): ComputedRef<string> {
  const { t } = useI18n();
  const stops = useOrderStopsStore();
  return computed(() => {
    const failure = stops.failure;
    if (!failure) return "";
    const node = failure.scope.scope === "node";
    const words = { name: failure.name ?? (failure.scope.scope === "node" ? failure.scope.node_id : ""), reason: failure.reason || t("orders.stop.noAnswer") };
    switch (failure.kind) {
      case "unsaved":
        return t("orders.stop.notSaved");
      case "underFleet":
        return t("orders.stop.failedUnderFleet", words);
      case "unknown":
        return node ? t("orders.stop.failedUnknownNode", words) : t("orders.stop.failedUnknown");
      default:
        return node ? t("orders.stop.failedNode", words) : t("orders.stop.failed", words);
    }
  });
}
