/**
 * GET /api/services/item and GET /api/services/index (design 35, slice S4):
 * one service with everything Lattice can say about it, and the short list the
 * palette searches. A server from before S4 has neither.
 *
 * Codes are open strings: a newer server may send one the console has no words
 * for, and it is then printed as it is (components/services/servicePageModel).
 */
import type {
  FleetService,
  ServiceCoverage,
  ServiceHealth,
  ServiceLocalCheck,
  ServiceTrial,
  ServiceTrialMode,
  ServiceTrialStatus,
  ServiceUsage,
} from "./sovereignTypes";
import type { Incident } from "./types";

export type { ServiceLocalCheck, ServiceTrial, ServiceTrialMode, ServiceTrialStatus, ServiceUsage };

type Code<T extends string> = T | (string & {});

/** How Lattice knows of a relation: an agent observed it, an agent read it in a file, Cloudflare said so, or an operator entered it. */
export type RelationSource = Code<"seen" | "configured" | "cloudflare" | "stated">;

/** What a section of the page rests on. "none" is known to be empty; "not_known" has a `reason`; "refused" names the missing `scope`. */
export interface ServiceSection {
  state: Code<"ok" | "none" | "not_known" | "refused">;
  reason?: string;
  scope?: string;
  /** What Lattice cannot see here, whatever the state. */
  not_visible?: Code<"clients" | "other_fronts" | "outgoing" | "provider_firewall" | "list_cut" | "more_paths" | "vpn_lines" | "more_listeners">[];
}

/** What Cloudflare Access does with a name. `app` and `host` are the application with the most specific host. */
export interface NameAccess {
  /** "bypass": an application covers the name, and one of its policies lets requests through without a login, some or all. "paths": only single paths of the name are covered. "none": from a complete list. */
  state: Code<"app" | "bypass" | "paths" | "none" | "no_effect" | "not_known">;
  reason?: string;
  app?: string;
  host?: string;
  /** Cloudflare's words: allow, deny, non_identity, bypass. */
  decisions?: string[];
  /** Paths that have a rule of their own, or are public. */
  paths?: string[];
}

/** One step from outside to the service. `how` and `at` describe the step that leads into it; `reason` stands in place of `how` when nobody saw that step. */
export interface ServiceHop {
  kind: Code<"name" | "machine" | "service" | "tunnel" | "outside" | "hidden">;
  /** A tunnel that leads through a machine this account may not read has neither `id` nor `label`. */
  id?: string;
  label?: string;
  /** The address or port a front listens on. */
  listen?: string;
  port?: number;
  how?: RelationSource;
  at?: string;
  /** The time is a bound: seen at some point in the last so many seconds. */
  within_s?: number;
  reason?: string;
  /** A name's DNS record. */
  record?: string;
  proxied?: boolean;
  /** The wildcard record that answers for a name without one of its own. */
  wildcard?: string;
  access?: NameAccess;
}

export interface ServicePath {
  /** Left out for a path that starts without a name. */
  name?: string;
  end: Code<"service" | "machine" | "outside" | "nowhere" | "not_known">;
  /** Why it does not end at a service. */
  reason?: string;
  doubt?: Code<"proxied" | "front_not_running" | "tunnel_not_proxied" | "address_withheld">[];
  hops: ServiceHop[];
}

/** A machine at the other end of VPN lines, or one this account may not read. */
export type ServiceMachineLink = { kind?: undefined; id: string; label: string; lines: number; how: RelationSource; at?: string } | { kind: "hidden" };

/** A port of the provider that is forwarded to a port of the machine. */
export interface ServiceForward {
  protocol: string;
  host?: string;
  external_port: number;
  port: number;
  how: RelationSource;
  at?: string;
}

export interface ServiceReachedBy extends ServiceSection {
  paths?: ServicePath[];
  machines?: ServiceMachineLink[];
  forwards?: ServiceForward[];
  /** Whether the names from Cloudflare are whole. With anything but "ok" a name that is missing proves nothing. Left out by a server that does not read them. */
  names?: ServiceSection;
}

