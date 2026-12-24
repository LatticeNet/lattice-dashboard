/**
 * The production shape of the fleet for the Networking, Platform and Settings
 * harness (dev/netplat-*.html), from the 2026-09-30 read of lattice.example.org
 * (design 23, section 1): 34 nodes, 32 online, the 13 `[Team-B]-` nodes that
 * read the same at 8 characters, 16 `[team-a]-` nodes, and 4 agent versions.
 *
 * Names follow production's pattern. Addresses are documentation ranges
 * (203.0.113.0/24, 198.51.100.0/24, 2001:db8::/32), and which node is offline,
 * which runs which agent version, are invented to production's counts.
 *
 * `?fleet=40` adds six invented nodes, fixture-edge-35 to fixture-edge-40,
 * for renders at the 40-node fleet size design 31's Mirrors review asked
 * for; without it every page sees production's 34.
 */
import type { Node, NodeStatus } from "@/lib/api/index";

export const NOW = Date.now();
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export function iso(offsetMs: number): string {
  return new Date(NOW + offsetMs).toISOString();
}

export function delay<T>(value: T, ms = 90): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms));
}

/** The query string of the harness page, for fixture switches. */
export const flags = new URLSearchParams(window.location.search);

/** The agent release every current node runs (invented number, production has 4 versions). */
export const LATEST_AGENT = "0.3.9";

interface FleetEntry {
  name: string;
  v4: string;
  v6?: string;
  status?: NodeStatus;
  sinceMs?: number;
  agent?: string;
  tags: string[];
}

const FLEET: FleetEntry[] = [
  { name: "[Team-B]-Render-NYC", v4: "198.51.100.11", tags: ["Team-B", "VDS"] },
  { name: "[Team-B]-Render-LA", v4: "198.51.100.12", tags: ["Team-B", "VDS"] },
  { name: "[Team-B]-DOOR-1", v4: "198.51.100.21", tags: ["Team-B", "DOOR", "三网优化"] },
  { name: "[Team-B]-DOOR-2", v4: "198.51.100.22", tags: ["Team-B", "DOOR", "三网优化"] },
  { name: "[Team-B]-DOOR-3", v4: "198.51.100.23", tags: ["Team-B", "DOOR", "三网优化"] },
  { name: "[Team-B]-DOOR-4", v4: "198.51.100.24", status: "offline", sinceMs: 6 * DAY + 3 * HOUR, agent: "0.3.8", tags: ["Team-B", "DOOR"] },
  { name: "[Team-B]-STORE-DSL-VDS", v4: "198.51.100.31", tags: ["Team-B", "VDS"] },
  { name: "[Team-B]-Cache-jp-mobile-NAT", v4: "198.51.100.41", tags: ["Team-B", "Cache", "NAT"] },
  { name: "[Team-B]-Ocr-KIX-arm", v4: "198.51.100.51", tags: ["Team-B"] },
  { name: "[Team-B]-Harvest-FSN", v4: "198.51.100.61", v6: "2001:db8:61::1", tags: ["Team-B"] },
  { name: "[Team-B]-Graph-SG", v4: "198.51.100.71", tags: ["Team-B", "VDS"] },
  { name: "[Team-B]-Depot-UK", v4: "198.51.100.81", tags: ["Team-B", "VDS"] },
  { name: "[Team-B]-BACKUP-DC6", v4: "198.51.100.91", tags: ["Team-B", "三网优化"] },
  { name: "[team-a]-DOOR-pro-harbor", v4: "203.0.113.11", v6: "2001:db8:11::1", tags: ["team-a", "DOOR", "三网优化"] },
  { name: "[team-a]-homeserver", v4: "203.0.113.12", v6: "2001:db8:12::1", status: "offline", sinceMs: 41 * MINUTE, tags: ["team-a", "HOME"] },
  { name: "[team-a]-mac-air", v4: "203.0.113.13", agent: "0.3.8", tags: ["team-a", "HOME"] },
  { name: "[team-a]-xenolith-jp-NAT", v4: "203.0.113.14", tags: ["team-a", "NAT"] },
  { name: "[team-a]-Ocr-KIX-arm", v4: "203.0.113.15", tags: ["team-a"] },
  { name: "[team-a]-harvest-fsn", v4: "203.0.113.16", v6: "2001:db8:16::1", tags: ["team-a", "VDS"] },
  { name: "[team-a]-harvest-hel", v4: "203.0.113.17", tags: ["team-a", "VDS"] },
  { name: "[team-a]-render-la", v4: "203.0.113.18", tags: ["team-a", "VDS"] },
  { name: "[team-a]-backup-dc6", v4: "203.0.113.19", tags: ["team-a", "三网优化"] },
  { name: "[team-a]-video-syd", v4: "203.0.113.20", tags: ["team-a", "VDS"] },
  { name: "[team-a]-log-sgp", v4: "203.0.113.21", tags: ["team-a", "VDS"] },
  { name: "[team-a]-Depot-UK-London-KVM", v4: "203.0.113.22", tags: ["team-a", "VDS"] },
  { name: "[team-a]-Graph-SG", v4: "203.0.113.23", agent: "0.3.6", tags: ["team-a", "VDS"] },
  { name: "[team-a]-lan-hub", v4: "203.0.113.24", v6: "2001:db8:24::1", tags: ["team-a", "HOME"] },
  { name: "[team-a]-nas-home", v4: "203.0.113.25", agent: "0.3.8", tags: ["team-a", "HOME"] },
  { name: "[team-a]-api-tokyo", v4: "203.0.113.26", tags: ["team-a", "AWS"] },
  { name: "[Workshop-Data]-TiDB-1", v4: "203.0.113.31", tags: ["Workshop-Data", "AWS"] },
  { name: "[Workshop-Data]-scripts", v4: "203.0.113.32", agent: "0.3.3", tags: ["Workshop-Data", "AWS"] },
  { name: "Cache-DSL-VDS", v4: "203.0.113.41", tags: ["Cache", "workshop-vpn"] },
  { name: "gate-hk-metro-mini", v4: "203.0.113.42", tags: ["workshop-vpn"] },
  { name: "portal-hr-iplc", v4: "203.0.113.43", tags: ["workshop-vpn"] },
];

