import assert from "node:assert/strict";
import { test } from "node:test";

import type { ExpiringItem } from "@/lib/api/types";
import { formatMoney } from "@/lib/format";
import {
  dueSoonCounts,
  filterByKinds,
  hiddenKindsOf,
  formatTotals,
  groupByWeek,
  kindCounts,
  kindFilterQuery,
  parseKindFilter,
  quotaPercent,
  rowHref,
  sumTotals,
  todayOf,
  toggleKind,
  upcomingState,
} from "../upcomingModel.ts";

// Production on 2026-09-29, a Tuesday: the first renewal on 10-06, four DOOR
// machines on 10-20, four more on 10-27.
const TODAY = Date.parse("2026-09-29T08:00:00Z");

function item(title: string, due: string, extra: Partial<ExpiringItem> = {}): ExpiringItem {
  const days = Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse("2026-09-29T00:00:00Z")) / 86_400_000);
  return {
    kind: "machine_renewal",
    id: title,
    title,
    due_at: `${due}T00:00:00Z`,
    days,
    state: days < 0 ? "overdue" : days <= 7 ? "due" : "upcoming",
    cost_cents: 0,
    currency: "",
    ...extra,
  };
}

const PROD = [
  item("team-a-xenolith-jp-nat", "2026-10-06", { cost_cents: 3500, currency: "CNY" }),
  item("workshop-vpn-door-1", "2026-10-20", { cost_cents: 1298, currency: "USD", state: "auto" }),
  item("workshop-vpn-door-2", "2026-10-20", { cost_cents: 1298, currency: "USD", state: "auto" }),
  item("workshop-vpn-door-3", "2026-10-20", { cost_cents: 1298, currency: "USD", state: "auto" }),
  item("workshop-vpn-door-4", "2026-10-20", { cost_cents: 1298, currency: "USD", state: "auto" }),
  item("team-a-gate-jpn", "2026-10-27", { cost_cents: 2900, currency: "USD" }),
];

test("weeks start on Monday: today, next week, then weeks named by their Monday", () => {
  const groups = groupByWeek(
    [...PROD, item("team-a-portal-hr-iplc", "2026-10-04"), item("share /s/cdcd", "2026-09-28", { kind: "share", state: "upcoming", days: -1 })],
    TODAY,
  );
  assert.deepEqual(
    groups.map((g) => [g.kind, g.weekStart ?? "", g.items.map((i) => i.title)]),
    [
      ["overdue", "", ["share /s/cdcd"]],
      // Sunday 10-04 is still this week; Monday 10-05 starts the next.
      ["thisWeek", "", ["team-a-portal-hr-iplc"]],
      ["nextWeek", "", ["team-a-xenolith-jp-nat"]],
      ["dated", "2026-10-19", ["workshop-vpn-door-1", "workshop-vpn-door-2", "workshop-vpn-door-3", "workshop-vpn-door-4"]],
      ["dated", "2026-10-26", ["team-a-gate-jpn"]],
    ],
  );
});

test("an auto-roll row a day past its date is not overdue: it has been charged", () => {
  const groups = groupByWeek([item("auto-late", "2026-09-28", { state: "auto" })], TODAY);
  assert.deepEqual(groups.map((g) => g.kind), ["thisWeek"]);
});

test("rows out of order are put in date order, ties by title", () => {
  const groups = groupByWeek([...PROD].reverse(), TODAY);
  assert.deepEqual(groups.flatMap((g) => g.items.map((i) => i.title)), PROD.map((i) => i.title));
});

test("today is the server's day, not the viewer's clock", () => {
  // The viewer's clock says Monday of the following week; the server said Tuesday.
  const today = todayOf({ generated_at: "2026-09-29T23:59:00Z" }, Date.parse("2026-10-05T01:00:00Z"));
  assert.equal(new Date(today).toISOString(), "2026-09-29T00:00:00.000Z");
  assert.equal(new Date(todayOf(undefined, TODAY)).toISOString(), "2026-09-29T00:00:00.000Z");
});

test("totals are per currency, skip unpriced rows, and never add currencies together", () => {
  const rows = [...PROD, item("tls lattice.example", "2026-10-10", { kind: "tls_certificate" }), item("cny2", "2026-10-11", { cost_cents: 18800, currency: "cny" })];
  assert.deepEqual(sumTotals(rows), [
    { currency: "CNY", cost_cents: 22300, count: 2 },
    { currency: "USD", cost_cents: 8092, count: 5 },
  ]);
  assert.equal(formatTotals(sumTotals(rows)), "CNY 223.00 · USD 80.92");
  assert.equal(formatMoney(123456, "USD"), "USD 1,234.56");
  assert.deepEqual(sumTotals([]), []);
});

