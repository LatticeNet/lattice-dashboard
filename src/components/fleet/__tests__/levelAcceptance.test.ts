import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { nextTick, ref } from "vue";

import { clearGetCache } from "@/lib/api/client";
import { api, type Node } from "@/lib/api/index";
import { useLevelAcceptance } from "@/components/fleet/useLevelAcceptance";

const realFetch = globalThis.fetch;
const node = (withheld: string[], unaccepted: string[]): Node => ({ id: "n1", name: "edge-01", agent_level: "observe", agent_withheld: withheld, agent_withheld_unaccepted: unaccepted }) as unknown as Node;
let posted: { withheld: string[] }[] = [];
let accept: () => Response;
let list: () => Response | Promise<Response>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const conflict = () => json({ error: { code: "version_conflict", message: "the node also withholds metrics" } }, 409);
const settle = async () => {
  for (let i = 0; i < 40; i += 1) await Promise.resolve();
};

beforeEach(() => {
  clearGetCache();
  posted = [];
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      posted.push(JSON.parse(String(init.body)) as { withheld: string[] });
      return accept();
    }
    assert.equal(path, "/api/nodes");
    return list();
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("what is on screen is exactly what is sent, the new items told from those accepted before", async () => {
  const level = useLevelAcceptance(() => node(["metrics", "services", "tasks"], ["metrics"]));
  assert.deepEqual(level.fresh.value, ["metrics"]);
  assert.deepEqual(level.before.value, ["tasks", "services"]);
  accept = () => json({});
  assert.equal(await level.accept(), "accepted");
  assert.deepEqual([...posted[0]!.withheld].sort(), [...level.fresh.value, ...level.before.value].sort());
});

test("after a conflict the list is read past the cache, and accepting waits for it", async () => {
  const old = node(["tasks"], ["tasks"]);
  list = () => json({ nodes: [old] });
  await api.nodes.list(); // The client holds this answer for a moment.
  const level = useLevelAcceptance(() => old);
  let answer!: (response: Response) => void;
  list = () => new Promise((resolve) => (answer = resolve));
  accept = conflict;
  const done = level.accept();
  await settle();
  assert.equal(level.busy.value, true, "not yet: the new list is on its way");
  assert.equal(level.state.value, "", "and nothing claims that it is shown");
  answer(json({ nodes: [node(["metrics", "tasks"], ["metrics", "tasks"])] }));
  assert.equal(await done, "changed");
  assert.equal(level.busy.value, false);
  assert.equal(level.state.value, "changed");
  assert.deepEqual(level.fresh.value, ["tasks", "metrics"]);
  accept = () => json({});
  await level.accept();
  assert.deepEqual(posted.at(-1)!.withheld, ["metrics", "tasks"]);
});

test("a conflict whose new list cannot be read keeps accepting off until a read succeeds", async () => {
  const level = useLevelAcceptance(() => node(["tasks"], ["tasks"]));
  accept = conflict;
  list = () => json({}, 502);
  assert.equal(await level.accept(), "unread");
  assert.equal(level.state.value, "unread");
  assert.equal(await level.accept(), "unread");
  assert.equal(posted.length, 1, "the old list is not sent again");
  list = () => json({ nodes: [node(["metrics", "tasks"], ["metrics"])] });
  await level.reread();
  assert.equal(level.state.value, "changed");
  assert.deepEqual(level.fresh.value, ["metrics"]);
});

test("a later poll of the page replaces the list read after the conflict", async () => {
  const shown = ref(node(["tasks"], ["tasks"]));
  const level = useLevelAcceptance(() => shown.value);
  accept = conflict;
  list = () => json({ nodes: [node(["metrics", "tasks"], ["metrics", "tasks"])] });
  await level.accept();
  shown.value = node(["tasks"], []);
  await nextTick();
  assert.deepEqual(level.fresh.value, []);
  assert.deepEqual(level.before.value, ["tasks"]);
});
