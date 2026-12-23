import assert from "node:assert/strict";
import { test } from "node:test";

import type { CleanupItem } from "../../../lib/api/sovereignTypes.ts";
import { cleanupDetail, cleanupGroups, cleanupView } from "../serviceCleanupModel.ts";

function item(over: Partial<CleanupItem> = {}): CleanupItem {
  return { kind: "container", node_id: "n1", node_name: "edge-1", id: "service:n1/compose/shop/old", name: "shop/old", since: "2026-12-01T00:00:00Z", detail: "example/old:1, exit status 137", ...over };
}

test("nothing left over, a read still out and a server without the list all show nothing", () => {
  assert.deepEqual(cleanupView([], undefined), { state: "absent" });
  assert.deepEqual(cleanupView(undefined, undefined), { state: "absent" });
  assert.deepEqual(cleanupView(undefined, { status: 404 }), { state: "absent" });
});

test("a failed read never looks like an empty list", () => {
  assert.deepEqual(cleanupView(undefined, { status: 502 }), { state: "failed" });
  assert.deepEqual(cleanupView(undefined, {}), { state: "failed" });
  // It was empty once; now nobody knows.
  assert.deepEqual(cleanupView([], { status: 502 }), { state: "failed" });
});

test("rows from an earlier read stay, and say that the last one failed", () => {
  assert.deepEqual(cleanupView([item()], undefined), { state: "list", stale: false });
  assert.deepEqual(cleanupView([item()], { status: 502 }), { state: "list", stale: true });
});

test("rows are grouped by kind in a fixed order, and a kind from a later server is kept", () => {
  const groups = cleanupGroups([
    item({ kind: "volume", id: "volume:n1/x", name: "x", detail: "4 GB" }),
    item({ kind: "process", id: "service:n1/process/0/relay", name: "0/relay", since: undefined, detail: "listens on tcp/0.0.0.0:9009" }),
    item(),
    item({ kind: "certificate", id: "cert:n1/lineage/certbot/old.example", name: "old.example", detail: "expired, no use seen" }),
  ]);
  assert.deepEqual(groups.map((group) => group.kind), ["certificate", "container", "process", "volume"]);
  const [certificate, container, process, volume] = groups.map((group) => group.rows[0]!);
  // Only a service has a row to lead to.
  assert.deepEqual([certificate!.listed, container!.listed, process!.listed], [false, true, true]);
  assert.deepEqual([process!.name, process!.uid, process!.since], ["relay", "0", undefined]);
  assert.equal(container!.name, "shop/old");
  assert.deepEqual(volume!.detail, { text: "4 GB" });
});

test("the server's details become the console's sentences, and any other text is shown as it came", () => {
  assert.deepEqual(cleanupDetail({ kind: "certificate", detail: "expired, no use seen" }), { key: "certificate", params: {} });
  assert.deepEqual(cleanupDetail({ kind: "container", detail: "registry.example.org:5000/a, b:7, exit status 137" }), { key: "container", params: { image: "registry.example.org:5000/a, b:7", code: 137 } });
  assert.deepEqual(cleanupDetail({ kind: "container", detail: "unknown image, exit status 0" }), { key: "containerBare", params: { code: 0 } });
  assert.deepEqual(cleanupDetail({ kind: "process", detail: "listens on tcp/0.0.0.0:80, tcp/[::]:80" }), { key: "process", params: { ports: "tcp/0.0.0.0:80, tcp/[::]:80" } });
  assert.deepEqual(cleanupDetail({ kind: "process", detail: "listens on tcp/0.0.0.0:80 and 12 more" }), { key: "processMore", params: { ports: "tcp/0.0.0.0:80", n: 12 } });
  assert.deepEqual(cleanupDetail({ kind: "certificate", detail: "expired in 2024" }), { text: "expired in 2024" });
});
