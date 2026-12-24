import assert from "node:assert/strict";
import test from "node:test";

import {
  EVENT_NODE_PREVIEW_LIMIT,
  SYSTEM_WRITER,
  UNKNOWN_WRITER,
  approvalActionPrefix,
  approvalEventTitle,
  approvalTokenLabel,
  approvalWriter,
  groupApprovalsIntoEvents,
  groupNodePreview,
  humanizeActionPrefix,
  isApprovalEventGroupable,
  parseAgentUpdatePlan,
  notSentReason,
  partitionBatchResults,
  runWithConcurrency,
  type ApprovalEventItem,
  APPROVAL_WAIT_CODES,
  APPROVAL_WAIT_UNKNOWN,
  approvalWaitCode,
  approvalWaitLabelKey,
  approvalWaitTone,
  approvalWaitWayKey,
  countApprovalInbox,
  isApprovalMoving,
  isApprovalStuck,
  type ApprovalInboxItem,
  AGENT_UPDATE_STALE_FIELDS,
  agentUpdateStaleValueKind,
  describeAgentUpdateStale,
} from "../approvalsModel.ts";
import { OrderNotSentError, isOrderNotSent } from "../../../lib/api/orders.ts";
import enOperations from "../../../i18n/locales/en/operations.ts";
import zhOperationsForStale from "../../../i18n/locales/zh-CN/operations.ts";
import zhOperations from "../../../i18n/locales/zh-CN/operations.ts";

let nextId = 0;

function makeItem(overrides: Partial<ApprovalEventItem> = {}): ApprovalEventItem {
  nextId += 1;
  return {
    id: `appr-${nextId}`,
    node_id: `node-${nextId}`,
    plugin: "agentupdate",
    action: "update-agent",
    plan: "",
    status: "pending",
    actor_id: SYSTEM_WRITER,
    created_at: "2026-08-06T10:00:00Z",
    ...overrides,
  };
}

function agentUpdatePlan(current: string, target: string, nodeName = "edge-1"): string {
  return [
    "# lattice agent update plan",
    `node_name: ${nodeName}`,
    `current_version: ${current}`,
    `target_version: ${target}`,
    "artifact_url: https://dl.example.invalid/agent",
  ].join("\n");
}

test("actionable statuses are pending and approved-not-applied only", () => {
  for (const status of ["pending", "approved"]) {
    assert.equal(isApprovalEventGroupable(makeItem({ status })), true, status);
  }
  for (const status of ["applied", "rejected", "dismissed", "failed"]) {
    assert.equal(isApprovalEventGroupable(makeItem({ status })), false, status);
  }
});

test("items group by writer + plugin + action prefix", () => {
  const items = [
    makeItem({ actor_id: "lattice-server", plugin: "selfdns", action: "apply-zone:a" }),
    makeItem({ actor_id: "lattice-server", plugin: "selfdns", action: "apply-zone:b" }),
    makeItem({ actor_id: "operator-7", plugin: "selfdns", action: "apply-zone:a" }),
    makeItem({ actor_id: "lattice-server", plugin: "nftpolicy", action: "apply-zone:a" }),
  ];

  const groups = groupApprovalsIntoEvents(items);

  assert.equal(groups.length, 3);
  const sizes = groups.map((group) => group.items.length).sort();
  assert.deepEqual(sizes, [1, 1, 2]);
  const pair = groups.find((group) => group.items.length === 2);
  assert.equal(pair?.writer, "lattice-server");
  assert.equal(pair?.actionPrefix, "apply-zone");
});

test("agentupdate items group by the version transition parsed from plan text", () => {
  const upgrade = agentUpdatePlan("0.3.0", "0.3.3");
  const items = [
    makeItem({ plan: agentUpdatePlan("0.3.0", "0.3.3", "edge-1") }),
    makeItem({ plan: agentUpdatePlan("0.3.0", "0.3.3", "edge-2") }),
    makeItem({ plan: agentUpdatePlan("0.3.3-alpha.2", "0.3.3", "edge-3") }),
  ];

  const groups = groupApprovalsIntoEvents(items);

  assert.equal(groups.length, 2);
  const main = groups.find((group) => group.items.length === 2);
  assert.deepEqual(main?.transition, { current: "0.3.0", target: "0.3.3" });
  const alpha = groups.find((group) => group.items.length === 1);
  assert.deepEqual(alpha?.transition, { current: "0.3.3-alpha.2", target: "0.3.3" });
  assert.notEqual(main?.key, alpha?.key);
  assert.ok(upgrade.includes("current_version"));
});

