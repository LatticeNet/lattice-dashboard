/**
 * Mounts a real component in `node --test` and lets a test press its buttons:
 * for what connects a component to its requests, which neither a model test nor
 * a rendered string (renderView.ts) shows. The tree is plain objects, so there
 * is no layout, no focus and no event but the ones a test asks for.
 *
 * The parts that need a browser (dialog, select, menu) are stand-ins that show
 * their slots; everything under test, and the API client, is the real code.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import vue from "@vitejs/plugin-vue";
import { createPinia, type Pinia } from "pinia";
import { createServer, type Plugin } from "vite";
import { createRenderer, h, shallowReactive, type Component } from "vue";
import type { I18n } from "vue-i18n";
import { createMemoryHistory, createRouter } from "vue-router";

export interface TestNode {
  tag: string;
  text: string;
  props: Record<string, unknown>;
  children: TestNode[];
  parent: TestNode | null;
}

const node = (tag: string, text = ""): TestNode =>
  Object.assign(
    { tag, text, props: {}, children: [], parent: null },
    // What components ask of an element on their own.
    { style: {}, isConnected: true, focus() {}, scrollIntoView() {}, closest: () => null, contains: () => false, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {}, getAttribute: () => null, setAttribute() {} },
  );

function detach(child: TestNode): void {
  const siblings = child.parent?.children;
  if (siblings) siblings.splice(siblings.indexOf(child), 1);
  child.parent = null;
}

const { createApp } = createRenderer<TestNode, TestNode>({
  createElement: (tag) => node(tag),
  createText: (text) => node("#text", text),
  createComment: () => node("#comment"),
  setText: (target, text) => void (target.text = text),
  setElementText: (target, text) => void (target.children = text ? [Object.assign(node("#text", text), { parent: target })] : []),
  parentNode: (target) => target.parent,
  nextSibling: (target) => target.parent?.children[target.parent.children.indexOf(target) + 1] ?? null,
  insert(child, parent, anchor) {
    detach(child);
    const at = anchor ? parent.children.indexOf(anchor) : -1;
    parent.children.splice(at < 0 ? parent.children.length : at, 0, child);
    child.parent = parent;
  },
  remove: detach,
  patchProp: (target, key, _before, value) => void (target.props[key] = value),
  // Where a popover puts itself: out of the tree a test reads.
  querySelector: () => node("body"),
});

const BLOCK = /^(p|li|dt|dd|h\d|button|tr|td|th|caption|div|section|ul)$/;
function read(target: TestNode): string {
  if (target.tag === "#comment" || target.tag === "svg") return "";
  const inside = target.tag === "#text" ? target.text : target.children.map(read).join("");
  return BLOCK.test(target.tag) || /(^| )block( |$)/.test(String(target.props.class ?? "")) ? ` ${inside} ` : inside;
}
/** What a reader gets of a node, runs of blanks as one. */
export const textOf = (target: TestNode): string => read(target).replace(/\s+/g, " ").trim();

function within(target: TestNode, is: (candidate: TestNode) => boolean): TestNode[] {
  return [...(is(target) ? [target] : []), ...target.children.flatMap((child) => within(child, is))];
}

const STAND_INS: Record<string, readonly string[]> = {
  "ui/dialog": ["Dialog", "DialogTrigger", "DialogClose", "DialogContent", "DialogScrollContent", "DialogHeader", "DialogFooter", "DialogTitle", "DialogDescription"],
  "ui/input": ["Input"],
  "ui/select": ["Select", "SelectItem", "SelectTrigger", "SelectContent", "SelectValue"],
  "ui/switch": ["Switch"],
  "ui/textarea": ["Textarea"],
  "common/RowMenu.vue": ["default"],
  "common/ListQueryBar.vue": ["default"],
};

function standIns(): Plugin {
  return {
    name: "mount-view-stand-ins",
    enforce: "pre",
    configResolved(config) {
      // A module server compiles templates to strings unless told otherwise.
      const compiler = config.plugins.find((plugin) => plugin.name === "vite:vue")!;
      for (const hook of ["load", "transform"] as const) {
        const own = compiler[hook] as { handler: (...args: unknown[]) => unknown } | ((...args: unknown[]) => unknown);
        const run = typeof own === "function" ? own : own.handler;
        const inBrowserMode = function (this: unknown, ...args: unknown[]) {
          return run.apply(this, [...args.slice(0, -1), { ...(args[args.length - 1] as object), ssr: false }]);
        };
        if (typeof own === "function") Object.assign(compiler, { [hook]: inBrowserMode });
        else own.handler = inBrowserMode;
      }
    },
    resolveId: (id, importer) => {
      // What a test mounts itself is the real one; the server names its own index.html as the importer then.
      if (!importer || importer.endsWith("/index.html")) return undefined;
      const known = Object.keys(STAND_INS).find((name) => id.endsWith(`/components/${name}`));
      return known && `\0stand-in:${known}`;
    },
    load(id) {
      if (!id.startsWith("\0stand-in:")) return undefined;
      const parts = STAND_INS[id.slice("\0stand-in:".length)]!.map((name) => {
        const part = `make(${JSON.stringify(name)})`;
        return name === "default" ? `export default ${part};` : `export const ${name} = ${part};`;
      });
      return `import { defineComponent, h } from "vue";
const make = (name) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () =>
  name === "Dialog" && !attrs.open ? null : h(name === "Textarea" ? "textarea" : name === "Input" ? "input" : "div", attrs, slots.default?.()) });
${parts.join("\n")}`;
    },
  };
}

