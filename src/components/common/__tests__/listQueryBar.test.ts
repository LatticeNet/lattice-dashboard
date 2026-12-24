import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { effectScope, ref } from "vue";

import type * as Palette from "@/composables/usePaletteRequest";
import { textOf, viewMounter, type Mounted, type TestNode } from "@/testing/mountView";

const view = await viewMounter();
const { usePaletteRequests } = await view.load<typeof Palette>("/src/composables/usePaletteRequest.ts");
let bar: Mounted | undefined;
afterEach(() => {
  bar?.unmount();
  bar = undefined;
});
after(() => view.close());

const query = { fields: ref([{ key: "name", aliases: [], type: "string" }]), error: ref(null), shownError: ref(null), reveal: () => {}, stale: ref(false), active: ref({ empty: false, source: "" }) };

const find = (root: TestNode, is: (node: TestNode) => boolean): TestNode[] => [...(is(root) ? [root] : []), ...root.children.flatMap((child) => find(child, is))];
const options = () => find(bar!.root, (node) => node.props.role === "option");
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
const send = async (node: TestNode, listener: string, event: object) => {
  for (const handler of [node.props[listener]].flat()) (handler as (event: object) => void)({ preventDefault() {}, stopPropagation() {}, ...event });
  await settle();
};
async function typed(text: string, on: Record<string, unknown> = {}): Promise<TestNode> {
  bar = await view.mount("/src/components/common/ListQueryBar.vue", { modelValue: text, query, label: "Search", storageKey: "test", testid: "bar", ...on });
  const field = find(bar.root, (node) => node.tag === "input")[0]!;
  await send(field, "onInput", { target: { value: text } });
  return field;
}

test("without a palette the menu offers nothing it cannot do", async () => {
  await typed("zzz");
  assert.deepEqual(options().map(textOf), []);
});

test("the last entry of the menu opens the palette with the same text and leaves the query as it is", async () => {
  const asked: string[] = [];
  const palette = effectScope();
  palette.run(() => usePaletteRequests((text) => asked.push(text)));
  try {
    const changes: string[] = [];
    const field = await typed("na", { "onUpdate:modelValue": (value: string) => changes.push(value) });
    changes.length = 0;
    const entries = options().map(textOf);
    assert.match(entries[0]!, /^name/);
    assert.equal(entries.at(-1), "Search everywhere for na");
    await send(options().at(-1)!, "onMousedown", {});
    assert.deepEqual(asked, ["na"]);
    // By the keyboard: up from the field is the last entry.
    await send(field, "onInput", { target: { value: "na" } });
    await send(field, "onKeydown", { key: "ArrowUp" });
    await send(field, "onKeydown", { key: "Enter" });
    assert.deepEqual(asked, ["na", "na"]);
    assert.deepEqual(changes, ["na"], "only what was typed");
  } finally {
    palette.stop();
  }
});

test("Enter with nothing marked keeps the query and tells the page, which may open the only row", async () => {
  let entered = 0;
  const field = await typed("bark", { onEnter: () => (entered += 1) });
  await send(field, "onKeydown", { key: "Enter" });
  assert.equal(entered, 1);
  await send(field, "onKeydown", { key: "Enter", isComposing: true });
  assert.equal(entered, 1, "an input method's Enter is its own");
});
