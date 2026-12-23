/**
 * The Map page at the size it has to carry: 44 machines with generic names
 * (dev/servicesFixture.ts), 200 links between them, services with failures,
 * and three machines without a place. Everything is invented; the cities are
 * public places picked for what they do to a map.
 *
 *   Los Angeles holds eight machines on one point (a pile no zoom splits)
 *   Tokyo and Yokohama are a quarter of a degree apart (parted only near the deepest zoom)
 *   Suva and Apia lie on both sides of the 180th meridian
 *   Reykjavik, Cape Town and Sydney pull the fleet to every side of the world
 *
 * `?map=` turns it on in the fleet harness (dev/fleetFakeApi.ts):
 *   full      the above
 *   unplaced  no machine has a place
 *   pacific   the machines around the Pacific only, so the fit crosses it
 * `?services=` picks the services (servicesFixture.ts: prod, many, healthy,
 * never, empty) and `old` answers 404, as a server without GET /api/services.
 * `?topology=old` answers the topology read 404, so the lines come from the
 * chains alone. `?links=606` draws that many links instead of 200, for the frame timer.
 */
import type { GroupView, LineChainView, Node, NodeStatus, PathsResponse, PathView } from "@/lib/api/index";

import { MACHINES } from "./servicesFixture";

const PARAMS = new URLSearchParams(window.location.search);
export const MAP_SHAPE = PARAMS.get("map") as "full" | "unplaced" | "pacific" | null;
export const SERVICES_OLD = PARAMS.get("services") === "old";

type Place = [country: string, city: string, lat: number, lon: number, machines: number];
const PLACES: Place[] = [
  ["US", "Los Angeles", 34.05, -118.24, 8],
  ["US", "San Jose", 37.34, -121.89, 2],
  ["US", "New York", 40.71, -74.01, 2],
  ["US", "Honolulu", 21.31, -157.86, 2],
  ["CA", "Vancouver", 49.28, -123.12, 1],
  ["BR", "Sao Paulo", -23.55, -46.63, 1],
  ["JP", "Tokyo", 35.68, 139.69, 4],
  ["JP", "Yokohama", 35.44, 139.64, 1],
  ["JP", "Osaka", 34.69, 135.5, 2],
  ["HK", "Hong Kong", 22.32, 114.17, 3],
  ["TW", "Taipei", 25.03, 121.57, 1],
  ["SG", "Singapore", 1.35, 103.82, 3],
  ["AU", "Sydney", -33.87, 151.21, 1],
  ["FJ", "Suva", -18.14, 178.44, 1],
  ["WS", "Apia", -13.83, -171.77, 1],
  ["DE", "Frankfurt", 50.11, 8.68, 2],
  ["NL", "Amsterdam", 52.37, 4.9, 1],
  ["GB", "London", 51.51, -0.13, 1],
  ["FI", "Helsinki", 60.17, 24.94, 1],
  ["IS", "Reykjavik", 64.15, -21.94, 1],
  ["IN", "Mumbai", 19.08, 72.88, 1],
  ["ZA", "Cape Town", -33.92, 18.42, 1],
];
const PACIFIC = new Set(["US", "CA", "JP", "HK", "TW", "SG", "AU", "FJ", "WS"]);

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/** By machine name: what is out of the ordinary. The other machines are online. */
const STATUS: Record<string, [status: NodeStatus, sinceMs: number]> = {
  "edge-12": ["offline", 6 * HOUR],
  "relay-5": ["degraded", 40 * MINUTE],
  "edge-14": ["offline", 50 * HOUR],
  "edge-13": ["never_reported", 90 * HOUR],
  "db-4": ["disabled", 200 * HOUR],
};

const seats = PLACES.flatMap((place) => Array.from({ length: place[4] }, () => place));

/** A fixed shuffle, so roles are spread over the cities and every reload draws the same map. */
function mixed(index: number): number {
  return (index * 17) % MACHINES.length;
}

export const MAP_NODES: Node[] = MACHINES.map((machine, index): Node | undefined => {
  const place = MAP_SHAPE === "unplaced" ? undefined : seats[mixed(index)];
  if (MAP_SHAPE === "pacific" && !(place && PACIFIC.has(place[0]))) return undefined;
  const [status, sinceMs] = STATUS[machine.name] ?? ["online", (2 + (index % 20)) * 24 * HOUR];
  const never = status === "never_reported";
  const online = status === "online" || status === "degraded" || status === "disabled";
  return {
    id: machine.id,
    name: machine.name,
    tags: [],
    role: "",
    public_ip: never || index % 11 === 0 ? undefined : `198.51.100.${10 + index}`,
    agent_version: never ? "" : "0.4.0",
    online,
    reachability: never ? "never" : online ? "online" : "offline",
    status,
    status_since: ago(sinceMs),
    status_reason: status === "online" ? "Reporting; the last report arrived 3s ago." : "Invented for the map harness.",
    disabled: status === "disabled" || undefined,
    last_seen: never ? "0001-01-01T00:00:00Z" : ago(online ? 3000 : sinceMs),
    geo: place ? { country: place[0], city: place[1], lat: place[2], lon: place[3], as_org: "Example Networks", asn: 64500 + (index % 20), source: index % 9 === 0 ? "operator" : "auto" } : undefined,
    group_ids: [index % 3 === 0 ? "grp_front" : index % 3 === 1 ? "grp_back" : ""].filter(Boolean),
  } as Node;
}).filter((node): node is Node => !!node);

