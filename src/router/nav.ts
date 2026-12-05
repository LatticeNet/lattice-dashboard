import {
  LayoutDashboard,
  Server,
  FolderTree,
  Globe,
  Boxes,
  Activity,
  ShieldCheck,
  ClipboardList,
  SquareTerminal,
  ScrollText,
  Network,
  Globe2,
  Route,
  RefreshCw,
  Cable,
  Blocks,
  Database,
  Waypoints,
  Bell,
  CalendarClock,
  KeyRound,
  Palette,
  Info,
  UserCog,
  SlidersHorizontal,
  CircleArrowUp,
  Cloud,
  Webhook,
  Radar,
  Gauge,
} from "lucide-vue-next";
import { UPCOMING_SCOPES } from "@/views/fleet/upcomingModel";

/** A single navigable destination in the sidebar. */
export type NavItem = {
  name: string;
  title: string;
  path: string;
  icon: any;
  scopes?: string[];
  /**
   * Set on a plugin's page. Its `title` is the manifest's, already user
   * facing, so it has no static i18n key; and where it sits in a console
   * section the row carries the plugin's mark.
   */
  plugin?: { id: string; name: string };
};

/** A labelled group of nav items. */
export type NavSection = {
  id: string;
  title: string;
  /**
   * Rail icon. The collapsed sidebar shows one control per section rather than
   * a flat wall of every destination, so each section needs a mark an operator
   * can aim at.
   */
  icon: any;
  items: NavItem[];
};

/**
 * Information architecture for the dashboard. `scopes` is the LEAST privilege
 * that should reveal an item; an empty array (or omitted) means always visible.
 */
