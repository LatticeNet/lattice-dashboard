/**
 * Everything the console knows about the wire of orders and their limits: the
 * second factor in front of an order, the fleet and node switches that stop
 * orders, the level a node sets for itself. One file, so a change on the
 * server is one edit here.
 *
 * Which requests need the second factor is the server's to say: it answers one
 * 403 step_up_required, and withSecondFactor, through which the client sends
 * every change, asks once, sends the same request again with the answer in it,
 * and keeps that answer for the next ones until the server's order_expires_at.
 * So the console has no list of such endpoints. The answer goes only to an
 * endpoint that asked in this tab: any other refuses a body with a field it
 * does not know, and a server that predates this never asks.
 *
 * An order goes out only while the page that made it is there, the same person
 * is signed in and nobody pressed cancel. One counter stands for all three:
 * endOrders moves it on, and an order, a check or a dialog that began before
 * is over. Whatever answer still comes for it is thrown away.
 */
import { ApiError } from "./errors";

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
  /** Tasks it keeps from running; null when the server cannot say. Absent from a server that does not count them. */
  waiting_tasks?: number | null;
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

/** What turning a switch off did with the tasks that waited; null when the server cannot say. */
export interface OrdersLifted extends OrderStops {
  tasks_cancelled?: number | null;
  tasks_released?: number | null;
}

export type OrderStopScope = { scope: "fleet" } | { scope: "node"; node_id: string };

/** The part of a completed second factor check that covers orders. */
export interface OrderGrantAnswer {
  grant: string;
  /** Absent from a server that does not ask before orders: then nothing is kept. */
  order_expires_at?: string;
}

