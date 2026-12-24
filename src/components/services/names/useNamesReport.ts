/**
 * GET /api/names for the services page: read once when the page opens, for the
 * tab and its count, and again every minute while the list is on screen. The
 * answer holds every name of the fleet and Cloudflare is read every quarter of
 * an hour, so more often would only cost.
 *
 * While a read of Cloudflare is running or due, the answer is read every few
 * seconds until it has landed, and not longer than a read may take.
 */
import { computed, onScopeDispose, ref, watch, type ComputedRef, type Ref } from "vue";
import { useDocumentVisibility } from "@vueuse/core";
import { useI18n } from "vue-i18n";

import { ApiError, api, isOrderNotSent, type NamesReport } from "@/lib/api";
import { useAsyncData, type AsyncData } from "@/composables/useAsyncData";
import { useAuthStore } from "@/stores/auth";

import { isImportBusy } from "./namesModel";
import { UNREADABLE, mayReadNames, readNames } from "./namesRoutes";

export const NAMES_POLL_MS = 60_000;
export const NAMES_FOLLOW_MS = 3_000;
/** A read takes a minute at most, and the server looks every twenty seconds whether one is due. */
const FOLLOW_FOR_MS = 120_000;

/** What became of "Read now". `wait`: in how many seconds it can be asked again, when the server said so. */
export type ReadNowResult = { kind: "started" } | { kind: "noToken" } | { kind: "tooEarly"; wait?: number } | { kind: "failed"; message: string };

export interface NamesSource {
  report: AsyncData<NamesReport>;
  /** Whether this account may read names and the server has them, as far as is known. */
  may: ComputedRef<boolean>;
  mayReadNow: ComputedRef<boolean>;
  /** A read of Cloudflare is running or due. */
  busy: ComputedRef<boolean>;
  asking: Ref<boolean>;
  readNow: () => Promise<ReadNowResult>;
}

export function useNamesReport(onScreen: () => boolean): NamesSource {
  const auth = useAuthStore();
  const { t } = useI18n();
  const visibility = useDocumentVisibility();
  const may = computed(() => mayReadNames(auth));

  let triedAt = 0;
  const report = useAsyncData<NamesReport>(
    async (signal) => {
      triedAt = Date.now();
      try {
        return await readNames(auth.principal?.actor_id, { signal });
      } catch (error) {
        throw error instanceof ApiError && error.code === UNREADABLE ? new Error(t("names.unreadable")) : error;
      }
    },
    { immediate: may.value },
  );
  // Another build of the server, or another account, may have them.
  watch(may, (now) => now && void report.refresh());

  const busy = computed(() => !!report.data.value && isImportBusy(report.data.value.import));
  let busySince = 0;
  watch(busy, (now) => (busySince = now ? Date.now() : 0), { immediate: true, flush: "sync" });

  function due(): number {
    return busy.value && Date.now() - busySince < FOLLOW_FOR_MS ? NAMES_FOLLOW_MS : NAMES_POLL_MS;
  }
  function look(): void {
    if (may.value && onScreen() && visibility.value !== "hidden" && Date.now() - triedAt >= due()) void report.refresh();
  }
  const timer = setInterval(look, 1000);
  onScopeDispose(() => clearInterval(timer));

  const asking = ref(false);
  async function readNow(): Promise<ReadNowResult> {
    asking.value = true;
    try {
      const { import: state } = await api.names.readNow();
      // The state as it is now, so the list says at once that a read is due. The names stay.
      if (report.data.value) report.data.value = { ...report.data.value, import: state };
      busySince = Date.now();
      return { kind: "started" };
    } catch (error) {
      if (isOrderNotSent(error)) return { kind: "failed", message: error.message };
      if (error instanceof ApiError && error.status === 409) {
        void report.refresh();
        return { kind: "noToken" };
      }
      if (error instanceof ApiError && error.status === 429) return { kind: "tooEarly", wait: error.retryAfter };
      return { kind: "failed", message: error instanceof Error ? error.message : String(error) };
    } finally {
      asking.value = false;
    }
  }

  return { report: { ...report, pollMs: NAMES_POLL_MS }, may, mayReadNow: computed(() => may.value && auth.can("inventory:admin")), busy, asking, readNow };
}
