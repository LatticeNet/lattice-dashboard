import { beginOrder, isStepUpRequired } from "@/lib/api/orders";
import { PLUGIN_VIEW_ROUTE_NAME } from "@/router/navigationState";

export interface BridgeInterfaceMethod {
  name: string;
  effect: "read" | "write" | "plan" | string;
  scopes?: string[];
}

export interface BridgeInterfaceContract {
  service: string;
  methods: Array<string | BridgeInterfaceMethod>;
  scopes?: string[];
}

export type BridgeHostMessage =
  | {
      type: "lattice.host.init";
      nonce: string;
      version: string;
      pluginId: string;
      pluginVersion: string;
      pluginRoute: string;
      locale: string;
      colorScheme: string;
      designTokens: Record<string, string>;
      interfaces: Array<{ service: string; methods: string[] }>;
      /** The console route's query as the plugin may read it; {} when there is none. */
      pageState: PluginPageState;
    }
  | { type: "lattice.host.result"; nonce: string; id: string; result: unknown }
  | {
      type: "lattice.host.error";
      nonce: string;
      id?: string;
      code: string;
      message: string;
      /** The server's error code for a failed call, when it gave one (bridge v1, additive). */
      apiCode?: string;
      /** The server's HTTP status for a failed call (bridge v1, additive). */
      httpStatus?: number;
    }
  | { type: "lattice.host.theme"; nonce: string; colorScheme: string; designTokens: Record<string, string> }
  | { type: "lattice.host.clipboard"; nonce: string; id: string; ok: boolean; code?: string }
  | { type: "lattice.host.dispose"; nonce: string };

/**
 * Why the host copies for the frame instead of the frame copying for itself.
 *
 * The plugin frame is sandboxed `allow-scripts` without `allow-same-origin`, so
 * it runs in an opaque origin, and Permissions Policy denies it the async
 * Clipboard API by default. Measured, not assumed: a frame in that shape gets
 * `NotAllowedError: ... The Clipboard API has been blocked because of a
 * permissions policy applied to the current document.` on writeText.
 *
 * There are two ways out and they were both tested against the real browser.
 * Adding `allow="clipboard-write"` to the iframe does work: the delegation
 * reaches the opaque origin and writeText succeeds. It was still rejected. That
 * attribute is ambient authority: it hands every framed plugin a standing,
 * unobservable ability to overwrite the operator's clipboard with any content,
 * on any gesture, for the life of the frame, and the host never learns that it
 * happened. The console's whole plugin posture is the opposite of that. The
 * frame asks and the host acts, exactly as `lattice:navigate` already does, so
 * that the host keeps the decision and the action stays visible.
 *
 * The host is a top-level same-origin document and holds the permission
 * outright. User activation propagates from a sandboxed child to its ancestors,
 * so the operator's click inside the frame still counts as the gesture behind
 * the host's write. Also measured: `navigator.userActivation.isActive` is true
 * in the host at the moment the frame's request is handled.
 */
export const CLIPBOARD_ERROR_CODES = {
  /** Malformed request: no id, or `text` was not a string. */
  invalid: "invalid_request",
  /** Text over `maxClipboardBytes`. */
  tooLarge: "text_too_large",
  /** Over `maxClipboardPerMinute`. */
  rateLimited: "rate_limited",
  /** The host tried and the browser refused, or the host wired no handler. */
  refused: "clipboard_refused",
} as const;

export interface PluginClipboardRequest {
  id: string;
  text: string;
}

export type PluginClipboardVerdict =
  | { kind: "ok"; request: PluginClipboardRequest }
  /** Shape-valid enough to answer, but refused. `id` may be "" when the
   *  request carried none, in which case there is nobody to answer. */
  | { kind: "reject"; id: string; code: string };

/**
 * Shape-check and bound a clipboard request. Split out from the session so the
 * rules are testable without a window, a session, or a real clipboard.
 *
 * The ceiling is the bridge's own result ceiling rather than a new number: the
 * text a frame can offer came through this bridge in the first place, so a
 * larger clipboard payload than a larger call result is not a case that exists.
 */
