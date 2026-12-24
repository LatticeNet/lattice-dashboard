import assert from "node:assert/strict";
import { test } from "node:test";

import { orderForGroup, orderMachines, parseInventoryGroup } from "../inventoryGroupingModel.ts";

type Row = { id?: string; name: string; days_until_renewal?: number; zeroDate?: boolean };

const name = (m: Row) => m.name;
const dated = (m: Row) => !m.zeroDate && m.days_until_renewal !== undefined;

// The production "Due soon" bucket on 2026-09-11, in the name order it showed.
const DUE_SOON: Row[] = [
  { id: "p1", name: "team-a-gate-jpn", days_until_renewal: 12 },
  { id: "p2", name: "team-a-queue-vds-vm1", days_until_renewal: 13 },
  { id: "p3", name: "team-a-mirror-shanghai", days_until_renewal: 11 },
  { id: "p4", name: "team-a-xenolith-canada-nat", days_until_renewal: 4 },
  { id: "p5", name: "workshop-vpn-door-2", days_until_renewal: 9 },
  { id: "p6", name: "workshop-vpn-door-1", days_until_renewal: 9 },
  { id: "p7", name: "workshop-vpn-queue-vm3", days_until_renewal: 14 },
];

test("the renewal grouping reads nearest due first, ties by name", () => {
  assert.deepEqual(
    orderMachines(DUE_SOON, "due", name, dated).map((m) => m.name),
    [
      "team-a-xenolith-canada-nat",
      "workshop-vpn-door-1",
      "workshop-vpn-door-2",
      "team-a-mirror-shanghai",
      "team-a-gate-jpn",
      "team-a-queue-vds-vm1",
      "workshop-vpn-queue-vm3",
    ],
  );
});

test("inside Overdue the machine overdue longest leads", () => {
  const overdue: Row[] = [
    { id: "a", name: "a", days_until_renewal: -1 },
    { id: "b", name: "b", days_until_renewal: -30 },
    { id: "c", name: "c", days_until_renewal: -5 },
  ];
  assert.deepEqual(orderMachines(overdue, "due", name, dated).map((m) => m.name), ["b", "c", "a"]);
});

test("machines without a usable date follow the dated ones in name order", () => {
  const rows: Row[] = [
    { id: "z", name: "zeta" },
    { id: "y", name: "alpha-zero-date", days_until_renewal: -739000, zeroDate: true },
    { id: "x", name: "mid", days_until_renewal: 40 },
    { id: "w", name: "beta" },
  ];
  assert.deepEqual(orderMachines(rows, "due", name, dated).map((m) => m.name), ["mid", "alpha-zero-date", "beta", "zeta"]);
});

test("unprofiled nodes stay after profiles in both orders", () => {
  const rows: Row[] = [
    { name: "aaa-unprofiled" },
    { id: "p", name: "zzz-profiled", days_until_renewal: 3 },
  ];
  for (const order of ["due", "name"] as const) {
    assert.deepEqual(orderMachines(rows, order, name, dated).map((m) => m.name), ["zzz-profiled", "aaa-unprofiled"]);
  }
});

test("name order ignores dates and does not reorder the input list", () => {
  const input = [...DUE_SOON];
  const out = orderMachines(input, "name", name, dated).map((m) => m.name);
  assert.deepEqual(out, [...out].sort((a, b) => a.localeCompare(b)));
  assert.deepEqual(input, DUE_SOON);
});

test("the grouping comes from the address bar and falls back to billing", () => {
  assert.equal(parseInventoryGroup("renewal"), "renewal");
  assert.equal(parseInventoryGroup("region"), "region");
  assert.equal(parseInventoryGroup("due"), "billing");
  assert.equal(parseInventoryGroup(["renewal"]), "billing");
  assert.equal(parseInventoryGroup(undefined), "billing");
});

test("only the renewal grouping orders by due date", () => {
  assert.equal(orderForGroup("renewal"), "due");
  for (const group of ["billing", "vendor", "region", "none"] as const) {
    assert.equal(orderForGroup(group), "name");
  }
});
