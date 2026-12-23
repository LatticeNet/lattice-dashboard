import assert from "node:assert/strict";
import { test } from "node:test";

import { focusReturnTarget, placesAround, type FocusTarget } from "@/lib/focusReturn";

/** An element as far as the module reads it. */
function element(over: { connected?: boolean; disabled?: boolean; body?: boolean; inside?: Record<string, FocusTarget | null>; first?: FocusTarget | null } = {}): FocusTarget {
  return {
    isConnected: over.connected ?? true,
    matches: () => !!over.disabled || !!over.body,
    closest: (selector) => over.inside?.[selector] ?? null,
    querySelector: () => over.first ?? null,
    focus: () => {},
  };
}

test("the control that was pressed gets the focus back when it can take it", () => {
  const button = element();
  assert.equal(focusReturnTarget(button, [], element()), button);
});

test("a disabled or removed control hands it to the form or the dialog it was in", () => {
  const field = element();
  const other = element();
  for (const opener of [element({ disabled: true }), element({ connected: false })]) {
    assert.equal(focusReturnTarget(opener, [element({ first: field }), element({ first: other })], null), field);
    assert.equal(focusReturnTarget(opener, [element({ connected: false, first: field }), element({ first: other })], null), other);
  }
});

test("with nothing left of where it was, the page takes it, and never the document's body", () => {
  const page = element();
  assert.equal(focusReturnTarget(element({ body: true }), [], page), page);
  assert.equal(focusReturnTarget(null, [null], page), page);
  assert.equal(focusReturnTarget(null, [], null), null);
});

test("the places are taken down while the control is still there, nearest first", () => {
  const form = element();
  const dialog = element();
  assert.deepEqual(placesAround(element({ inside: { form, "[role=dialog]": dialog } })), [form, dialog, null]);
  assert.deepEqual(placesAround(null), []);
});
