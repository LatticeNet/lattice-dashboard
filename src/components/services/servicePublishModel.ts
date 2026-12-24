/**
 * Pure validation and payload assembly for publishing a service on a domain
 * (design 35, slice S7: `POST /api/services/publish`).
 */
import type {
  ServicePublishAccessMode,
  ServicePublishDnsMode,
  ServicePublishFront,
  ServicePublishProposalRequest,
} from "@/lib/api";
import { fieldText } from "@/lib/formValue";

export const PUBLISH_FRONTS = ["nginx", "caddy", "cloudflared"] as const satisfies readonly ServicePublishFront[];
export const PUBLISH_ACCESS_MODES = [
  "public",
  "cloudflare_access",
  "bearer_header",
] as const satisfies readonly ServicePublishAccessMode[];
export const PUBLISH_DNS_MODES = ["auto", "manual_diff"] as const satisfies readonly ServicePublishDnsMode[];

export type PublishValidationError =
  | "missing_service"
  | "hostname_empty"
  | "hostname_invalid"
  | "invalid_health_path"
  | "missing_bearer_secret"
  | "unsupported_cloudflared_bearer";

export interface PublishDraftInput {
  serviceId: unknown;
  hostname: unknown;
  front: ServicePublishFront;
  origin?: unknown;
  accessMode: ServicePublishAccessMode;
  bearerSecretRef?: unknown;
  dnsMode: ServicePublishDnsMode;
  healthPath?: unknown;
  reason?: unknown;
}

const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Validates a fully-qualified domain name (no scheme, port, wildcard, or trailing dot). */
export function isValidPublishHostname(raw: unknown): boolean {
  const host = fieldText(raw).toLowerCase();
  if (!host || host.length > 253 || !host.includes(".")) return false;
  const labels = host.split(".");
  if (labels.length < 2) return false;
  const tld = labels[labels.length - 1] ?? "";
  if (/^\d+$/.test(tld)) return false;
  return labels.every((label) => LABEL_RE.test(label));
}

export function buildPublishProposalPayload(
  draft: PublishDraftInput,
): { ok: true; payload: ServicePublishProposalRequest } | { ok: false; error: PublishValidationError } {
  const serviceId = fieldText(draft.serviceId);
  if (!serviceId) return { ok: false, error: "missing_service" };

  const hostname = fieldText(draft.hostname).toLowerCase();
  if (!hostname) return { ok: false, error: "hostname_empty" };
  if (!isValidPublishHostname(hostname)) return { ok: false, error: "hostname_invalid" };

  const rawHealth = fieldText(draft.healthPath);
  const healthPath = rawHealth || "/";
  if (!healthPath.startsWith("/") || /\s/.test(healthPath)) {
    return { ok: false, error: "invalid_health_path" };
  }

  const front: ServicePublishFront = PUBLISH_FRONTS.includes(draft.front) ? draft.front : "nginx";
  const accessMode: ServicePublishAccessMode = PUBLISH_ACCESS_MODES.includes(draft.accessMode)
    ? draft.accessMode
    : "public";
  const dnsMode: ServicePublishDnsMode = PUBLISH_DNS_MODES.includes(draft.dnsMode) ? draft.dnsMode : "auto";
  const bearerSecretRef = accessMode === "bearer_header" ? fieldText(draft.bearerSecretRef) : "";
  if (accessMode === "bearer_header") {
    if (front === "cloudflared") return { ok: false, error: "unsupported_cloudflared_bearer" };
    if (!bearerSecretRef) return { ok: false, error: "missing_bearer_secret" };
  }
  const origin = fieldText(draft.origin);
  const reason = fieldText(draft.reason);

  const payload: ServicePublishProposalRequest = {
    service_id: serviceId,
    hostname,
    front,
    access_mode: accessMode,
    dns_mode: dnsMode,
    health_path: healthPath,
    ...(origin ? { origin } : {}),
    ...(bearerSecretRef ? { bearer_secret_ref: bearerSecretRef } : {}),
    ...(reason ? { reason } : {}),
  };

  return { ok: true, payload };
}