test("parseAgentUpdatePlan reads versions and node name from YAML-ish text and tolerates quotes", () => {
  const parsed = parseAgentUpdatePlan('node_name: "edge 9"\ncurrent_version: 0.3.0\ntarget_version: 0.3.3\n');
  assert.deepEqual(parsed.transition, { current: "0.3.0", target: "0.3.3" });
  assert.equal(parsed.nodeName, "edge 9");

  const partial = parseAgentUpdatePlan("target_version: 0.3.3\nunrelated: line");
  assert.equal(partial.transition, undefined);
  assert.equal(partial.nodeName, undefined);
});

test("singbox-linemeta apply-metadata:<sha256> items collapse into one event", () => {
  const items = Array.from({ length: 24 }, (_, i) =>
    makeItem({
      plugin: "singbox-linemeta",
      action: `apply-metadata:${"abcdef0123456789".repeat(4)}${String(i).padStart(2, "0")}`.slice(0, 64),
      plan: JSON.stringify({ lines: i + 1 }),
    }),
  );

  const groups = groupApprovalsIntoEvents(items);

  assert.equal(groups.length, 1);
  assert.equal(groups[0]?.items.length, 24);
  assert.equal(groups[0]?.actionPrefix, "apply-metadata");
  assert.equal(groups[0]?.titleKind, "linemeta-sync");
  assert.equal(groups[0]?.title, "Line metadata sync");
  assert.equal(groups[0]?.isSystem, true);
});

test("the production batch shapes into exactly the events an operator expects", () => {
  const agentItems = [
    ...Array.from({ length: 20 }, (_, i) => makeItem({ plan: agentUpdatePlan("0.3.0", "0.3.3", `edge-${i}`) })),
    makeItem({ plan: agentUpdatePlan("0.3.3-alpha.2", "0.3.3", "edge-99") }),
  ];
  const linemetaItems = Array.from({ length: 24 }, (_, i) =>
    makeItem({ plugin: "singbox-linemeta", action: `apply-metadata:${String(i).padStart(64, "0")}`, plan: "{}" }),
  );

  const groups = groupApprovalsIntoEvents([...agentItems, ...linemetaItems]);

  assert.equal(groups.length, 3);
  const titles = groups.map((group) => `${group.title} (${group.items.length})`).sort();
  assert.deepEqual(titles, [
    "Fleet upgrade 0.3.0 → 0.3.3 (20)",
    "Fleet upgrade 0.3.3-alpha.2 → 0.3.3 (1)",
    "Line metadata sync (24)",
  ]);
});

test("empty, missing, or whitespace writers collapse into one unknown-writer event", () => {
  const items = [
    makeItem({ actor_id: "" }),
    makeItem({ actor_id: "   " }),
    makeItem({ actor_id: undefined }),
  ];

  const groups = groupApprovalsIntoEvents(items);

  assert.equal(groups.length, 1);
  assert.equal(groups[0]?.writer, UNKNOWN_WRITER);
  assert.equal(groups[0]?.isSystem, false);
  assert.equal(groups[0]?.items.length, 3);
  assert.equal(approvalWriter(makeItem({ actor_id: "  ops-bot " })), "ops-bot");
});

