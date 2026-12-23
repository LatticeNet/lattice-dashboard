/**
 * How the server refuses a second factor code, as a sentence of the console
 * that says how to go on, so a zh-CN console never shows the server's English.
 *
 * A wrong or already used code: lattice-server's step-up answers 401 "invalid
 * second factor", the dev harness 401 "invalid or expired passcode". Too many
 * wrong ones: 429, with Retry-After where the server says how long; until then
 * the right code is refused as well, and only a passkey works. Any other
 * refusal keeps the server's reason.
 */
import { ApiError } from "@/lib/api/client";

const REJECTED_PASSCODE = new Set(["invalid second factor", "invalid or expired passcode"]);

export function isRejectedPasscode(err: unknown): boolean {
  return err instanceof ApiError && err.status === 401 && REJECTED_PASSCODE.has(err.serverMessage.trim().toLowerCase());
}

export type StepUpRefusal =
  | { kind: "rejected" }
  /** `minutes` rounds up; absent when the server did not say how long. */
  | { kind: "wait"; minutes?: number; until?: Date };

export function stepUpRefusal(err: unknown, now: number = Date.now()): StepUpRefusal | null {
  if (isRejectedPasscode(err)) return { kind: "rejected" };
  if (!(err instanceof ApiError) || err.status !== 429) return null;
  if (!err.retryAfter) return { kind: "wait" };
  return { kind: "wait", minutes: Math.ceil(err.retryAfter / 60), until: new Date(now + err.retryAfter * 1000) };
}

type Translate = (key: string, named?: Record<string, unknown>, plural?: number) => string;

/** The sentence for a refused code, or null when the server's own reason should be shown. */
export function stepUpRefusalText(err: unknown, t: Translate, clock: (at: Date) => string): string | null {
  const refusal = stepUpRefusal(err);
  if (!refusal) return null;
  if (refusal.kind === "rejected") return t("common.stepUp.rejected");
  if (!refusal.minutes || !refusal.until) return t("orders.check.waitUnknown");
  return t("orders.check.wait", { n: refusal.minutes, time: clock(refusal.until) }, refusal.minutes);
}
