import assert from "node:assert/strict";
import { test } from "node:test";

import enFleet from "../../../i18n/locales/en/fleet.ts";
import zhFleet from "../../../i18n/locales/zh-CN/fleet.ts";
import { ApiError } from "../../../lib/api/client.ts";
import type { PlacementNode, PlacementReport } from "../../../lib/api/types.ts";
import { formatServiceUsage } from "../../../components/services/servicePageModel.ts";
import {
  KNOWN_PLACEMENT_REASONS,
  PLACEMENT_REACHABILITY_TOKENS,
  activeReachabilityTokens,
  buildPlacementQuery,
  describePlacementCost,
  describePlacementTraffic,
  dominantBasis,
  forgetNoPlacement,
  formatCalendarDay,
  formatCores,
  freeRatioPercent,
  hasActivePlacementFilters,
  isKnownPlacementReason,
  minCpuCoresCodec,
  minDiskGbCodec,
  minMemMbCodec,
  minTrafficGbCodec,
  nodeExclusionReasons,
  notePlacementError,
  partitionPlacementNodes,
  placementAbsent,
  placementArchCodec,
  placementModeCodec,
  placementReachabilityCodec,
  placementRegionCodec,
  placementUnavailableKind,
  placementWindowCodec,
} from "../placementModel.ts";

const makeNode = (nodeId: string, over: Partial<PlacementNode> = {}): PlacementNode => ({
  node_id: nodeId,
  name: nodeId,
  excluded: false,
  basis: "sustained_24h",
  arch: "amd64",
  region: "eu-central",
  cpu_cores: 16,
  free_cpu_cores: 15.6,
  mem_total_bytes: 34_359_738_368,
  free_mem_bytes: 33_120_000_000,
  free_disk_bytes: 190_000_000_000,
  reachability: {
    mode: "direct",
    public_v4: true,
    public_v6: true,
    port_forward: false,
    wireguard: true,
  },
  traffic: {
    state: "ok",
    limit_bytes: 21_990_232_555_520,
    left_bytes: 21_400_000_000_000,
    reset_day: 1,
  },
  cost: {
    state: "ok",
    monthly_cents: 2400,
    currency: "USD",
    next_renewal: "2027-01-15",
  },
  ...over,
});

test("placement URL codecs parse valid values, drop zero/invalid values, and keep canonical order", () => {
  assert.equal(placementModeCodec.parse("1"), true);
  assert.equal(placementModeCodec.parse("true"), true);
  assert.equal(placementModeCodec.parse(undefined), false);
  assert.equal(placementModeCodec.format(true), "1");
  assert.equal(placementModeCodec.format(false), undefined);

  assert.equal(minMemMbCodec.parse("512.9"), "512");
  assert.equal(minMemMbCodec.parse("-10"), "");
  assert.equal(minMemMbCodec.format("0"), undefined);
  assert.equal(minMemMbCodec.format("1024"), "1024");
  assert.equal(minMemMbCodec.format(1024 as unknown as string), "1024");

  assert.equal(minCpuCoresCodec.parse("1.5"), "1.5");
  assert.equal(minCpuCoresCodec.format(2.5 as unknown as string), "2.5");
  assert.equal(minDiskGbCodec.parse("20"), "20");
  assert.equal(minDiskGbCodec.format(40 as unknown as string), "40");
  assert.equal(minTrafficGbCodec.parse("500"), "500");
  assert.equal(minTrafficGbCodec.format(1000 as unknown as string), "1000");

  assert.equal(placementArchCodec.parse("ARM64"), "arm64");
  assert.equal(placementArchCodec.parse("all"), "all");
  assert.equal(placementArchCodec.format("all"), undefined);
  assert.equal(placementArchCodec.format("amd64"), "amd64");

  assert.equal(placementRegionCodec.format("  eu-central "), "eu-central");
  assert.equal(placementRegionCodec.format("   "), undefined);

  assert.deepEqual(
    placementReachabilityCodec.parse("wireguard,public_v4,bogus,wireguard"),
    ["wireguard", "public_v4"],
  );
  assert.equal(
    placementReachabilityCodec.format(["wireguard", "public_v4"]),
    "public_v4,wireguard",
  );

  assert.equal(placementWindowCodec.parse("7d"), "7d");
  assert.equal(placementWindowCodec.parse("other"), "24h");
  assert.equal(placementWindowCodec.format("24h"), undefined);
  assert.equal(placementWindowCodec.format("7d"), "7d");
});

test("buildPlacementQuery shapes GET /api/placement parameters cleanly", () => {
  const empty = buildPlacementQuery({
    minMemMb: "",
    minCpuCores: "0",
    minDiskGb: "",
    minTrafficGb: "",
    arch: "all",
    region: " ",
    reachability: [],
    window: "24h",
  });
  assert.deepEqual(empty, { window: "24h" });
  assert.equal(
    hasActivePlacementFilters({
      minMemMb: "",
      minCpuCores: "",
      minDiskGb: "",
      minTrafficGb: "",
      arch: "all",
      region: "",
      reachability: [],
      window: "7d",
    }),
    false,
  );

  const populated = buildPlacementQuery({
    minMemMb: "2048",
    minCpuCores: "1.5",
    minDiskGb: "40",
    minTrafficGb: "250",
    arch: "arm64",
    region: "ap-northeast",
    reachability: ["wireguard", "public_v4"],
    window: "7d",
  });
  assert.deepEqual(populated, {
    min_mem_mb: 2048,
    min_cpu_cores: 1.5,
    min_disk_gb: 40,
    min_traffic_gb: 250,
    arch: "arm64",
    region: "ap-northeast",
    reachability: "public_v4,wireguard",
    window: "7d",
  });
});

