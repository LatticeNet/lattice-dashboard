/**
 * The switches that stop orders, read once for the whole console: the banner,
 * the Security page, a machine's page and every page with a button that could
 * start an order. The shell reads them on a timer while somebody is signed in
 * (OrderStopBanner), and an order the server refused reads them at once.
 *
 * On a server without the switches nothing is read and nothing holds.
 */
import { defineStore } from "pinia";
import { computed, ref, shallowRef, watch } from "vue";

import { api, serverBoundsOrders, type OrderStop, type OrderStops, type OrderStopScope } from "@/lib/api";
import { clearGetCache } from "@/lib/api/client";
import { holdOn, type StopHold } from "@/components/security/orderStopModel";
import { useAuthStore } from "@/stores/auth";

export const useOrderStopsStore = defineStore("orderStops", () => {
  const auth = useAuthStore();
  const stops = shallowRef<OrderStops | undefined>(undefined);
  const failed = ref(false);
  /** The scope the confirmation dialog is open for (StopOrdersDialog), with the name to show. */
  const asking = shallowRef<{ scope: OrderStopScope; name?: string } | null>(null);

  const known = computed(() => serverBoundsOrders(auth.principal));
  const readable = computed(() => known.value && auth.can("node:read"));
  const confined = computed(() => auth.serverAllowlist.length > 0 && !auth.serverAllowlist.includes("*"));
  /** The switch for all machines is for an administrator of all machines. */
  const canStopFleet = computed(() => known.value && auth.can("node:admin") && !confined.value);
  const canStopNode = computed(() => known.value && auth.can("node:admin"));

  let latest = 0;
  /** `fresh` goes past the client's short answer cache: after a request that failed, the last answer may be from before it. */
  async function read(fresh = false): Promise<void> {
    if (!readable.value) return;
    if (fresh) clearGetCache();
    const mine = (latest += 1);
    try {
      const answer = await api.security.orderStops.get();
      if (mine !== latest) return;
      stops.value = answer;
      failed.value = false;
    } catch {
      // Keep what is known: a failed read must not take a banner down.
      if (mine === latest) failed.value = true;
    }
  }

  /** What an answer to a change says replaces whatever a read still on its way brings. */
  function take(answer: OrderStops): void {
    latest += 1;
    stops.value = { fleet: answer.fleet, nodes: answer.nodes };
    failed.value = false;
  }

  // Another principal reads other machines, and none reads nothing.
  watch(
    () => auth.principal?.actor_id,
    () => {
      latest += 1;
      stops.value = undefined;
      failed.value = false;
      asking.value = null;
    },
  );

  const fleet = computed<OrderStop | null>(() => stops.value?.fleet ?? null);
  const nodeStop = (nodeId: string): OrderStop | null => stops.value?.nodes.find((stop) => stop.node_id === nodeId) ?? null;
  const hold = (nodeId?: string): StopHold | null => holdOn(stops.value, nodeId);

  function ask(scope: OrderStopScope, name?: string): void {
    asking.value = { scope, name };
  }

  return { stops, failed, known, readable, canStopFleet, canStopNode, fleet, nodeStop, hold, read, take, asking, ask };
});
