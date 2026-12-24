/**
 * What an incident is about on its node (design 35, slice S2): the service,
 * certificate or protection, who depends on it, what is wrong with it, and
 * where the operator goes next.
 *
 *   nginx.service failed on edge-1                                       14m
 *   Affects git.example.org, www.example.org, shop/web and 4 more. Its log
 *   on the node says why it stopped (exit code 203).
 *
 * This is the only place that reads the fields the server added for it, so a
 * renamed field is one edit. The answers are message keys under
 * fleet.keepalive with their parameters; the component turns them into words.
 *
 * An incident without a subject reads as nothing here, and its row stays as
 * it was: the server is older, the kind has no subject (a node is offline),
 * or this caller may not read where the incident comes from.
 *
 * Kept free of Vue so `node --test` covers it directly.
 */
import type { Incident, IncidentAffected, IncidentListQuery } from "@/lib/api/types";
import type { ProofState } from "@/components/common/proofModel";
import { unexpectedPorts } from "@/components/services/serviceBalanceModel";
import { servicePagesHere, servicePath } from "@/components/services/serviceRoutes";
import { FAILURE_RESULTS, serviceListParams, type FailureReason, type FailureResult } from "@/components/services/serviceRosterModel";
import { isActive } from "@/views/fleet/incidentsModel";

/* ------------------------------------------------------------------ */
/* Reading                                                             */
/* ------------------------------------------------------------------ */

export type SubjectKind = "service" | "certificate" | "control";
const SUBJECT_KINDS: readonly string[] = ["service", "certificate", "control"] satisfies SubjectKind[];

export interface Attention {
  kind: SubjectKind;
  /** The entity id, which is also the row's id in the service list. */
  id: string;
  /** The unit, container, process or certificate; "knock-gate" or "inbound-firewall" for a protection. */
  name: string;
  /** The uid a user unit or a loose process runs as; two users can run one name. */
  uid?: string;
  affects?: Affects;
  advice: string;
  result: string;
  restarts: number;
  daysLeft?: number;
}

/** `named` always holds at least one item. */
export type Affects = { status: "named"; items: IncidentAffected[] } | { status: "none" } | { status: "unknown" };

export function readAttention(incident: Incident): Attention | undefined {
  const kind = incident.subject_kind ?? "";
  const id = incident.subject_id ?? "";
  if (!id || !SUBJECT_KINDS.includes(kind)) return undefined;
  return {
    kind: kind as SubjectKind,
    id,
    ...subjectName(incident, kind as SubjectKind, id),
    affects: readAffects(incident.affects),
    advice: incident.advice ?? "",
    result: (incident.result ?? "").trim(),
    restarts: incident.restarts ?? 0,
    daysLeft: typeof incident.days_left === "number" ? incident.days_left : undefined,
  };
}

function readAffects(affects: Incident["affects"]): Affects | undefined {
  if (!affects) return undefined;
  const items = (affects.items ?? []).filter((item) => item.name);
  if (affects.status === "named" && items.length > 0) return { status: "named", items };
  // Only the server's own "none" says that nothing depends on it.
  return affects.status === "none" ? { status: "none" } : { status: "unknown" };
}

/** The part of an entity id after its node: "systemd/nginx.service", "lineage/certbot/shop.example". */
function idPath(id: string): string {
  return id.slice(id.indexOf("/") + 1);
}

/**
 * The subject as people call it. The server's text is "<name> on <node>" in
 * English; the id cannot stand in for it, because an id has characters
 * replaced or cut when a name does not fit.
 */
function subjectName(incident: Incident, kind: SubjectKind, id: string): { name: string; uid?: string } {
  if (kind === "control") return { name: idPath(id) };
  const text = incident.subject ?? "";
  const node = incident.node_name ? ` on ${incident.node_name}` : "";
  // A node renamed since the text was written no longer ends it.
  const cut = node && text.endsWith(node) ? text.length - node.length : text.indexOf(" on ");
  const name = (cut > 0 ? text.slice(0, cut) : text) || idPath(id);
  return kind === "certificate" ? { name: name.replace(/^Certificate /, "") } : splitUser(id, name);
}

/** "1000/sync.service" is sync.service of user 1000, for the two supervisors that name a user. A Compose service keeps its "project/service". */
export function splitUser(id: string, name: string): { name: string; uid?: string } {
  const user = /^(systemd-user|process)\//.test(idPath(id)) ? /^(\d+)\/(.+)$/.exec(name) : null;
  return user ? { name: user[2]!, uid: user[1]! } : { name };
}

/* ------------------------------------------------------------------ */
/* Words                                                               */
/* ------------------------------------------------------------------ */

/** A message key under fleet.keepalive and its parameters; `n` also picks the plural form. */
export interface Phrase {
  key: string;
  params?: Record<string, string | number>;
}

/** Every key attentionClaim answers, for the copy test. */
export const ATTENTION_CLAIMS = [
  "service_failedNamed",
  "service_crash_loopNamed",
  "control_lostGate",
  "control_lostFirewall",
  "cert_renewal_failingNamed",
  "cert_renewal_failingDays",
  "cert_renewal_failingToday",
  "cert_renewal_failingExpired",
  "ledger_driftNamed",
  "ledger_driftGone",
  "ledger_driftReturned",
  "exposure_unexpectedNamed",
] as const;