export interface ServiceReach {
  kind: Code<"service" | "machine" | "hidden">;
  id?: string;
  label?: string;
  port?: number;
  lines?: number;
  how?: RelationSource;
  at?: string;
  within_s?: number;
}

export interface ServiceCertificate {
  id: string;
  /** Left out, with `not_after`, when the file was not read. */
  names?: string[];
  not_after?: string;
  /** `scheduled` is left out when the agent cannot tell. */
  renewal?: { manager?: string; scheduled?: boolean };
  /** The service that was seen presenting it. */
  used_by?: string;
  port?: number;
  /** False when it presents an earlier issue of the certificate. Left out, with `port`, for a use that is remembered from an earlier report. */
  current?: boolean;
  how: RelationSource;
  at?: string;
  within_s?: number;
}

export interface ServiceFirewallRule {
  /** Left out for a rule this account may not know the origin of. */
  id?: string;
  action: Code<"allow" | "deny">;
  protocol: string;
  /** Left out for every port. */
  ports?: string[];
  /** "any", a readable label, or "withheld" where this account may not know it. */
  remote: string;
  group?: { id: string; name: string };
  comment?: string;
}

export interface ServiceFirewallListener {
  /** The listener as the service's `ports` has it. */
  listen: string;
  applies: Code<"yes" | "no" | "not_known">;
  reason?: Code<"loopback" | "container" | "not_managed">;
  /** Enabled ingress rules that overlap the port, in the order they are tried. */
  rules?: ServiceFirewallRule[];
}

export interface ServiceFirewall extends ServiceSection {
  managed?: boolean;
  /** What happens to a connection that no rule names. Left out when it is not known. */
  default?: Code<"accept" | "drop">;
  /** When the machine last reported the table that these very rules make. Left out when it did not. */
  confirmed_at?: string;
  listeners?: ServiceFirewallListener[];
  /** The nftables tables that the machine reports and Lattice did not make. */
  other_tables?: string[];
}

export interface ServiceCheck {
  id: string;
  name: string;
  type: string;
  target: string;
  /** By what the check is known to be about this service. */
  matched: Code<"name" | "port">;
  /** Left out while there is no result. */
  up?: boolean;
  at?: string;
}

export interface ServiceMachine {
  node_id: string;
  name: string;
  online?: boolean;
  services?: number;
  cost?: ServiceSection & { monthly_cents?: number; currency?: string; next_renewal?: string; how?: RelationSource };
}

export interface ServiceItem {
  as_of: string;
  /** Exactly the row of GET /api/services. */
  service: FleetService;
  coverage?: Pick<ServiceCoverage, "source" | "status" | "observed_at">[];
  reached_by?: ServiceReachedBy;
  reaches?: ServiceSection & { items?: ServiceReach[] };
  certificates?: ServiceSection & { items?: ServiceCertificate[] };
  firewall?: ServiceFirewall;
  ssh_gate?: ServiceSection & { ports?: number[]; how?: RelationSource; confirmed_at?: string };
  machine?: ServiceMachine;
  checks?: ServiceSection & { items?: ServiceCheck[] };
  /** Open and acknowledged ones. */
  incidents?: ServiceSection & { items?: Incident[] };
}

export interface ServiceIndexEntry {
  id: string;
  node_id: string;
  node_name: string;
  title: string;
  name: string;
  ports: string[];
  health: ServiceHealth;
  system: boolean;
  /** What an operator called it, signed or in a record that waits. Left out when the title or the name says the same. */
  signed_name?: string;
  /** Hostnames that lead to it, for an account that may read them. */
  names?: string[];
}

export interface ServiceIndex {
  as_of: string;
  services: ServiceIndexEntry[];
  /** There are more names than one answer holds, so names are missing from it. */
  cut?: boolean;
}
