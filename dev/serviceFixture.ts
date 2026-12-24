/**
 * What GET /api/services/item and /index answer in the service harness (design
 * 35, slice S4): exactly the JSON of the contract, sections 2 and 10, with the
 * rows and signatures of dev/servicesFixture.ts and dev/servicesLedger.ts, so
 * the dialogs sign what the page shows. All names are invented.
 *
 * `?state=` picks what the page has to survive (STATES below says what each one
 * is), `?shape=long` its longest texts, `?service=<id>` any other row. The
 * services that a path or a list leads to answer as well, in their plain state.
 */
import type { FleetService, Incident, ServiceCheck, ServiceFirewallListener, ServiceFirewallRule, ServiceHop, ServiceIndex, ServiceItem, ServicePath, ServiceTrial } from "@/lib/api/index";
import { parseListener, signedNames } from "@/components/services/serviceRosterModel";

import { ME } from "./guardServer";
import { declare, retire, signAs } from "./servicesLedger";
import { rowOf, serviceReport } from "./servicesFixture";
import { SWITCHES } from "./serviceSwitches";

export const STATE = SWITCHES.get("state") ?? "ok";
export const LONG = SWITCHES.get("shape") === "long";

/** Every state with what it shows. The harness page lists them. */
export const STATES: Readonly<Record<string, string>> = {
  ok: "every section has something: a server that reads nginx and no DNS",
  cloudflare: "the same with the Cloudflare import: records, proxied names, Access, a tunnel",
  ends: "one path for each way to stop: at the machine, outside, nowhere, not known",
  none: "every section is known to be empty",
  unseen: "nothing found, and nothing proves that there is nothing: what most services answer",
  not_known: "every section is not known, each with its reason",
  refused: "an account that may read the node and nothing else",
  confined: "an account that reads some machines only: checks and incidents may hide something",
  codes: "codes this console has no words for, everywhere",
  old: "sources that are hours old, and rules the machine did not confirm",
  open: "ports beyond the machine: rules, none, the default, the SSH gate, and tables of others",
  unconfirmed: "the same rules, and the machine has not confirmed them: what they would do, not what it does",
  unmanaged: "a machine whose firewall Lattice does not manage",
  container: "a container, where the firewall may not hold",
  proxy: "sing-box: VPN lines from other machines, a forwarded port, a hidden machine",
  front: "nginx itself: what it reaches",
  sshd: "SSH, behind the gate",
  unsigned: "nobody signed it",
  drifted: "it changed since it was signed",
  returned: "it was retired, and it runs",
  retired: "it was retired and is stopped: nothing is compared with what was signed",
  gone: "signed, and the machine no longer has it",
  silent: "its machine stopped reporting",
  incident: "three incidents: the service, its certificate (acknowledged) and a check",
  moving: "each read, every half minute, adds or takes away an incident and a path",
  loading: "the answer takes a minute",
  failed: "the read fails",
  stale: "the first read lands, and every later one fails",
  missing: "the server has no such service",
  lost: "the first read lands, and half a minute later the service is gone or this account lost it: dimmed, and nothing can be signed",
  vanished: "the same as lost, by its first name",
  trial_pending: "a /run drop-in trial waiting on human approval",
  trial_active: "an active /run drop-in trial with a live countdown and loopback check",
  trial_reverted: "a /run trial that auto-reverted after a loopback check failure",
  trial_failed: "a /run trial whose preflight or start failed",
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ago = (ms: number): string => new Date(Date.now() - ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const ahead = (ms: number): string => ago(-ms);

/* ----------------------------------- rows ---------------------------------- */

/** Turns a row of the list's fixture into another service, in place, so the ledger finds it under its new id. */
function become(id: string, next: Partial<FleetService> & { local_name: string }): string {
  const row = rowOf(id);
  if (!row) throw new Error(`harness: no row ${id}`);
  const supervisor = next.supervisor ?? row.supervisor;
  Object.assign(row, { unit: supervisor === "systemd" ? next.local_name : undefined, workload_id: undefined }, next, { supervisor, id: `service:${row.node_id}/${supervisor}/${next.local_name}` });
  return row.id;
}

const PORTS = Array.from({ length: 38 }, (_, index) => `tcp/0.0.0.0:${20001 + 3 * index}`);
const LONG_V6 = "tcp/[2001:db8:85a3:8d3:1319:8a2e:370:7348]:8443";
/** 120 characters. */
const LONG_UNIT = `${"notification-gateway-for-the-example-organization-europe-west-production-tenant-with-a-very-long-identifier-0001".slice(0, 112)}.service`;
const LONG_PROJECT = "example-organization-internal-platform-notification-gateway-production-europe-west";

export const BARK = become("service:node_001/systemd/dnsproxy.service", { name: "bark-server.service", local_name: "bark-server.service", title: "Bark", kind: "bark", category: "app", exe: "bark-server", ports: ["tcp/127.0.0.1:7001"], exposure: "local", since: ago(41 * DAY), usage: { cpu_percent: 0.42, mem_bytes: 28_311_552, io_bps: 1536, at: ago(2 * MINUTE) } });
export const NGINX = become("service:node_001/systemd/nezha-agent.service", { name: "nginx.service", local_name: "nginx.service", title: "nginx", kind: "nginx", category: "web", exe: "nginx", origin: "package", ports: ["tcp/0.0.0.0:80", "tcp/0.0.0.0:443", "tcp/[::]:443"], exposure: "public", since: ago(30 * DAY) });
const SSHD = "service:node_001/systemd/ssh.service";
const SING_BOX = "service:node_001/systemd/sing-box.service";
const LONG_ID = LONG
  ? become("service:node_016/systemd/frps.service", { name: LONG_UNIT, local_name: LONG_UNIT, title: LONG_UNIT, kind: "", category: "app", exe: "notification-gateway-europe-west", ports: [...PORTS, LONG_V6, "tcp/127.0.0.1:7001"], udp_high: undefined, exposure: "public", since: ago(8 * DAY) })
  : "";
const LONG_COMPOSE = LONG
  ? become("service:node_023/compose/shop/web", { name: `${LONG_PROJECT}-api-gateway-1`, title: `${LONG_PROJECT}-api-gateway-1`, supervisor: "compose", compose_project: LONG_PROJECT, local_name: `${LONG_PROJECT}/api-gateway`, image: `registry.internal.example.org:5000/platform/notifications/${LONG_PROJECT}:2026.12.3-rc.4` })
  : "";
const rowsNow = (): FleetService[] => serviceReport({ system: 1 }, () => true).services;

function pick(): string {
  const asked = SWITCHES.get("service");
  if (asked === "compose" && LONG) return LONG_COMPOSE;
  if (asked) return asked;
  if (LONG) return LONG_ID;
  switch (STATE) {
    case "container":
      return "service:node_023/compose/shop/web";
    case "proxy":
      return SING_BOX;
    case "front":
    case "open":
    case "unconfirmed":
    case "unmanaged":
      return NGINX;
    case "sshd":
      return SSHD;
    case "silent":
      return "service:node_012/systemd/nginx.service";
    case "gone":
      return rowsNow().find((row) => row.balance === "gone")?.id ?? BARK;
    default:
      return BARK;
  }
}
/** The service that the address of the harness opens. */
export const SERVICE = pick();

/** Signs the row as it is, so what is changed after it differs from its signature. */
function sign(id: string): void {
  const row = rowsNow().find((entry) => entry.id === id);
  if (row?.signable && row.observed_hash && !row.declaration) declare([{ id, observed_hash: row.observed_hash }], "Push messages for the phones. Keep it on loopback.");
}
signAs(ME);
// With `?sign=` the answers to a signature are what is tried, so the service opens without one.
if (!["unsigned", "gone", "silent"].includes(STATE) && !SWITCHES.has("sign")) sign(SERVICE);
if (STATE === "drifted") {
  const row = rowOf(SERVICE)!;
  Object.assign(row, { ports: ["tcp/0.0.0.0:7001", "tcp/0.0.0.0:7002"], exposure: "public", exe: "bark-server-next" });
}
if ((STATE === "returned" || STATE === "retired") && !SWITCHES.has("sign")) retire(SERVICE, "Moved to another machine.");
if (STATE === "retired") Object.assign(rowOf(SERVICE)!, { health: "stopped", active: "inactive", sub: "dead", ports: [], exposure: "none", exe: "bark-server-next" });

/* ----------------------------------- paths --------------------------------- */

const seenNow = () => ago(40_000);
const machineOf = (row: FleetService, over: Partial<ServiceHop> = {}): ServiceHop => ({ kind: "machine", id: row.node_id, label: row.node_name, reason: "dns_not_read", ...over });
const nginxHop = (over: Partial<ServiceHop> = {}): ServiceHop => ({ kind: "service", id: NGINX, label: "nginx", listen: "443", how: "configured", at: seenNow(), ...over });
function selfHop(row: FleetService, over: Partial<ServiceHop> = {}): ServiceHop {
  const port = parseListener(row.ports[0] ?? "")?.first;
  return { kind: "service", id: row.id, port, how: "configured", at: seenNow(), ...over };
}
const cloudflare = (minutes = 6): Partial<ServiceHop> => ({ reason: undefined, how: "cloudflare", at: ago(minutes * MINUTE) });

const configuredPath = (row: FleetService, name: string): ServicePath => ({ name, end: "service", hops: [{ kind: "name", label: name }, machineOf(row), ...(row.id === NGINX ? [] : [nginxHop()]), selfHop(row, row.id === NGINX ? { port: undefined, listen: "443" } : {})] });

function cloudflarePaths(row: FleetService): ServicePath[] {
  return [
    { name: "push.example.org", end: "service", doubt: ["proxied"], hops: [{ kind: "name", label: "push.example.org", record: "A", proxied: true, access: { state: "not_known", reason: "permission" } }, machineOf(row, cloudflare()), nginxHop(), selfHop(row)] },
    { name: "bark.example.org", end: "service", hops: [{ kind: "name", label: "bark.example.org", record: "CNAME", proxied: false, access: { state: "no_effect" } }, machineOf(row, cloudflare()), nginxHop(), selfHop(row)] },
    { name: "notify.example.net", end: "service", doubt: ["proxied"], hops: [{ kind: "name", label: "notify.example.net", record: "CNAME", proxied: true, access: { state: "app", app: "Phones", host: "notify.example.net", decisions: ["allow"] } }, { kind: "tunnel", id: "tunnel_a1", label: "edge tunnel", ...cloudflare() }, machineOf(row, cloudflare()), selfHop(row, cloudflare())] },
  ];
}

function endPaths(row: FleetService): ServicePath[] {
  const start = (name: string, ...more: ServiceHop[]): ServiceHop[] => [{ kind: "name", label: name, record: "A", proxied: false }, ...more];
  return [
    { name: "machine.example.org", end: "machine", reason: "no_rule", hops: start("machine.example.org", machineOf(row, cloudflare())) },
    { name: "elsewhere.example.org", end: "outside", reason: "address_unknown", hops: start("elsewhere.example.org") },
    { name: "old.example.org", end: "nowhere", reason: "tunnel_down", hops: start("old.example.org", { kind: "tunnel", id: "tunnel_b2", label: "retired tunnel", ...cloudflare() }) },
    { name: "moved.example.org", end: "nowhere", reason: "address_released", hops: start("moved.example.org") },
    { name: "shared.example.org", end: "not_known", reason: "address_shared", hops: start("shared.example.org") },
    { name: "private.example.org", end: "not_known", hops: start("private.example.org", { kind: "hidden" }) },
    { name: "push.example.org", end: "service", doubt: ["front_not_running"], hops: start("push.example.org", machineOf(row, cloudflare()), nginxHop(), selfHop(row)) },
  ];
}

/* ---------------------------------- the rest ------------------------------- */

const RULES: ServiceFirewallRule[] = [
  ...(STATE === "proxy" ? [{ id: "rule_all", action: "deny", protocol: "any", remote: "198.51.100.0/24" }] : []),
  { id: "rule_web", action: "allow", protocol: "tcp", ports: ["443"], remote: "any", group: { id: "sg_web", name: "Web servers" }, comment: "HTTPS from everywhere" },
  { id: "rule_lan", action: "deny", protocol: "any", ports: ["443", "8443-8450"], remote: "203.0.113.0/24" },
  { action: "allow", protocol: "udp", ports: ["443", "8443-8450"], remote: "withheld" },
];

/** As the server does: a rule stands under a listener when its protocol and one of its ports fit. A rule without ports is for all of them. */
function meets(rule: ServiceFirewallRule, listener: NonNullable<ReturnType<typeof parseListener>>): boolean {
  const ports = (rule.ports ?? []).map((range) => range.split("-").map(Number));
  return (rule.protocol === "any" || rule.protocol === listener.proto) && (!ports.length || ports.some(([from = 0, to = from]) => from <= listener.last && listener.first <= to));
}

function listenersOf(row: FleetService, managed: boolean, container: boolean): ServiceFirewallListener[] {
  return row.ports.map((listen): ServiceFirewallListener => {
    const listener = parseListener(listen);
    if (container) return { listen, applies: "not_known", reason: "container", rules: [] };
    if (listener?.host === "127.0.0.1") return { listen, applies: "no", reason: "loopback", rules: [] };
    if (!managed) return { listen, applies: "not_known", reason: "not_managed", rules: [] };
    return { listen, applies: "yes", rules: listener ? RULES.filter((rule) => meets(rule, listener)) : [] };
  });
}

const CERTIFICATE = { id: "cert:node_001/lineage/certbot/push.example.org", names: ["push.example.org", "bark.example.org"], not_after: ahead(62 * DAY), renewal: { manager: "certbot", scheduled: true }, used_by: NGINX, port: 443, current: true, how: "seen", at: ago(6 * MINUTE), within_s: 21600 };
const CHECKS: ServiceCheck[] = [
  { id: "monitor_x1", name: "Push", type: "http", target: "https://push.example.org/ping", matched: "name", up: true, at: ago(50_000) },
  { id: "monitor_x2", name: "Push, port", type: "tcp", target: "198.51.100.7:443", matched: "port", up: false, at: ago(3 * MINUTE) },
  { id: "monitor_x3", name: "Push from relay-2", type: "http", target: "https://bark.example.org/healthz", matched: "name" },
];

function incidents(row: FleetService): Incident[] {
  const base = { node_id: row.node_id, node_name: row.node_name, subject_kind: "service", subject_id: row.id, subject: `${row.name} on ${row.node_name}`, severity: "warning" };
  return [
    { ...base, id: "inc_s4a", key: `service.crash_loop/${row.id}`, kind: "service.crash_loop", state: "open", advice: "crash_loop", restarts: 1200, opened_at: ago(14 * MINUTE) },
    { ...base, id: "inc_s4b", key: `cert.renewal_failing/${row.id}`, kind: "cert.renewal_failing", state: "acknowledged", subject_kind: "certificate", subject_id: CERTIFICATE.id, subject: `Certificate push.example.org on ${row.node_name}`, advice: "renewal_failed", days_left: 9, opened_at: ago(2 * DAY) },
    { id: "inc_s4c", key: `monitor.down/${row.node_id}`, kind: "monitor.down", state: "open", severity: "critical", monitor_id: "monitor_x2", node_id: row.node_id, node_name: row.node_name, subject: `Push, port on ${row.node_name}`, title: "Monitor failing", opened_at: ago(3 * MINUTE) },
  ];
}

const VISIBLE = { reached: ["clients", "other_fronts"], reaches: ["outgoing"], firewall: ["provider_firewall"] };

/** The plain answer for a row: what a server of part 1 says about it. */
function plain(row: FleetService): ServiceItem {
  const fronted = row.id === BARK || row.id === NGINX;
  const container = row.supervisor === "compose" || row.supervisor === "container";
  const silent = row.health === "unknown";
  const coverage = serviceReport({ node_id: row.node_id }, () => true).coverage.map(({ source, status, observed_at }) => ({ source, status, observed_at }));
  const why = silent ? "node_silent" : "not_visible";
  return {
    as_of: ago(0),
    service: row,
    coverage,
    reached_by: fronted ? { state: "ok", paths: ["push.example.org", "bark.example.org"].map((name) => configuredPath(row, name)), machines: [], forwards: [], not_visible: VISIBLE.reached } : { state: "not_known", reason: why, not_visible: VISIBLE.reached },
    reaches: row.id === NGINX ? { state: "ok", items: [{ kind: "service", id: BARK, label: "Bark", port: 7001, how: "configured", at: seenNow() }], not_visible: VISIBLE.reaches } : { state: "not_known", reason: why, not_visible: VISIBLE.reaches },
    certificates: fronted ? { state: "ok", items: [CERTIFICATE] } : { state: "not_known", reason: silent ? "node_silent" : "no_use_seen" },
    firewall: silent ? { state: "not_known", reason: "node_silent" } : row.ports.length ? { state: "ok", managed: true, default: "drop", confirmed_at: ago(5_000), not_visible: VISIBLE.firewall, listeners: listenersOf(row, true, container) } : { state: "none" },
    ssh_gate: row.kind === "sshd" ? { state: "ok", ports: [22], how: "stated", confirmed_at: ago(5_000) } : { state: "none" },
    machine: { node_id: row.node_id, name: row.node_name, online: !silent, services: silent ? undefined : 31, cost: { state: "ok", monthly_cents: 500, currency: "USD", next_renewal: ahead(18 * DAY).slice(0, 10), how: "stated" } },
    checks: fronted ? { state: "ok", items: CHECKS } : { state: "none" },
    incidents: { state: "none" },
  };
}

const refused = (scope: string) => ({ state: "refused", scope });
const notKnown = (reason?: string) => ({ state: "not_known", reason });

/** What the switch changes on the service that the harness opens. */
function inState(item: ServiceItem, reads: number): ServiceItem {
  const row = item.service;
  const machine = item.machine!;
  switch (STATE) {
    case "cloudflare":
      return { ...item, reached_by: { ...item.reached_by!, state: "ok", paths: cloudflarePaths(row) } };
    case "ends":
      return { ...item, reached_by: { ...item.reached_by!, state: "ok", paths: endPaths(row) } };
    case "none":
      return { ...item, service: { ...row, ports: [], exposure: "none" }, reached_by: { state: "none" }, reaches: { state: "none" }, certificates: { state: "none" }, firewall: { state: "none" }, ssh_gate: { state: "none" }, checks: { state: "none" }, incidents: { state: "none" }, machine: { ...machine, cost: { state: "none", reason: "free" } } };
    case "unseen":
      return { ...item, reached_by: { ...notKnown("not_visible"), not_visible: VISIBLE.reached }, reaches: { ...notKnown("not_visible"), not_visible: VISIBLE.reaches }, certificates: notKnown("no_use_seen"), checks: { state: "none" }, machine: { ...machine, cost: notKnown("not_entered") } };
    case "not_known":
      return { ...item, reached_by: notKnown("node_silent"), reaches: notKnown(), certificates: notKnown("no_use_seen"), firewall: notKnown("rules_do_not_compile"), ssh_gate: notKnown("gate_ports_unknown"), checks: notKnown("dns_not_read"), incidents: notKnown("confined"), machine: { ...machine, services: undefined, cost: notKnown("no_renewal_period") } };
    case "refused":
      return { ...item, firewall: refused("netguard:read"), ssh_gate: refused("sshguard:read"), checks: refused("monitor:read"), incidents: refused("monitor:read"), reached_by: refused("node:read"), reaches: refused("node:read"), certificates: refused("node:read"), machine: { ...machine, cost: refused("inventory:read") } };
    case "confined":
      return { ...item, reached_by: { ...item.reached_by!, paths: [{ ...configuredPath(row, "push.example.org"), hops: [{ kind: "name", label: "push.example.org" }, { kind: "hidden" }, selfHop(row)] }], not_visible: [...VISIBLE.reached, "vpn_lines", "list_cut"] }, checks: notKnown("confined"), incidents: notKnown("confined") };
    case "codes":
      return {
        ...item,
        reached_by: { state: "ok", paths: [{ name: "push.example.org", end: "a_new_end", reason: "a_new_reason", doubt: ["a_new_doubt"], hops: [{ kind: "name", label: "push.example.org", record: "SVCB", access: { state: "a_new_access" } }, { kind: "a_new_kind", label: "something new", how: "a_new_source", at: seenNow() }, machineOf(row, { reason: "a_new_reason" })] }], not_visible: ["clients", "a_new_blind_spot"] },
        reaches: { state: "a_new_state" },
        certificates: notKnown("a_new_reason"),
        firewall: { state: "ok", managed: true, default: "a_new_default", listeners: [{ listen: row.ports[0]!, applies: "a_new_answer", reason: "a_new_reason" }] },
        ssh_gate: notKnown("a_new_reason"),
        checks: { state: "ok", items: [{ ...CHECKS[0]!, matched: "a_new_match" }] },
      };
    case "old": {
      const at = ago(7 * HOUR);
      const [path] = item.reached_by!.paths!;
      return { ...item, reached_by: { ...item.reached_by!, paths: [{ ...path!, hops: path!.hops.map((hop) => (hop.at ? { ...hop, at } : hop)) }] }, certificates: { state: "ok", items: [{ ...CERTIFICATE, at, not_after: ahead(9 * DAY), renewal: { manager: "certbot", scheduled: false }, current: false }, { id: "cert:node_001/lineage/certbot/old.example.org", used_by: NGINX, how: "seen", at, within_s: 21600 }] }, firewall: { ...item.firewall!, confirmed_at: undefined } };
    }
    case "open":
      return { ...item, ssh_gate: { state: "ok", ports: [443], how: "stated" }, firewall: { ...item.firewall!, other_tables: ["inet filter", "ip nat"] } };
    case "unconfirmed":
      return { ...item, firewall: { ...item.firewall!, confirmed_at: undefined, not_visible: [...VISIBLE.firewall, "other_tables"] } };
    case "unmanaged":
      return { ...item, firewall: { state: "ok", managed: false, not_visible: VISIBLE.firewall, listeners: listenersOf(row, false, false) } };
    case "container":
      return { ...item, reached_by: { state: "ok", paths: [], machines: [], forwards: [{ protocol: "tcp", external_port: 28080, port: 8080, how: "stated" }], not_visible: VISIBLE.reached }, ssh_gate: notKnown("container") };
    case "proxy":
      return {
        ...item,
        reached_by: { state: "ok", paths: [], machines: [{ id: "node_016", label: "relay-2", lines: 3, how: "configured", at: seenNow() }, { id: "node_017", label: "relay-3", lines: 1, how: "stated" }, { kind: "hidden" }], forwards: [{ protocol: "both", host: "203.0.113.7", external_port: 20443, port: 443, how: "stated" }], not_visible: VISIBLE.reached },
        reaches: { state: "ok", items: [{ kind: "machine", id: "node_018", label: "relay-4", lines: 2, how: "configured", at: seenNow() }, { kind: "hidden" }], not_visible: VISIBLE.reaches },
      };
    case "front":
      return { ...item, reaches: { state: "ok", items: [...item.reaches!.items!, ...Array.from({ length: 11 }, (_, index) => ({ kind: "service", id: `service:node_001/systemd/app-${index + 1}.service`, label: `app-${index + 1}`, port: 9001 + index, how: "configured", at: seenNow() }))], not_visible: VISIBLE.reaches } };
    case "incident":
      return { ...item, incidents: { state: "ok", items: incidents(row) } };
    case "moving":
      return { ...item, incidents: reads % 2 === 0 ? { state: "ok", items: incidents(row) } : { state: "none" }, reached_by: { ...item.reached_by!, paths: item.reached_by!.paths!.slice(0, reads % 2 === 0 ? 2 : 1) } };
    case "trial_pending":
      return {
        ...item,
        service: {
          ...row,
          trial: {
            trial_id: "trial_s6_pending",
            approval_id: "approval_s6_trial_01",
            status: "pending_approval",
            mode: "dropin",
            trial_sec: 180,
            local_check: { kind: "http", port: 7001, path: "/ping" },
          } satisfies ServiceTrial,
        },
      };
    case "trial_active":
      return {
        ...item,
        service: {
          ...row,
          trial: {
            trial_id: "trial_s6_active",
            approval_id: "approval_s6_trial_02",
            status: "active",
            mode: "dropin",
            trial_sec: 180,
            started_at: ago(38_000),
            expires_at: ahead(142_000),
            local_check: { kind: "http", port: 7001, path: "/ping" },
          } satisfies ServiceTrial,
        },
      };
    case "trial_reverted":
      return {
        ...item,
        service: {
          ...row,
          trial: {
            trial_id: "trial_s6_reverted",
            approval_id: "approval_s6_trial_03",
            status: "reverted",
            mode: "unit",
            trial_sec: 180,
            revert_reason: "check_failed",
          } satisfies ServiceTrial,
        },
      };
    case "trial_failed":
      return {
        ...item,
        service: {
          ...row,
          trial: {
            trial_id: "trial_s6_failed",
            approval_id: "approval_s6_trial_04",
            status: "failed",
            mode: "unit",
            trial_sec: 180,
            revert_reason: "preflight_refused_etc_shadow",
          } satisfies ServiceTrial,
        },
      };
    default:
      return item;
  }
}

/** The longest texts there are: twelve names, one of them as long as a name can be, forty ports, an IPv6 front. */
function long(item: ServiceItem): ServiceItem {
  const row = item.service;
  const label = "a-label-as-long-as-a-label-of-a-hostname-can-be-which-is-63-xxx";
  const names = [`${label}.${label}.notifications.example.org`, ...Array.from({ length: 11 }, (_, index) => `tenant-${index + 1}.notifications.example.org`)];
  const front: ServiceHop = { kind: "service", id: LONG_COMPOSE === row.id ? NGINX : LONG_COMPOSE, label: `${LONG_PROJECT}-api-gateway-1`, listen: "[2001:db8:85a3:8d3:1319:8a2e:370:7348]:8443", how: "configured", at: seenNow() };
  return {
    ...item,
    reached_by: { state: "ok", paths: names.map((name) => ({ name, end: "service", doubt: ["proxied"], hops: [{ kind: "name", label: name, record: "CNAME", proxied: true, access: { state: "not_known", reason: "permission" } }, machineOf(row, cloudflare()), front, selfHop(row)] })), machines: [], forwards: [], not_visible: VISIBLE.reached },
    certificates: { state: "ok", items: [{ ...CERTIFICATE, names, used_by: front.id! }] },
    incidents: { state: "ok", items: incidents(row) },
  };
}

export function serviceItem(id: string, reads: number): ServiceItem | undefined {
  const row = rowsNow().find((entry) => entry.id === id);
  if (!row) return undefined;
  const item = plain(row);
  if (id !== SERVICE) return item;
  if (LONG) return long(item);
  return STATE === "gone" ? { ...item, reached_by: { state: "none" }, reaches: { state: "none" }, certificates: { state: "none" }, firewall: { state: "none" } } : inState(item, reads);
}

export function serviceIndex(): ServiceIndex {
  const signedName = signedNames(serviceReport({ system: 1 }, () => true));
  const nameOf = (row: FleetService) => [signedName(row)].filter((name) => name && name !== row.title && name !== row.name)[0];
  return { as_of: ago(0), services: rowsNow().map((row) => ({ row, signed_name: nameOf(row) })).map(({ row: { id, node_id, node_name, title, name, ports, health, system }, signed_name }) => ({ id, node_id, node_name, title, name, ports, health, system, ...(signed_name && { signed_name }), ...(id === BARK && { names: ["push.example.org", "bark.example.org"] }) })) };
}