export const MAP_GROUPS: GroupView[] = [
  { id: "grp_front", name: "Front", color: "amber" },
  { id: "grp_back", name: "Back", color: "violet" },
].map(({ id, name, color }, order) => {
  const members = MAP_NODES.filter((node) => node.group_ids?.includes(id)).map((node) => node.id);
  return { id, name, slug: name.toLowerCase(), color, order, members, resolved_members: members, rollup: { total: members.length, online: members.length, offline: 0, disabled: 0 }, created_at: ago(900 * HOUR), updated_at: ago(90 * HOUR) } as GroupView;
});

/** 200 links (or `?links=`) between different machines, most with one line and a few with many, from a fixed seed. */
const LINKS = Math.max(0, Math.min(1500, Number(PARAMS.get("links") ?? 200) || 0));
export function mapEdges(): { from_node_id: string; to_node_id: string; line_count: number; kind: string }[] {
  const seen = new Set<string>();
  const out: { from_node_id: string; to_node_id: string; line_count: number; kind: string }[] = [];
  let seed = 29;
  const next = (below: number) => ((seed = (seed * 16807) % 2147483647) % below);
  for (let tries = 0; out.length < LINKS && tries < 50_000; tries += 1) {
    const from = MACHINES[next(MACHINES.length)]!;
    const to = MACHINES[next(MACHINES.length)]!;
    const key = `${from.id}>${to.id}`;
    if (from === to || seen.has(key)) continue;
    seen.add(key);
    out.push({ from_node_id: from.id, to_node_id: to.id, line_count: next(8) === 0 ? 4 + next(20) : 1 + next(2), kind: ["committed", "declared", "inferred"][out.length % 3]! });
  }
  return out;
}
export const TOPOLOGY_OLD = PARAMS.get("topology") === "old";

/** A chain for every committed line, one of them failed and one drifted. */
export function mapChains(): LineChainView[] {
  return mapEdges()
    .filter((edge) => edge.kind === "committed")
    .flatMap((edge, index) =>
      Array.from({ length: edge.line_count }, (_, line): LineChainView => {
        const status = index === 1 && line === 0 ? "failed" : index === 4 && line === 0 ? "drifted" : "converged";
        const id = `00000000-0000-4000-8000-${String(index * 100 + line).padStart(12, "0")}`;
        return { source_line_uuid: id, source_node_id: edge.from_node_id, status, current: { target_node_id: edge.to_node_id, artifact_digest: "", status }, attempt: null };
      }),
    );
}

/** The last hour from one machine to every other: every band, a lossy path, a failing one and one nothing was heard from. */
export function mapPaths(window: string): PathsResponse {
  const source = MAP_NODES[0]!;
  const targets = MAP_NODES.slice(1);
  const paths = targets.map((node, index): PathView => {
    const kind = index % 13 === 5 ? "down" : index % 17 === 9 ? "unknown" : "up";
    const p50 = [12, 38, 74, 96, 140, 210, 268, 320][index % 8]!;
    const heard = kind === "up";
    const loss = kind === "down" ? 1 : index % 10 === 3 ? 0.31 : 0;
    return {
      source: source.id,
      target_node: node.id,
      target: `${node.public_ip ?? "198.51.100.9"}:443`,
      monitor_id: `mon_map_${node.id}`,
      managed: true,
      method: "tcp",
      state: kind,
      reason: "",
      p50_ms: heard ? p50 : null,
      p95_ms: heard ? p50 * 1.4 : null,
      jitter_ms: heard ? 3 : null,
      loss: kind === "unknown" ? null : loss,
      samples: kind === "unknown" ? 0 : 60,
      expected: 60,
      prev: null,
      last_at: kind === "unknown" ? null : ago(20_000),
    } as PathView;
  });
  return {
    window,
    observed_at: ago(4000),
    sources: [{ node_id: source.id, name: source.name }],
    targets: targets.map((node) => ({ node_id: node.id, name: node.name })),
    paths,
  } as PathsResponse;
}