export function classifyPluginClipboardRequest(
  message: Record<string, unknown>,
  maxBytes: number,
): PluginClipboardVerdict {
  const id = typeof message.id === "string" ? message.id : "";
  if (!id || id.length > 128) return { kind: "reject", id: "", code: CLIPBOARD_ERROR_CODES.invalid };
  if (typeof message.text !== "string") return { kind: "reject", id, code: CLIPBOARD_ERROR_CODES.invalid };
  if (encoder.encode(message.text).byteLength > maxBytes) {
    return { kind: "reject", id, code: CLIPBOARD_ERROR_CODES.tooLarge };
  }
  return { kind: "ok", request: { id, text: message.text } };
}

/**
 * Plugin page state in the console address (CONTRACTS, bridge v1 additive).
 *
 * A plugin page's own state (layer, open record, grouping, search, period) has
 * to survive a reload and travel in a pasted link. The frame URL cannot carry
 * it: the host builds a content-addressed frame URL with no query, and
 * resolvePluginFrameURL refuses one. So the console route's query carries it,
 * the host hands it to the plugin in `lattice.host.init`, and the plugin sends
 * its full state back in `lattice.plugin.state`, which the host writes into
 * the query with a history replace. The rules are identical on both sides.
 */
export type PluginPageState = Record<string, string>;

export const PAGE_STATE_MAX_KEYS = 16;
export const PAGE_STATE_KEY_PATTERN = /^[a-z][a-z0-9_]{0,23}$/;
export const PAGE_STATE_MAX_VALUE_LENGTH = 256;

/**
 * Query keys the console itself reads: the login redirect, the SSO callback,
 * the TOTP challenge, the MFA gate. They never cross the bridge. Init leaves
 * them out of pageState, and a plugin state naming one is dropped whole, so a
 * plugin can neither read a code or token that happens to be in the address
 * nor plant one for the console to act on.
 */
export const PAGE_STATE_RESERVED_KEYS: readonly string[] = Object.freeze([
  "redirect",
  "next",
  "code",
  "state",
  "token",
  "sso_error",
  "totp_challenge",
  "mfa",
]);

function isPageStateKey(key: string): boolean {
  return PAGE_STATE_KEY_PATTERN.test(key) && !PAGE_STATE_RESERVED_KEYS.includes(key);
}

function isPageStateValue(value: unknown): value is string {
  return typeof value === "string" && value.length <= PAGE_STATE_MAX_VALUE_LENGTH;
}

/**
 * A plain object as structured clone delivers one: its prototype is
 * Object.prototype or null. A Map, Set, Date or class instance survives the
 * clone with its own prototype and no own enumerable keys, so without this it
 * would read as an empty state and clear the query.
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * The state a plugin sent, or null when anything about it breaks the rules:
 * not a plain object, more than 16 keys, a key outside the pattern or on the
 * reserved list, or a value that is not a string of at most 256 characters.
 * One bad entry drops the whole message, so the address never holds half of
 * what the plugin meant.
 *
 * One pass, stopping at the 17th key or the first bad entry: a state with a
 * million keys costs no more to refuse than one with seventeen. (The browser
 * has already paid for cloning it; the rate limit bounds how often.)
 */
export function validatePluginPageState(value: unknown): PluginPageState | null {
  if (!isPlainObject(value)) return null;
  const state: PluginPageState = {};
  let count = 0;
  for (const key in value) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    count += 1;
    if (count > PAGE_STATE_MAX_KEYS) return null;
    if (!isPageStateKey(key)) return null;
    const entry = value[key];
    if (!isPageStateValue(entry)) return null;
    state[key] = entry;
  }
  return state;
}

/**
 * The console route's query as the plugin may see it in `lattice.host.init`.
 * Here the rules filter rather than reject: the address is the operator's and
 * may hold anything a hand or an old link put there, so entries that break
 * the rules are left out one by one (a repeated key, which the router hands
 * over as an array, among them) and at most 16 are kept, in query order.
 * Reserved console keys are always left out.
 */
export function pluginPageStateFromQuery(query: Record<string, unknown>): PluginPageState {
  const state: PluginPageState = {};
  let kept = 0;
  for (const [key, entry] of Object.entries(query)) {
    if (kept >= PAGE_STATE_MAX_KEYS) break;
    if (!isPageStateKey(key)) continue;
    if (!isPageStateValue(entry)) continue;
    state[key] = entry;
    kept += 1;
  }
  return state;
}

