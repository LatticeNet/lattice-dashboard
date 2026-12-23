import assert from "node:assert/strict";
import { test } from "node:test";

import en from "@/i18n/locales/en/orders";
import zh from "@/i18n/locales/zh-CN/orders";
import type { Principal } from "@/lib/api";
import { lacksSecondFactor, orderCheckDescription } from "@/lib/orderCheck";

const who = (over: Partial<Principal>) => ({ actor_id: "u1", scopes: ["*"], ...over }) as Principal;

/** `me` is read by the page earlier, `now` is what a fresh read says. */
async function lacks(me: Partial<Principal>, passkeys: () => Promise<unknown[]>, now = me) {
  let current = who(me);
  let reads = 0;
  const answer = await lacksSecondFactor({ principal: () => current, reread: async () => void ((reads += 1), (current = who(now))), passkeys });
  return { answer, reads };
}
const none = async () => [];

test("only an account that is known to have neither an authenticator nor a passkey has nothing to confirm with", async () => {
  assert.equal((await lacks({ totp_enabled: false }, none)).answer, true);
  assert.equal((await lacks({ totp_enabled: false }, async () => ["k1"])).answer, false);
  assert.equal((await lacks({ totp_enabled: false }, () => Promise.reject(new Error("502")))).answer, false, "not known: the dialog as before");
  assert.equal((await lacks({ totp_enabled: false }, none, { totp_enabled: true })).answer, false, "set up since the page was opened");
  assert.deepEqual(await lacks({ totp_enabled: true }, none), { answer: false, reads: 0 });
  assert.equal((await lacks({}, none)).answer, false, "the server does not say");
  assert.deepEqual(await lacks({ totp_enabled: false, order_step_up: "required" }, none), { answer: false, reads: 0 }, "a server that asks before orders has looked itself");
});

test("later orders are promised only by a server that remembers the check for them", () => {
  const text = (messages: unknown, key: string) => key.split(".").reduce((at, part) => (at as Record<string, unknown>)[part], messages) as string;
  for (const [messages, later] of [[en, /next minutes/], [zh, /接下来/]] as const) {
    assert.match(text(messages, orderCheckDescription(true)), later);
    assert.doesNotMatch(text(messages, orderCheckDescription(false)), later);
    for (const key of ["left", "noFactor", "noFactorNotSent", "noFactorSetUp"]) assert.ok(text(messages, `orders.check.${key}`), key);
  }
});
