import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";

import { viewRenderer } from "@/testing/renderView";

const view = await viewRenderer();
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
after(() => view.close());

/** A server that tells its version and health to nobody: those two never answer. */
function silentAbout(): string[] {
  const asked: string[] = [];
  globalThis.fetch = (async (input: unknown) => {
    const path = String(input);
    asked.push(path);
    if (/version|healthz|readyz/.test(path)) return new Promise<Response>(() => {});
    if (path === "/api/login") return new Response(JSON.stringify({ csrf_token: "c" }));
    if (path === "/api/me") return new Response(JSON.stringify({ actor_id: "u1", scopes: ["*"], server_allowlist: [], csrf_token: "c" }));
    return new Response(JSON.stringify({ providers: [] }));
  }) as typeof fetch;
  return asked;
}

test("the sign-in page stands complete while the server does not tell its version, and does not ask for it", async (t) => {
  const asked = silentAbout();
  // The page writes the tab's title.
  Object.defineProperty(globalThis, "document", { configurable: true, value: { title: "", documentElement: { setAttribute() {} } } });
  t.after(() => delete (globalThis as { document?: unknown }).document);
  for (const locale of ["en", "zh-CN"] as const) {
    const { html } = await view.render("/src/views/auth/LoginView.vue", { url: "/login", locale });
    assert.match(html, /autocomplete="username/);
    assert.match(html, /autocomplete="current-password"/);
    assert.match(html, /type="submit"/);
  }
  assert.deepEqual(asked.filter((path) => /version|healthz|readyz/.test(path)), []);
});

test("signing in finishes without it", async () => {
  const asked = silentAbout();
  const { createPinia, setActivePinia } = await import("pinia");
  setActivePinia(createPinia());
  const { useAuthStore } = await view.load<{ useAuthStore: () => { login: (name: string, password: string) => Promise<boolean>; isAuthenticated: boolean } }>("/src/stores/auth.ts");
  const auth = useAuthStore();
  assert.equal(await auth.login("operator", "secret"), true);
  assert.equal(auth.isAuthenticated, true);
  assert.deepEqual(asked, ["/api/login", "/api/me"]);
});