/** The parts of the console's current route a page-state write touches. */
export interface PluginRouteLocation {
  path: string;
  query: Record<string, unknown>;
  hash?: string;
}

/**
 * Where a plugin's page state takes the console: the same path and hash with
 * the state as the whole query, or null when the query already says exactly
 * that. The path never changes, so the view is not remounted and the frame is
 * not reloaded; the caller applies it with a history replace, not a push.
 *
 * The state replaces the whole query. That is safe only because no console
 * key lives on a plugin route today (the reserved keys belong to login, SSO
 * and the MFA gate, which never render a plugin). Keep it that way: a console
 * parameter added to plugin routes would be erased by the plugin's next write.
 */
export function pluginStateLocation(
  current: PluginRouteLocation,
  state: PluginPageState,
): { path: string; query: PluginPageState; hash: string } | null {
  if (sameQuery(current.query, state)) return null;
  return { path: current.path, query: { ...state }, hash: current.hash ?? "" };
}

/**
 * Two route queries say the same thing: the same keys with the same values,
 * in any order. A repeated key (an array) equals only the same array.
 */
function sameQuery(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) =>
    Object.prototype.hasOwnProperty.call(b, key) && JSON.stringify(a[key]) === JSON.stringify(b[key]));
}

/**
 * Whether a state held during a navigation may still be written when that
 * navigation ends.
 *
 * The plugin is not told about a query change it did not make (init is sent
 * once), so its held state knows nothing of one. If the operator changed the
 * query on this same page while the state was held, writing it would undo
 * their change. The held state applies only when the query is still what it
 * was when the state was held (the navigation was aborted or went elsewhere),
 * or is exactly what the plugin's own last write asked for (the pending
 * navigation was that write).
 */
export function heldPluginStateStillApplies(input: {
  currentQuery: Record<string, unknown>;
  queryWhenHeld: Record<string, unknown>;
  ownWrite: PluginPageState | null;
}): boolean {
  if (sameQuery(input.currentQuery, input.queryWhenHeld)) return true;
  return input.ownWrite !== null && sameQuery(input.currentQuery, input.ownWrite);
}

/** What the frame host does with a page state the bridge accepted. */
export type PluginStateWrite =
  | { kind: "replace"; location: { path: string; query: PluginPageState; hash: string } }
  | { kind: "hold" }
  | { kind: "skip" };

/**
 * Decide a page-state write against the console's current route.
 *
 * While any navigation is pending the write is held, never applied: a history
 * replace started then would cancel it, and the operator's click would be
 * lost. The route the operator is still looking at is not where they are
 * going, so nothing about it can make the write safe. The caller keeps the
 * newest held state and asks again when the navigation ends.
 *
 * Otherwise the write applies only on the plugin route, on the path the frame
 * was mounted for, and only when it changes the query.
 */
export function planPluginStateWrite(input: {
  current: PluginRouteLocation & { name: unknown };
  framePath: string;
  navigationPending: boolean;
  state: PluginPageState;
}): PluginStateWrite {
  if (input.navigationPending) return { kind: "hold" };
  const { current } = input;
  if (current.name !== PLUGIN_VIEW_ROUTE_NAME || current.path !== input.framePath) return { kind: "skip" };
  const location = pluginStateLocation(current, input.state);
  return location ? { kind: "replace", location } : { kind: "skip" };
}

/**
 * Plugin calls that need a second factor (bridge v1, additive).
 *
 * Revealing a secret (a subscription link, a credential) is gated by the
 * server: the call answers 403 step_up_required until it carries a step-up
 * grant from this operator's session (lattice-server secret_reveal.go). A
 * plugin frame cannot get one: it runs connect-src 'none' and reaches only
 * the methods its manifest declares, and asking the operator for a second
 * factor inside a plugin's own page would teach them to type it wherever a
 * plugin asks.
 *
 * So the host does it. When a call is answered step_up_required, the host
 * asks for its own step-up (its dialog, its words, naming the plugin and the
 * method), and on success repeats that one call once with `step_up_grant`
 * added to the payload. The grant never crosses into the frame: the frame
 * sees only the call's result, exactly as if it had needed nothing. While
 * the prompt is open the call's timeout is paused, because it is waiting for
 * a person; the repeat gets a fresh one. A cancelled prompt answers the call
 * with `step_up_required`, and so does a repeat the server still refuses:
 * there is no second round.
 */
