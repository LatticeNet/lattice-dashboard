/**
 * Renders a real component in `node --test`, through vite's own SSR pipeline:
 * the words, the attributes and Vue's warnings as they are, with no browser.
 * Setup runs and mounted hooks do not, so what a page asks for on opening is
 * seen only as far as its setup asks for it.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import vue from "@vitejs/plugin-vue";
import { createPinia, type Pinia } from "pinia";
import { createServer } from "vite";
import { createSSRApp, h, type Component } from "vue";
import { renderToString } from "vue/server-renderer";
import type { I18n } from "vue-i18n";
import { createMemoryHistory, createRouter } from "vue-router";

export interface Rendered {
  html: string;
  /** What a reader gets: tags gone, runs of blanks as one. */
  text: string;
  warnings: string[];
}

export async function viewRenderer() {
  const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const cacheDir = mkdtempSync(path.join(tmpdir(), "view-renderer-"));
  const server = await createServer({
    root: path.resolve(src, ".."),
    configFile: false,
    cacheDir,
    logLevel: "error",
    appType: "custom",
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    // Dependencies come from node, so the app here and the components share one copy of Vue.
    ssr: { external: true },
    plugins: [vue()],
    resolve: { alias: { "@": src } },
  });
  const load = <T = Record<string, unknown>>(file: string): Promise<T> => server.ssrLoadModule(file) as Promise<T>;

  async function render(file: string, options: { props?: Record<string, unknown>; url?: string; locale?: "en" | "zh-CN"; pinia?: Pinia } = {}): Promise<Rendered> {
    const { default: component } = await load<{ default: Component }>(file);
    const { i18n } = await load<{ i18n: I18n<Record<string, never>, Record<string, never>, Record<string, never>, string, false> }>("/src/i18n/index.ts");
    i18n.global.locale.value = options.locale ?? "en";
    const warnings: string[] = [];
    const app = createSSRApp({ render: () => h(component, options.props ?? {}) });
    app.config.warnHandler = (message) => void warnings.push(message);
    const blank = { render: () => null };
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: "/login", name: "login", component: blank }, { path: "/settings/security", name: "settings-security", component: blank }, { path: "/:rest(.*)*", name: "any", component: blank }] });
    app.use(options.pinia ?? createPinia());
    app.use(i18n);
    app.use(router);
    await router.push(options.url ?? "/");
    const html = await renderToString(app);
    return { html, text: html.replace(/<!--.*?-->/gs, "").replace(/<svg.*?<\/svg>/gs, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), warnings };
  }

  return {
    load,
    render,
    close: async () => {
      await server.close();
      rmSync(cacheDir, { recursive: true, force: true });
    },
  };
}