test("humanized titles cover known events and fall back to a title-cased prefix", () => {
  assert.deepEqual(approvalEventTitle("agentupdate", "update-agent", { current: "0.3.0", target: "0.3.3" }), {
    titleKind: "fleet-upgrade",
    title: "Fleet upgrade 0.3.0 → 0.3.3",
  });
  assert.deepEqual(approvalEventTitle("agentupdate", "update-agent", undefined), {
    titleKind: "fleet-upgrade",
    title: "Fleet upgrade",
  });
  assert.deepEqual(approvalEventTitle("singbox-linemeta", "apply-metadata", undefined), {
    titleKind: "linemeta-sync",
    title: "Line metadata sync",
  });
  assert.deepEqual(approvalEventTitle("selfdns", "apply-zone", undefined), {
    titleKind: "generic",
    title: "Apply Zone",
  });
  assert.equal(humanizeActionPrefix("apply-metadata"), "Apply Metadata");
  assert.equal(approvalActionPrefix("apply-metadata:deadbeef"), "apply-metadata");
  assert.equal(approvalActionPrefix("update-agent"), "update-agent");
});

test("groups sort newest first; node preview dedupes and counts the remainder", () => {
  const older = makeItem({ created_at: "2026-08-06T09:00:00Z", plugin: "selfdns", action: "apply-zone" });
  const newerGroupItems = Array.from({ length: 8 }, (_, i) =>
    makeItem({
      created_at: "2026-08-06T11:00:00Z",
      plugin: "nftpolicy",
      action: "sync-rules",
      node_id: `node-${String(i).padStart(2, "0")}`,
    }),
  );
  // Same node re-planned twice. The preview must show it once.
  newerGroupItems.push(makeItem({ created_at: "2026-08-06T11:00:00Z", plugin: "nftpolicy", action: "sync-rules", node_id: "node-00" }));

  const groups = groupApprovalsIntoEvents([older, ...newerGroupItems]);

  assert.equal(groups.length, 2);
  assert.equal(groups[0]?.plugin, "nftpolicy", "newest event first");
  assert.equal(groups[0]?.newestCreatedAt, "2026-08-06T11:00:00Z");

  const preview = groupNodePreview(groups[0]!);
  assert.equal(preview.nodes.length, EVENT_NODE_PREVIEW_LIMIT);
  assert.equal(preview.extra, 2, "8 distinct nodes minus 6 previewed");
  assert.deepEqual(preview.nodes, ["node-00", "node-01", "node-02", "node-03", "node-04", "node-05"]);
});

test("partitionBatchResults splits fulfilled items from rejected ones with messages", () => {
  const items = [makeItem(), makeItem(), makeItem(), makeItem()];
  const results: PromiseSettledResult<unknown>[] = [
    { status: "fulfilled", value: undefined },
    { status: "rejected", reason: new Error("plan is stale") },
    { status: "fulfilled", value: undefined },
    { status: "rejected", reason: "409 conflict" },
  ];

  const { succeeded, failed } = partitionBatchResults(items, results);

  assert.deepEqual(succeeded.map((item) => item.id), [items[0]?.id, items[2]?.id]);
  assert.equal(failed.length, 2);
  assert.equal(failed[0]?.item.id, items[1]?.id);
  assert.equal(failed[0]?.error, "plan is stale");
  assert.equal(failed[1]?.error, "409 conflict");
});

test("runWithConcurrency preserves order, caps in-flight work, and reports progress", async () => {
  const items = Array.from({ length: 10 }, (_, i) => i);
  let inFlight = 0;
  let maxInFlight = 0;
  const progress: Array<[number, number]> = [];

  const results = await runWithConcurrency(
    items,
    4,
    async (value) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, value % 3));
      inFlight -= 1;
      if (value === 5) throw new Error("boom");
      return value * 2;
    },
    (done, total) => progress.push([done, total]),
  );

  assert.ok(maxInFlight <= 4, `never more than 4 in flight (saw ${maxInFlight})`);
  assert.equal(results.length, 10);
  for (let i = 0; i < 10; i += 1) {
    const result = results[i];
    if (i === 5) {
      assert.equal(result?.status, "rejected");
    } else {
      assert.equal(result?.status, "fulfilled");
      assert.equal(result?.status === "fulfilled" ? result.value : undefined, i * 2, "order preserved");
    }
  }
  assert.equal(progress.length, 10);
  assert.deepEqual(progress[progress.length - 1], [10, 10]);
});


// ── Why an approved approval has not applied ─────────────────────────────────