test("CHY and CNY are one currency in the totals", () => {
  const rows = [item("chy", "2026-10-06", { cost_cents: 3500, currency: "CHY" }), item("cny", "2026-10-07", { cost_cents: 1500, currency: "CNY" })];
  assert.deepEqual(sumTotals(rows), [{ currency: "CNY", cost_cents: 5000, count: 2 }]);
  assert.equal(formatMoney(3500, "CHY"), "CNY 35.00");
});

test("each week carries the totals of its own rows", () => {
  const door = groupByWeek(PROD, TODAY).find((g) => g.weekStart === "2026-10-19");
  assert.deepEqual(door?.totals, [{ currency: "USD", cost_cents: 5192, count: 4 }]);
});

// ── state ───────────────────────────────────────────────────────────────────

const DATA = { items: PROD };

test("a 404 means the server predates the list, never that nothing is due", () => {
  assert.deepEqual(upcomingState({ loading: false, error: { status: 404 } }), { state: "unsupported", stale: false });
  // Even with rows from before: a server that forgot the endpoint was downgraded.
  assert.deepEqual(upcomingState({ loading: false, error: { status: 404 }, data: DATA }), { state: "unsupported", stale: false });
});

test("a failure after a good load keeps the rows and marks them stale", () => {
  assert.deepEqual(upcomingState({ loading: false, error: { status: 500 }, data: DATA }), { state: "ready", stale: true });
  assert.deepEqual(upcomingState({ loading: false, error: new Error("network"), data: { items: [] } }), { state: "empty", stale: true });
});

test("a failure with nothing loaded is failed, or forbidden for a 403", () => {
  assert.deepEqual(upcomingState({ loading: false, error: { status: 500 } }), { state: "failed", stale: false });
  assert.deepEqual(upcomingState({ loading: false, error: { status: 403 } }), { state: "forbidden", stale: false });
});

test("loading until the first answer; empty is an answer with no rows", () => {
  assert.equal(upcomingState({ loading: true }).state, "loading");
  assert.equal(upcomingState({ loading: false }).state, "loading");
  assert.equal(upcomingState({ loading: false, data: { items: [] } }).state, "empty");
  assert.equal(upcomingState({ loading: false, data: DATA }).state, "ready");
  // The filter can empty a loaded list; that is empty, not failed.
  assert.equal(upcomingState({ loading: false, data: DATA, visible: 0 }).state, "empty");
});

// ── kind filter in the URL ──────────────────────────────────────────────────

test("the kind filter reads comma lists and repeated keys, in chip order, dropping unknown words", () => {
  assert.deepEqual(parseKindFilter("share,declared_expiry,machine_renewal"), ["machine_renewal", "declared_expiry", "share"]);
  assert.deepEqual(parseKindFilter(["vpn_user", "tls_certificate,bogus"]), ["vpn_user", "tls_certificate"]);
  assert.deepEqual(parseKindFilter(undefined), []);
  assert.deepEqual(parseKindFilter(42), []);
  assert.deepEqual(parseKindFilter("machine_renewal,machine_renewal"), ["machine_renewal"]);
});

test("every kind selected is the same as none, and leaves the URL clean", () => {
  assert.deepEqual(parseKindFilter("machine_renewal,declared_expiry,vpn_user,share,tls_certificate"), []);
  assert.equal(kindFilterQuery(["machine_renewal", "declared_expiry", "vpn_user", "share", "tls_certificate"]), undefined);
  assert.equal(kindFilterQuery([]), undefined);
  assert.equal(kindFilterQuery(["share", "vpn_user"]), "vpn_user,share");
});

test("toggling a chip adds or removes its kind", () => {
  assert.deepEqual(toggleKind([], "share"), ["share"]);
  assert.deepEqual(toggleKind(["share", "vpn_user"], "share"), ["vpn_user"]);
  assert.deepEqual(toggleKind(["machine_renewal", "declared_expiry", "vpn_user", "share"], "tls_certificate"), []);
});

test("no filter shows every row, kinds the console does not know included", () => {
  const rows = [
    ...PROD,
    item("example.org", "2026-10-01", { kind: "declared_expiry" }),
    item("x", "2026-10-02", { kind: "provider_subscription" }),
    item("y", "2026-10-03", { kind: "share" }),
  ];
  assert.equal(filterByKinds(rows, []).length, rows.length);
  assert.deepEqual(filterByKinds(rows, ["share"]).map((r) => r.title), ["y"]);
  assert.deepEqual(filterByKinds(rows, ["declared_expiry"]).map((r) => r.title), ["example.org"]);
  assert.deepEqual(kindCounts(rows), { machine_renewal: 6, declared_expiry: 1, vpn_user: 0, share: 1, tls_certificate: 0 });
});