export const STEP_UP_REQUIRED = "step_up_required";

export interface PluginStepUpRequest {
  service: string;
  method: string;
  /** Aborted when the plugin cancels the call or the frame goes away; the host closes its prompt. */
  signal: AbortSignal;
}

/** The server's code and status on a failed call, read from an API error without importing it. */
function apiErrorDetail(error: unknown): { apiCode?: string; httpStatus?: number } {
  if (typeof error !== "object" || error === null) return {};
  const value = error as { code?: unknown; status?: unknown };
  return {
    ...(typeof value.code === "string" && value.code ? { apiCode: value.code } : {}),
    ...(typeof value.status === "number" ? { httpStatus: value.status } : {}),
  };
}

class StepUpCancelled extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StepUpCancelled";
  }
}

/**
 * Where the dialog's words for a plugin's call are. Revealing a secret was the
 * only thing the server asked for, and one that asks before orders too gets
 * here with calls that show nothing. A call is announced as an order only when
 * its contract says that it changes or plans something; a reveal says so too,
 * because it is recorded, and is known by its name.
 */
export function pluginStepUpWords(interfaces: readonly BridgeInterfaceContract[], service: string, method: string, boundsOrders: boolean): "pluginViews.stepUp" | "orders.plugin" {
  const contract = interfaces.filter((entry) => entry.service === service).flatMap((entry) => entry.methods).find((entry) => typeof entry !== "string" && entry.name === method);
  const changes = typeof contract === "object" && ["write", "plan"].includes(contract.effect);
  return boundsOrders && changes && !/reveal/i.test(method) ? "orders.plugin" : "pluginViews.stepUp";
}

/**
 * Prompts for plugin calls, one after the other. Each call keeps its own
 * dialog, because every reveal is its own decision, so a second one waits
 * instead of joining the first. What ends orders ends all of them: after a
 * cancel the next one in line does not open.
 */
export function promptsInTurn(prompt: (request: PluginStepUpRequest) => Promise<string>): (request: PluginStepUpRequest) => Promise<string> {
  let last: Promise<unknown> = Promise.resolve();
  return (request) => {
    const order = beginOrder();
    const mine = last.then(() => {
      order.check();
      if (request.signal.aborted) throw new Error("the plugin no longer waits");
      return prompt(request);
    });
    last = mine.catch(() => undefined);
    return mine;
  };
}

export interface BridgeMessageEvent {
  source: unknown;
  data: unknown;
}

interface PluginBridgeOptions {
  pluginId: string;
  pluginVersion: string;
  pluginRoute: string;
  bridgeVersion: string;
  nonce: string;
  sourceWindow: unknown;
  interfaces: BridgeInterfaceContract[];
  call: (service: string, method: string, payload: unknown, signal: AbortSignal) => Promise<unknown>;
  post: (message: BridgeHostMessage) => void;
  locale: string;
  colorScheme: string;
  designTokens: Record<string, string>;
  resize?: (height: number) => void;
  ready?: () => void;
  /**
   * The current console route's query, read when the plugin says ready so a
   * reload or a pasted link hands the plugin the state it left there. The
   * session filters it by the page-state rules before it leaves the host.
   */
  pageState?: () => Record<string, unknown>;
  /**
   * Write a validated page state into the current route's query. The host
   * component owns the router; the session owns whether the state is valid,
   * within budget, and from a plugin that has completed its handshake.
   */
  state?: (state: PluginPageState) => void;
  /**
   * Put `text` on the operator's clipboard, resolving true only when it
   * actually landed. The host component owns this because it is the only
   * layer allowed to touch the DOM; the session owns whether it may be
   * called at all. Absent means the host grants no clipboard privilege, and
   * every request is answered `clipboard_refused`.
   */
  clipboard?: (text: string) => Promise<boolean>;
  /**
   * Run the host's own step-up for a call the server answered
   * step_up_required, resolving the grant or rejecting when the operator
   * cancels. Absent means the host offers none, and such a call fails with
   * the server's answer as before. See STEP_UP_REQUIRED.
   */
  stepUp?: (request: PluginStepUpRequest) => Promise<string>;
  /** The sentence a plugin gets for a call that ended at the prompt, in the console's language. */
  stepUpCancelled?: () => string;
  maxPayloadBytes?: number;
  maxResultBytes?: number;
  maxClipboardBytes?: number;
  maxInflight?: number;
  maxCallsPerMinute?: number;
  maxResizesPerMinute?: number;
  maxClipboardPerMinute?: number;
  maxStatesPerMinute?: number;
  /** The wait for a method the server publishes no deadline for. */
  timeoutMs?: number;
  /** The contributions view's call_timeouts_ms: the server's deadline per service and method, where it is not the default. */
  callTimeoutsMs?: BridgeCallTimeouts;
  /** Added to a published deadline; tests shrink it. */
  callTimeoutGraceMs?: number;
  now?: () => number;
}