function waitingItem(code: string, blocked: boolean, status = "approved"): ApprovalInboxItem {
  return { status, waiting: { code, reason: "because", blocked } };
}

test("a code this build does not know is named unknown, not dropped", () => {
  assert.equal(approvalWaitCode("node_offline"), "node_offline");
  assert.equal(approvalWaitCode("some_future_reason"), APPROVAL_WAIT_UNKNOWN);
  assert.equal(approvalWaitCode(undefined), APPROVAL_WAIT_UNKNOWN);
  assert.equal(approvalWaitCode("  "), APPROVAL_WAIT_UNKNOWN);
  // It still resolves to a real label and a real way out, so the banner keeps
  // its shape and the server's own sentence keeps carrying the detail.
  assert.equal(approvalWaitLabelKey("some_future_reason"), "operations.approvals.waiting.codes.unknown");
  assert.equal(approvalWaitWayKey("some_future_reason"), "operations.approvals.waiting.ways.unknown");
});

test("only a failed apply reads as destructive, and nothing moving is coloured", () => {
  assert.equal(approvalWaitTone({ code: "task_failed", blocked: true }), "destructive");
  assert.equal(approvalWaitTone({ code: "node_offline", blocked: true }), "warning");
  assert.equal(approvalWaitTone({ code: "not_queued", blocked: true }), "warning");
  assert.equal(approvalWaitTone({ code: "task_queued", blocked: false }), "muted");
  assert.equal(approvalWaitTone({ code: "task_running", blocked: false }), "muted");
});

test("stuck and moving split the approved rows and nothing else", () => {
  assert.equal(isApprovalStuck(waitingItem("node_offline", true)), true);
  assert.equal(isApprovalMoving(waitingItem("node_offline", true)), false);
  assert.equal(isApprovalStuck(waitingItem("task_queued", false)), false);
  assert.equal(isApprovalMoving(waitingItem("task_queued", false)), true);
  // A pending row is never either, whatever it carries.
  assert.equal(isApprovalStuck(waitingItem("node_offline", true, "pending")), false);
  assert.equal(isApprovalMoving(waitingItem("task_queued", false, "pending")), false);
  assert.equal(isApprovalStuck({ status: "approved" }), false);
});

test("the header counts separate what waits on a person, a machine, and nothing", () => {
  const items: ApprovalInboxItem[] = [
    { status: "pending" },
    { status: "pending" },
    waitingItem("node_offline", true),
    waitingItem("task_failed", true),
    waitingItem("task_queued", false),
    { status: "approved" },
    { status: "applied" },
  ];
  const counts = countApprovalInbox(items, (item) => item.status === "pending");
  assert.deepEqual(counts, { total: 7, needsReview: 2, moving: 1, stuck: 2, unexplained: 1 });
});

// An approved row with no explanation is the older-server case. Counting it as
// fine is what the page used to do, and it is what hid the defect.
test("an approved row with no explanation is counted as unexplained, never as fine", () => {
  const counts = countApprovalInbox([{ status: "approved" }], () => false);
  assert.equal(counts.unexplained, 1);
  assert.equal(counts.stuck, 0);
  assert.equal(counts.moving, 0);
});

// The label and the way out are looked up with a computed key, which the
// repository-wide key sweep cannot see. This is that check.
test("every wait code has a label and a way out in both locales", () => {
  const codes = [...APPROVAL_WAIT_CODES, APPROVAL_WAIT_UNKNOWN];
  for (const [name, tree] of [["en", enOperations], ["zh-CN", zhOperations]] as const) {
    const waiting = (tree as Record<string, any>).operations?.approvals?.waiting;
    assert.ok(waiting, `${name} has no operations.approvals.waiting subtree`);
    for (const code of codes) {
      assert.equal(typeof waiting.codes?.[code], "string", `${name} is missing waiting.codes.${code}`);
      assert.equal(typeof waiting.ways?.[code], "string", `${name} is missing waiting.ways.${code}`);
    }
  }
});