export const NAV: NavSection[] = [
  {
    id: "overview",
    title: "Overview",
    icon: LayoutDashboard,
    items: [
      { name: "overview", title: "Overview", path: "/", icon: LayoutDashboard, scopes: [] },
    ],
  },
  {
    id: "fleet",
    title: "Fleet",
    icon: Server,
    items: [
      { name: "nodes", title: "Nodes", path: "/nodes", icon: Server, scopes: ["node:read"] },
      // Node groups (design 32 D3): the fleet-wide targeting primitive that
      // checks, outbound policy, security-group bindings and mesh membership
      // point at, so it stays under Fleet and lists its users. Formerly
      // Groups at /groups, which redirects here.
      { name: "groups", title: "Node groups", path: "/node-groups", icon: FolderTree, scopes: ["group:read"] },
      { name: "map", title: "Map", path: "/map", icon: Globe, scopes: ["node:read"] },
      { name: "inventory", title: "Inventory", path: "/inventory", icon: Boxes, scopes: ["inventory:read"] },
      // Universal asset, relation, drift, and multi-currency cost read
      // projection (Design 34, graph.db).
      { name: "graph", title: "Asset graph", path: "/graph", icon: Waypoints, scopes: ["node:read"] },
      // What runs out, across machine renewals, VPN users, shares and TLS
      // certificates. It sits beside Inventory because the list is about the
      // objects and their dates, and most of its rows are machine renewals;
      // Notifications is about how a message travels, and a reminder is only
      // one of the things it routes. The server hides and counts the rows a
      // session cannot read, so any one of the kinds' read scopes opens it.
      { name: "upcoming", title: "Upcoming", path: "/upcoming", icon: CalendarClock, scopes: UPCOMING_SCOPES },
      { name: "monitoring", title: "Monitoring", path: "/monitoring", icon: Activity, scopes: ["monitor:read", "monitor:admin"] },
    ],
  },
  {
    id: "cloud",
    title: "Cloud Services",
    icon: Cloud,
    items: [
      { name: "platform-cloud-services", title: "Cloud Services", path: "/platform/cloud", icon: Cloud, scopes: ["workload:read", "workload:admin", "node:read"] },
      // One page owns what URL content is visible at and who may read it, for
      // every origin, shares included: proxy:admin is what the server requires
      // on /api/subscription-shares.
      { name: "platform-publishing", title: "Publishing", path: "/platform/publishing", icon: Globe, scopes: ["kv:read", "static:read", "proxy:admin"] },
      // KV and Static are one kind-parameterised store on the server.
      { name: "platform-store", title: "Store", path: "/platform/store", icon: Database, scopes: ["kv:read", "kv:write", "static:read", "static:write"] },
    ],
  },
  {
    id: "operations",
    title: "Operations",
    icon: ClipboardList,
    items: [
      {
        name: "approvals",
        title: "Approvals",
        path: "/approvals",
        icon: ShieldCheck,
        scopes: ["network:plan", "netpolicy:admin", "node:admin", "dns:admin", "proxy:read", "tunnel:admin"],
      },
      { name: "tasks", title: "Tasks", path: "/tasks", icon: ClipboardList, scopes: ["task:read"] },
      { name: "terminal", title: "Terminal", path: "/terminal", icon: SquareTerminal, scopes: ["terminal:open"] },
      { name: "audit", title: "Audit", path: "/audit", icon: ScrollText, scopes: ["audit:read"] },
      { name: "platform-evidence", title: "Evidence", path: "/platform/evidence", icon: Waypoints, scopes: ["log:read", "log:admin"] },
    ],
  },
  {
    id: "networking",
    title: "Networking",
    icon: Network,
    // By layer (design 32 D3): the traffic filters first (Inbound firewall,
    // Outbound policy, then the WireGuard mesh; the two plugin pages are
    // placed around Outbound policy by navigationModel.OFFICIAL_PLUGIN_PAGES),
    // then naming services, then access.
    items: [
      // Formerly Network Policy at /network/policy, which redirects here.
      { name: "network-outbound-policy", title: "Outbound policy", path: "/network/outbound", icon: Network, scopes: ["netpolicy:read"] },
      { name: "network-dns", title: "Self-host DNS", path: "/network/dns", icon: Globe2, scopes: ["dns:admin"] },
      { name: "network-ddns", title: "DDNS", path: "/network/ddns", icon: RefreshCw, scopes: ["ddns:admin"] },
      { name: "network-geo-routing", title: "Geo-Routing", path: "/network/geo-routing", icon: Route, scopes: ["geo:read", "geo:admin"] },
      { name: "network-tunnels", title: "Tunnels", path: "/network/tunnels", icon: Cable, scopes: ["tunnel:admin"] },
      // Shrinking SSH exposure is a two-approval flow, so the page needs the
      // plan scope as well as the capability's own.
      { name: "network-ssh-guard", title: "SSH Guard", path: "/network/ssh-guard", icon: ShieldCheck, scopes: ["sshguard:admin"] },
    ],
  },
  {
    id: "platform",
    title: "Platform",
    icon: Blocks,
    items: [
      { name: "platform-plugins", title: "Plugins", path: "/platform/plugins", icon: Blocks, scopes: ["audit:read", "plugin:admin", "plugin:verify"] },
      { name: "platform-agent-updates", title: "Agent Updates", path: "/platform/agent-updates", icon: CircleArrowUp, scopes: ["node:admin"] },
      { name: "platform-notifications", title: "Notifications", path: "/platform/notifications", icon: Bell, scopes: ["notify:admin"] },
      { name: "platform-webhooks", title: "Webhooks", path: "/platform/webhooks", icon: Webhook, scopes: ["notify:admin"] },
      { name: "platform-system", title: "System", path: "/platform/system", icon: Gauge, scopes: ["*"] },
    ],
  },
  {
    id: "settings",
    title: "Settings",
    icon: SlidersHorizontal,
    items: [
      { name: "settings-security", title: "Security & 2FA", path: "/settings/security", icon: KeyRound, scopes: [] },
      // Fleet policy: which capabilities may act on nodes at all. node:read to
      // look, node:admin to change, so the entry appears for anyone who can see
      // the fleet and the page itself gates the switches.
      { name: "settings-capabilities", title: "Capability Gates", path: "/settings/capabilities", icon: ShieldCheck, scopes: ["node:read"] },
      // Users, Access Tokens and SSO are one page (design 23, section 4.6);
      // any of the three scopes opens it and each layer checks its own.
      { name: "settings-access", title: "Access", path: "/settings/access", icon: UserCog, scopes: ["user:admin", "token:admin", "oidc:admin"] },
      { name: "settings-appearance", title: "Appearance", path: "/settings/appearance", icon: Palette, scopes: [] },
      { name: "settings-about", title: "About", path: "/settings/about", icon: Info, scopes: [] },
    ],
  },
];

/**
 * Console sections that exist only for plugin pages placed in them
 * (navigationModel.OFFICIAL_PLUGIN_SECTIONS). They have no destinations of
 * their own, so they stay out of NAV, which builds the route table; the
 * sidebar and the palette create them when a page lands in one.
 */
export const PLUGIN_HOST_SECTIONS: NavSection[] = [
  { id: "vpn", title: "VPN", icon: Radar, items: [] },
];

/** The order sections appear in once plugin pages are placed: Substrate (Fleet) -> Cloud -> VPN -> Networking -> Governance (Operations, Platform, Settings). */
export const CONSOLE_SECTION_ORDER: readonly string[] = [
  "overview",
  "fleet",
  "cloud",
  "vpn",
  "networking",
  "operations",
  "platform",
  "settings",
];
