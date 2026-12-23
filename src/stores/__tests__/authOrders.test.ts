import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createPinia, setActivePinia } from "pinia";

import { api } from "@/lib/api/index";
import { clearGetCache } from "@/lib/api/client";
import { dropOrderGrant, isOrderNotSent, setOrderPrompt } from "@/lib/api/orders";
import { useAuthStore } from "../auth.ts";

const realFetch = globalThis.fetch;
let sent: string[] = [];
let logout: (response: Response) => void = () => {};
let me: Record<string, unknown> = {};

beforeEach(() => {
  setActivePinia(createPinia());
  clearGetCache();
  sent = [];
  globalThis.fetch = (async (path: string) => {
    sent.push(String(path));
    if (path === "/api/logout") return new Promise<Response>((resolve) => (logout = resolve));
    if (path === "/api/me") return new Response(JSON.stringify(me));
    return new Response(JSON.stringify({ error: { code: "step_up_required", message: "x" } }), { status: 403 });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  setOrderPrompt(undefined);
  dropOrderGrant();
});

const settle = async () => {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
};

async function waitingOrder() {
  let answer!: (grant: string) => void;
  setOrderPrompt({ ask: () => new Promise((resolve) => (answer = resolve)), notSent: () => "Nothing was sent.", refusedAgain: () => "" });
  const order = api.tasks.rerun("t1");
  const over = assert.rejects(order, (error: unknown) => isOrderNotSent(error));
  await settle();
  return { over, answer: (grant: string) => answer(grant) };
}

test("signing out ends an order at the click, not when the server has answered the sign-out", async () => {
  const auth = useAuthStore();
  me = { actor_id: "u1", scopes: ["*"] };
  await auth.bootstrap();
  const order = await waitingOrder();
  const out = auth.logout();
  order.answer("g1");
  await order.over;
  assert.equal(sent.filter((path) => path === "/api/tasks/rerun").length, 1);
  logout(new Response("{}"));
  await out;
});

test("another person signed in ends it; the same person read again does not", async () => {
  const auth = useAuthStore();
  me = { actor_id: "u1", scopes: ["*"] };
  await auth.bootstrap();
  const order = await waitingOrder();
  clearGetCache();
  await auth.bootstrap();
  let over = false;
  void order.over.then(() => (over = true));
  await settle();
  assert.equal(over, false);
  clearGetCache();
  me = { actor_id: "u2", scopes: ["*"] };
  await auth.bootstrap();
  await order.over;
});