export interface Mounted {
  root: TestNode;
  text: () => string;
  /** The nodes with this data-testid. */
  all: (testid: string) => TestNode[];
  /** Everything a mouse wheel scrolls and a keyboard has to reach. */
  scrollers: () => TestNode[];
  /** Presses the only button with this data-testid, or the one of several; one that is off does nothing, as in a browser. */
  press: (testid: string, index?: number) => Promise<void>;
  /** Presses the last button that reads so: the one of the dialog on top. */
  pressLabel: (label: string) => Promise<void>;
  type: (text: string) => Promise<void>;
  /** Gives the component other props, as its parent would. */
  set: (props: Record<string, unknown>) => Promise<void>;
  /** Where the view has gone since. */
  address: () => string;
  /** The browser's Back. */
  back: () => Promise<void>;
  unmount: () => void;
}

export async function viewMounter() {
  const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const cacheDir = mkdtempSync(path.join(tmpdir(), "view-mounter-"));
  const server = await createServer({
    root: path.resolve(src, ".."),
    configFile: false,
    cacheDir,
    logLevel: "error",
    appType: "custom",
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    ssr: { external: true },
    plugins: [standIns(), vue()],
    resolve: { alias: { "@": src } },
  });
  const load = <T = Record<string, unknown>>(file: string): Promise<T> => server.ssrLoadModule(file) as Promise<T>;
  const settle = async () => {
    for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  };

  async function mount(file: string, given: Record<string, unknown>, options: { locale?: "en" | "zh-CN"; pinia?: Pinia; url?: string } = {}): Promise<Mounted> {
    const { default: component } = await load<{ default: Component }>(file);
    const { i18n } = await load<{ i18n: I18n<Record<string, never>, Record<string, never>, Record<string, never>, string, false> }>("/src/i18n/index.ts");
    // Only now: vue-router and others take a document at import as proof of a browser.
    const page = globalThis as unknown as Record<string, unknown>;
    page.HTMLElement ??= class {};
    page.Element ??= class {};
    page.document ??= { body: {}, activeElement: null, getElementById: () => null, addEventListener() {}, removeEventListener() {} };
    i18n.global.locale.value = options.locale ?? "en";
    const props = shallowReactive({ ...given });
    const app = createApp({ render: () => h(component, props) });
    app.config.warnHandler = () => {};
    const blank = { render: () => null };
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: "/monitoring", name: "monitoring", component: blank }, { path: "/nodes/:id", name: "node-detail", component: blank }, { path: "/services/:node/:supervisor/:name+", name: "service-detail", component: blank }, { path: "/:rest(.*)*", name: "any", component: blank }] });
    app.use(options.pinia ?? createPinia());
    app.use(i18n);
    app.use(router);
    await router.push(options.url ?? "/");
    const root = node("root");
    app.mount(root);
    await settle();
    const all = (testid: string) => within(root, (candidate) => candidate.props["data-testid"] === testid);
    const click = async (button: TestNode) => {
      const { disabled, onClick } = button.props;
      if (disabled === undefined || disabled === false) for (const listener of [onClick].flat()) (listener as ((event: object) => void) | undefined)?.({});
      await settle();
    };
    return {
      root,
      text: () => textOf(root),
      all,
      scrollers: () => within(root, (candidate) => /\boverflow-y-auto\b/.test(String(candidate.props.class ?? ""))),
      async press(testid, index = 0) {
        const found = all(testid);
        if (!found[index]) throw new Error(`no ${testid} in: ${textOf(root)}`);
        await click(found[index]);
      },
      async pressLabel(label) {
        const button = within(root, (candidate) => candidate.tag === "button" && textOf(candidate) === label).pop();
        if (!button) throw new Error(`no button "${label}" in: ${textOf(root)}`);
        await click(button);
      },
      async type(text) {
        const [field] = within(root, (candidate) => candidate.tag === "textarea");
        (field!.props["onUpdate:modelValue"] as (value: string) => void)(text);
        await settle();
      },
      async set(next) {
        Object.assign(props, next);
        await settle();
      },
      address: () => router.currentRoute.value.fullPath,
      async back() {
        router.back();
        await settle();
      },
      unmount: () => app.unmount(),
    };
  }

  return {
    load,
    mount,
    close: async () => {
      await server.close();
      rmSync(cacheDir, { recursive: true, force: true });
    },
  };
}