// Same problem, same fix: the bucket chip hint is keyed by the selected bucket.
test("every inbox bucket has a hint in both locales", () => {
  const buckets = ["active", "pending", "stale", "approved", "stuck", "applied", "rejected", "dismissed", "all"];
  for (const [name, tree] of [["en", enOperations], ["zh-CN", zhOperations]] as const) {
    const hints = (tree as Record<string, any>).operations?.approvals?.bucketHint;
    assert.ok(hints, `${name} has no operations.approvals.bucketHint subtree`);
    for (const bucket of buckets) {
      assert.equal(typeof hints[bucket], "string", `${name} is missing bucketHint.${bucket}`);
    }
  }
});

test("a stale agent update reason reads into fields, causes and the rest verbatim", () => {
  // Today's server: agentUpdateApprovalStaleReasonWithDetails over agentUpdatePayloadChangeSummary.
  assert.deepEqual(
    describeAgentUpdateStale(
      "agent update policy changed since this approval was planned; changed fields: current_version planned=0.3.6 current=0.3.8; target_version planned=0.3.8 current=0.3.9-alpha.7; re-plan before approving",
    ),
    {
      changes: [
        { field: "current_version", planned: "0.3.6", current: "0.3.8" },
        { field: "target_version", planned: "0.3.8", current: "0.3.9-alpha.7" },
      ],
      causes: [],
      other: [],
    },
  );
  // Since a116 a control-plane plan also pins the release URL as fallback_url; an
  // empty planned value is a plan written before the fallback existed.
  assert.deepEqual(
    describeAgentUpdateStale(
      "agent update policy changed since this approval was planned; changed fields: fallback_url planned= current=https://github.com/LatticeNet/lattice-node-agent/releases/download/v0.3.10-alpha.3/lattice-agent-linux-amd64; re-plan before approving",
    ).changes,
    [{ field: "fallback_url", planned: "", current: "https://github.com/LatticeNet/lattice-node-agent/releases/download/v0.3.10-alpha.3/lattice-agent-linux-amd64" }],
  );
  // The older wording the fixture and early rows carry.
  assert.deepEqual(describeAgentUpdateStale("agent update approval is stale; target_version planned=0.3.8 current=0.3.9-alpha.7; re-plan before approving").changes, [
    { field: "target_version", planned: "0.3.8", current: "0.3.9-alpha.7" },
  ]);
  assert.deepEqual(describeAgentUpdateStale('agent update policy changed since this approval was planned; policy "node_x" is disabled; re-plan before approving'), {
    changes: [],
    causes: ["policyDisabled"],
    other: [],
  });
  assert.deepEqual(describeAgentUpdateStale("agent update policy changed since this approval was planned; re-plan before approving"), { changes: [], causes: [], other: [] });
  // Nothing the server said is dropped.
  assert.deepEqual(
    describeAgentUpdateStale("agent update policy changed since this approval was planned; current policy is invalid: unknown binary source; re-plan before approving").other,
    ["current policy is invalid: unknown binary source"],
  );
});

test("the stale reason names every field the server's change summary can list, S1 and S3 included", () => {
  // lattice-server agentUpdatePayloadChangeSummary at #205: a plan made before
  // compression against a policy that now resolves to the gzip form.
  const detail = describeAgentUpdateStale(
    "agent update policy changed since this approval was planned; changed fields: resume_download planned=false current=true; " +
      "compressed_sha256 planned= current=5d0f3c2a9b8e7d6c...; compressed_size planned=0 current=5552813; binary_size planned=0 current=14037154; re-plan before approving",
  );
  assert.deepEqual(detail.other, [], "nothing falls through to the verbatim tail");
  assert.deepEqual(
    detail.changes.map((change) => [change.field, change.planned, change.current, agentUpdateStaleValueKind(change.field)]),
    [
      ["resume_download", "false", "true", "flag"],
      ["compressed_sha256", "", "5d0f3c2a9b8e7d6c...", "text"],
      ["compressed_size", "0", "5552813", "bytes"],
      ["binary_size", "0", "14037154", "bytes"],
    ],
  );
});

