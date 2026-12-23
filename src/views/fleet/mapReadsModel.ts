/**
 * Pure model for where the map's reads beside the node list stand: services,
 * incidents, latency and VPN lines. Each has its own freshness (useProof), so
 * a failed refresh keeps what was read last on the map and says that it is
 * old, and never passes for current because the node list still is.
 */
import type { ProofState } from "@/components/common/proofModel";

/** stale: the last good answer is shown, and a newer one failed or is overdue. */
export type ReadState = "ready" | "stale" | "loading" | "failed" | "denied";

export function readState(canRead: boolean, proof: ProofState): ReadState {
  if (!canRead) return "denied";
  if (proof === "stale" || proof === "failed" || proof === "loading") return proof;
  return "ready";
}

/** Whether there is an answer to draw, current or old. */
export function hasAnswer(state: string | undefined): boolean {
  return state === "ready" || state === "stale";
}

/** Where the service layer stands; missing: a server from before GET /api/services. */
export type ServiceLayerState = ReadState | "missing";

export function serviceLayerState(input: { canRead: boolean; proof: ProofState; error: { status?: number } | undefined }): ServiceLayerState {
  const state = readState(input.canRead, input.proof);
  if (state !== "failed") return state;
  const status = input.error?.status;
  if (status === 404 || status === 405) return "missing";
  return status === 403 ? "denied" : "failed";
}

/** Where the latency layer stands; nosource: no check measures from a node to another. */
export type LatencyLayerState = ReadState | "nosource";

/**
 * The latency layer's state from its one read, the paths matrix (design 32
 * R1: the path set is a check like any other, so the matrix names the source
 * and what was heard together). Arcs and readings are drawn only once it has
 * answered.
 */
export function latencyLayerState(input: { canRead: boolean; proof: ProofState; hasSource: boolean }): LatencyLayerState {
  const state = readState(input.canRead, input.proof);
  return hasAnswer(state) && !input.hasSource ? "nosource" : state;
}