const FLEET_40: FleetEntry[] = [
  { name: "fixture-edge-35", v4: "203.0.113.51", tags: ["fixture"] },
  { name: "fixture-edge-36", v4: "203.0.113.52", tags: ["fixture"] },
  { name: "fixture-edge-37", v4: "203.0.113.53", agent: "0.3.8", tags: ["fixture"] },
  { name: "fixture-edge-38", v4: "203.0.113.61", tags: ["fixture", "NAT"] },
  { name: "fixture-edge-39", v4: "203.0.113.62", tags: ["fixture"] },
  { name: "fixture-edge-40", v4: "203.0.113.33", tags: ["fixture"] },
];
if (flags.get("fleet") === "40") FLEET.push(...FLEET_40);

/**
 * Where a node sits, by the provider and city in its name (invented to that
 * pattern; production nodes carry geo the Map page reads). A name with no
 * place in it gets no coordinates, as on the live fleet.
 */
const PLACES: Array<[RegExp, string, number, number]> = [
  [/NYC/, "US", 40.71, -74.01],
  [/LA\b|-la\b|harbor|STORE|DSL/i, "US", 34.05, -118.24],
  [/DOOR/, "US", 34.05, -118.24],
  [/KIX|mobile|jp|tokyo/i, "JP", 34.69, 135.5],
  [/FSN|fsn/, "DE", 50.47, 12.37],
  [/hel/, "FI", 60.17, 24.94],
  [/SG|sgp/i, "SG", 1.35, 103.82],
  [/UK|London/i, "GB", 51.51, -0.13],
  [/DC6|dc6/, "US", 34.05, -118.24],
  [/syd/, "AU", -33.87, 151.21],
  [/hk|lan|metro/i, "HK", 22.32, 114.17],
];

function geoOf(name: string): Node["geo"] {
  const place = PLACES.find(([pattern]) => pattern.test(name));
  return place ? { country: place[1], lat: place[2], lon: place[3] } : undefined;
}

function toNode(entry: FleetEntry, index: number): Node {
  const id = `node_${String(index + 1).padStart(3, "0")}`;
  const status = entry.status ?? "online";
  const reporting = status === "online" || status === "degraded";
  const since = entry.sinceMs ?? 9 * DAY;
  return {
    id,
    name: entry.name,
    tags: entry.tags,
    public_ip: entry.v4,
    public_ipv6: entry.v6,
    agent_version: entry.agent ?? LATEST_AGENT,
    geo: geoOf(entry.name),
    online: reporting,
    reachability: reporting ? "online" : "offline",
    status,
    status_since: iso(-since),
    status_reason: reporting
      ? `Reporting; last report at ${iso(-4000).replace(/\.\d{3}Z$/, "Z")}.`
      : `No report since ${iso(-since).replace(/\.\d{3}Z$/, "Z")}; the control plane stops trusting a node after 1m30s of silence.`,
    last_seen: reporting ? iso(-4000) : iso(-since),
  };
}

export const NODES: Node[] = FLEET.map(toNode);

export function nodeByName(name: string): Node {
  const node = NODES.find((entry) => entry.name === name);
  if (!node) throw new Error(`fixture: no node named ${name}`);
  return node;
}