interface PendingCall {
  controller: AbortController;
  timer: ReturnType<typeof setTimeout>;
  terminate: (error: Error) => void;
  cancelled: boolean;
  timedOut: boolean;
}

const encoder = new TextEncoder();

export function resolvePluginFrameURL(
  entryURL: string,
  origin: string,
  pluginId: string,
  assetDigest: string,
  nonce: string,
): string | undefined {
  if (!/^[0-9a-f]{64}$/i.test(assetDigest)) return undefined;
  let url: URL;
  try {
    url = new URL(entryURL, origin);
  } catch {
    return undefined;
  }
  const normalizedDigest = assetDigest.toLowerCase();
  const expectedPrefix = `/api/plugins/assets/${encodeURIComponent(pluginId)}/${normalizedDigest}/ui/`;
  if (
    url.origin !== origin ||
    !url.pathname.startsWith(expectedPrefix) ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  ) {
    return undefined;
  }
  url.hash = `lattice_nonce=${encodeURIComponent(nonce)}&host_origin=${encodeURIComponent(origin)}`;
  return url.toString();
}

export function bridgeInterfaceFingerprint(interfaces: BridgeInterfaceContract[]): string {
  return JSON.stringify(interfaces.map((contract) => ({
    service: contract.service,
    methods: contract.methods.map((method) => typeof method === "string" ? method : method.name),
  })));
}

/** The server's gateway deadline per service and method, in milliseconds. */
export type BridgeCallTimeouts = Record<string, Record<string, number>>;

/**
 * Added to a published deadline so the server's own timeout answer, which
 * says what ran out, reaches the frame before the bridge gives up.
 */
export const CALL_TIMEOUT_GRACE_MS = 2_000;

/**
 * How long the bridge waits for one call.
 *
 * The server gives each call a deadline: 15 s by default, a method's signed
 * budget when it declares one, and longer for a core method whose work takes
 * longer (vpn-core's probe run). It publishes every deadline that is not the
 * default as call_timeouts_ms in the contributions view. A fixed 15 s here
 * abandoned those calls while the server was still prepared to answer, so a
 * published deadline is waited out plus the grace, and anything else keeps
 * the default. The server is the authority, so no cap is applied here.
 */
export function methodCallTimeoutMs(
  timeouts: BridgeCallTimeouts | undefined,
  service: string,
  method: string,
  defaultMs: number,
  graceMs = CALL_TIMEOUT_GRACE_MS,
): number {
  const own = Object.prototype.hasOwnProperty;
  const methods = timeouts && own.call(timeouts, service) ? timeouts[service] : undefined;
  const published = methods && own.call(methods, method) ? methods[method] : undefined;
  if (typeof published !== "number" || !Number.isFinite(published) || published <= 0) return defaultMs;
  return published + graceMs;
}

export function interfaceMethodScopes(contract: BridgeInterfaceContract | undefined, methodName: string): string[] {
  if (!contract) return [];
  const method = contract.methods.find((candidate) =>
    typeof candidate === "string" ? candidate === methodName : candidate.name === methodName,
  );
  if (method && typeof method !== "string") {
    return method.scopes?.length ? [...method.scopes] : [...(contract.scopes ?? [])];
  }
  return [...(contract.scopes ?? [])];
}

export class PluginBridgeSession {
  private readonly options: Required<Pick<PluginBridgeOptions,
    "maxPayloadBytes" | "maxResultBytes" | "maxClipboardBytes" | "maxInflight" | "maxCallsPerMinute"
    | "maxResizesPerMinute" | "maxClipboardPerMinute" | "maxStatesPerMinute" | "timeoutMs"
    | "callTimeoutGraceMs" | "now"
  >> & PluginBridgeOptions;

