import {
  createRouter,
  createWebHistory,
  type RouteRecordRaw,
} from "vue-router";
import { useAuthStore } from "@/stores/auth";
import { leavePage, setUnauthorizedListener } from "@/lib/api";
import { installSessionExpiry } from "./expiredSession";
import { installOrderEndings } from "./orderEndings";
import { installViewMemory } from "./viewMemory";
import { NAV } from "./nav";
import { concreteRoutes } from "./routeComponents";
import { WORKERS_REDIRECT_TO } from "@/views/platform/publishingModel";
import { legacyEvidenceQuery } from "@/views/platform/evidenceModel";
import { legacyPolicyQuery } from "@/views/networking/outboundPolicyModel";
import { landsOnSsoSecondFactor } from "@/views/auth/loginModel";
import {
  PLUGIN_VIEW_ROUTE_NAME,
  consoleScrollBehavior,
  trackPendingNavigation,
} from "./navigationState";

/**
 * Build the authenticated child routes from the nav IA so every NAV item has a
 * destination. "/" renders the real Overview; every other path renders the
 * shared PlaceholderView, receiving its title + section via route meta.
 */
const childRoutes: RouteRecordRaw[] = NAV.flatMap((section) =>
  section.items.map<RouteRecordRaw>((item) => {
    const component = concreteRoutes[item.name] ?? (() => import("@/views/PlaceholderView.vue"));
    if (item.path === "/") {
      return {
        path: "",
        name: item.name,
        component,
        meta: { title: item.title, section: section.title, scopes: item.scopes ?? [] },
      };
    }
    return {
      path: item.path.replace(/^\//, ""),
      name: item.name,
      component,
      meta: { title: item.title, section: section.title, scopes: item.scopes ?? [] },
    };
  }),
);

/**
 * Manual param routes that can't be derived from NAV (NAV has no params). The
 * meta shape mirrors the NAV-built siblings ({ title, section, scopes }) so the
 * guard's scope check and the breadcrumb logic keep working unchanged.
 */
const manualChildRoutes: RouteRecordRaw[] = [
  {
    path: "nodes/:id",
    name: "node-detail",
    component: () => import("@/views/fleet/NodeDetailView.vue"),
    meta: { title: "Node", section: "Fleet", scopes: ["node:read"] },
  },
  {
    // Deep-linkable single monitor. Reuses MonitoringView, which pre-selects the
    // :id and keeps the URL in sync as the operator switches monitors. The
    // "/monitoring" prefix keeps the Fleet → Monitoring nav item highlighted.
    path: "monitoring/:id",
    name: "monitor-detail",
    component: () => import("@/views/fleet/MonitoringView.vue"),
    meta: { title: "Monitoring", section: "Fleet", scopes: ["monitor:read"] },
  },
  {
    // One service (design 35 S4). The three parts are its id: the node, how it
    // runs, and the name, which has slashes for a Compose service or a user's
    // unit (components/services/serviceRoutes).
    path: "services/:node/:supervisor/:name+",
    name: "service-detail",
    component: () => import("@/views/platform/ServiceView.vue"),
    meta: { title: "Service", section: "Cloud Services", scopes: ["node:read"] },
  },
  {
    // The list of services moved up when a service got a page of its own. Its
    // filters and a link to one row (`services.row=`) are in the query.
    path: "platform/cloud",
    redirect: (to) => ({ path: "/services", query: to.query, hash: to.hash }),
  },
  {
    // Logs and Trace became one Evidence area with three layers. Old links and
    // bookmarks land on the layer and lens they meant, with their query intact
    // (evidenceModel.legacyEvidenceQuery).
    path: "platform/logs",
    redirect: (to) => ({ path: "/platform/evidence", query: legacyEvidenceQuery("logs", to.query) }),
  },
  {
    path: "platform/trace",
    redirect: (to) => ({ path: "/platform/evidence", query: legacyEvidenceQuery("trace", to.query) }),
  },
  {
    // Design 32 D3 renamed Network Policy to Outbound policy and Groups to
    // Node groups. Old links land on the new pages with their query; the
    // policy page's layers moved, so an old layer is translated
    // (outboundPolicyModel.legacyPolicyQuery).
    path: "network/policy",
    redirect: (to) => ({ path: "/network/outbound", query: legacyPolicyQuery(to.query), hash: to.hash }),
  },
  {
    path: "groups",
    redirect: (to) => ({ path: "/node-groups", query: to.query, hash: to.hash }),
  },
  {
    // KV and Static became one Store page with the kind in the query. Old
    // links keep working and keep the bucket they pointed at; kv is the
    // default kind, so it is the absence of the parameter.
    path: "platform/kv",
    redirect: (to) => ({ path: "/platform/store", query: to.query }),
  },
  {
    path: "platform/static",
    redirect: (to) => ({ path: "/platform/store", query: { ...to.query, kind: "static" } }),
  },
  {
    // Workers is gone: the server slice was deleted in a87 after confirming
    // nothing routed to it, and a scripted origin only comes back once a
    // non-console caller for it is named. The job it was reserved for was
    // "serve this content at a URL", which is Publishing, so that is where an
    // old bookmark lands. The marker in the query is what lets that page say
    // where the feature went instead of silently showing a different one.
    path: "platform/workers",
    redirect: () => ({ path: WORKERS_REDIRECT_TO.path, query: { ...WORKERS_REDIRECT_TO.query } }),
  },
  {
    // Users, Access Tokens and SSO became one Access page with a layer each
    // (design 23, section 4.6). Old links land on their layer, query intact.
    path: "settings/users",
    redirect: (to) => ({ path: "/settings/access", query: { ...to.query, view: "users" } }),
  },
  {
    path: "settings/tokens",
    redirect: (to) => ({ path: "/settings/access", query: { ...to.query, view: "tokens" } }),
  },
  {
    path: "settings/sso",
    redirect: (to) => ({ path: "/settings/access", query: { ...to.query, view: "sso" } }),
  },
  {
    // Plugin-contributed view (design-10). The route stays open (scopes: []) so a
    // wrong/insufficient scope renders a friendly "no access" panel inside the
    // page rather than a redirect; PluginView enforces the contribution's own
    // scopes (and the server re-checks them on every gateway call).
    path: "plugins/:pluginId/:route(.*)*",
    name: PLUGIN_VIEW_ROUTE_NAME,
    component: () => import("@/views/platform/PluginView.vue"),
    meta: { title: "Plugin", section: "Platform", scopes: [] },
  },
];

const routes: RouteRecordRaw[] = [
  {
    path: "/login",
    name: "login",
    component: () => import("@/views/auth/LoginView.vue"),
    meta: { public: true },
  },
  {
    path: "/",
    component: () => import("@/layout/AppLayout.vue"),
    children: [...childRoutes, ...manualChildRoutes],
  },
  { path: "/:pathMatch(.*)*", redirect: "/" },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: consoleScrollBehavior,
});

