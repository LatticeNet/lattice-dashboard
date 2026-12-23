/**
 * One read of GET /api/services, for the fleet or for one node, shared by
 * the page that prints its totals and the list that prints its rows.
 *
 * Whether system parts are asked for is in the address (`<stateKey>.system=1`)
 * and the server leaves them out otherwise, so a phone does not download a
 * thousand units nobody asked to see. The read is repeated when that key or
 * the node changes.
 *
 * A session without node:read is not sent to the server to be refused every
 * poll: it gets the refusal the server would give, once.
 */
import { computed, watch, type ComputedRef, type WritableComputedRef } from "vue";

import { ApiError, api, type ServiceReport } from "@/lib/api";
import { useAsyncData, type AsyncData } from "@/composables/useAsyncData";
import { useOwnedRoute } from "@/composables/useOwnedRoute";
import { bindQueryParam } from "@/composables/useQueryParam";
import { useAuthStore } from "@/stores/auth";

import { serviceListParams, systemCodec } from "./serviceRosterModel";

export interface ServiceReportSource {
  report: AsyncData<ServiceReport>;
  /** Read again past the client's short answer cache: after a refusal that says the last answer is out of date. */
  readFresh: () => Promise<void>;
  /** System parts are asked for and shown. */
  showSystem: WritableComputedRef<boolean>;
  /** The session reads some nodes only, so every count here is over those. */
  confined: ComputedRef<boolean>;
  stateKey: string;
}

export const SERVICE_POLL_MS = 30_000;

export function useServiceReport(options: { nodeId?: () => string | undefined; stateKey?: string } = {}): ServiceReportSource {
  const stateKey = options.stateKey ?? "services";
  const auth = useAuthStore();
  const showSystem = bindQueryParam(useOwnedRoute(), serviceListParams(stateKey).system, systemCodec);
  const canRead = auth.can("node:read");

  let fresh = false;
  const report = useAsyncData<ServiceReport>(
    (signal) => {
      const past = fresh;
      fresh = false;
      if (!canRead) return Promise.reject(new ApiError(403, "capability_denied", "forbidden"));
      return api.services.list({ node_id: options.nodeId?.(), system: showSystem.value ? 1 : undefined }, { signal, fresh: past });
    },
    { pollInterval: canRead ? SERVICE_POLL_MS : 0 },
  );
  function readFresh(): Promise<void> {
    fresh = true;
    return report.refresh();
  }
  watch([showSystem, () => options.nodeId?.()], () => void report.refresh());

  const confined = computed(() => {
    const list = auth.principal?.server_allowlist ?? [];
    return list.length > 0 && !list.includes("*");
  });

  return { report, readFresh, showSystem, confined, stateKey };
}
