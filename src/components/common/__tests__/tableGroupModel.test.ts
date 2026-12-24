import assert from "node:assert/strict";
import { test } from "node:test";

import { groupedEntries, groupRows, pageOfIndex, toggleGroup } from "../tableGroupModel.ts";

interface Row {
  id: string;
  owner: string;
}

const rows: Row[] = [
  { id: "a", owner: "team-a" },
  { id: "b", owner: "Team-B" },
  { id: "c", owner: "team-a" },
  { id: "d", owner: "" },
  { id: "e", owner: "Team-B" },
];
const owner = (row: Row) => row.owner;
const id = (row: Row) => row.id;

test("rows keep their sorted order inside a group and groups follow their first row", () => {
  const groups = groupRows(rows, owner);
  assert.deepEqual(groups.map((g) => g.key), ["team-a", "Team-B", ""]);
  assert.deepEqual(groups[0]!.rows.map(id), ["a", "c"]);
  assert.deepEqual(groups[1]!.rows.map(id), ["b", "e"]);
});

test("a requested order comes first and a key with no rows is left out", () => {
  const groups = groupRows(rows, owner, ["", "Team-B", "nobody"]);
  assert.deepEqual(groups.map((g) => g.key), ["", "Team-B", "team-a"]);
});

test("a page draws one group row before the first row of each group it holds", () => {
  const groups = groupRows(rows, owner);
  const flat = groups.flatMap((g) => g.rows);
  const entries = groupedEntries(flat, groups, owner, id, new Set());
  assert.deepEqual(
    entries.map((e) => (e.kind === "group" ? `[${e.group.key}]` : e.row.id)),
    ["[team-a]", "a", "c", "[Team-B]", "b", "e", "[]", "d"],
  );
});

test("a collapsed group keeps its row and hides its members; totals span the whole group", () => {
  const groups = groupRows(rows, owner);
  const flat = groups.flatMap((g) => g.rows);
  // The second page starts inside Team-B: its group row still counts both.
  const entries = groupedEntries(flat.slice(3), groups, owner, id, new Set(["Team-B"]));
  assert.deepEqual(
    entries.map((e) => (e.kind === "group" ? `[${e.group.key}:${e.group.rows.length}:${e.collapsed}]` : e.row.id)),
    ["[Team-B:2:true]", "[:1:false]", "d"],
  );
});

test("group and row entries never share a key", () => {
  const clash = [{ id: "team-a", owner: "team-a" }];
  const groups = groupRows(clash, owner);
  const keys = groupedEntries(clash, groups, owner, id, new Set()).map((e) => e.key);
  assert.equal(new Set(keys).size, keys.length);
});

test("toggling flips one group and leaves the rest", () => {
  const once = toggleGroup(new Set(["a"]), "b");
  assert.deepEqual([...once].sort(), ["a", "b"]);
  assert.deepEqual([...toggleGroup(once, "a")], ["b"]);
});

test("a row's page follows its place; a table without pages has one", () => {
  assert.deepEqual([0, 99, 100, 250].map((index) => pageOfIndex(index, 100)), [1, 1, 2, 3]);
  assert.equal(pageOfIndex(250, 0), 1);
  assert.equal(pageOfIndex(-1, 100), 1);
});