/** The console's dialog, registered once by components/common/OrderStepUp.vue. */
export interface OrderPrompt {
  /** Resolves the answer. Closing the dialog ends the orders (endOrders), so what this does then is of no account. */
  ask: () => Promise<string>;
  /** The sentence for an order that ended before it went out. */
  notSent: () => string;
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

/** The one refusal that is followed by a second request. Read by its shape: a plugin's call passes here too (pluginBridgeModel). */
export function isStepUpRequired(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const refusal = error as { status?: unknown; code?: unknown };
  return refusal.status === 403 && refusal.code === STEP_UP_REQUIRED_CODE;
}

/** The server refuses because orders are stopped for the fleet or the node. */
export function isCutoffActive(error: unknown): error is ApiError {
  return error instanceof ApiError && error.code === CUTOFF_ACTIVE_CODE;
}

// In memory only, for this tab and this principal. Never stored, never logged.
let held: { grant: string; until: number } | undefined;
let prompt: OrderPrompt | undefined;
let asking: { answer: Promise<string>; end: (error: Error) => void } | undefined;
let epoch = 0;
const listeners = new Set<() => void>();

/**
 * Everything that still waits is over: the operator pressed cancel, left the
 * page, or is no longer the one signed in. What is held for the next orders
 * stays; what a check still on its way brings does not come.
 */
export function endOrders(): void {
  epoch += 1;
  asking?.end(notSent());
  asking = undefined;
  for (const listener of [...listeners]) listener();
}

/** Told whenever orders end, to close a dialog that waits. Returns the way to stop listening. */
export function onOrdersEnded(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** One order, or a batch, or a check, from the moment the operator gave it. */
export interface OrderUnderWay {
  over: () => boolean;
  /** Throws when it is over. Call it right before each request that follows something awaited. */
  check: () => void;
}

/** For whatever awaits something between the click and the request. */
export function beginOrder(): OrderUnderWay {
  const mine = epoch;
  const over = () => mine !== epoch;
  return {
    over,
    check: () => {
      if (over()) throw notSent();
    },
  };
}

const notSent = () => new OrderNotSentError(prompt?.notSent() ?? "");

/** Send a check and keep what it gives, when that covers orders and the check was not ended meanwhile. Every check goes through here, whoever asked. */
export async function keepingOrderGrant<T extends OrderGrantAnswer>(send: () => Promise<T>): Promise<T> {
  const check = beginOrder();
  const answer = await send();
  const until = answer.order_expires_at ? Date.parse(answer.order_expires_at) : Number.NaN;
  if (Number.isFinite(until) && !check.over()) held = { grant: answer.grant, until };
  return answer;
}

/** Another principal, or none: nothing held counts, and nothing that waits goes out. */
export function dropOrderGrant(): void {
  held = undefined;
  askers.clear();
  endOrders();
}

export function setOrderPrompt(next: OrderPrompt | undefined): void {
  prompt = next;
}

function heldGrant(): string {
  return held && Date.now() < held.until - 1000 ? held.grant : "";
}

/** One dialog for however many orders wait on it, and one end for all of them. */
function askOnce(from: OrderPrompt): Promise<string> {
  if (asking) return asking.answer;
  let end!: (error: Error) => void;
  const answer = new Promise<string>((resolve, reject) => {
    end = reject;
    from.ask().then(resolve, (reason) => reject(new OrderNotSentError(reason instanceof Error ? reason.message : from.notSent())));
  });
  const mine = { answer, end };
  asking = mine;
  const done = () => {
    if (asking === mine) asking = undefined;
  };
  answer.then(done, done);
  return answer;
}

/** What the server answers an order while a switch is on: a terminal by one code, tasks and approvals by the other. */
const STOPPED_CODES = new Set([CUTOFF_ACTIVE_CODE, "task_execution_disabled"]);

/** The server refuses, by either code, because orders are stopped. */
export function isStopped(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409 && STOPPED_CODES.has(error.code);
}

/** The error a page shows: the server's, but for a switch that is on in the console's words. */
function told(error: unknown): unknown {
  if (!(error instanceof ApiError) || !isStopped(error)) return error;
  const words = prompt?.stopped?.();
  return words ? new ApiError(error.status, error.code, words, undefined, error.body) : error;
}

/** Endpoints that asked for the second factor in this tab, as "METHOD /path": they know the field. */
const askers = new Set<string>();

const isFields = (body: unknown): body is Record<string, unknown> | undefined => body === undefined || (typeof body === "object" && body !== null && !Array.isArray(body));

/**
 * Send a change, with the second factor when the server asks for it. Only a
 * step_up_required answer is followed by another request: the server says so
 * before it does anything, while any other failure may come after the change
 * took effect. A held answer is tried first; one too old for this endpoint is
 * followed by the dialog, once, and what the dialog gives is the last try. And
 * nothing goes out again when the order is over by then.
 *
 * A body that already carries an answer is from a page that asked by itself,
 * so it is sent as it is.
 */
export async function withSecondFactor<T>(endpoint: string, body: unknown, send: (body: unknown) => Promise<T>, options: { once?: boolean; ownRefusal?: boolean } = {}): Promise<T> {
  try {
    if (options.once || !isFields(body) || body?.step_up_grant) return await send(body);
    return await resending(endpoint, body, send);
  } catch (error) {
    throw options.once || options.ownRefusal ? error : told(error);
  }
}

async function resending<T>(endpoint: string, body: Record<string, unknown> | undefined, send: (body: unknown) => Promise<T>): Promise<T> {
  const order = beginOrder();
  const refused = new Set<string>();
  let grant = askers.has(endpoint) ? heldGrant() : "";
  let fromDialog = false;
  for (;;) {
    try {
      return await send(grant ? { ...body, step_up_grant: grant } : body);
    } catch (error) {
      if (!isStepUpRequired(error)) throw error;
      askers.add(endpoint);
      if (!prompt) throw error;
    }
    order.check();
    if (fromDialog) {
      if (held?.grant === grant) held = undefined;
      throw new OrderNotSentError(prompt.refusedAgain());
    }
    if (grant) refused.add(grant);
    const kept = heldGrant();
    if (kept && !refused.has(kept)) grant = kept;
    else {
      grant = await askOnce(prompt);
      fromDialog = true;
      order.check();
    }
  }
}