  private readonly pending = new Map<string, PendingCall>();
  private callTimes: number[] = [];
  private resizeTimes: number[] = [];
  private clipboardTimes: number[] = [];
  private stateTimes: number[] = [];
  private readySeen = false;
  private disposed = false;

  constructor(options: PluginBridgeOptions) {
    this.options = {
      maxPayloadBytes: 256 * 1024,
      maxResultBytes: 1024 * 1024,
      maxClipboardBytes: 1024 * 1024,
      maxInflight: 8,
      maxCallsPerMinute: 120,
      maxResizesPerMinute: 120,
      // A copy is always one deliberate operator gesture, so the honest ceiling
      // is far below the call budget. High enough that no real operator meets
      // it, low enough that a frame cannot use the clipboard as a channel.
      maxClipboardPerMinute: 30,
      // A plugin sends its full state debounced by about 250 ms, so a person
      // clicking through a page stays far under this. Past it the address
      // simply stops following until the minute rolls over.
      maxStatesPerMinute: 60,
      timeoutMs: 15_000,
      callTimeoutGraceMs: CALL_TIMEOUT_GRACE_MS,
      now: () => Date.now(),
      ...options,
    };
  }

  async handle(event: BridgeMessageEvent): Promise<void> {
    if (this.disposed || event.source !== this.options.sourceWindow || !isRecord(event.data)) return;
    const message = event.data;
    if (message.nonce !== this.options.nonce || typeof message.type !== "string") return;

    switch (message.type) {
      case "lattice.plugin.ready":
        this.options.post({
          type: "lattice.host.init",
          nonce: this.options.nonce,
          version: this.options.bridgeVersion,
          pluginId: this.options.pluginId,
          pluginVersion: this.options.pluginVersion,
          pluginRoute: this.options.pluginRoute,
          locale: this.options.locale,
          colorScheme: this.options.colorScheme,
          designTokens: { ...this.options.designTokens },
          interfaces: this.options.interfaces.map((contract) => ({
            service: contract.service,
            methods: contract.methods.map((method) => typeof method === "string" ? method : method.name),
          })),
          pageState: pluginPageStateFromQuery(this.options.pageState?.() ?? {}),
        });
        this.readySeen = true;
        this.options.ready?.();
        return;
      case "lattice.plugin.call":
        await this.handleCall(message);
        return;
      case "lattice.plugin.cancel":
        this.cancel(message.id);
        return;
      case "lattice.plugin.resize":
        if (!this.consumeResizeBudget()) return;
        if (typeof message.height === "number" && Number.isFinite(message.height)) {
          this.options.resize?.(Math.max(320, Math.min(2400, Math.round(message.height))));
        }
        return;
      case "lattice.plugin.clipboard":
        await this.handleClipboard(message);
        return;
      case "lattice.plugin.state": {
        // Before init the plugin has not seen the state in the address, so
        // anything it sends would be its defaults overwriting a pasted link.
        if (!this.readySeen) return;
        // Charged before validation, as resize is: a stream of malformed
        // states must not be free.
        if (!this.consumeStateBudget()) return;
        const state = validatePluginPageState(message.state);
        if (state) this.options.state?.(state);
        return;
      }
      default:
        return;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.options.post({ type: "lattice.host.dispose", nonce: this.options.nonce });
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.cancelled = true;
      pending.controller.abort();
      pending.terminate(new Error("disposed"));
    }
    this.pending.clear();
  }

  updateTheme(colorScheme: string, designTokens: Record<string, string>): void {
    if (this.disposed) return;
    this.options.post({
      type: "lattice.host.theme",
      nonce: this.options.nonce,
      colorScheme,
      designTokens: { ...designTokens },
    });
  }

