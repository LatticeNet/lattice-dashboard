/**
 * Everything the console knows about the wire of orders and their limits: the
 * second factor in front of an order, the fleet and node switches that stop
 * orders, the level a node sets for itself. One file, so a change on the
 * server is one edit here.
 *
 * An order is a request that makes a node run something or hands out standing
 * access. A server that asks a session for its second factor answers the first
 * one 403 step_up_required; sendOrder asks once, sends the same request again
 * with the answer in it, and keeps that answer for the next orders until the
 * server's order_expires_at. A server that predates this answers neither the
 * code nor the field, so nothing here is ever sent to it: its handlers refuse
 * a body with a field they do not know.
 */
import { ApiError } from "@/lib/api/client";

/** What /api/me says an order from this session needs; absent from an older server. */
export type OrderStepUp = "required" | "no_second_factor" | "token";

/** /api/me says what an order needs only on a server that has all of this. */
export function serverBoundsOrders(principal: { order_step_up?: OrderStepUp } | undefined): boolean {
  return !!principal?.order_step_up;
}

export const STEP_UP_REQUIRED_CODE = "step_up_required";
export const CUTOFF_ACTIVE_CODE = "cutoff_active";
/** Not a server code: the operator closed the second factor dialog, so the order never went out. */
export const ORDER_NOT_SENT_CODE = "order_not_sent";

/** One switch that is on: who stopped orders, when and why. */
export interface OrderStop {
  node_id?: string;
  /** "api" (a person or a token), "file" (on the server's own disk) or "start_option". */
  source: string;
  reason: string;
  actor_id?: string;
  at: string;
}

/** GET /api/security/cutoff: the switches that are on, of the nodes the caller reads. */
export interface OrderStops {
  fleet: OrderStop | null;
  nodes: OrderStop[];
}

/** What turning a switch on ended. */
export interface OrderStopped extends OrderStops {
  terminals_closed: number;
  sessions_ended: number;
}

export type OrderStopScope = { scope: "fleet" } | { scope: "node"; node_id: string };

/** The part of a completed second factor check that covers orders. */
export interface OrderGrantAnswer {
  grant: string;
  /** Absent from a server that does not ask before orders: then nothing is kept. */
  order_expires_at?: string;
}

/** The field an order carries; empty when there is nothing to carry. */
export type OrderGrantField = { step_up_grant?: string };

/** The console's dialog, registered once by components/common/OrderStepUp.vue. */
export interface OrderPrompt {
  /** Resolves the answer; rejects when the operator closes the dialog, with the sentence to show. */
  ask: () => Promise<string>;
  /** Shown when the server asks again right after a completed check. */
  refusedAgain: () => string;
  /**
   * The server refused because orders are stopped: the sentence to show in
   * place of its own, or "" to keep that one. The console reads the switches.
   */
  stopped?: () => string;
}

export class OrderNotSentError extends ApiError {
  constructor(message: string) {
    super(0, ORDER_NOT_SENT_CODE, message);
    this.name = "OrderNotSentError";
  }
}

export function isOrderNotSent(error: unknown): error is OrderNotSentError {
  return error instanceof ApiError && error.code === ORDER_NOT_SENT_CODE;
}

export function isStepUpRequired(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 403 && error.code === STEP_UP_REQUIRED_CODE;
}

/** The server refuses because orders are stopped for the fleet or the node. */
export function isCutoffActive(error: unknown): error is ApiError {
  return error instanceof ApiError && error.code === CUTOFF_ACTIVE_CODE;
}

// In memory only, for this tab and this principal. Never stored, never logged.
let held: { grant: string; until: number } | undefined;
let prompt: OrderPrompt | undefined;
let asking: Promise<string> | undefined;

/** Keep what a completed check gave, when it covers orders. Called for every check, whoever asked. */
export function keepOrderGrant<T extends OrderGrantAnswer>(answer: T): T {
  const until = answer.order_expires_at ? Date.parse(answer.order_expires_at) : Number.NaN;
  if (Number.isFinite(until)) held = { grant: answer.grant, until };
  return answer;
}

/** Forget it: another principal, or none. */
export function dropOrderGrant(): void {
  held = undefined;
}

export function setOrderPrompt(next: OrderPrompt | undefined): void {
  prompt = next;
}

function heldGrant(): string {
  return held && Date.now() < held.until - 1000 ? held.grant : "";
}

const field = (grant: string): OrderGrantField => (grant ? { step_up_grant: grant } : {});

/** One dialog for however many orders wait on it. */
function askOnce(from: OrderPrompt): Promise<string> {
  asking ??= from.ask().finally(() => {
    asking = undefined;
  });
  return asking;
}

/** What the server answers an order while a switch is on: a terminal by one code, tasks and approvals by the other. */
const STOPPED_CODES = new Set([CUTOFF_ACTIVE_CODE, "task_execution_disabled"]);

/** The error a page shows: the server's, but for a switch that is on in the console's words. */
function told(error: unknown): unknown {
  if (!(error instanceof ApiError) || error.status !== 409 || !STOPPED_CODES.has(error.code)) return error;
  const words = prompt?.stopped?.();
  return words ? new ApiError(error.status, error.code, words, undefined, error.body) : error;
}

/** An order, with a refusal by a switch in the console's words. Lifting a switch is refused for its own reason, so it uses sendOrder. */
export async function sendStoppableOrder<T>(send: (grant: OrderGrantField) => Promise<T>): Promise<T> {
  try {
    return await sendOrder(send);
  } catch (error) {
    throw told(error);
  }
}

/**
 * Send an order. Only a step_up_required answer is followed by a second
 * request: the server says so before it does anything, while any other failure
 * may come after the order took effect. There is no third.
 */
export async function sendOrder<T>(send: (grant: OrderGrantField) => Promise<T>): Promise<T> {
  const first = heldGrant();
  try {
    return await send(field(first));
  } catch (error) {
    if (!isStepUpRequired(error) || !prompt) throw error;
    // The one held was refused (too old for this order, or of an ended session).
    if (first && held?.grant === first) held = undefined;
  }
  const from = prompt;
  let grant = heldGrant();
  if (!grant) {
    try {
      grant = await askOnce(from);
    } catch (reason) {
      throw new OrderNotSentError(reason instanceof Error ? reason.message : "");
    }
  }
  try {
    return await send(field(grant));
  } catch (error) {
    if (!isStepUpRequired(error)) throw error;
    if (held?.grant === grant) held = undefined;
    throw new OrderNotSentError(from.refusedAgain());
  }
}
