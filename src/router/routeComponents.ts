/**
 * Which view answers each NAV destination.
 *
 * This lives apart from the router so it can be checked without booting Vue.
 * NAV is what builds the route table, so a view registered here with no NAV
 * entry is a feature nobody can reach: that is exactly how the agent-updates
 * page sat unreachable while its route, its view, and its translations all
 * existed. The test next door pins the two lists to each other.
 */
export const concreteRoutes: Record<string, () => Promise<unknown>> = {
  overview: () => import("@/views/OverviewView.vue"),
  nodes: () => import("@/views/fleet/NodesView.vue"),
  groups: () => import("@/views/fleet/GroupsView.vue"),
  map: () => import("@/views/fleet/MapView.vue"),
  inventory: () => import("@/views/fleet/InventoryView.vue"),
  graph: () => import("@/views/fleet/GraphView.vue"),
  upcoming: () => import("@/views/fleet/UpcomingView.vue"),
  monitoring: () => import("@/views/fleet/MonitoringView.vue"),
  approvals: () => import("@/views/operations/ApprovalsView.vue"),
  tasks: () => import("@/views/operations/TasksView.vue"),
  terminal: () => import("@/views/operations/TerminalView.vue"),
  audit: () => import("@/views/operations/AuditView.vue"),
  // Networking
  "network-outbound-policy": () => import("@/views/networking/PolicyView.vue"),
  "network-dns": () => import("@/views/networking/DnsView.vue"),
  "network-geo-routing": () => import("@/views/networking/GeoRoutingView.vue"),
  "network-ddns": () => import("@/views/networking/DdnsView.vue"),
  "network-ssh-guard": () => import("@/views/networking/SshGuardView.vue"),
  "network-tunnels": () => import("@/views/networking/TunnelsView.vue"),
  // Platform
  "platform-cloud-services": () => import("@/views/platform/CloudServicesView.vue"),
  "platform-plugins": () => import("@/views/platform/PluginsView.vue"),
  "platform-publishing": () => import("@/views/platform/PublishingView.vue"),
  "platform-store": () => import("@/views/platform/StoreView.vue"),
  "platform-evidence": () => import("@/views/platform/EvidenceView.vue"),
  "platform-notifications": () => import("@/views/platform/NotificationsView.vue"),
  "platform-webhooks": () => import("@/views/platform/WebhooksView.vue"),
  "platform-agent-updates": () => import("@/views/platform/AgentUpdatesView.vue"),
  "platform-system": () => import("@/views/platform/SystemView.vue"),
  // Settings
  "settings-security": () => import("@/views/settings/SecurityView.vue"),
  "settings-capabilities": () => import("@/views/settings/CapabilitiesView.vue"),
  "settings-access": () => import("@/views/settings/AccessView.vue"),
  "settings-appearance": () => import("@/views/settings/AppearanceView.vue"),
  "settings-about": () => import("@/views/settings/AboutView.vue"),
};