  private async handleCall(message: Record<string, unknown>): Promise<void> {
    // Budget is charged by every call-shaped message, not just the well-formed ones:
    // charging only valid calls would let a frame spam rejects. Each of which still
    // costs a host `error` post. Without ever reaching the ceiling. The specific
    // rejection still wins the response, so error semantics are unchanged.
    const withinBudget = this.consumeRateBudget();
    const id = typeof message.id === "string" ? message.id : "";
    const service = typeof message.service === "string" ? message.service : "";
    const method = typeof message.method === "string" ? message.method : "";
    if (!id || id.length > 128 || !service || !method) {
      this.error(id, "invalid_request", "id, service and method are required");
      return;
    }
    if (!this.methodDeclared(service, method)) {
      this.error(id, "method_not_declared", "service or method is not declared for this plugin");
      return;
    }
    if (this.pending.has(id)) {
      this.error(id, "duplicate_request", "request id is already in flight");
      return;
    }
    if (this.pending.size >= this.options.maxInflight) {
      this.error(id, "too_many_requests", "too many plugin requests are in flight");
      return;
    }
    const payloadSize = jsonSize(message.payload ?? null);
    if (payloadSize === undefined) {
      this.error(id, "invalid_payload", "payload is not serializable");
      return;
    }
    if (payloadSize > this.options.maxPayloadBytes) {
      this.error(id, "payload_too_large", "plugin request payload exceeds the bridge limit");
      return;
    }
    if (!withinBudget) {
      this.error(id, "rate_limited", "plugin request rate exceeds the bridge limit");
      return;
    }

    const timeoutMs = methodCallTimeoutMs(
      this.options.callTimeoutsMs,
      service,
      method,
      this.options.timeoutMs,
      this.options.callTimeoutGraceMs,
    );
    const controller = new AbortController();
    let terminate = (_error: Error) => {};
    const terminal = new Promise<never>((_resolve, reject) => {
      terminate = reject;
    });
    const onTimeout = () => {
      pending.timedOut = true;
      if (this.pending.get(id) === pending) this.pending.delete(id);
      controller.abort();
      this.error(id, "timeout", "plugin request timed out");
      pending.terminate(new Error("timed out"));
    };
    const pending: PendingCall = {
      controller,
      terminate,
      cancelled: false,
      timedOut: false,
      timer: setTimeout(onTimeout, timeoutMs),
    };
    this.pending.set(id, pending);
    const payload = message.payload ?? null;
    const cancelled = () => new StepUpCancelled(this.options.stepUpCancelled?.() ?? "Nothing was sent.");
    const callWithStepUp = async (): Promise<unknown> => {
      const order = beginOrder();
      try {
        return await this.options.call(service, method, payload, controller.signal);
      } catch (error) {
        if (!isStepUpRequired(error) || !this.options.stepUp || !isPlainObject(payload)) throw error;
        // Cancelled, or left, while the first answer was on its way: no prompt for it.
        if (order.over()) throw cancelled();
        // The prompt waits for a person, so the call's clock stops while it is open.
        clearTimeout(pending.timer);
        let grant: string;
        try {
          grant = await this.options.stepUp({ service, method, signal: controller.signal });
        } catch {
          throw cancelled();
        }
        if (controller.signal.aborted || order.over() || !grant) throw cancelled();
        pending.timer = setTimeout(onTimeout, timeoutMs);
        return this.options.call(service, method, { ...payload, step_up_grant: grant }, controller.signal);
      }
    };
    try {
      const result = await Promise.race([callWithStepUp(), terminal]);
      if (this.disposed || pending.cancelled || pending.timedOut) return;
      const resultSize = jsonSize(result ?? null);
      if (resultSize === undefined) {
        this.error(id, "invalid_result", "plugin result is not serializable");
      } else if (resultSize > this.options.maxResultBytes) {
        this.error(id, "result_too_large", "plugin result exceeds the bridge limit");
      } else {
        this.options.post({ type: "lattice.host.result", nonce: this.options.nonce, id, result: result ?? null });
      }
    } catch (error) {
      if (this.disposed) return;
      if (!pending.timedOut && !pending.cancelled && !isAbortError(error)) {
        if (error instanceof StepUpCancelled) {
          this.error(id, STEP_UP_REQUIRED, error.message, { apiCode: STEP_UP_REQUIRED, httpStatus: 403 });
        } else {
          this.error(id, "call_failed", error instanceof Error ? error.message : "plugin request failed", apiErrorDetail(error));
        }
      }
    } finally {
      clearTimeout(pending.timer);
      if (this.pending.get(id) === pending) this.pending.delete(id);
    }
  }