/**
 * What happened, as a claim without the name and the node, which the
 * component adds. A service keeps one incident while it goes from failed to
 * restarting and back, so what is wrong now decides and not the kind it
 * opened as. Undefined for a kind that already names its subject (service.down)
 * and for a protection this console has no words for.
 */
export function attentionClaim(incident: Pick<Incident, "kind">, attention: Attention): Phrase | undefined {
  const claim = (key: (typeof ATTENTION_CLAIMS)[number], params?: Phrase["params"]): Phrase => ({ key: `claim.${key}`, params });
  switch (incident.kind) {
    case "service.failed":
    case "service.crash_loop": {
      const looping = attention.advice === "crash_loop" || (attention.advice !== "unit_failed" && incident.kind === "service.crash_loop");
      return claim(looping ? "service_crash_loopNamed" : "service_failedNamed");
    }
    case "control.lost":
      if (attention.name === "knock-gate") return claim("control_lostGate");
      return attention.name === "inbound-firewall" ? claim("control_lostFirewall") : undefined;
    case "cert.renewal_failing": {
      const days = attention.daysLeft;
      if (days === undefined) return claim("cert_renewal_failingNamed");
      if (days < 0) return claim("cert_renewal_failingExpired");
      return days === 0 ? claim("cert_renewal_failingToday") : claim("cert_renewal_failingDays", { n: days });
    }
    case "ledger.drift":
      if (attention.advice === "service_gone") return claim("ledger_driftGone");
      return claim(attention.advice === "service_returned" ? "ledger_driftReturned" : "ledger_driftNamed");
    case "exposure.unexpected":
      return claim("exposure_unexpectedNamed");
  }
  return undefined;
}

export const ADVICE_CODES = ["unit_failed", "crash_loop", "gate_missing", "firewall_missing", "renewal_failed", "renewal_not_scheduled", "renewal_overdue", "drifted", "service_gone", "service_returned", "port_unexpected"] as const;
/** The compared fields an incident's `result` can name, each with a word under fleet.services.signing.field. */
const DRIFT_FIELDS: readonly string[] = ["listen", "image", "exe", "enabled", "origin", "supervisor"];

export type Advice =
  | (Phrase & { reason?: FailureReason; /** The fields that differ. */ fields?: string[]; /** The ports nobody signed, and how many more there are. */ ports?: ReturnType<typeof unexpectedPorts> })
  /** A code this console has no sentence for: the server's own text. */
  | { text: string };

/** One sentence on what is wrong with the subject. Undefined when the server gave no code. */
export function attentionAdvice(incident: Pick<Incident, "detail" | "title">, attention: Attention): Advice | undefined {
  const code = attention.advice;
  if (!code) return undefined;
  if (!(ADVICE_CODES as readonly string[]).includes(code)) {
    const text = incident.detail || incident.title;
    return text ? { text } : undefined;
  }
  if (code === "unit_failed") {
    const reason = failureOf(attention.result);
    return reason ? { key: "advice.unit_failedWith", reason } : { key: "advice.unit_failed" };
  }
  if (code === "drifted") {
    const fields = attention.result.split(",").filter((field) => DRIFT_FIELDS.includes(field));
    return fields.length ? { key: "advice.driftedIn", fields } : { key: "advice.drifted" };
  }
  if (code === "port_unexpected") {
    const ports = unexpectedPorts(attention.result);
    return ports.ports.length ? { key: "advice.port_unexpectedOn", ports } : { key: "advice.port_unexpected" };
  }
  if (code === "crash_loop" && attention.restarts > 0) return { key: "advice.crash_loopCount", params: { n: attention.restarts } };
  return { key: `advice.${code}` };
}

/** The incident's `result`, in the terms the service list words a failure in. "exit-code" alone says no more than "failed". */
function failureOf(result: string): FailureReason | undefined {
  const status = /^exit status (\d+)$/.exec(result);
  if (status) return { kind: "exitCode", code: Number(status[1]) };
  if (!result || result === "success" || result === "exit-code") return undefined;
  return (FAILURE_RESULTS as readonly string[]).includes(result) ? { kind: "result", result: result as FailureResult } : { kind: "raw", text: result };
}

/** What a service provides, by the server's English words for it. */
export const CAPABILITIES: ReadonlyMap<string, string> = new Map(
  Object.entries({
    "Lattice reports and tasks": "latticeAgent",
    "the SSH gate after a restart": "sshGateRestart",
    "the inbound firewall after a restart": "firewallRestart",
    "inbound traffic": "inboundTraffic",
    "DNS answers": "dns",
    "proxy connections": "proxy",
    "relayed connections": "relay",
    "frp tunnels": "frp",
    "the tailnet connection": "tailnet",
    "a WireGuard tunnel": "wireguard",
    "SSH login": "sshLogin",
    "SSH access by knocking": "knocking",
    "containers on this machine": "containers",
  }),
);

