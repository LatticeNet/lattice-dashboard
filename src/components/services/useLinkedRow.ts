/**
 * Bring the row a link names into the service list (serviceRosterModel
 * revealStep says what is in the way), then hand it to `show`.
 *
 * The table mirrors its page into the same address the filters live in, and
 * it builds that write on what the router has confirmed. So the row is shown
 * only once the address has settled: turning to page two while the removal of
 * a filter was still on its way cancelled the removal, and the filter came
 * back and hid the row.
 */
import { computed, ref, watch, type Ref } from "vue";

import type { FleetService, ServiceReport } from "@/lib/api/sovereignTypes";
import type { AsyncData } from "@/composables/useAsyncData";
import type { OwnedRoute } from "@/composables/useOwnedRoute";

import { revealStep } from "@/components/services/serviceRosterModel";

/** Another write can cancel a removal, so it is tried again, but a filter that keeps coming back wins. */
const CLEAR_TRIES = 3;

export function useLinkedRow(options: {
  owned: Pick<OwnedRoute, "settled">;
  /** The id in the address; "" for none. */
  id: Readonly<Ref<string>>;
  report: Pick<AsyncData<ServiceReport>, "data" | "lastUpdated">;
  showSystem: Ref<boolean>;
  /** The rows on screen: what the query and the filters keep. */
  rows: Readonly<Ref<readonly FleetService[]>>;
  /** The query's text does not read, so the rows are dimmed and none can take focus. */
  unread: Readonly<Ref<boolean>>;
  /** The query depends on a read that has not answered (serviceQuery queryPending), so the rows on screen are not its answer yet. */
  pending: Readonly<Ref<boolean>>;
  clearFilters: () => void;
  show: (id: string) => void;
}) {
  const { owned, id, report, showSystem, rows, unread, pending } = options;
  /** A new function whenever what is on screen changes. */
  const keeps = computed(() => {
    const onScreen = new Set(rows.value);
    const hidesAll = unread.value;
    return (row: FleetService) => !hidesAll && onScreen.has(row);
  });
  /** Why the row is not here. */
  const note = ref<"missing" | "certificate" | null>(null);
  /** Whether this link turned the system parts on, and whether the read that has them is still out. */
  let systemParts: "untouched" | "asked" | "read" = "untouched";
  let askedAt: number | undefined;
  let clears = 0;
  let done = "";

  watch(
    [id, report.data, showSystem, keeps, () => owned.settled(), pending],
    ([linked, , , , settled, waiting]) => {
      if (!linked) {
        done = "";
        clears = 0;
        systemParts = "untouched";
        return;
      }
      if (linked === done || !settled || waiting) return;
      if (systemParts === "asked" && report.lastUpdated.value !== askedAt) systemParts = "read";
      const step = revealStep(linked, { report: report.data.value, current: systemParts !== "asked", showSystem: showSystem.value, keeps: keeps.value });
      if (step === "wait") return;
      if (step === "showSystem") {
        systemParts = "asked";
        askedAt = report.lastUpdated.value;
        showSystem.value = true;
        return;
      }
      if (step === "clearFilters" && clears < CLEAR_TRIES) {
        clears += 1;
        options.clearFilters();
        return;
      }
      done = linked;
      note.value = step === "missing" ? (linked.startsWith("cert:") ? "certificate" : "missing") : null;
      if (step === "mark") options.show(linked);
      if (step === "missing" && systemParts === "read") showSystem.value = false;
    },
    { immediate: true, flush: "post" },
  );

  return { note };
}
