/**
 * Mounts the two pages that show the service list (design 35, slices S1 to S3)
 * inside the app's own providers, against the in-memory API in
 * ./servicesFakeApi.ts.
 *
 *   LATTICE_HARNESS=services LATTICE_HARNESS_PORT=5475 pnpm exec vite --config vite.harness.config.ts
 *   open http://127.0.0.1:5475/dev/services.html                   (Cloud Services)
 *   open http://127.0.0.1:5475/dev/services-node.html?id=node_024  (one node's Services layer)
 *   open http://127.0.0.1:5475/dev/services-home.html              (Home, whose incidents lead to those rows)
 *   open http://127.0.0.1:5475/dev/services-monitoring.html?view=incidents   (Monitoring's incident list)
 *
 * The switches are listed in servicesFakeApi.ts. Same shell as the other
 * harnesses: the view sits in the app's content measure without the sidebar
 * and the main is the only scroller. Routes the pages link to but this
 * harness does not render resolve to placeholders, so a link never throws.
 */
import { createApp, defineComponent, h } from "vue";
import { createPinia } from "pinia";
import { createRouter, createWebHistory, RouterView } from "vue-router";

import { i18n } from "@/i18n";
import { useAuthStore } from "@/stores/auth";
import { useThemeStore } from "@/stores/theme";
import OrderStepUp from "@/components/common/OrderStepUp.vue";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import CloudServicesView from "@/views/platform/CloudServicesView.vue";
import MonitoringView from "@/views/fleet/MonitoringView.vue";
import NodeDetailView from "@/views/fleet/NodeDetailView.vue";
import OverviewView from "@/views/OverviewView.vue";

import "@/style/app.css";

const Shell = defineComponent({
  name: "HarnessShell",
  render: () =>
    h(TooltipProvider, { delayDuration: 200 }, () => [
      h("main", { class: "h-full overflow-y-auto" }, [h("div", { class: "mx-auto w-full max-w-(--content-max)" }, [h(RouterView)])]),
      h(Toaster),
      // Asks only with ?stepup=1.
      h(OrderStepUp),
    ]),
});

function placeholder(name: string) {
  return defineComponent({
    name: `Harness${name.replace(/\W/g, "")}`,
    render: () => h("p", { class: "p-6 font-mono text-sm" }, `${name} (harness placeholder)`),
  });
}

const router = createRouter({
  history: createWebHistory("/dev/"),
  routes: [
    { path: "/services.html", name: "platform-cloud-services", component: CloudServicesView },
    { path: "/services-home.html", name: "overview", component: OverviewView },
    { path: "/services-monitoring.html", name: "monitoring", component: MonitoringView },
    { path: "/platform/cloud", redirect: (to) => ({ path: "/services.html", query: to.query }) },
    // NodeDetailView reads route.params.id, which an .html entry cannot carry. The node opens on its Services layer.
    {
      path: "/services-node.html",
      redirect: (to) => ({ name: "node-detail", params: { id: String(to.query.id ?? "node_024") }, query: { view: "services", ...to.query, id: undefined } }),
    },
    { path: "/nodes/:id", name: "node-detail", component: NodeDetailView },
    ...[
      ["nodes", "/nodes"],
      ["inventory", "/inventory"],
      ["upcoming", "/upcoming"],
      ["map", "/map"],
      ["approvals", "/approvals"],
      ["tasks", "/tasks"],
      ["audit", "/audit"],
      ["terminal", "/terminal"],
      ["network-ddns", "/network/ddns"],
      ["network-ssh-guard", "/network/ssh-guard"],
      ["platform-evidence", "/platform/evidence"],
      ["platform-agent-updates", "/platform/agent-updates"],
    ].map(([name, path]) => ({ path: path!, name: name!, component: placeholder(name!) })),
    { path: "/:rest(.*)", redirect: "/services.html" },
  ],
});

async function main() {
  const app = createApp(Shell);
  app.use(createPinia());
  app.use(i18n);
  useThemeStore().init();
  await useAuthStore().bootstrap();
  app.use(router);
  await router.isReady();
  app.mount("#app");
}

void main();
