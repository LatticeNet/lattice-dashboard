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
 * An order goes out only while the same person is signed in and nobody pressed
 * cancel, and one that was given on a page only while that page is there. Two
 * calls stand for these: endOrders ends everything, leavePage ends what
 * belongs to the page. What began before is over, and whatever answer still
 * comes for it is thrown away.
 */
import { ApiError } from "./errors";

/** What /api/me says an order from this session needs; absent from an older server. */
export type OrderStepUp = "required" | "no_second_factor" | "token";

/** /api/me says what an order needs only on a server that has all of this. */
export function serverBoundsOrders(principal: { order_step_up?: OrderStepUp } | undefined): boolean {
  return !!principal?.order_step_up;
}

/**
 * What an order belongs to. "page": it is over when the page is left. "session":
 * it was given outside every page (the command palette, the switch that stops
 * orders), so only cancel and the end of the session end it.
 */
export type OrderOrigin = "page" | "session";

/** What an order a page prepares belongs to. A server that asks nobody lets it go on after the page is left, as before there was a check. */
export function pageOrderOrigin(principal: { order_step_up?: OrderStepUp } | undefined): OrderOrigin {
  return serverBoundsOrders(principal) ? "page" : "session";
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
  /** The sentence for an order that ended because its page was left; notSent's without it. */
  left?: () => string;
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
interface Waiter {
  origin: OrderOrigin;
  resolve: (grant: string) => void;
  reject: (error: Error) => void;
}
/** The orders that wait on the one open dialog. */
let asking: Set<Waiter> | undefined;
/** How often each kind ended. A check is over with everything, or with the page when no order of the session waits for it. */
const ended = { page: 0, session: 0, check: 0 };
const listeners = new Set<(sessionWaits: boolean) => void>();

function endWaiting(over: (waiter: Waiter) => boolean, error: Error): void {
  for (const waiter of asking ?? []) {
    if (!over(waiter)) continue;
    asking!.delete(waiter);
    waiter.reject(error);
  }
  if (!asking?.size) asking = undefined;
}

/**
 * Everything that still waits is over: the operator pressed cancel, or is no
 * longer the one signed in. What is held for the next orders stays; what a
 * check still on its way brings does not come.
 */
export function endOrders(): void {
  ended.page += 1;
  ended.session += 1;
  ended.check += 1;
  endWaiting(() => true, notSent());
  for (const listener of [...listeners]) listener(false);
}

/** The page is left: its orders are over, and those of the session go on, with the dialog they wait for. */
export function leavePage(): void {
  ended.page += 1;
  endWaiting((waiter) => waiter.origin === "page", leftPage());
  const sessionWaits = !!asking;
  if (!sessionWaits) ended.check += 1;
  for (const listener of [...listeners]) listener(sessionWaits);
}

/** Told whenever orders end, to close a dialog that waits, and whether an order of the session still waits for the shared one. Returns the way to stop listening. */
export function onOrdersEnded(listener: (sessionWaits: boolean) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** One order, or a batch, or a check, from the moment the operator gave it. */
export interface OrderUnderWay {
  over: () => boolean;
  /** Throws when it is over. Call it right before each request that follows something awaited. */
  check: () => void;
}

function begin(kind: keyof typeof ended): OrderUnderWay {
  const mine = ended[kind];
  const session = ended.session;
  const over = () => mine !== ended[kind];
  return {
    over,
    check: () => {
      if (over()) throw session === ended.session ? leftPage() : notSent();
    },
  };
}

/** For whatever awaits something between the click and the request. */
export const beginOrder = (origin: OrderOrigin = "page"): OrderUnderWay => begin(origin);

/** For what the shared dialog awaits on behalf of the orders that wait for it. */
export const beginCheck = (): OrderUnderWay => begin("check");

const notSent = () => new OrderNotSentError(prompt?.notSent() ?? "");
const leftPage = () => new OrderNotSentError((prompt?.left ?? prompt?.notSent)?.() ?? "");

/** Send a check and keep what it gives, when that covers orders and the check was not ended meanwhile. Every check goes through here, whoever asked. */
export async function keepingOrderGrant<T extends OrderGrantAnswer>(send: () => Promise<T>): Promise<T> {
  const check = beginCheck();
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

/** One dialog for however many orders wait on it. Each of them can end by itself. */
function askOnce(from: OrderPrompt, origin: OrderOrigin): Promise<string> {
  return new Promise((resolve, reject) => {
    const waiter = { origin, resolve, reject };
    if (asking) {
      asking.add(waiter);
      return;
    }
    const mine = new Set<Waiter>([waiter]);
    asking = mine;
    const settle = (tell: (waiter: Waiter) => void) => {
      if (asking === mine) asking = undefined;
      for (const each of mine) tell(each);
    };
    from.ask().then(
      (grant) => settle((each) => each.resolve(grant)),
      (reason) => settle((each) => each.reject(new OrderNotSentError(reason instanceof Error ? reason.message : from.notSent()))),
    );
  });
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

/**
 * The server could not read the body, which it says before it does anything.
 * With a held answer in it that means a server rolled back since it asked: it
 * does not know the field.
 */
const isUnread = (error: unknown) => error instanceof ApiError && error.status === 400 && error.code === "bad_request" && error.serverMessage === "invalid request body";

const isFields = (body: unknown): body is Record<string, unknown> | undefined => body === undefined || (typeof body === "object" && body !== null && !Array.isArray(body));

/**
 * Send a change, with the second factor when the server asks for it. A
 * step_up_required answer is followed by another request: the server says so
 * before it does anything, while another failure may come after the change
 * took effect. The one exception is a body the server could not read because
 * of a held answer (isUnread): it goes out once more without. A held answer is tried first; one too old for this endpoint is
 * followed by the dialog, once, and what the dialog gives is the last try. And
 * nothing goes out again when the order is over by then.
 *
 * A body that already carries an answer is from a page that asked by itself,
 * so it is sent as it is.
 */
export async function withSecondFactor<T>(endpoint: string, body: unknown, send: (body: unknown) => Promise<T>, options: { once?: boolean; ownRefusal?: boolean; origin?: OrderOrigin } = {}): Promise<T> {
  try {
    if (options.once || !isFields(body) || body?.step_up_grant) return await send(body);
    return await resending(endpoint, body, send, options.origin);
  } catch (error) {
    throw options.once || options.ownRefusal ? error : told(error);
  }
}

async function resending<T>(endpoint: string, body: Record<string, unknown> | undefined, send: (body: unknown) => Promise<T>, origin: OrderOrigin = "page"): Promise<T> {
  const order = beginOrder(origin);
  const refused = new Set<string>();
  let grant = askers.has(endpoint) ? heldGrant() : "";
  let fromDialog = false;
  /** Sent along before this request was refused for want of it. */
  let unasked = !!grant;
  for (;;) {
    try {
      return await send(grant ? { ...body, step_up_grant: grant } : body);
    } catch (error) {
      if (unasked && isUnread(error)) {
        order.check();
        askers.delete(endpoint);
        unasked = false;
        grant = "";
        continue;
      }
      unasked = false;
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
      grant = await askOnce(prompt, origin);
      fromDialog = true;
      order.check();
    }
  }
}
