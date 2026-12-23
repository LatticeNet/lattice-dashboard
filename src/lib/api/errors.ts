// The error every API call rejects with. Apart from the client, so lib/api/orders
// can extend it and the client can send through lib/api/orders.

export interface ApiErrorBody {
  error?: { code?: string; message?: string; request_id?: string; field?: string };
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly serverMessage: string;
  readonly requestId?: string;
  /**
   * The parsed error response, when there was one.
   *
   * Some refusals carry the reason as structured data rather than prose: the
   * SSH Guard pre-check returns the findings that blocked the plan, and those
   * findings are the operator's next move. Keeping only the message threw that
   * away and left the screen with nothing to show but "conflict".
   */
  readonly body?: unknown;
  /**
   * The request field a refused save is about, a path into the request body
   * ("name", "targets.exclude[1]"); undefined when the refusal names none.
   * Read from the body, so a fake that passes `{ error: { field } }` as the
   * body exercises the same path as the server.
   */
  readonly field?: string;
  /** Seconds the server asks the caller to wait (Retry-After), when it said so. */
  readonly retryAfter?: number;

  constructor(status: number, code: string, message: string, requestId?: string, body?: unknown, retryAfter?: number) {
    super(messageWithRequestId(message, requestId));
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.serverMessage = message;
    this.requestId = requestId;
    this.body = body;
    const field = (body as ApiErrorBody | undefined)?.error?.field;
    this.field = typeof field === "string" && field.trim() ? field.trim() : undefined;
    this.retryAfter = retryAfter;
  }

  /** True when a save named a version someone else already replaced. */
  get isVersionConflict(): boolean {
    return this.code === "version_conflict";
  }

  /** True for auth failures that should bounce the operator to login. */
  get isAuth(): boolean {
    return this.status === 401 || this.code === "unauthorized";
  }

  /** True when the current principal simply lacks scope for this resource. */
  get isForbidden(): boolean {
    return this.status === 403 || this.code === "forbidden" || this.code === "capability_denied";
  }
}

function messageWithRequestId(message: string, requestId?: string): string {
  const trimmed = message.trim();
  const req = requestId?.trim();
  if (!req) return trimmed;
  if (!trimmed) return `request_id: ${req}`;
  if (trimmed.includes(req)) return trimmed;
  return `${trimmed} (request_id: ${req})`;
}