test("partitionPlacementNodes preserves exact server rank order across eligible and excluded sections", () => {
  const report: PlacementReport = {
    as_of: "2026-12-24T09:30:00Z",
    window: "24h",
    nodes: [
      makeNode("n_first"),
      makeNode("n_second"),
      makeNode("n_ex1", { excluded: true, reason: "insufficient_memory", reasons: ["insufficient_memory"] }),
      makeNode("n_ex2", { excluded: true, reason: "observe_level", reasons: ["observe_level", "insufficient_cpu"] }),
    ],
  };
  const { eligible, excluded } = partitionPlacementNodes(report);
  assert.deepEqual(eligible.map((n) => n.node_id), ["n_first", "n_second"]);
  assert.deepEqual(excluded.map((n) => n.node_id), ["n_ex1", "n_ex2"]);
});

test("all 18 exclusion reason codes have translations in both en and zh-CN, with unknown fallback", () => {
  assert.equal(KNOWN_PLACEMENT_REASONS.length, 18);
  const enReasons = enFleet.fleet.nodes.placement.reasons as Record<string, string>;
  const zhReasons = zhFleet.fleet.nodes.placement.reasons as Record<string, string>;
  for (const code of KNOWN_PLACEMENT_REASONS) {
    assert.equal(isKnownPlacementReason(code), true, code);
    assert.ok(typeof enReasons[code] === "string" && enReasons[code].length > 3, `missing en reason for ${code}`);
    assert.ok(typeof zhReasons[code] === "string" && zhReasons[code].length > 2, `missing zh-CN reason for ${code}`);
  }
  assert.equal(isKnownPlacementReason("future_substrate_gate"), false);
  assert.deepEqual(
    nodeExclusionReasons({ reason: "observe_level", reasons: ["observe_level", "insufficient_memory", "no_exec"] }),
    { primary: "observe_level", extra: ["insufficient_memory", "no_exec"] },
  );
});

test("reachability, traffic, cost, cores, and basis helpers cover ok, not_entered, and refused states", () => {
  const node = makeNode("n1");
  assert.deepEqual(activeReachabilityTokens(node.reachability), ["direct", "public_v4", "public_v6", "wireguard"]);
  assert.equal(PLACEMENT_REACHABILITY_TOKENS.length, 5);
  assert.equal(formatCores(15.6), "15.6");
  assert.equal(formatCores(16.01), "16");
  assert.equal(freeRatioPercent(17_179_869_184, 34_359_738_368), 50);

  assert.equal(dominantBasis([makeNode("a", { basis: "instant" })], "24h"), "instant");
  assert.equal(dominantBasis([makeNode("a", { basis: "sustained_24h" }), makeNode("b", { basis: "instant" })], "24h"), "sustained_24h");
  assert.equal(dominantBasis([], "7d"), "sustained_7d");

  assert.equal(describePlacementTraffic({ state: "none", reason: "not_entered" }).kind, "not_entered");
  assert.deepEqual(describePlacementTraffic({ state: "refused", scope: "inventory:read" }), {
    kind: "refused",
    scope: "inventory:read",
  });
  const okTraffic = describePlacementTraffic(node.traffic);
  assert.equal(okTraffic.kind, "ok");

  assert.equal(describePlacementCost({ state: "none", reason: "not_entered" }).kind, "not_entered");
  assert.equal(describePlacementCost({ state: "none", reason: "free" }).kind, "free");
  assert.deepEqual(describePlacementCost({ state: "refused", scope: "inventory:read" }), {
    kind: "refused",
    scope: "inventory:read",
  });
  const okCost = describePlacementCost(node.cost);
  assert.equal(okCost.kind, "ok");
  if (okCost.kind === "ok") {
    assert.equal(okCost.monthlyText, "USD 24.00");
    assert.ok(formatCalendarDay(okCost.nextRenewal, "en")?.includes("2027"));
  }
});

test("server 404 and session 403 are remembered per capability/actor and cleared by forgetNoPlacement", () => {
  forgetNoPlacement();
  assert.equal(placementAbsent("alice"), false);

  assert.equal(notePlacementError(new ApiError(403, "capability_denied", "forbidden"), "alice"), "forbidden");
  assert.equal(placementAbsent("alice"), true);
  assert.equal(placementAbsent("bob"), false, "another principal is not blocked by alice's 403");
  assert.equal(placementUnavailableKind("alice"), "forbidden");

  forgetNoPlacement();
  assert.equal(notePlacementError(new ApiError(404, "404", "404 page not found"), "alice"), "missing");
  assert.equal(placementAbsent("bob"), true, "a server without the route lacks it for everyone");
  assert.equal(placementUnavailableKind("bob"), "missing");
  forgetNoPlacement();
});

test("formatServiceUsage formats observed cgroup v2 anon+swap memory, CPU %, and non-zero I/O", () => {
  assert.equal(formatServiceUsage(undefined), undefined);
  assert.deepEqual(
    formatServiceUsage({ cpu_percent: 0.42, mem_bytes: 28_311_552, io_bps: 1024, at: "2026-12-24T09:30:00Z" }),
    {
      memText: "27.0 MiB",
      cpuPercentText: "0.4",
      ioRateText: "1.0 KiB/s",
      at: "2026-12-24T09:30:00Z",
    },
  );
  assert.deepEqual(
    formatServiceUsage({ cpu_percent: 14.2, mem_bytes: 104_857_600, io_bps: 0, at: "2026-12-24T09:30:00Z" }),
    {
      memText: "100.0 MiB",
      cpuPercentText: "14",
      ioRateText: undefined,
      at: "2026-12-24T09:30:00Z",
    },
  );
});
