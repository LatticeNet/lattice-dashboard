import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { createI18n } from "vue-i18n";

import { api } from "@/lib/api/index";
import { clearGetCache } from "@/lib/api/client";
import { dropOrderGrant, endOrders } from "@/lib/api/orders";
import { useStepUp } from "@/composables/useStepUp";

const realFetch = globalThis.fetch;
let answers: ((response: Response) => void)[] = [];
let sent: { path: string; body: Record<string, unknown> }[] = [];

beforeEach(() => {
  answers = [];
  sent = [];
  clearGetCache();
  globalThis.fetch = ((path: string, init?: RequestInit) => {
    sent.push({ path: String(path), body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
    return new Promise<Response>((resolve) => answers.push(resolve));
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  dropOrderGrant();
});

const later = () => new Date(Date.now() + 600_000).toISOString();
const granted = (grant: string) => new Response(JSON.stringify({ grant, expires_at: later(), order_expires_at: later() }));
const wrongCode = () => new Response(JSON.stringify({ error: { code: "unauthorized", message: "wrong" } }), { status: 403 });
const settle = async () => {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
};

/** The composable as a component gets it. */
async function mounted(): Promise<ReturnType<typeof useStepUp>> {
  let got!: ReturnType<typeof useStepUp>;
  const app = createSSRApp({
    setup() {
      got = useStepUp({ required: "Nothing was sent.", failed: "failed", passkeyFailed: "passkey failed" });
      return () => null;
    },
  });
  app.use(createI18n({ legacy: false, locale: "en", messages: { en: {} }, missingWarn: false, fallbackWarn: false }));
  await renderToString(app);
  return got;
}

test("cancel during the check: its late answer is thrown away and covers no order", async () => {
  const check = await mounted();
  const waiting = check.request();
  check.code.value = "123456";
  const submit = check.submitTotp();
  check.cancel();
  await assert.rejects(waiting, /Nothing was sent/);
  assert.equal(check.open.value, false);
  answers[0]!(granted("g-late"));
  await submit;
  assert.equal(check.peek(), "");
  void api.tasks.rerun("t1");
  assert.equal("step_up_grant" in sent.at(-1)!.body, false);
  answers.at(-1)!(new Response("{}"));
});

test("the late answer of a cancelled check neither answers nor disturbs the next one", async () => {
  const check = await mounted();
  const first = check.request();
  check.code.value = "111111";
  const submitFirst = check.submitTotp();
  check.cancel();
  await assert.rejects(first);
  const second = check.request();
  check.code.value = "222222";
  const submitSecond = check.submitTotp();
  assert.equal(sent.length, 2, "the next check is not held up by the cancelled one");
  answers[0]!(granted("g-first"));
  await submitFirst;
  assert.equal(check.open.value, true);
  assert.equal(check.pending.value, "totp");
  answers[1]!(granted("g-second"));
  await submitSecond;
  assert.equal(await second, "g-second");
});

test("the late refusal of a cancelled check writes no error under the next one", async () => {
  const check = await mounted();
  const first = check.request();
  check.code.value = "111111";
  const submit = check.submitTotp();
  check.cancel();
  await assert.rejects(first);
  const second = check.request();
  answers[0]!(wrongCode());
  await submit;
  assert.equal(check.error.value, "");
  check.cancel();
  await assert.rejects(second);
});

test("leaving the page or ending the session closes the dialog", async () => {
  for (const end of [endOrders, dropOrderGrant]) {
    const check = await mounted();
    const waiting = check.request();
    end();
    await assert.rejects(waiting, /Nothing was sent/);
    assert.equal(check.open.value, false);
  }
});

test("a passkey prompt that outlives its dialog is not sent to the server", async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const had = { window: g.window, navigator: Object.getOwnPropertyDescriptor(globalThis, "navigator") };
  let pick!: (value: unknown) => void;
  g.window = { PublicKeyCredential: class {}, isSecureContext: true };
  g.PublicKeyCredential = class {};
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { credentials: { get: () => new Promise((resolve) => (pick = resolve)), create: () => undefined } } });
  try {
    const check = await mounted();
    assert.equal(check.supportsPasskey, true);
    const waiting = check.request();
    const submit = check.submitPasskey();
    answers[0]!(new Response(JSON.stringify({ challenge_id: "c1", publicKey: { challenge: "AA" } })));
    await settle();
    await new Promise((resolve) => setImmediate(resolve));
    check.cancel();
    await assert.rejects(waiting);
    const bytes = new Uint8Array([1]).buffer;
    pick({ id: "x", rawId: bytes, type: "public-key", response: { authenticatorData: bytes, clientDataJSON: bytes, signature: bytes }, getClientExtensionResults: () => ({}) });
    await submit;
    assert.equal(sent.length, 1);
  } finally {
    g.window = had.window;
    delete g.PublicKeyCredential;
    if (had.navigator) Object.defineProperty(globalThis, "navigator", had.navigator);
  }
});
