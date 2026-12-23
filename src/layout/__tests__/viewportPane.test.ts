import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { beforeEach } from "node:test";

import { claimViewportPane, resetViewportPaneClaims, setViewportPaneBare, viewportPaneBare, viewportPaneClaimed } from "../viewportPane.ts";

beforeEach(() => {
  resetViewportPaneClaims();
});

test("the main region is a scrolling document until something claims the pane", () => {
  assert.equal(viewportPaneClaimed.value, false);
  const release = claimViewportPane();
  assert.equal(viewportPaneClaimed.value, true);
  release();
  assert.equal(viewportPaneClaimed.value, false);
});

test("a plugin route following a plugin route never drops the pane between them", () => {
  // Vue mounts the incoming view before unmounting the outgoing one, so the
  // order really is claim, claim, release. A boolean flag would go false here
  // and the arriving plugin would render into a scrolling document.
  const leaving = claimViewportPane();
  const arriving = claimViewportPane();
  leaving();
  assert.equal(viewportPaneClaimed.value, true);
  arriving();
  assert.equal(viewportPaneClaimed.value, false);
});

test("releasing twice cannot free a claim another view still holds", () => {
  const first = claimViewportPane();
  claimViewportPane();
  first();
  first();
  assert.equal(viewportPaneClaimed.value, true);
});

test("the shell hides only for a view that holds the pane, and comes back when that view leaves", () => {
  resetViewportPaneClaims();
  setViewportPaneBare(true);
  assert.equal(viewportPaneBare.value, false, "a document route never hides the shell");
  const release = claimViewportPane();
  assert.equal(viewportPaneBare.value, true);
  setViewportPaneBare(false);
  assert.equal(viewportPaneBare.value, false);
  setViewportPaneBare(true);
  release();
  assert.equal(viewportPaneBare.value, false);
  resetViewportPaneClaims();
});

test("full screen hides the navigation and the header, never the trust warning", () => {
  const layout = readFileSync(new URL("../AppLayout.vue", import.meta.url), "utf8");
  const hidden = [...layout.matchAll(/<div :class="viewportPaneBare \? 'hidden' : 'contents'">([\s\S]*?)<\/div>/g)].map((match) => match[1]!);
  assert.equal(hidden.length, 2);
  assert.ok(hidden.some((part) => part.includes("<AppSidebar")) && hidden.some((part) => part.includes("<AppHeader")));
  assert.ok(hidden.every((part) => !part.includes("TrustBanner")));
  assert.match(layout, /<TrustBanner \/>/);
});
