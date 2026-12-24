/**
 * An in-memory stand-in for `@/lib/api` for the page of one service (design 35,
 * slice S4), inside the whole console: the real router, frame, palette, list
 * and dialogs. Wired in by vite.harness.config.ts through a resolve alias, so
 * the production config and bundle never see it.
 *
 *   LATTICE_HARNESS=service LATTICE_HARNESS_PORT=5476 pnpm exec vite --config vite.harness.config.ts
 *   open http://127.0.0.1:5476/dev/service.html
 *
 * That address opens the page of a service at its real one, with the switches
 * kept in the query, so reloading keeps the state. They are read once for each
 * load, and following a link in the console keeps what they set:
 *
 *   ?state=<name>        what the page has to survive: STATES in serviceFixture.ts
 *   ?shape=long          a unit of 120 characters, 40 ports, an IPv6 front, 12 names, a Compose front with a long project;
 *                        with &service=compose the page of that Compose service
 *   ?service=<id>        the page of any other row of dev/servicesFixture.ts
 *   ?server=old          the server that is live before S4: signing works, and neither route is there
 *   ?page=list|home|node|map|incidents   another page to come from
 *   ?palette=:7001       opens the command palette with that text
 *   ?role=reader         an account that may not sign
 *   ?stepup=1, ?sign=conflict|moved|settling|refused|fail   as in dev/servicesFakeApi.ts; with ?sign= the service opens unsigned
 *   ?lang=en|zh-CN  ?theme=light|dark
 *
 * window.__serviceReads counts the reads of the two routes.
 */
import { restoreAddress, SWITCHES } from "./serviceSwitches";
import { ApiError, type RequestOptions } from "@/lib/api/client";
import type {
  Principal,
  ServiceIndex,
  ServiceItem,
  ServicePromoteProposalRequest,
  ServiceProposalResult,
  ServicePublishProposalRequest,
  ServiceRevertProposalRequest,
  ServiceTrial,
  ServiceTrialProposalRequest,
} from "@/lib/api/index";

import { api as console_ } from "./guardFakeApi";
import { api as services } from "./servicesFakeApi";
import { STATE, SERVICE, serviceIndex, serviceItem } from "./serviceFixture";

export * from "@/lib/api/index";

restoreAddress();

const OLD = SWITCHES.get("server") === "old";
const READER = SWITCHES.get("role") === "reader";
/** What http.NotFound answers for an address the server does not know: no error body, so the client takes the status for the code. */
const noRoute = () => new ApiError(404, "404", "404 page not found");

const reads = { item: 0, index: 0 };
Object.assign(window, { __serviceReads: reads });
const runtimeTrials = new Map<string, ServiceTrial>();

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new DOMException("aborted", "AbortError"));
    });
  });
}

async function item(id: string, options: RequestOptions = {}): Promise<ServiceItem> {
  reads.item += 1;
  const mine = id === SERVICE;
  const read = reads.item;
  await wait(mine && STATE === "loading" ? 60_000 : 140, options.signal);
  if (OLD) throw noRoute();
  if (mine && (STATE === "failed" || (STATE === "stale" && read > 1))) throw new ApiError(502, "bad_gateway", "service read failed: upstream timed out after 10s", "req-harness-s4");
  const found = mine && (STATE === "missing" || ((STATE === "lost" || STATE === "vanished") && read > 1)) ? undefined : serviceItem(id, read);
  if (!found) throw new ApiError(404, "not_found", "service not found", "req-harness-s4");
  const cloned = structuredClone(found);
  const overrideTrial = runtimeTrials.get(id);
  if (overrideTrial) cloned.service.trial = structuredClone(overrideTrial);
  return cloned;
}

async function index(): Promise<ServiceIndex> {
  reads.index += 1;
  await wait(140);
  if (OLD) throw noRoute();
  return serviceIndex();
}

const overlay: Record<string, Record<string, unknown>> = {
  services: {
    ...services.services,
    item,
    index,
    proposeTrial: async (payload: ServiceTrialProposalRequest): Promise<ServiceProposalResult> => {
      await wait(140);
      if (OLD) throw noRoute();
      const suffix = Date.now().toString(36);
      const approvalId = `approval_trial_${suffix}`;
      const trialId = `trial_${suffix}`;
      const serviceId = `service:${payload.node_id}/systemd/${payload.unit}`;
      runtimeTrials.set(serviceId, {
        trial_id: trialId,
        approval_id: approvalId,
        status: "pending_approval",
        mode: payload.mode,
        trial_sec: payload.trial_sec ?? 180,
        ...(payload.local_check ? { local_check: payload.local_check } : {}),
      });
      return {
        approval_id: approvalId,
        trial_id: trialId,
        status: "pending",
        plan_sha256: "a".repeat(64),
      };
    },
    proposePromote: async (payload: ServicePromoteProposalRequest): Promise<ServiceProposalResult> => {
      await wait(140);
      if (OLD) throw noRoute();
      return {
        approval_id: `approval_promote_${Date.now().toString(36)}`,
        trial_id: payload.trial_id,
        status: "pending",
        plan_sha256: "b".repeat(64),
      };
    },
    proposeRevert: async (payload: ServiceRevertProposalRequest): Promise<ServiceProposalResult> => {
      await wait(140);
      if (OLD) throw noRoute();
      return {
        approval_id: `approval_revert_${Date.now().toString(36)}`,
        trial_id: payload.trial_id,
        status: "pending",
        plan_sha256: "c".repeat(64),
      };
    },
    proposePublish: async (payload: ServicePublishProposalRequest): Promise<ServiceProposalResult> => {
      await wait(140);
      if (OLD) throw noRoute();
      return {
        approval_id: `approval_publish_${Date.now().toString(36)}`,
        status: "pending",
        plan_sha256: "d".repeat(64),
        summary: `Publish ${payload.service_id} on ${payload.hostname}`,
      };
    },
  },
  auth: {
    me: async (): Promise<Principal> => {
      const me = await console_.auth.me();
      // Everything the pages read, and nothing that signs.
      return READER ? { ...me, scopes: ["node:read", "monitor:read", "inventory:read", "netguard:read", "sshguard:read", "proxy:read", "group:read", "workload:read"] } : me;
    },
  },
};

export const api = new Proxy({} as typeof console_, {
  get(_target, namespace: string) {
    const under = (console_ as unknown as Record<string, Record<string, unknown>>)[namespace];
    const over = overlay[namespace];
    return over ? new Proxy(over, { get: (own, method: string) => (method in own ? own[method] : under?.[method]) }) : under;
  },
});