test("a row opens the server's path on this origin, or the page that owns its kind", () => {
  assert.equal(rowHref({ kind: "machine_renewal", id: "mch_1", href: "/inventory?machine=mch_1" }), "/inventory?machine=mch_1");
  assert.equal(rowHref({ kind: "machine_renewal", id: "mch 2&x", href: "//evil.example/x" }), "/inventory?machine=mch%202%26x");
  assert.equal(rowHref({ kind: "machine_renewal" }), "/inventory?group=renewal");
  assert.equal(rowHref({ kind: "share", href: "https://evil.example/" }), "/platform/publishing?origin=share");
  assert.equal(rowHref({ kind: "vpn_user" }), "/plugins/latticenet.vpn-core/users");
  assert.equal(rowHref({ kind: "provider_subscription" }), undefined);
});

test("a VPN identity's row opens that identity in vpn-core's Users page", () => {
  // The server's href today is the bare Users page.
  assert.equal(
    rowHref({ kind: "vpn_user", id: "vpnu_7k2", href: "/plugins/latticenet.vpn-core/users" }),
    "/plugins/latticenet.vpn-core/users?open=vpnu_7k2",
  );
  // No href at all, an id that needs escaping.
  assert.equal(rowHref({ kind: "vpn_user", id: "a b&c" }), "/plugins/latticenet.vpn-core/users?open=a+b%26c");
  // An href with its own query keeps it.
  assert.equal(
    rowHref({ kind: "vpn_user", id: "vpnu_7k2", href: "/plugins/latticenet.vpn-core/users?show=expiring" }),
    "/plugins/latticenet.vpn-core/users?show=expiring&open=vpnu_7k2",
  );
  // A server that already names the identity is left alone, as is a different page.
  assert.equal(
    rowHref({ kind: "vpn_user", id: "vpnu_7k2", href: "/plugins/latticenet.vpn-core/users?open=vpnu_other" }),
    "/plugins/latticenet.vpn-core/users?open=vpnu_other",
  );
  assert.equal(rowHref({ kind: "vpn_user", id: "vpnu_7k2", href: "/plugins/latticenet.vpn-core/lines" }), "/plugins/latticenet.vpn-core/lines");
  // An off-site href is never followed.
  assert.equal(rowHref({ kind: "vpn_user", id: "vpnu_7k2", href: "//evil.example/users" }), "/plugins/latticenet.vpn-core/users?open=vpnu_7k2");
  // Declared expiry rows preserve local server hrefs and fall back to Inventory.
  assert.equal(
    rowHref({ kind: "declared_expiry", id: "exp_1", href: "/inventory?declared=exp_1" }),
    "/inventory?declared=exp_1",
  );
  assert.equal(rowHref({ kind: "declared_expiry", id: "exp_1", href: "" }), "/inventory");
});

test("hidden kinds are named in chip order, and an old server's row count is ignored", () => {
  assert.deepEqual(hiddenKindsOf({ hidden_kinds: ["share", "vpn_user", "share"] }), ["vpn_user", "share"]);
  assert.deepEqual(hiddenKindsOf({ hidden_kinds: ["provider_subscription", "tls_certificate"] }), ["tls_certificate", "provider_subscription"]);
  // The first draft sent `hidden: 3`; a count leaks fleet size, so it is never shown.
  assert.deepEqual(hiddenKindsOf({ hidden: 3 } as never), []);
  assert.deepEqual(hiddenKindsOf(undefined), []);
  assert.deepEqual(hiddenKindsOf({ hidden_kinds: null } as never), []);
});

test("home's signal counts overdue rows and rows due this week that need a hand", () => {
  const rows = [
    item("late", "2026-09-27"),
    item("jp-nat", "2026-10-06", { state: "due" }),
    item("vpn", "2026-10-04", { kind: "vpn_user", state: "due" }),
    // Auto-roll inside the week renews by itself: not a call to act.
    item("auto", "2026-10-02", { state: "auto" }),
    item("far", "2026-10-20"),
  ];
  assert.deepEqual(dueSoonCounts(rows), { overdue: 1, due: 2 });
  assert.deepEqual(dueSoonCounts([]), { overdue: 0, due: 0 });
});

test("a VPN user's quota is a whole percent, and absent without a quota", () => {
  assert.equal(quotaPercent({ used_bytes: 164, quota_bytes: 200 }), 82);
  assert.equal(quotaPercent({ quota_bytes: 200 }), 0);
  assert.equal(quotaPercent({ used_bytes: 5 }), undefined);
  assert.equal(quotaPercent({ used_bytes: 5, quota_bytes: 0 }), undefined);
});
