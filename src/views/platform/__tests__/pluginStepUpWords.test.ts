import assert from "node:assert/strict";
import { test } from "node:test";

import en from "@/i18n/locales/en/orders";
import enPlatform from "@/i18n/locales/en/platform";
import zh from "@/i18n/locales/zh-CN/orders";
import { pluginStepUpWords } from "@/views/platform/pluginBridgeModel";

const contracts = [
  { service: "s/users", methods: [{ name: "link_reveal", effect: "write" }, { name: "create", effect: "write" }, { name: "plan_add", effect: "plan" }] },
  { service: "s/shares", methods: [{ name: "list", effect: "read" }, "bare"] },
];

test("a plugin's call is announced as an order only when its contract says that it changes something and its name is no reveal", () => {
  for (const method of ["create", "plan_add"]) {
    assert.equal(pluginStepUpWords(contracts, "s/users", method, true), "orders.plugin");
    assert.equal(pluginStepUpWords(contracts, "s/users", method, false), "pluginViews.stepUp", "an older server asks for reveals only");
  }
  for (const [service, method, why] of [
    ["s/users", "link_reveal", "a reveal is recorded, so its contract says write"],
    ["s/shares", "list", "a list that hands out a link only reads"],
    ["s/shares", "bare", "no effect is given"],
    ["s/shares", "create", "another service's method"],
    ["s/none", "create", "an unknown service"],
  ] as const) assert.equal(pluginStepUpWords(contracts, service, method, true), "pluginViews.stepUp", why);
});

test("both sets have every word the dialog uses", () => {
  const used = ["title", "description", "submit", "audit", "confirmHint", "confirm"];
  const reveal = (enPlatform as unknown as { pluginViews: { stepUp: Record<string, string> } }).pluginViews.stepUp;
  for (const messages of [en, zh] as unknown as { orders: { plugin: Record<string, string> } }[]) for (const key of used) assert.ok(messages.orders.plugin?.[key] && reveal[key], key);
});