  /**
   * Copy on the frame's behalf and always answer.
   *
   * Answering is the point. The plugin's fallback (reveal the value in a
   * selectable field and tell the operator to copy it by hand) is only
   * reachable if it learns the copy did not happen, so every path through
   * here posts exactly one `lattice.host.clipboard` ack. The one silent
   * path is a request with no usable id, which nothing could be addressed to.
   */
  private async handleClipboard(message: Record<string, unknown>): Promise<void> {
    const withinBudget = this.consumeClipboardBudget();
    const verdict = classifyPluginClipboardRequest(message, this.options.maxClipboardBytes);
    if (verdict.kind === "reject") {
      if (verdict.id) this.clipboardAck(verdict.id, false, verdict.code);
      return;
    }
    if (!withinBudget) {
      this.clipboardAck(verdict.request.id, false, CLIPBOARD_ERROR_CODES.rateLimited);
      return;
    }
    if (!this.options.clipboard) {
      this.clipboardAck(verdict.request.id, false, CLIPBOARD_ERROR_CODES.refused);
      return;
    }
    let copied = false;
    try {
      copied = await this.options.clipboard(verdict.request.text);
    } catch {
      copied = false;
    }
    if (this.disposed) return;
    this.clipboardAck(verdict.request.id, copied, copied ? undefined : CLIPBOARD_ERROR_CODES.refused);
  }

  private clipboardAck(id: string, ok: boolean, code?: string): void {
    if (this.disposed) return;
    this.options.post({
      type: "lattice.host.clipboard",
      nonce: this.options.nonce,
      id,
      ok,
      ...(code ? { code } : {}),
    });
  }

  private methodDeclared(service: string, method: string): boolean {
    const contract = this.options.interfaces.find((candidate) => candidate.service === service);
    return contract?.methods.some((candidate) =>
      typeof candidate === "string" ? candidate === method : candidate?.name === method,
    ) === true;
  }

  private consumeRateBudget(): boolean {
    const now = this.options.now();
    this.callTimes = this.callTimes.filter((time) => now - time < 60_000);
    if (this.callTimes.length >= this.options.maxCallsPerMinute) return false;
    this.callTimes.push(now);
    return true;
  }

  // Height is already magnitude-clamped, but an unbounded resize stream can still
  // thrash layout. Silently drop past the ceiling: resize is advisory, and a frame
  // that floods it gets no error post to amplify against.
  private consumeResizeBudget(): boolean {
    const now = this.options.now();
    this.resizeTimes = this.resizeTimes.filter((time) => now - time < 60_000);
    if (this.resizeTimes.length >= this.options.maxResizesPerMinute) return false;
    this.resizeTimes.push(now);
    return true;
  }

  // Page state is advisory like resize: over the budget it is dropped, and the
  // plugin's next state within the minute puts the address right again.
  private consumeStateBudget(): boolean {
    const now = this.options.now();
    this.stateTimes = this.stateTimes.filter((time) => now - time < 60_000);
    if (this.stateTimes.length >= this.options.maxStatesPerMinute) return false;
    this.stateTimes.push(now);
    return true;
  }

  // Unlike resize, going over this budget is answered rather than dropped: a
  // frame that asks too fast still needs to hear "no" so it can show the
  // operator the value to copy by hand.
  private consumeClipboardBudget(): boolean {
    const now = this.options.now();
    this.clipboardTimes = this.clipboardTimes.filter((time) => now - time < 60_000);
    if (this.clipboardTimes.length >= this.options.maxClipboardPerMinute) return false;
    this.clipboardTimes.push(now);
    return true;
  }

  private cancel(value: unknown): void {
    if (typeof value !== "string") return;
    const pending = this.pending.get(value);
    if (!pending) return;
    pending.cancelled = true;
    clearTimeout(pending.timer);
    this.pending.delete(value);
    pending.controller.abort();
    this.error(value, "cancelled", "plugin request was cancelled");
    pending.terminate(new Error("cancelled"));
  }

  private error(id: string, code: string, message: string, detail: { apiCode?: string; httpStatus?: number } = {}): void {
    this.options.post({ type: "lattice.host.error", nonce: this.options.nonce, ...(id ? { id } : {}), code, message, ...detail });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonSize(value: unknown): number | undefined {
  try {
    const encoded = JSON.stringify(value);
    return encoded === undefined ? undefined : encoder.encode(encoded).byteLength;
  } catch {
    return undefined;
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}