test("the stale reason reads S5's download sources and chunk manifest as fields, not as the verbatim tail", () => {
  // lattice-server agentUpdatesSourcesChange and the chunk_manifest line of
  // agentUpdatePayloadChangeSummary: a plan made before a mirror was added,
  // and one whose control-plane entry changed in place (same label, so "*").
  const added = describeAgentUpdateStale(
    "agent update policy changed since this approval was planned; changed fields: sources planned=control-plane,upstream current=mirror:r2,control-plane,upstream; " +
      "chunk_manifest planned= current=3f9a0c51d27e84b6...; re-plan before approving",
  );
  assert.deepEqual(added.other, []);
  assert.deepEqual(
    added.changes.map((change) => [change.field, change.planned, change.current, agentUpdateStaleValueKind(change.field)]),
    [
      ["sources", "control-plane,upstream", "mirror:r2,control-plane,upstream", "sources"],
      ["chunk_manifest", "", "3f9a0c51d27e84b6...", "text"],
    ],
  );
  const inPlace = describeAgentUpdateStale(
    "agent update policy changed since this approval was planned; changed fields: sources planned=mirror:r2,control-plane,upstream current=mirror:r2*,control-plane,upstream; re-plan before approving",
  );
  assert.deepEqual(inPlace.changes, [{ field: "sources", planned: "mirror:r2,control-plane,upstream", current: "mirror:r2*,control-plane,upstream" }]);
  // A plan that listed sources against a policy that now resolves to none.
  assert.deepEqual(
    describeAgentUpdateStale("agent update policy changed since this approval was planned; changed fields: sources planned=control-plane,upstream current=; re-plan before approving").changes,
    [{ field: "sources", planned: "control-plane,upstream", current: "" }],
  );
});

test("every stale field and cause has copy in both locales", () => {
  const causes = ["policyMissing", "policyDisabled", "nodeMissing", "payloadInvalid", "payloadChanged"];
  for (const messages of [enOperations, zhOperationsForStale]) {
    const why = (messages as unknown as { operations: { approvals: { staleWhy: { fields: Record<string, string>; causes: Record<string, string> } } } }).operations.approvals.staleWhy;
    for (const field of AGENT_UPDATE_STALE_FIELDS) assert.equal(typeof why.fields[field], "string", field);
    for (const cause of causes) assert.equal(typeof why.causes[cause], "string", cause);
  }
});

test("a batch stops at a closed second factor dialog: the rest is not sent and nobody is asked again", async () => {
  const sent: number[] = [];
  const results = await runWithConcurrency(
    [0, 1, 2, 3, 4, 5],
    2,
    async (item) => {
      sent.push(item);
      if (item > 0) throw new OrderNotSentError("Nothing was sent.");
    },
    undefined,
    isOrderNotSent,
  );
  assert.deepEqual(sent, [0, 1, 2]);
  assert.equal(partitionBatchResults([0, 1, 2, 3, 4, 5], results).failed.length, 5);
  assert.equal(notSentReason(results), "Nothing was sent.");
  assert.equal(notSentReason([{ status: "rejected", reason: new Error("x") }]), "");
});

test("approvalTokenLabel prefers token_name, falls back to shortId(token_id), and separates token-proposed events", () => {
  const sampleId = ["id", "courier", "01020304"].join("_");
  assert.equal(approvalTokenLabel({}), "");
  assert.equal(approvalTokenLabel({ token_id: "   ", token_name: " " }), "");
  assert.equal(approvalTokenLabel({ token_id: sampleId }), "id_couri…");
  assert.equal(approvalTokenLabel({ token_id: sampleId, token_name: "courier-mcp" }), "courier-mcp");

  const human = makeItem({ actor_id: "operator", plugin: "service", action: "service.trial" });
  const tokenProposed = makeItem({
    actor_id: "operator",
    token_id: sampleId,
    token_name: "courier-mcp",
    plugin: "service",
    action: "service.trial",
  });
  const groups = groupApprovalsIntoEvents([human, tokenProposed]);
  assert.equal(groups.length, 2, "human and token-proposed plans do not merge into one batch card");
  const withToken = groups.find((g) => g.tokenLabel);
  assert.equal(withToken?.tokenLabel, "courier-mcp");
});
