/**
 * The switches that stop orders, read once for the whole console: the banner,
 * the Security page, a machine's page and every page with a button that could
 * start an order. The shell reads them on a timer while somebody is signed in
 * (OrderStopBanner), and an order the server refused reads them at once.
 *
 * "Off" is a claim, and only a read that succeeded and is not old makes it. A
 * switch that was on stays on through reads that fail, with `sure` false.
 *
 * On a server without the switches nothing is read and nothing holds.
 */
import { defineStore } from "pinia";
import { computed, ref, shallowRef, watch } from "vue";

import { ApiError, api, isOrderNotSent, serverBoundsOrders, type OrdersLifted, type OrderStop, type OrderStopped, type OrderStops, type OrderStopScope } from "@/lib/api";
import { clearGetCache } from "@/lib/api/client";
import { asStops, holdOn, liftQuestion, stopOutcome, switchState, type StopHold, type StopOutcome, type StopState } from "@/components/security/orderStopModel";
import { useAuthStore } from "@/stores/auth";

/** Two polls and a half (OrderStopBanner reads every 30 s): one late answer is not old yet. */
const OLD_AFTER_MS = 75_000;

/** A switch-on that did not simply work, on screen until it is retried, dismissed or answered by a later read. */
export interface StopFailure {
  kind: Exclude<StopOutcome, "done">;
  scope: OrderStopScope;
  name?: string;
  reason: string;
}

export const useOrderStopsStore = defineStore("orderStops", () => {
  const auth = useAuthStore();
  const stops = shallowRef<OrderStops | undefined>(undefined);
  const failed = ref(false);
  const old = ref(false);
  const failure = shallowRef<StopFailure | null>(null);
  /** The scope the confirmation dialog is open for (StopOrdersDialog), with the name to show. */
  const asking = shallowRef<{ scope: OrderStopScope; name?: string } | null>(null);

  const known = computed(() => serverBoundsOrders(auth.principal));
  const readable = computed(() => known.value && auth.can("node:read"));
  const confined = computed(() => auth.serverAllowlist.length > 0 && !auth.serverAllowlist.includes("*"));
  /** The switch for all machines is for an administrator of all machines. */
  const canStopFleet = computed(() => known.value && auth.can("node:admin") && !confined.value);
  const canStopNode = computed(() => known.value && auth.can("node:admin"));

  /** The newest read succeeded, and not long ago. */
  const sure = computed(() => !!stops.value && !failed.value && !old.value);

  let ageing: ReturnType<typeof setTimeout> | undefined;
  function learned(answer: OrderStops): void {
    stops.value = answer;
    failed.value = false;
    old.value = false;
    clearTimeout(ageing);
    ageing = setTimeout(() => (old.value = true), OLD_AFTER_MS);
    // A timer that only marks an answer as old must not keep a test run alive.
    (ageing as { unref?: () => void }).unref?.();
    const open = failure.value;
    const own = open && switchState(answer, true, open.scope.scope === "node" ? open.scope.node_id : undefined);
    if (open && own === "on" && open.kind !== "unsaved") failure.value = null;
    if (open && own === "off" && open.kind === "unsaved") failure.value = null;
  }

  let latest = 0;
  /** `fresh` goes past the client's short answer cache: after a request that failed, the last answer may be from before it. */
  async function read(fresh = false): Promise<void> {
    if (!readable.value) return;
    if (fresh) clearGetCache();
    const mine = (latest += 1);
    try {
      const answer = asStops(await api.security.orderStops.get());
      if (mine !== latest) return;
      if (answer) learned(answer);
      else failed.value = true;
    } catch {
      // Keep what is known: a failed read must not take a banner down.
      if (mine === latest) failed.value = true;
    }
  }

  /** What an answer to a change says replaces whatever a read still on its way brings. */
  function take(answer: OrderStops): void {
    latest += 1;
    const said = asStops(answer);
    if (said) return learned(said);
    failed.value = true;
    void read(true);
  }

  /** Turn a switch on, and say what came of it. Everything but "done" also stays in `failure`. */
  async function turnOn(scope: OrderStopScope, name: string | undefined, reason: string): Promise<{ kind: StopOutcome; answer?: OrderStopped }> {
    const nodeId = scope.scope === "node" ? scope.node_id : undefined;
    try {
      const answer = await api.security.orderStops.on(scope, reason);
      if (asStops(answer)) {
        take(answer);
        failure.value = null;
        return { kind: "done", answer };
      }
      await read(true);
      return settle(200, "");
    } catch (error) {
      await read(true);
      return settle(error instanceof ApiError ? error.status : 0, error instanceof Error ? error.message : "");
    }
    function settle(status: number, why: string): { kind: StopOutcome } {
      const kind = stopOutcome(stops.value, sure.value, status, nodeId);
      failure.value = kind === "done" ? null : { kind, scope, name, reason: why };
      return { kind };
    }
  }

  const ownOf = (scope: OrderStopScope): OrderStop | null => (scope.scope === "node" ? nodeStop(scope.node_id) : fleet.value);

  /** What to ask before turning a switch off, by a number read now. A server that does not count the tasks is not read again. */
  async function beforeLift(scope: OrderStopScope): Promise<{ waiting: number | null } | null> {
    if (ownOf(scope)?.waiting_tasks === undefined) return null;
    await read(true);
    return liftQuestion(ownOf(scope), sure.value);
  }

  /**
   * Turn a switch off. `keep` lets the waiting tasks run; left out when there
   * was nothing to choose. The server may have done it and still answer with an
   * error, or the answer gets lost, so after a failure confirmedState says what
   * it came to: until a read succeeds, nothing is known.
   */
  async function turnOff(scope: OrderStopScope, keep?: boolean): Promise<OrdersLifted> {
    try {
      const answer = await api.security.orderStops.off(scope, keep);
      take(answer);
      return answer;
    } catch (error) {
      if (!isOrderNotSent(error)) {
        failed.value = true;
        await read(true);
      }
      throw error;
    }
  }

  /** The operator has read it. */
  function dismiss(): void {
    failure.value = null;
  }

  function forget(): void {
    latest += 1;
    clearTimeout(ageing);
    stops.value = undefined;
    failed.value = false;
    old.value = false;
    failure.value = null;
    asking.value = null;
  }

  // Another principal reads other machines, and none reads nothing.
  watch(() => auth.principal?.actor_id, forget);

  // A server that has the switches since its upgrade: read them now, not at the
  // next poll. One without them since a rollback sends orders: nothing holds.
  watch(known, (now) => {
    if (now) void read(true);
    else forget();
  });

  const fleet = computed<OrderStop | null>(() => stops.value?.fleet ?? null);
  const nodeStop = (nodeId: string): OrderStop | null => stops.value?.nodes.find((stop) => stop.node_id === nodeId) ?? null;
  const stateOf = (nodeId?: string): StopState => switchState(stops.value, sure.value, nodeId);
  /** What the last read says, for a claim that must be true now: a switch that was on and could not be read since is not known. */
  const confirmedState = (nodeId?: string): StopState => (sure.value ? stateOf(nodeId) : "unknown");
  const hold = (nodeId?: string): StopHold | null => holdOn(stops.value, nodeId);

  function ask(scope: OrderStopScope, name?: string): void {
    asking.value = { scope, name };
  }

  return { stops, failed, sure, stateOf, confirmedState, failure, turnOn, beforeLift, turnOff, dismiss, known, readable, canStopFleet, canStopNode, fleet, nodeStop, hold, read, take, asking, ask };
});
