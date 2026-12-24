/**
 * Self-host DNS, Tunnels and Geo-Routing fixtures for the netplat harness.
 *
 * Production on 2026-09-30 held 0 DNS deployments and 0 tunnels, which is
 * the default here. Geo-Routing's default is the one demo record the old dns
 * harness rendered (its count is not in FACTS).
 *
 *   ?dns=dense      the three rows the dns harness proved (dnsproxy watched on
 *                   [team-a]-DOOR-pro-harbor, unbound watched and drifted on
 *                   [team-a]-xenolith-jp-NAT, CoreDNS pending on
 *                   [Team-B]-STORE-DSL-VDS) plus a CoreDNS that failed to apply
 *                   and publish (invented)
 *   ?tunnels=dense  three tunnels (invented), one bound to the offline
 *                   [team-a]-homeserver and one to a node id the fleet lacks
 *   ?geo=empty      no routing; ?geo=dense adds a routing that applied and one
 *                   that failed (invented)
 *
 * Certificate dates are relative to now, so the expired and soon cases stay
 * expired and soon.
 */
import type { DNSDeploymentView, GeoRouting, GeoRoutingPlanView, MonitorView, TunnelView } from "@/lib/api/index";

import { DAY, HOUR, MINUTE, flags, iso, nodeByName } from "./netplatFixture";

const harbor = nodeByName("[team-a]-DOOR-pro-harbor");
const xenolith = nodeByName("[team-a]-xenolith-jp-NAT");
const store = nodeByName("[Team-B]-STORE-DSL-VDS");
const hetzner = nodeByName("[team-a]-harvest-fsn");

export const DNS_DEPLOYMENTS: DNSDeploymentView[] =
  flags.get("dns") === "dense"
    ? [
        {
          id: "dns_observed_harbor",
          name: "example public resolver",
          node_id: harbor.id,
          node_name: harbor.name,
          engine: "external",
          listen_port: 53,
          enable_udp: true,
          enable_tcp: true,
          exposure: "public",
          zones: [],
          hostname: "dns.example.org",
          listeners: [
            { protocol: "tcp", port: 53, process: "dnsproxy" },
            { protocol: "udp", port: 53, process: "dnsproxy" },
            { protocol: "tcp", port: 2053, process: "dnsproxy" },
            { protocol: "tcp", port: 8443, process: "dnsproxy" },
          ],
          cert_not_after: iso(47 * DAY),
          drift: { status: "ok", findings: [], reality_collected_at: iso(-4 * MINUTE) },
          publish_ipv4: false,
          publish_ipv6: false,
          has_credential: false,
          status: "observed",
          created_at: iso(-9 * DAY),
          updated_at: iso(-9 * DAY),
        },
        {
          id: "dns_observed_xenolith",
          name: "xenolith lan resolver",
          node_id: xenolith.id,
          node_name: xenolith.name,
          engine: "external",
          listen_port: 53,
          enable_udp: true,
          enable_tcp: true,
          exposure: "mesh",
          zones: [
            { suffix: "xenolith.example", mode: "forward", upstreams: ["10.10.0.1"] },
            { suffix: "ads.example", mode: "block" },
          ],
          hostname: "resolver.xenolith.example",
          listeners: [
            { protocol: "udp", port: 53, process: "unbound" },
            { protocol: "tcp", port: 53, process: "unbound" },
            { protocol: "tcp", port: 6053, process: "dnsproxy" },
          ],
          cert_not_after: iso(-12 * DAY),
          drift: {
            status: "drift",
            findings: [
              "tcp/6053 is not listening on [team-a]-xenolith-jp-NAT",
              "udp/53 on [team-a]-xenolith-jp-NAT is owned by dnsproxy, recorded as unbound",
            ],
            reality_collected_at: iso(-19 * MINUTE),
          },
          publish_ipv4: false,
          publish_ipv6: false,
          has_credential: false,
          status: "observed",
          created_at: iso(-3 * DAY),
          updated_at: iso(-3 * DAY),
        },
        {
          id: "dns_coredns_store",
          name: "lattice-internal",
          node_id: store.id,
          node_name: store.name,
          engine: "coredns",
          engine_version: "1.11.3",
          listen_port: 53,
          enable_udp: true,
          enable_tcp: true,
          exposure: "public",
          zones: [{ suffix: "lattice.internal", mode: "static", records: [{ name: "gate", type: "A", value: "10.20.0.1", ttl: 300 }] }],
          publish_ipv4: false,
          publish_ipv6: false,
          has_credential: false,
          status: "pending",
          created_at: iso(-2 * HOUR),
          updated_at: iso(-2 * HOUR),
        },
        {
          id: "dns_coredns_fsn",
          name: "edge-fsn",
          node_id: hetzner.id,
          node_name: hetzner.name,
          engine: "coredns",
          engine_version: "1.11.3",
          listen_port: 53,
          enable_udp: true,
          enable_tcp: false,
          exposure: "public",
          zones: [{ suffix: "edge.example.org", mode: "forward", upstreams: ["1.1.1.1", "8.8.8.8"] }],
          // Stored before the server refused this shape; the server flags it.
          open_resolver: true,
          hostname: "ns-fsn.example.org",
          publish_ipv4: true,
          publish_ipv6: true,
          has_credential: true,
          status: "failed",
          last_error: "apply: coredns -conf /etc/coredns/Corefile: plugin/forward: no nameservers found",
          last_published_at: iso(-6 * DAY),
          last_ipv4: "203.0.113.200",
          last_ipv6: "2001:db8:16::9",
          last_publish_error: "cloudflare: 403 Forbidden: Authentication error (code 10000)",
          created_at: iso(-30 * DAY),
          updated_at: iso(-1 * DAY),
        },
      ]
    : [];

