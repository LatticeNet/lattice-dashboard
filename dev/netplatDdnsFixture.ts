/**
 * 24 DDNS profiles, production's count plus the CNAME cases (design 23,
 * section 1). Names, domains and states are invented to the shape the page
 * has to handle: three failing (a Cloudflare 403 in the server's raw shape, a
 * CNAME profile whose name already holds an A record, and a webhook 502), one
 * stale (its node's address moved two days ago and the profile has not
 * written since), three on the two offline nodes, and the rest current, most
 * of them last run weeks ago because the server only writes when an address
 * moves. "fiber" is a CNAME profile in sync: it adopted the CNAME the
 * operator made by hand to the NAT provider's inbound hostname.
 *
 *   ?ddns=empty   no profiles (first run)
 */
import type { DDNSView } from "@/lib/api/index";

import { DAY, HOUR, MINUTE, NODES, flags, iso, nodeByName } from "./netplatFixture";

interface Seed {
  name: string;
  node: string;
  domains: string[];
  v6?: boolean;
  v4?: boolean;
  provider?: "cloudflare" | "webhook";
  interval?: number;
  lastRunAgo?: number;
  /** The address it last wrote, when not the node's current one. */
  wrote?: string;
  error?: string;
  commentMode?: "default" | "custom" | "none";
  recordComment?: string;
  /** A CNAME profile's target. */
  cname?: string;
  /** The target the server last confirmed; defaults to `cname` unless the profile is failing. */
  confirmed?: string;
}

/** The sentence lattice-server stores when an address profile's name already holds a CNAME. */
export const FIBER_CNAME =
  "fiber.nat.cache.example.org already has a CNAME record pointing to nat-us-28tz.example.net; a name cannot hold both. Remove that record in Cloudflare or use another name.";

/** The sentence lattice-server stores when a CNAME profile's name holds an A record. */
export const EDGE_A_RECORD =
  "edge.nat.cache.example.org already has an A record (198.51.100.41); a name cannot hold a CNAME and other records. Remove it in Cloudflare, then run again.";

const SEEDS: Seed[] = [
  {
    name: "home-v4",
    node: "[team-a]-homeserver",
    domains: ["home.example.org", "nas.example.org"],
    interval: 300,
    lastRunAgo: 3 * DAY,
    commentMode: "custom",
    recordComment: "Lattice DDNS #profile# on #node# (#node_id#) for #domain# #type# #ip#, was #old_ip#, written #time# by #lattice#",
  },
  { name: "home-v6", node: "[team-a]-homeserver", domains: ["home.example.org"], v4: false, v6: true, interval: 300, lastRunAgo: 3 * DAY },
  { name: "lan-hub-v4", node: "[team-a]-lan-hub", domains: ["hub.example.org"], interval: 300, lastRunAgo: 11 * DAY },
  {
    name: "lan-hub-v6",
    node: "[team-a]-lan-hub",
    domains: ["hub.example.org"],
    v4: false,
    v6: true,
    interval: 300,
    lastRunAgo: 3 * HOUR,
    wrote: "",
    error: 'AAAA hub.example.org: cloudflare: api error (status 403): [{"code":10000,"message":"Authentication error"}]',
  },
  {
    name: "fiber",
    node: "[Team-B]-Cache-jp-mobile-NAT",
    domains: ["fiber.nat.cache.example.org"],
    interval: 300,
    lastRunAgo: 4 * MINUTE,
    cname: "nat-us-28tz.example.net",
  },
  {
    name: "mobile-edge",
    node: "[Team-B]-Cache-jp-mobile-NAT",
    domains: ["edge.nat.cache.example.org"],
    interval: 300,
    lastRunAgo: 2 * MINUTE,
    cname: "nat-jp-07sb.example.net",
    error: EDGE_A_RECORD,
  },
  { name: "nas-home", node: "[team-a]-nas-home", domains: ["files.example.org"], interval: 900, lastRunAgo: 27 * DAY },
  { name: "mac-air", node: "[team-a]-mac-air", domains: ["air.example.org"], interval: 300, lastRunAgo: 4 * HOUR },
  { name: "door-lax", node: "[team-a]-DOOR-pro-harbor", domains: ["lax.example.org", "proxy-lax.example.org"], interval: 300, lastRunAgo: 2 * DAY + 5 * HOUR, wrote: "203.0.113.200" },
  { name: "xenolith-jp", node: "[team-a]-xenolith-jp-NAT", domains: ["jp-nat.example.org"], interval: 300, lastRunAgo: 6 * DAY },
  { name: "mobile-nat", node: "[Team-B]-Cache-jp-mobile-NAT", domains: ["sb.team-b.example"], interval: 300, lastRunAgo: 19 * DAY },
  { name: "team-b-door-4", node: "[Team-B]-DOOR-4", domains: ["door4.team-b.example"], interval: 3600, lastRunAgo: 40 * DAY },
  { name: "team-b-door-1", node: "[Team-B]-DOOR-1", domains: ["door1.team-b.example"], interval: 43200, lastRunAgo: 120 * DAY, commentMode: "none" },
  { name: "team-b-door-2", node: "[Team-B]-DOOR-2", domains: ["door2.team-b.example"], interval: 43200, lastRunAgo: 120 * DAY },
  { name: "team-b-door-3", node: "[Team-B]-DOOR-3", domains: ["door3.team-b.example"], interval: 43200, lastRunAgo: 96 * DAY },
  { name: "team-b-nyc", node: "[Team-B]-Render-NYC", domains: ["nyc.team-b.example"], interval: 86400, lastRunAgo: 88 * DAY },
  { name: "team-b-la", node: "[Team-B]-Render-LA", domains: ["la.team-b.example"], interval: 86400, lastRunAgo: 88 * DAY },
  { name: "team-b-fsn", node: "[Team-B]-Harvest-FSN", domains: ["fsn.team-b.example"], v6: true, interval: 86400, lastRunAgo: 150 * DAY },
  { name: "team-a-fsn", node: "[team-a]-harvest-fsn", domains: ["fsn.example.org"], v6: true, interval: 21600, lastRunAgo: 150 * DAY },
  { name: "team-a-syd", node: "[team-a]-video-syd", domains: ["syd.example.org"], interval: 21600, lastRunAgo: 60 * DAY },
  { name: "team-a-sgp", node: "[team-a]-log-sgp", domains: ["sgp.example.org"], interval: 21600, lastRunAgo: 60 * DAY },
  {
    name: "workshop-scripts",
    node: "[Workshop-Data]-scripts",
    domains: ["scripts.workshop.example"],
    provider: "webhook",
    interval: 900,
    lastRunAgo: 9 * MINUTE,
    error: "A scripts.workshop.example: webhook POST https://hooks.workshop.example/ddns: 502 Bad Gateway",
  },
  { name: "tidb-1", node: "[Workshop-Data]-TiDB-1", domains: ["tidb.workshop.example"], provider: "webhook", interval: 900, lastRunAgo: 33 * DAY },
  { name: "metro-mini", node: "gate-hk-metro-mini", domains: ["metro.example.org"], interval: 300, lastRunAgo: 8 * DAY },
];

