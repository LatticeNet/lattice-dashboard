import assert from "node:assert/strict";
import { test } from "node:test";

import en from "@/i18n/locales/en/orders";
import enPlatform from "@/i18n/locales/en/platform";
import zh from "@/i18n/locales/zh-CN/orders";
import { pluginStepUpWords } from "@/views/platform/pluginBridgeModel";

test("a plugin's call that shows nothing secret is not announced as a reveal, where the server asks for more than reveals", () => {
  for (const method of ["link_reveal", "reveal_entry", "revealLine"]) assert.equal(pluginStepUpWords(method, true), "pluginViews.stepUp");
  for (const method of ["plan_add", "users_sync", "check"]) {
    assert.equal(pluginStepUpWords(method, true), "orders.plugin");
    assert.equal(pluginStepUpWords(method, false), "pluginViews.stepUp", "an older server asks for reveals only");
  }
});

test("both sets have every word the dialog uses", () => {
  const used = ["title", "description", "submit", "audit", "confirmHint", "confirm"];
  const reveal = (enPlatform as unknown as { pluginViews: { stepUp: Record<string, string> } }).pluginViews.stepUp;
  for (const messages of [en, zh] as unknown as { orders: { plugin: Record<string, string> } }[]) for (const key of used) assert.ok(messages.orders.plugin?.[key] && reveal[key], key);
});
