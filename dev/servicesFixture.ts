/**
 * What GET /api/services answers in the services harness: 44 machines with
 * generic names and about 180 services, shaped after the fleet design 35
 * surveyed. It holds the rows the list has to survive:
 *
 *   batch-1   worker.service in a crash loop, about 140,000 restarts
 *   edge-03   a one-shot unit that failed with exit code 203
 *   app-2     a Compose service with 2 of 3 replicas running, and a failed container
 *   relay-2   a proxy pool listening on 25300-26365 (one range, not 1,066 ports)
 *   build-1   unit names long enough to break a narrow column
 *   edge-12   reported 6 hours ago: its services read "no recent report"
 *   app-3     its container source went quiet, the units did not
 *   store-1   a list cut short by the agent
 *   edge-13, edge-14   never reported (an agent older than v0.3.13)
 *   batch-3   does not report its services by its own setting
 *   app-6     an image that Docker names only by its id
 *   relay-3   a service with a thousand ports that do not join into ranges
 *   db-2      two Compose services called "web", and one that listens on two private addresses and has eight ports
 *
 * And what the query fields read: programs, `enabled` (yes, no, and static,
 * which is neither), a few restarts on a running unit, an image on a registry
 * with a port, and nginx outside the edge machines. The machines carry a tag
 * after their role, a place and a provider (machineFacts); the last ten have
 * no node record, so `tag:` does not know them.
 *
 * `?services=` picks the shape: prod (default), empty (machines report,
 * nothing but system parts runs), never (no machine has reported), many
 * (the rows three times over, for paging), healthy (nothing broken, every
 * machine reports). What was signed about the rows is in servicesLedger.ts.
 */
import { REACH_ORDER, parseListener, reachOfHost } from "@/components/services/serviceRosterModel";
import type { FleetService, ServiceCoverage, ServiceReport, SigningReport } from "@/lib/api/index";

import { baselineOf, pendingRecords, weigh, type SourceReason } from "./servicesLedger";

/** `?server=old`: the answers of a server from before signing. */
export const OLD_SERVER = new URLSearchParams(window.location.search).get("server") === "old";