export const AFFECTS_SHOWN = 3;

/** The first names, each with its message key when it is a capability the console has words for, and how many more there are. */
export function affectsNames(affects: Extract<Affects, { status: "named" }>): { shown: { name: string; key?: string }[]; more: number } {
  const shown = affects.items.slice(0, AFFECTS_SHOWN).map((item) => {
    if (item.kind === "service") return { name: splitUser(item.id, item.name).name };
    const key = item.kind === "capability" ? CAPABILITIES.get(item.name) : undefined;
    return key ? { name: item.name, key: `capability.${key}` } : { name: item.name };
  });
  return { shown, more: affects.items.length - shown.length };
}

/* ------------------------------------------------------------------ */
/* Where to go                                                         */
/* ------------------------------------------------------------------ */

/** The state key the node page's service list keeps its address keys under. */
const SERVICE_ROW_PARAM = serviceListParams("services").row;

export type AttentionTarget = { name: string; params?: Record<string, string>; query: Record<string, string> } | { path: string };

/** A node's Services tab with one row marked. */
export function serviceListTarget(nodeId: string, id: string): AttentionTarget {
  return { name: "node-detail", params: { id: nodeId }, query: { view: "services", [SERVICE_ROW_PARAM]: id } };
}

/** Where a service's name leads: to its page, or to its row in the list for an id that has no page and on a server that has none. */
export function serviceRowTarget(nodeId: string, id: string): AttentionTarget {
  const path = servicePagesHere.value ? servicePath(id) : undefined;
  return path ? { path } : serviceListTarget(nodeId, id);
}

/**
 * The incident's one link. A certificate has no page of its own, so it opens
 * the service that was seen using it. Without one, or when the server's list
 * of names was too long to hold it, the list says that a certificate has no
 * row there. The SSH gate opens SSH Guard with only its node listed. SSH Guard does
 * not know the inbound firewall, so that one opens the node's network tab.
 */
export function attentionTarget(attention: Attention, nodeId: string | undefined): AttentionTarget | undefined {
  if (!nodeId) return undefined;
  if (attention.kind === "control") {
    return attention.name === "inbound-firewall"
      ? { name: "node-detail", params: { id: nodeId }, query: { view: "network" } }
      : { name: "network-ssh-guard", query: { q: `id:=${nodeId}` } };
  }
  return serviceRowTarget(nodeId, attention.kind === "certificate" ? (servicesUsing(attention)[0] ?? attention.id) : attention.id);
}

function servicesUsing(attention: Attention): string[] {
  if (attention.affects?.status !== "named") return [];
  return attention.affects.items.filter((item) => item.kind === "service" && item.id).map((item) => item.id);
}

/* ------------------------------------------------------------------ */
/* Marks in the service list                                           */
/* ------------------------------------------------------------------ */

export interface ServiceMark {
  incidentId: string;
  /** "certificate": the incident is about a certificate this service uses. */
  about: "service" | "certificate";
  /** It listens on a port nobody signed: the incident's own list of them. */
  unexpected?: string;
  acknowledged: boolean;
  to: AttentionTarget;
}

/** The open incidents of each service, by row id. */
export function serviceMarks(incidents: readonly Incident[]): Map<string, ServiceMark[]> {
  const marks = new Map<string, ServiceMark[]>();
  for (const incident of incidents) {
    const attention = isActive(incident) ? readAttention(incident) : undefined;
    if (!attention || attention.kind === "control") continue;
    const about = attention.kind;
    const mark: ServiceMark = { incidentId: incident.id, about, acknowledged: incident.state === "acknowledged", to: incidentTarget(incident), ...(incident.kind === "exposure.unexpected" ? { unexpected: attention.result } : {}) };
    for (const id of about === "service" ? [attention.id] : servicesUsing(attention)) marks.set(id, [...(marks.get(id) ?? []), mark]);
  }
  return marks;
}

/** The services with an open incident about a port nobody signed: what `is:unexpected` finds, and Home counts. */
export function unexpectedServices(incidents: readonly Incident[]): Set<string> {
  return new Set([...serviceMarks(incidents)].filter(([, marks]) => marks.some((mark) => mark.unexpected !== undefined)).map(([id]) => id));
}

/** Monitoring's incident list with this one incident in it. A name would match the same unit of another user. */
export function incidentTarget(incident: Incident): AttentionTarget {
  return { name: "monitoring", query: { view: "incidents", incident: incident.id } };
}

/** The most incidents the server returns; it refuses a larger limit, and without one it stops at 500. */
const INCIDENT_LIST_MAX = 2000;

/** The read behind the marks: every active incident, of one node or of all. */
export function activeIncidentsQuery(nodeId?: string): IncidentListQuery {
  return { state: "open,acknowledged", node_id: nodeId, limit: INCIDENT_LIST_MAX };
}

/** What to say about the marks: that there are none because the read failed, or that they are old. */
export function marksNotice(state: ProofState): "failed" | "stale" | undefined {
  return state === "failed" || state === "stale" ? state : undefined;
}
