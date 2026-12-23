import assert from "node:assert/strict";
import { test } from "node:test";
import { createMemoryHistory, createRouter } from "vue-router";

import { installOrderEndings } from "../orderEndings.ts";

const page = { render: () => null };

async function setup() {
  let ended = 0;
  const browser = new EventTarget();
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: "/a", component: page }, { path: "/nodes/:id", component: page }] });
  installOrderEndings(router, () => (ended += 1), browser);
  await router.push("/a");
  ended = 0;
  return { router, browser, ended: () => ended };
}

test("another page, or the same page for another machine, ends the orders of the one that is left", async () => {
  const { router, ended } = await setup();
  await router.push("/nodes/n1");
  assert.equal(ended(), 1);
  await router.push("/nodes/n2");
  assert.equal(ended(), 2);
});

test("a filter written into the address is still the same page", async () => {
  const { router, ended } = await setup();
  await router.replace("/a?q=x");
  assert.equal(ended(), 0);
});

test("the browser's back button ends them on the same page too: it closes what the order came from", async () => {
  const { browser, ended } = await setup();
  browser.dispatchEvent(new Event("popstate"));
  assert.equal(ended(), 1);
});

test("a navigation a page refused leaves its orders alone", async () => {
  const { router, ended } = await setup();
  router.beforeEach((to) => to.path === "/a");
  await router.push("/nodes/n1");
  assert.equal(ended(), 0);
});
