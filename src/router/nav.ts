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
      // Subscription Shares is not an entry: a share is a Publishing record,
      // managed on that page's share lens (DESIGN-PROGRAM-2026-09 §9,
      // Decision A).
    ],
  },
  {
    id: "platform",
    title: "Platform",
    icon: Blocks,
    items: [
      { name: "platform-cloud-services", title: "Cloud Services", path: "/platform/cloud", icon: Cloud, scopes: ["workload:read", "workload:admin", "node:read"] },
      { name: "platform-plugins", title: "Plugins", path: "/platform/plugins", icon: Blocks, scopes: ["audit:read", "plugin:admin", "plugin:verify"] },
      // One page owns what URL content is visible at and who may read it, for
      // every origin, shares included: proxy:admin is what the server requires
      // on /api/subscription-shares. Each origin still enforces its own admin
      // scope, so this entry lists all of them rather than inventing a
      // publishing scope.
      { name: "platform-publishing", title: "Publishing", path: "/platform/publishing", icon: Globe, scopes: ["kv:read", "static:read", "proxy:admin"] },
      // KV and Static are one kind-parameterised store on the server: one
      // bucket record, one binding, one access-token type, one handler set
      // under /api/storage. The console split was cosmetic, so one entry owns
      // both with the kind in the URL, the way Evidence owns two lenses. Each
      // kind still enforces its own scope, so this lists all four rather than
      // inventing a storage scope. The old paths redirect with their query.
      { name: "platform-store", title: "Store", path: "/platform/store", icon: Database, scopes: ["kv:read", "kv:write", "static:read", "static:write"] },
      // Logs and the connection trace are one evidence surface at two levels
      // of structure: the raw sing-box line tail per source, and the
      // connection records assembled from the same store. One entry, two
      // lenses; the old paths redirect with their query intact.
      { name: "platform-evidence", title: "Evidence", path: "/platform/evidence", icon: Waypoints, scopes: ["log:read", "log:admin"] },
      { name: "platform-notifications", title: "Notifications", path: "/platform/notifications", icon: Bell, scopes: ["notify:admin"] },
      // Inbound webhooks are a source of notification events, not a second
      // delivery path, so they sit next to Notifications and share its scope:
      // an operator who can already route any event to any channel does not
      // need a second grant to author a source for one.
      { name: "platform-webhooks", title: "Webhooks", path: "/platform/webhooks", icon: Webhook, scopes: ["notify:admin"] },
      // The route and the view have existed since agent rollouts shipped; the
      // nav entry did not, and NAV is what builds the route table, so the whole
      // surface was unreachable in a running console.
      { name: "platform-agent-updates", title: "Agent Updates", path: "/platform/agent-updates", icon: CircleArrowUp, scopes: ["node:admin"] },
      // The control plane's own health and history (metrics.db): its host,
      // its process, its data files, how its plugins and routes perform.
      // The server answers only a full administrator ("*", no node
      // restriction), so the entry asks for "*" too; a node's history is on
      // the node's page for anyone who may read the node.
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

/** The order sections appear in once plugin pages are placed: VPN after Fleet. */
export const CONSOLE_SECTION_ORDER: readonly string[] = [
  "overview",
  "fleet",
  "vpn",
  "operations",
  "networking",
  "platform",
  "settings",
];