function seedToView(seed: Seed, index: number): DDNSView {
  const node = nodeByName(seed.node);
  const v4 = seed.v4 ?? true;
  const v6 = seed.v6 ?? false;
  const provider = seed.provider ?? "cloudflare";
  return {
    id: `ddns_${String(index + 1).padStart(3, "0")}`,
    name: seed.name,
    node_id: node.id,
    provider,
    domains: seed.domains,
    enable_ipv4: v4,
    enable_ipv6: v6,
    max_retries: 3,
    ttl: 60,
    interval_seconds: seed.interval,
    has_credential: true,
    webhook_url: provider === "webhook" ? "https://hooks.workshop.example/ddns" : undefined,
    webhook_method: provider === "webhook" ? "POST" : undefined,
    record_type: seed.cname ? "cname" : undefined,
    cname_target: seed.cname,
    last_target: seed.cname ? (seed.confirmed ?? (seed.error ? undefined : seed.cname)) : undefined,
    last_ipv4: v4 && !seed.cname ? (seed.wrote ?? node.public_ip) : undefined,
    last_ipv6: v6 && !seed.cname && seed.wrote !== "" ? node.public_ipv6 : undefined,
    last_run_at: seed.lastRunAgo === undefined ? undefined : iso(-seed.lastRunAgo),
    last_error: seed.error,
    comment_mode: provider === "cloudflare" ? (seed.commentMode ?? "default") : undefined,
    record_comment: seed.recordComment,
    created_at: iso(-200 * DAY),
    updated_at: iso(-30 * DAY),
  };
}

export const DDNS: DDNSView[] = flags.get("ddns") === "empty" ? [] : SEEDS.map(seedToView);

/**
 * What lattice-server warns about on a save. An address profile: the CNAME
 * already on the fiber name, and a node behind NAT. A CNAME profile gets
 * no NAT warning, since that is the right setup there; it is warned about
 * the A record on the edge name, and about a target that does not resolve
 * (any target ending in .invalid here).
 */
export function ddnsSaveWarnings(input: {
  node_id: string;
  domains: readonly string[];
  record_type?: string;
  cname_target?: string;
}): string[] {
  const out: string[] = [];
  if (input.record_type === "cname") {
    const target = (input.cname_target ?? "").toLowerCase().replace(/\.$/, "");
    if (target.endsWith(".invalid")) {
      out.push(
        `${target} does not resolve from the control plane (lookup ${target}: no such host). The profile is saved, but its records will not reach the node until that name resolves.`,
      );
    }
    if (input.domains.includes("edge.nat.cache.example.org")) out.push(EDGE_A_RECORD);
    return out;
  }
  const node = NODES.find((entry) => entry.id === input.node_id);
  if (node?.name.includes("NAT")) {
    out.push(
      `${node.name} is behind NAT and is reached through nat-us-28tz.example.net. The public IP Lattice sees for it is only where its traffic leaves, so a record pointing there may not reach the node.`,
    );
  }
  if (input.domains.includes("fiber.nat.cache.example.org")) out.push(FIBER_CNAME);
  return out;
}

/** What a run writes: the node's current addresses, or a 502 under ?run=fail. */
export function runDdns(id: string): DDNSView {
  const profile = DDNS.find((entry) => entry.id === id);
  if (!profile) throw new Error("ddns profile not found");
  const node = NODES.find((entry) => entry.id === profile.node_id);
  profile.last_run_at = iso(0);
  if (flags.get("run") === "fail") {
    profile.last_error = `A ${profile.domains[0]}: cloudflare: 403 Forbidden: zone example.org is locked`;
    throw Object.assign(new Error(profile.last_error), { failed: true });
  }
  if (profile.record_type === "cname") {
    if (profile.domains.includes("edge.nat.cache.example.org")) {
      profile.last_error = EDGE_A_RECORD;
      throw Object.assign(new Error(profile.last_error), { failed: true });
    }
    profile.last_target = profile.cname_target;
    profile.last_error = undefined;
    return { ...profile };
  }
  if (profile.enable_ipv4 && node?.public_ip) profile.last_ipv4 = node.public_ip;
  if (profile.enable_ipv6 && node?.public_ipv6) profile.last_ipv6 = node.public_ipv6;
  profile.last_error = undefined;
  return { ...profile };
}
