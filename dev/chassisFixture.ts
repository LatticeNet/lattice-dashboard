/**
 * Production-shaped fixture for the chassis gallery (FACTS.md, 2026-09-30):
 * 34 nodes, 32 online, four agent versions, owner tags team-a and Team-B.
 *
 * Invented, and marked as such: the ids, the addresses (documentation ranges
 * 203.0.113.0/24 and 198.51.100.0/24), which two nodes are offline, how the
 * four agent versions split across the fleet, and the CPU figures. The names
 * are the fleet's own, from the SSH Guard fixture.
 */
export interface GalleryNode {
  id: string;
  name: string;
  status: "online" | "offline" | "degraded";
  ip: string;
  agent: string;
  lastSeenSec: number;
  cpu: number | null;
  tags: string[];
}

const NAMES = [
  "[team-a]-Cache-DSL-VDS", "[Team-B]-Video-SG", "[Team-B]-Render-NYC", "[team-a]-gate-hkg", "[team-a]-Log-OSA",
  "[team-a]-V.VM-TYO", "[team-a]-Ntp-VIE", "[team-a]-Harvest-FSN-1", "[team-a]-Graph-SG", "[team-a]-Hook-HK",
  "[Team-B]-Copy-NUE", "[Team-B]-DOOR-1", "[Team-B]-Render-LA-2", "[Team-B]-Ocr-KIX-arm", "[Team-B]-Log-SIN",
  "[team-a]-Copy-SEA", "[Team-B]-Audit-AMS", "[team-a]-homeserver", "[Team-B]-Audit-SWE", "[Team-B]-Cron-LA",
  "[Team-B]-OPS-GRA", "[Team-B]-DOOR-2", "[team-a]-BACKUP-CN2GIA", "[Team-B]-Video-NRT", "[team-a]-Ocr-ICN-x86",
  "[team-a]-BACKUP-DC9", "[team-a]-Harvest-HEL-1", "[team-a]-Graph-Tokyo", "[team-a]-Hook-VIE", "[team-a]-DOC-SFO3",
  "[team-a]-Key-LON", "[team-a]-Zone-HK-BGP", "[team-a]-Cache-LAX", "[Team-B]-DOOR-4",
];

/** Four versions, most nodes current (invented split). */
function agentFor(index: number): string {
  if (index % 11 === 3) return "0.3.6";
  if (index % 7 === 5) return "0.3.8";
  if (index === 17) return "0.3.3";
  return "0.3.9";
}

export const GALLERY_NODES: GalleryNode[] = NAMES.map((name, index) => {
  const offline = name === "[Team-B]-DOOR-4" || name === "[team-a]-homeserver";
  const hex = ((index + 1) * 0x9e3779b1 >>> 0).toString(16).padStart(8, "0").slice(0, 8);
  return {
    id: `node_${hex}`,
    name,
    status: offline ? "offline" : "online",
    ip: index % 2 === 0 ? `203.0.113.${10 + index}` : `198.51.100.${40 + index}`,
    agent: agentFor(index),
    lastSeenSec: offline ? (name === "[Team-B]-DOOR-4" ? 6 * 86_400 : 41 * 60) : 2 + (index % 9),
    cpu: offline ? null : 3 + ((index * 7) % 61),
    tags: [name.startsWith("[Team-B]") ? "Team-B" : "team-a", ...(index % 3 === 0 ? ["VDS"] : []), ...(index % 5 === 0 ? ["HOME"] : [])],
  };
});

/** A deleted node's id, for the NodeLabel and sheet `gone` cases. */
export const GONE_NODE_ID = "node_deadbeef00ff";