export const MONITORS: MonitorView[] = [
  {
    id: "mon_tls_dns",
    name: "dns.example.org certificate",
    type: "tls",
    target: "dns.example.org:8443",
    interval_sec: 3600,
    timeout_sec: 10,
    threshold_days: 30,
    assign_all: false,
    enabled: true,
    created_at: iso(-6 * DAY),
    updated_at: iso(-6 * DAY),
  },
].filter(() => flags.get("dns") === "dense") as MonitorView[];

const homeserver = nodeByName("[team-a]-homeserver");

export const TUNNELS: TunnelView[] =
  flags.get("tunnels") === "dense"
    ? [
        {
          id: "tun_nas",
          name: "nas-web",
          node_id: nodeByName("[team-a]-nas-home").id,
          tunnel_id: "6f1c2d3e-4b5a-6978-8a9b-0c1d2e3f4a5b",
          credentials_file: "/etc/cloudflared/6f1c2d3e-4b5a-6978-8a9b-0c1d2e3f4a5b.json",
          ingress: [
            { hostname: "files.example.org", service: "http://localhost:8088" },
            { hostname: "photos.example.org", service: "http://localhost:2342", path: "/share" },
          ],
          created_at: iso(-20 * DAY),
          updated_at: iso(-20 * DAY),
        },
        {
          id: "tun_home",
          name: "homeserver-ssh",
          node_id: homeserver.id,
          tunnel_id: "home-ssh",
          ingress: [{ hostname: "ssh-home.example.org", service: "ssh://localhost:22" }],
          created_at: iso(-11 * DAY),
          updated_at: iso(-11 * DAY),
        },
        {
          id: "tun_gone",
          name: "old-grafana",
          node_id: "node_retired_7k2",
          tunnel_id: "grafana-old",
          ingress: [{ hostname: "grafana.example.org", service: "http://localhost:3000" }],
          created_at: iso(-90 * DAY),
          updated_at: iso(-90 * DAY),
        },
      ]
    : [];

const GEO_MODE = flags.get("geo");

export const GEO_ROUTINGS: GeoRouting[] =
  GEO_MODE === "empty"
    ? []
    : [
        {
          id: "geo_demo_preview",
          name: "demo-geo-preview",
          hostname: "demo-geo.invalid",
          node_ids: [nodeByName("[Team-B]-DOOR-1").id, nodeByName("[Team-B]-Harvest-FSN").id, nodeByName("[team-a]-api-tokyo").id, nodeByName("[team-a]-log-sgp").id],
          dns_node_ids: [store.id],
          ttl: 60,
          strategy: "geoip",
          status: "configured",
          last_applied_at: "0001-01-01T00:00:00Z",
          created_at: iso(-40 * MINUTE),
          updated_at: iso(-40 * MINUTE),
        },
        ...(GEO_MODE === "dense"
          ? [
              {
                id: "geo_apex",
                name: "apex-edge",
                hostname: "edge.example.org",
                node_ids: [harbor.id, nodeByName("[team-a]-harvest-hel").id, nodeByName("[team-a]-api-tokyo").id],
                dns_node_ids: [hetzner.id],
                ttl: 60,
                strategy: "geoip",
                status: "configured",
                last_rendered_sha: "c0ffee1234",
                last_applied_at: iso(-2 * DAY),
                created_at: iso(-12 * DAY),
                updated_at: iso(-2 * DAY),
              },
              {
                id: "geo_cdn",
                name: "cdn-failover",
                hostname: "cdn.example.org",
                node_ids: [nodeByName("[team-a]-video-syd").id, homeserver.id],
                dns_node_ids: [hetzner.id],
                ttl: 30,
                strategy: "all-healthy",
                status: "error",
                last_error: "render: no participating node has a public IP and reports online",
                last_applied_at: "0001-01-01T00:00:00Z",
                created_at: iso(-5 * DAY),
                updated_at: iso(-3 * HOUR),
              },
            ]
          : []),
      ];

export function geoPlan(id: string): GeoRoutingPlanView {
  const routing = GEO_ROUTINGS.find((entry) => entry.id === id) ?? GEO_ROUTINGS[0]!;
  return {
    geo_routing_id: routing.id,
    hostname: routing.hostname,
    strategy: routing.strategy,
    sha256: "b41f0e5025e19eebccb96b9a7b54bba6bf8daeb3ae264d5809b6aa9fdf4939d9",
    warnings: [`no self-host DNS deployment runs on ${store.name}, so nothing would load this zone today`],
    continent_choice: { AS: "[team-a]-api-tokyo", EU: "[Team-B]-Harvest-FSN", NA: "[Team-B]-DOOR-1", OC: "[team-a]-log-sgp" },
    config: `${routing.hostname} {\n    geoip /etc/coredns/GeoLite2-City.mmdb\n    metadata\n}\n`,
  };
}