// First, before any other guard: the session guard below awaits, and a
// navigation waiting there must already count as pending (PluginFrameHost
// holds a plugin's page-state write until it ends).
trackPendingNavigation(router);

const chunkReloadKey = "lattice:chunk-reload-attempted";
let chunkReloadAttempted = false;

function isDynamicImportFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return [
    "Failed to fetch dynamically imported module",
    "Importing a module script failed",
    "error loading dynamically imported module",
    "Unable to preload CSS",
  ].some((needle) => message.includes(needle)) || /Loading chunk \d+ failed/i.test(message);
}

function safeInternalRedirect(value: unknown): string {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//")
    ? value
    : "/";
}

router.onError((error) => {
  if (!isDynamicImportFailure(error) || typeof window === "undefined") return;
  try {
    if (window.sessionStorage.getItem(chunkReloadKey) === "1") {
      window.sessionStorage.removeItem(chunkReloadKey);
      return;
    }
    window.sessionStorage.setItem(chunkReloadKey, "1");
  } catch {
    if (chunkReloadAttempted) return;
    chunkReloadAttempted = true;
  }
  window.location.reload();
});

router.afterEach(() => {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(chunkReloadKey);
  } catch {
    // Ignore storage errors.
  }
  chunkReloadAttempted = false;
});

// What waits for the second factor belongs to the page it was given on (router/orderEndings).
installOrderEndings(router, leavePage, typeof window === "undefined" ? undefined : window);

// An expired session goes to sign-in with the way back (router/expiredSession).
installSessionExpiry(router, useAuthStore, setUnauthorizedListener);

router.beforeEach(async (to) => {
  const auth = useAuthStore();
  // Straight back from SSO with a second factor still owed there is no session
  // to read yet (views/auth/loginModel); completing the factor reads it.
  if (!auth.ready && !landsOnSsoSecondFactor(to)) await auth.bootstrap();
  if (!to.meta.public && !auth.isAuthenticated) {
    return { name: "login", query: { redirect: to.fullPath } };
  }
  if (!to.meta.public && auth.principal?.mfa_required && to.name !== "settings-security") {
    return { name: "settings-security", query: { mfa: "required" } };
  }
  // A route outside the principal's scopes is not redirected: the shell
  // renders RouteDenied at the same address, naming the page and the scope
  // (router/accessModel). The server refuses the calls either way.
  if (to.name === "login" && auth.isAuthenticated) {
    if (auth.principal?.mfa_required) {
      return { name: "settings-security", query: { mfa: "required" } };
    }
    return { path: safeInternalRedirect(to.query.redirect) };
  }
});

// Each page lands on the view the operator left it in (router/viewMemory).
// Registered after the sign-in guard, so a redirect to sign-in wins.
installViewMemory(router, new Set(NAV.flatMap((section) => section.items.map((item) => item.path))));

export default router;