const NOW = Date.now();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function ago(ms: number): string {
  return new Date(NOW - ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export const SERVICE_SHAPE = new URLSearchParams(window.location.search).get("services") ?? "prod";

/**
 * 44 machines, node_001 to node_044. The first 34 are also nodes of the fleet
 * fixture, so their pages open in this harness; the machines worth a page of
 * their own sit there: edge-12 (node_012), edge-13 (node_013), app-2
 * (node_024), app-3 (node_025), batch-1 (node_029), build-1 (node_032) and
 * store-1 (node_034).
 */
const MACHINE_NAMES = [
  ...Array.from({ length: 14 }, (_, i) => `edge-${String(i + 1).padStart(2, "0")}`),
  ...Array.from({ length: 8 }, (_, i) => `relay-${i + 1}`),
  ...Array.from({ length: 6 }, (_, i) => `app-${i + 1}`),
  ...Array.from({ length: 3 }, (_, i) => `batch-${i + 1}`),
  "build-1",
  "build-2",
  ...Array.from({ length: 3 }, (_, i) => `store-${i + 1}`),
  ...Array.from({ length: 4 }, (_, i) => `db-${i + 1}`),
  "host-1",
  "host-2",
  "host-3",
  "monitor-1",
];

export interface FixtureMachine {
  id: string;
  name: string;
}

/** What a node record says about a machine, by the role in its name. Invented. */
const PLACES = {
  edge: { country: "DE", region: "Hesse", city: "Frankfurt", provider: "Example Cloud" },
  relay: { country: "SG", region: "Singapore", city: "Singapore", provider: "Example Transit" },
  app: { country: "NL", region: "North Holland", city: "Amsterdam", provider: "Example Cloud" },
} as const;

export function machineFacts(name: string): { tags: string[]; group?: string; geo: { country: string; region: string; city: string; provider: string } } {
  const role = name.split("-")[0]!;
  return { tags: [role, ...(role === "edge" || role === "relay" ? ["public"] : ["internal"])], group: role === "edge" ? "grp_front" : role === "app" ? "grp_apps" : undefined, geo: PLACES[role as keyof typeof PLACES] ?? PLACES.app };
}

export const MACHINES: FixtureMachine[] = MACHINE_NAMES.map((name, index) => ({ id: `node_${String(index + 1).padStart(3, "0")}`, name }));

const NEVER = new Set(SERVICE_SHAPE === "healthy" ? [] : ["edge-13", "edge-14"]);
const STALE = new Set(SERVICE_SHAPE === "healthy" ? [] : ["edge-12"]);
const CONTAINERS_STALE = new Set(SERVICE_SHAPE === "healthy" ? [] : ["app-3"]);
const WITHHELD = new Set(SERVICE_SHAPE === "healthy" ? [] : ["batch-3"]);
const CUT = new Set(SERVICE_SHAPE === "healthy" ? [] : ["store-1"]);
const DOCKER = new Set(["db-2", "app-1", "app-2", "app-3", "app-4", "store-1", "host-1", "monitor-1", "build-1"]);

type Draft = Partial<FleetService> & { name: string };

function unit(name: string, over: Partial<FleetService> = {}): Draft {
  return { name, unit: name, supervisor: "systemd", origin: "local", local_name: name, exe: name.replace(/(@.*)?\.service$/, ""), enabled: "enabled", ...over };
}

function known(name: string, title: string, kind: string, category: string, over: Partial<FleetService> = {}): Draft {
  return unit(name, { title, kind, category, ...over });
}

const agent = () => known("lattice-agent.service", "Lattice agent", "lattice-agent", "lattice", { since: ago(41 * DAY) });
const sshd = () => known("ssh.service", "OpenSSH server", "sshd", "access", { origin: "package", exe: "sshd", ports: ["tcp/0.0.0.0:22", "tcp/[::]:22"], since: ago(63 * DAY) });
const nezha = () => known("nezha-agent.service", "Nezha agent", "nezha-agent", "monitoring", { since: ago(19 * DAY) });

/** Operating-system parts every machine has; left out unless the read asks for them. */
function systemParts(): Draft[] {
  return [
    known("systemd-journald.service", "System log", "system-log", "system", { system: true, origin: "package", since: ago(63 * DAY) }),
    known("systemd-logind.service", "systemd component", "systemd", "system", { system: true, origin: "package", since: ago(63 * DAY) }),
    known("systemd-timesyncd.service", "Clock synchronisation", "time-sync", "system", { system: true, origin: "package", since: ago(63 * DAY) }),
    known("dbus.service", "D-Bus", "dbus", "system", { system: true, origin: "package", since: ago(63 * DAY) }),
    known("cron.service", "Job scheduler", "cron", "system", { system: true, origin: "package", since: ago(63 * DAY) }),
    known("getty@tty1.service", "Login prompt", "getty", "system", { system: true, origin: "package", since: ago(63 * DAY) }),
    { name: "bash", title: "Login shell", kind: "shell", category: "system", system: true, supervisor: "process", exe: "bash", count: 2, since: ago(3 * HOUR), local_name: "1000/bash" },
  ];
}

function servicesOf(machine: string): Draft[] {
  const base = [agent(), sshd()];
  const [role, index = "1"] = machine.split("-");
  const n = Number(index) || 1;
  if (role === "edge") {
    return [
      ...base,
      nezha(),
      known("sing-box.service", "sing-box", "sing-box", "proxy", { ports: ["tcp/0.0.0.0:443", "udp/0.0.0.0:443", "tcp/127.0.0.1:9090"], since: ago((3 + n) * DAY) }),
      ...(n % 2 === 1 ? [known("dnsproxy.service", "DNS proxy", "dnsproxy", "dns", { ports: ["udp/0.0.0.0:53", "tcp/0.0.0.0:53", "tcp/0.0.0.0:853", "tcp/127.0.0.1:6060"], since: ago(12 * DAY) })] : []),
      ...(n % 3 === 0 ? [known("nginx.service", "nginx", "nginx", "web", { origin: "package", ports: ["tcp/0.0.0.0:80", "tcp/0.0.0.0:443", "tcp/[::]:80", "tcp/[::]:443"], since: ago(30 * DAY) })] : []),
      ...(n === 3
        ? [
            // A one-shot unit that failed: no process, and nothing restarts it.
            known("certbot-renew.service", "Certbot renewal", "certbot", "web", { origin: "package", health: "failed", active: "failed", sub: "failed", result: "exit-code", exit_code: 203, since: ago(2 * DAY), enabled: "static", exe: "certbot" }),
            // A packaged job at work: listed only now, and the server proposes nothing for it.
            unit("mirror-sync.service", { origin: "package", enabled: "static", ports: ["tcp/0.0.0.0:8123"], since: ago(20 * MINUTE) }),
            { name: "python3", title: "python3", supervisor: "process", exe: "python3", count: 3, ports: SERVICE_SHAPE === "healthy" ? ["tcp/0.0.0.0:8000"] : ["tcp/0.0.0.0:8000", "udp/0.0.0.0:47123"], since: ago(96 * DAY), local_name: "0/python3" },
          ]
        : []),
      ...(n === 7 || n === 9 ? [known("knockd.service", "Port knocking", "knockd", "security", { health: "stopped", active: "inactive", sub: "dead", enabled: "disabled" })] : []),
    ];
  }
  if (role === "relay") {
    return [
      ...base,
      nezha(),
      known("realm.service", "realm relay", "realm", "proxy", { restarts: n === 4 ? 12 : undefined, ports: [`tcp/0.0.0.0:${20000 + n}`, `tcp/0.0.0.0:${21000 + n}`], since: ago(8 * DAY) }),
      known("frps.service", "frp server", "frps", "network", { ports: ["tcp/0.0.0.0:7000", "tcp/127.0.0.1:7500"], udp_high: ["udp/0.0.0.0:51820"], since: ago(8 * DAY) }),
      ...(n === 2
        ? [
            // A proxy pool: a thousand listening ports the agent sends as one range.
            unit("proxy-pool.service", { category: "other", ports: ["tcp/127.0.0.1:25300-26365", "tcp/[::]:1080"], since: ago(5 * DAY) }),
          ]
        : []),
      // Every second port, so nothing joins into a range.
      ...(n === 3 ? [unit("port-farm.service", { ports: Array.from({ length: 1000 }, (_, i) => `tcp/0.0.0.0:${30001 + 2 * i}`), since: ago(5 * DAY) })] : []),
      ...(n === 5 ? [known("xray.service", "Xray", "xray", "proxy", { health: "failed", active: "failed", sub: "failed", result: "oom-kill" })] : []),
    ];
  }
  if (role === "app") {
    const compose = (project: string, service: string, image: string, over: Partial<FleetService> = {}): Draft => ({
      name: `${project}-${service}-1`,
      supervisor: "compose",
      compose_project: project,
      image,
      local_name: `${project}/${service}`,
      category: "other",
      since: ago(6 * DAY),
      ...over,
    });
    return [
      ...base,
      nezha(),
      known("docker.service", "Docker", "docker", "containers", { origin: "package", since: ago(40 * DAY) }),
      compose("shop", "web", n === 6 ? `sha256:${"4f".repeat(32)}` : "ghcr.io/example/shop-web:2026.12.3", { ports: n === 1 && SERVICE_SHAPE !== "healthy" ? ["tcp/0.0.0.0:8080", "tcp/0.0.0.0:18090"] : ["tcp/0.0.0.0:8080"] }),
      compose("shop", "db", "postgres:16", { title: "PostgreSQL", kind: "postgres", category: "database", ports: ["tcp/127.0.0.1:5432"] }),
      ...(n === 2
        ? [
            // Three containers, two running: the service still answers, and says how many are up.
            compose("shop", "worker", "ghcr.io/example/shop-worker:2026.12.3", { name: "worker", count: 2, replicas: 3 }),
            { name: "legacy-importer", supervisor: "container", image: "registry.example.org/tools/legacy-importer:7", local_name: "legacy-importer", health: "failed", active: "failed", sub: "exited", result: "exit-code", exit_code: 137 } as Draft,
          ]
        : []),
      ...(n === 1 ? [known("nginx.service", "nginx", "nginx", "web", { origin: "package", ports: ["tcp/0.0.0.0:80", "tcp/0.0.0.0:443"], since: ago(5 * HOUR) })] : []),
      ...(n === 5 ? [{ name: "importer", supervisor: "container", image: "registry.example.org:5000/tools/importer:7", local_name: "importer", ports: ["tcp/127.0.0.1:7001"], since: ago(20 * MINUTE) } as Draft] : []),
      ...(n === 4 ? [known("forgejo.service", "Forgejo", "forgejo", "app", { ports: ["tcp/127.0.0.1:3000", "tcp/0.0.0.0:2222", ...(SERVICE_SHAPE === "healthy" ? [] : ["tcp/0.0.0.0:18091"])], since: ago(20 * DAY) })] : []),
    ];
  }
  if (role === "db") {
    return [
      ...base,
      known("postgresql@16-main.service", "PostgreSQL", "postgres", "database", { origin: "package", ports: ["tcp/10.66.0.4:5432", "tcp/127.0.0.1:5432"], since: ago(52 * DAY), workload_id: `wl_pg_${n}` }),
      known("redis-server.service", "Redis", "redis", "database", { origin: "package", ports: ["tcp/127.0.0.1:6379"], since: ago(52 * DAY) }),
      known("node-exporter.service", "Node exporter", "node-exporter", "monitoring", { ports: ["tcp/100.64.0.7:9100"], since: ago(52 * DAY) }),
      // Two projects with a service of one name, and a program with more ports than a line holds, on two addresses of one kind.
      ...(n === 2
        ? ["shop", "admin"].map((project) => ({ name: "web", supervisor: "compose", compose_project: project, image: `ghcr.io/example/${project}-web:7`, local_name: `${project}/web`, ports: [`tcp/127.0.0.1:${project === "shop" ? 8081 : 8082}`], since: ago(4 * DAY) }) as Draft)
        : []),
      ...(n === 2 ? [unit("mail-stack.service", { ports: ["tcp/10.0.0.4:25", "tcp/10.0.0.5:25", "tcp/0.0.0.0:110", "tcp/0.0.0.0:143", "tcp/0.0.0.0:465", "tcp/0.0.0.0:587", "tcp/0.0.0.0:993", "tcp/127.0.0.1:10025"], since: ago(4 * DAY) })] : []),
    ];
  }
  if (role === "batch") {
    return [
      ...base,
      ...(n === 1
        ? [
            // A crash loop: no process at the moment of the scan, restarts counted by systemd and rounded by the agent.
            unit("worker.service", { health: "flapping", active: "activating", sub: "auto-restart", result: "exit-code", exit_code: 1, restarts: 140000 }),
          ]
        : [unit("worker.service", { since: ago(9 * DAY) })]),
      known("transit-worker.service", "Transit worker", "transit-worker", "app", { since: ago(9 * DAY) }),
    ];
  }
  if (role === "store") {
    return [
      ...base,
      known("docker.service", "Docker", "docker", "containers", { origin: "package", since: ago(40 * DAY) }),
      { name: "minio", supervisor: "container", image: "quay.io/minio/minio:RELEASE.2026-11-30T12-00-00Z", local_name: "minio", ports: ["tcp/0.0.0.0:9000", "tcp/127.0.0.1:9001"], since: ago(33 * DAY) },
      known("node-exporter.service", "Node exporter", "node-exporter", "monitoring", { ports: ["tcp/100.64.0.9:9100"], since: ago(33 * DAY) }),
    ];
  }
  if (machine === "build-1") {
    return [
      ...base,
      known("docker.service", "Docker", "docker", "containers", { origin: "package", since: ago(40 * DAY) }),
      // Names nobody chose with a table in mind.
      unit("actions-runner-organization-example-infrastructure-monorepo-linux-arm64-ephemeral-pool-07@3.service", { since: ago(2 * DAY) }),
      unit("actions-runner-organization-example-infrastructure-monorepo-linux-arm64-ephemeral-pool-07@4.service", { since: ago(2 * DAY) }),
      unit("log-collector.service", { ports: ["tcp/0.0.0.0:514", "udp/0.0.0.0:514"], truncated: true, since: ago(2 * DAY) }),
      {
        name: "buildkitd-rootless-cache-warmer-for-the-nightly-multi-arch-release-pipeline",
        supervisor: "container",
        image: "registry.internal.example.org/platform/build/buildkit-rootless-cache-warmer:v0.17.2-nightly.20261221",
        local_name: "buildkitd-rootless-cache-warmer-for-the-nightly-multi-arch-release-pipeline",
        ports: ["tcp/127.0.0.1:1234", "tcp/172.17.0.1:8125", "udp/172.17.0.1:8125", "tcp/0.0.0.0:5000", "tcp/0.0.0.0:5001", "tcp/[::]:5000"],
        truncated: true,
        since: ago(2 * DAY),
      },
    ];
  }
  if (machine === "build-2") return [...base, unit("gitea-runner.service", { since: ago(2 * MINUTE) })];
  if (machine === "monitor-1") {
    return [
      ...base,
      known("docker.service", "Docker", "docker", "containers", { origin: "package", since: ago(40 * DAY) }),
      known("prometheus.service", "Prometheus", "prometheus", "monitoring", { ports: ["tcp/127.0.0.1:9090"], since: ago(28 * DAY) }),
      known("grafana-server.service", "Grafana", "grafana", "monitoring", { origin: "package", ports: ["tcp/0.0.0.0:3000"], since: ago(28 * DAY) }),
      known("nezha-dashboard.service", "Nezha dashboard", "nezha-dashboard", "monitoring", { ports: ["tcp/0.0.0.0:8008"], since: ago(28 * DAY) }),
    ];
  }
  // The rest: a few machines of their own.
  return [
    ...base,
    known("tailscaled.service", "Tailscale", "tailscale", "network", { origin: "package", ports: ["udp/0.0.0.0:41641"], since: ago(14 * DAY) }),
    ...(machine === "host-1" ? [{ name: "syncthing.service", supervisor: "systemd-user", unit: "syncthing.service", local_name: "1000/syncthing.service", ports: ["tcp/192.168.1.20:8384", "tcp/0.0.0.0:22000"], since: ago(14 * DAY) } as Draft, { name: "syncthing.service", supervisor: "systemd-user", unit: "syncthing.service", local_name: "1001/syncthing.service", since: ago(14 * DAY) } as Draft] : []),
    ...(machine === "host-3" ? [known("AdGuardHome.service", "AdGuard Home", "adguardhome", "dns", { ports: ["udp/192.168.8.1:53", "tcp/192.168.8.1:53", "tcp/192.168.8.1:3000"], since: ago(14 * DAY) })] : []),
  ];
}

function finish(machine: FixtureMachine, draft: Draft): FleetService {
  const supervisor = draft.supervisor ?? "systemd";
  const quietContainer = CONTAINERS_STALE.has(machine.name) && (supervisor === "compose" || supervisor === "container");
  const stale = STALE.has(machine.name) || quietContainer;
  const local = draft.local_name ?? draft.unit ?? draft.name;
  const service: FleetService = {
    id: `service:${machine.id}/${supervisor}/${local}`,
    node_id: machine.id,
    node_name: machine.name,
    title: draft.name,
    kind: "",
    category: "other",
    system: false,
    health: "running",
    active: "active",
    sub: "running",
    ports: [],
    exposure: "none",
    ownership: "observed",
    observed_at: ago(quietContainer ? 26 * HOUR : stale ? 6 * HOUR : 40_000),
    expires_at: ago(quietContainer ? 25 * HOUR : stale ? 5 * HOUR : -50 * MINUTE),
    links: [],
    ...draft,
    balance: "undeclared",
    supervisor,
  };
  if (stale) {
    // An expired fact: the server clears the state and the ports with it.
    return { ...service, health: "unknown", active: undefined, sub: undefined, result: undefined, since: undefined, restarts: undefined, exit_code: undefined, ports: [], exposure: "unknown" };
  }
  // A service that does not run has no program.
  if (service.health === "stopped") service.exe = undefined;
  // As exposureOf does on the server: the widest address decides.
  const reaches = service.ports.map((port) => reachOfHost(parseListener(port)?.host ?? ""));
  const widest = REACH_ORDER.find((reach) => reaches.includes(reach));
  return { ...service, exposure: widest === "any" ? "public" : (widest ?? "none") };
}

function coverageOf(machines: FixtureMachine[], services: FleetService[]): ServiceCoverage[] {
  const out: ServiceCoverage[] = [];
  for (const machine of machines) {
    const own = services.filter((service) => service.node_id === machine.id);
    const containers = own.filter((service) => service.supervisor === "compose" || service.supervisor === "container").length;
    if (WITHHELD.has(machine.name)) {
      out.push({ node_id: machine.id, node_name: machine.name, source: "units", status: "withheld", services: 0 });
      continue;
    }
    if (NEVER.has(machine.name) || SERVICE_SHAPE === "never") {
      out.push({ node_id: machine.id, node_name: machine.name, source: "units", status: "never", services: 0 });
      continue;
    }
    out.push({
      node_id: machine.id,
      node_name: machine.name,
      source: "units",
      status: STALE.has(machine.name) ? "stale" : CUT.has(machine.name) ? "partial" : "fresh",
      observed_at: ago(STALE.has(machine.name) ? 6 * HOUR : 40_000),
      services: own.length - containers,
    });
    if (DOCKER.has(machine.name)) {
      out.push({
        node_id: machine.id,
        node_name: machine.name,
        source: "containers",
        status: STALE.has(machine.name) || CONTAINERS_STALE.has(machine.name) ? "stale" : "fresh",
        observed_at: ago(STALE.has(machine.name) ? 6 * HOUR : CONTAINERS_STALE.has(machine.name) ? 26 * HOUR : 40_000),
        services: containers,
      });
    }
  }
  return out;
}

/** Why the list of one source says nothing current, as the server words it. */
function sourceReason(coverage: readonly ServiceCoverage[]): SourceReason {
  return (nodeId, source) => {
    const own = coverage.filter((entry) => entry.node_id === nodeId);
    const status = own.find((entry) => entry.source === source)?.status;
    // A machine without Docker has no row for it.
    if (status === "fresh" || (!status && own.some((entry) => entry.status === "fresh"))) return undefined;
    if (status === "partial") return "list_cut";
    if (own.some((entry) => entry.status === "withheld")) return "withheld";
    return own.some((entry) => entry.status === "fresh" || entry.status === "partial") ? "source_silent" : "node_silent";
  };
}

function totalsOf(services: FleetService[]): SigningReport["totals"] {
  const totals: SigningReport["totals"] = { services: 0, running: 0, failed: 0, flapping: 0, stopped: 0, unknown: 0, loose: 0, system: 0, declared: 0, declared_unknown: 0, drifted: 0, gone: 0, returned: 0, undeclared: 0 };
  for (const service of services) {
    if (service.ownership === "declared") {
      totals.declared += 1;
      if (service.balance === "unknown") totals.declared_unknown += 1;
    }
    if (service.balance === "drifted" || service.balance === "gone" || service.balance === "returned" || (service.balance === "undeclared" && !service.system)) totals[service.balance] += 1;
    if (!OBSERVED.has(service.id)) continue; // signed and on no list: in no other number
    if (service.system) {
      totals.system += 1;
      continue;
    }
    totals.services += 1;
    if (service.supervisor === "process") totals.loose += 1;
    totals[service.health] += 1;
  }
  return totals;
}

function build(): FleetService[] {
  if (SERVICE_SHAPE === "never") return [];
  const out: FleetService[] = [];
  for (const machine of MACHINES) {
    if (NEVER.has(machine.name) || WITHHELD.has(machine.name)) continue;
    const drafts = SERVICE_SHAPE === "empty" ? systemParts() : [...servicesOf(machine.name), ...systemParts()];
    for (const draft of drafts) out.push(finish(machine, draft));
  }
  if (SERVICE_SHAPE === "healthy") return out.filter((service) => service.health === "running" || service.health === "stopped");
  if (SERVICE_SHAPE !== "many") return out;
  // The same rows three times, as two more sets of units per machine, to draw paging.
  return [1, 2, 3].flatMap((copy) => out.map((service) => (copy === 1 ? service : { ...service, id: `${service.id}#${copy}`, name: `${service.name}-${copy}`, title: service.kind ? service.title : `${service.title}-${copy}` })));
}

const ALL = build();
const OBSERVED = new Set(ALL.map((service) => service.id));

/** The row by its id, to change what runs while a dialog is open. */
export function rowOf(id: string): FleetService | undefined {
  return ALL.find((service) => service.id === id);
}

export function rowsOn(nodeId: string): FleetService[] {
  return ALL.filter((service) => service.node_id === nodeId);
}

/** The report as it was before signing: none of the new fields, and "declared" for a service that a workload record names. */
function olderReport(rows: readonly FleetService[], coverage: ServiceCoverage[], system: boolean): ServiceReport {
  const services = rows.map(({ balance: _balance, ...service }): FleetService => ({ ...service, ownership: service.workload_id || service.name === "lattice-agent.service" ? "declared" : "observed" }));
  const { declared: _declared, declared_unknown: _unknown, drifted: _drifted, gone: _gone, returned: _returned, undeclared: _undeclared, ...totals } = totalsOf(services);
  return { services: services.filter((service) => system || !service.system), coverage, totals };
}

/** GET /api/services, with the node, system and visibility narrowing the server applies. */
export function serviceReport(query: { node_id?: string; system?: 1 }, visible: (nodeId: string) => boolean): ServiceReport {
  const machines = MACHINES.filter((machine) => visible(machine.id) && (!query.node_id || machine.id === query.node_id));
  const ids = new Set(machines.map((machine) => machine.id));
  const coverage = coverageOf(machines, ALL);
  const reasonOf = sourceReason(coverage);
  const weighed = weigh(ALL, machines, reasonOf);
  if (OLD_SERVER) return olderReport(ALL.filter((service) => ids.has(service.node_id)), coverage, query.system === 1);
  return {
    services: weighed.filter((service) => query.system === 1 || !service.system || service.declaration),
    coverage,
    totals: totalsOf(weighed),
    baselines: machines.map((machine) => baselineOf(machine, weighed, reasonOf)),
    pending: pendingRecords(ids),
  };
}
