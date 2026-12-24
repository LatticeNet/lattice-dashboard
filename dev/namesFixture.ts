/**
 * What GET /api/names answers in the names harness (design 35 S4, section 11):
 * about 60 invented names of two zones, shaped as the live ones are, with the
 * machines and services of dev/servicesFixture.ts.
 *
 * `?shape=ends` has one name for each end and reason the server can give,
 * `long` the longest texts, `overlap` rules by path that overlap, `codes` codes the console has no words for, and
 * `empty` none. `?count=10000` fills up to that many names. `?import=` picks
 * the state of the import (IMPORTS), with `&code=` for off and refused.
 * `?role=nonodes` hides what an account without node:read may not see.
 */
import type { NameAccess, NameRow, NamesImport, NamesImportPart, ServiceHop, ServiceItem, ServicePath } from "@/lib/api/index";

import { BARK, NGINX } from "./serviceFixture";
import { NAMES_SWITCHES } from "./namesSwitches";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ago = (ms: number): string => new Date(Date.now() - ms).toISOString().replace(/\.\d{3}Z$/, "Z");

const SHAPE = NAMES_SWITCHES.get("shape");
const IMPORT = NAMES_SWITCHES.get("import") ?? "ok";
const CODE = NAMES_SWITCHES.get("code");
const HOME = { id: "6f1c0000-0000-4000-8000-000000000001", label: "home" };

/* ----------------------------------- rows ---------------------------------- */

const cloudflare = (): Pick<ServiceHop, "how" | "at"> => ({ how: "cloudflare", at: ago(9 * MINUTE) });
const configured = (): Pick<ServiceHop, "how" | "at"> => ({ how: "configured", at: ago(40_000) });
const machine = (id: string, label: string, over: Partial<ServiceHop> = {}): ServiceHop => ({ kind: "machine", id, label, ...cloudflare(), ...over });
const nginx = (over: Partial<ServiceHop> = {}): ServiceHop => ({ kind: "service", id: NGINX, label: "nginx", listen: "443", ...configured(), ...over });
const bark = (over: Partial<ServiceHop> = {}): ServiceHop => ({ kind: "service", id: BARK, label: "Bark", port: 7001, ...configured(), ...over });
const tunnel = (over: Partial<ServiceHop> = {}): ServiceHop => ({ kind: "tunnel", ...HOME, ...cloudflare(), ...over });
const edge = (over: Partial<ServiceHop> = {}): ServiceHop => machine("node_001", "edge-01", over);

const zoneOf = (name: string): string => name.split(".").slice(-2).join(".");
interface Given extends Partial<Omit<NameRow, "path">> {
  hops?: ServiceHop[];
  wildcard?: string;
}
function row(name: string, { hops = [], wildcard, ...over }: Given = {}): NameRow {
  const type = over.type ?? "A";
  const proxied = over.proxied ?? false;
  const last = hops[hops.length - 1];
  const end = over.end ?? "service";
  return {
    name,
    type,
    zone: zoneOf(name),
    content: "203.0.113.10",
    proxied,
    end,
    ...(end === "service" && last?.id && { service_id: last.id }),
    node_id: hops.filter((hop) => hop.kind === "machine").pop()?.id,
    ...(proxied && { doubt: ["proxied"] }),
    access: proxied ? { state: "none" } : { state: "no_effect" },
    ...over,
    path: [{ kind: "name", label: name, record: type, proxied, wildcard }, ...hops],
  };
}
const viaTunnel: Partial<NameRow> = { type: "CNAME", content: `${HOME.id}.cfargotunnel.com`, proxied: true };

function realNames(): NameRow[] {
  const app = (access: Partial<NameAccess> = {}): NameAccess => ({ state: "app", app: "Phones", host: "push.example.org", decisions: ["allow"], ...access });
  return [
    row("push.example.org", { proxied: true, access: app({ paths: ["push.example.org/health"] }), hops: [edge(), nginx(), bark()] }),
    row("push.example.org", { type: "AAAA", content: "2001:db8::10", proxied: true, access: app({ paths: ["push.example.org/health"] }), hops: [edge(), nginx(), bark()] }),
    row("bark.example.org", { type: "CNAME", content: "push.example.org", hops: [{ kind: "name", label: "push.example.org", record: "A", proxied: true, ...cloudflare() }, edge(), nginx(), bark()], doubt: ["proxied"], access: { state: "not_known", reason: "chain_proxied" } }),
    row("hooks.example.org", { ...viaTunnel, access: { state: "bypass", app: "Hooks", host: "hooks.example.org", decisions: ["bypass", "allow"] }, hops: [tunnel(), edge({ port: 7001 }), bark({ ...cloudflare() })] }),
    row("files.example.org", { ...viaTunnel, url_path: "^/api", end: "nowhere", reason: "nobody_listens", access: { state: "paths", paths: ["files.example.org/admin", "files.example.org/upload"] }, hops: [tunnel(), edge({ port: 8080 })] }),
    row("files.example.org", { ...viaTunnel, access: { state: "paths", paths: ["files.example.org/admin", "files.example.org/upload"] }, hops: [tunnel(), edge({ port: 7001 }), bark({ ...cloudflare() })] }),
    row("old.example.org", { content: "198.51.100.7", end: "nowhere", reason: "address_released", was: { node_id: "node_099", label: "edge-07-old", until: ago(23 * DAY) } }),
    row("lab.example.org", { type: "CNAME", content: "6f1c0000-0000-4000-8000-000000000009.cfargotunnel.com", proxied: true, end: "nowhere", reason: "tunnel_missing", hops: [tunnel({ id: "6f1c0000-0000-4000-8000-000000000009", label: undefined })] }),
    row("vps.example.net", { content: "198.51.100.44", was: { node_id: "node_098", label: "edge-05-old", until: ago(40 * DAY) }, end: "outside", reason: "address_unknown", hops: [{ kind: "outside", label: "198.51.100.44", ...cloudflare() }] }),
    row("mail.example.net", { content: "198.51.100.45", end: "outside", reason: "address_unknown", hops: [{ kind: "outside", label: "198.51.100.45", ...cloudflare() }] }),
    row("nas.example.net", { type: "CNAME", content: "6f1c0000-0000-4000-8000-000000000002.cfargotunnel.com", proxied: true, end: "not_known", reason: "tunnel_file", hops: [tunnel({ id: "6f1c0000-0000-4000-8000-000000000002", label: "garage" })] }),
    row("lan.example.net", { content: "10.0.0.4", end: "not_known", reason: "address_private" }),
    row("cdn.example.net", { proxied: true, end: "not_known", reason: "address_shared", access: { state: "not_known", reason: "app_unclear" } }),
    row("*.example.net", { proxied: true, end: "not_known", reason: "rule_by_wildcard", access: { state: "not_known", reason: "wildcard_name" }, hops: [machine("node_002", "edge-02")] }),
    row("shop.example.net", { proxied: true, wildcard: "*.example.net", access: { state: "none" }, hops: [machine("node_002", "edge-02"), { kind: "service", id: "service:node_002/systemd/nginx.service", label: "nginx", how: "seen", at: ago(6 * MINUTE), within_s: 21600 }] }),
    row("blog.example.org", { type: "CNAME", content: "pages.example.com", end: "outside", reason: "host_elsewhere", hops: [{ kind: "outside", label: "pages.example.com", ...cloudflare() }] }),
    row("docs.example.org", { type: "CNAME", content: "sites.example.com", proxied: true, end: "outside", reason: "host_elsewhere", hops: [{ kind: "outside", label: "sites.example.com", ...cloudflare() }] }),
    ...Array.from({ length: 28 }, (_, index) => {
      const n = String((index % 14) + 1).padStart(2, "0");
      return row(`${index < 14 ? "edge" : "v6-edge"}-${n}.example.org`, { ...(index >= 14 && { type: "AAAA", content: `2001:db8::${n}` }), content: index < 14 ? `203.0.113.${index + 1}` : `2001:db8::${n}`, end: "machine", reason: "no_rule", hops: [machine(`node_0${n}`, `edge-${n}`)] });
    }),
    ...Array.from({ length: 16 }, (_, index) => row(`app-${index + 1}.example.org`, { proxied: index % 3 === 0, hops: [edge(), nginx(), bark()] })),
  ];
}

/** One name for each end and reason. */
function everyEnd(): NameRow[] {
  const arrived = (reason: string, end = "not_known") => row(`${reason.replace(/_/g, "-")}.example.org`, { end, reason, hops: [machine("node_012", "edge-12")] });
  const bare = (reason: string, end = "not_known", over: Given = {}) => row(`${reason.replace(/_/g, "-")}.example.org`, { end, reason, ...over });
  const inTunnel = (reason: string, end = "not_known") => row(`${reason.replace(/_/g, "-")}.example.org`, { ...viaTunnel, end, reason, hops: [tunnel()] });
  return [
    ...["tunnel_missing", "tunnel_down", "tunnel_no_rule", "tunnel_answers"].map((reason) => inTunnel(reason, "nowhere")),
    row("nobody-listens.example.org", { ...viaTunnel, end: "nowhere", reason: "nobody_listens", hops: [tunnel(), edge({ port: 8080 })] }),
    bare("address_released", "nowhere", { content: "198.51.100.7", was: { node_id: "node_099", label: "edge-07-old", until: ago(23 * DAY) } }),
    bare("no_record", "nowhere", { type: "CNAME", content: "gone.example.net" }),
    row("address-unknown.example.org", { content: "198.51.100.9", end: "outside", reason: "address_unknown", doubt: ["address_withheld"], hops: [{ kind: "outside", label: "198.51.100.9", ...cloudflare() }] }),
    row("host-elsewhere.example.org", { type: "CNAME", content: "pages.example.com", end: "outside", reason: "host_elsewhere", hops: [{ kind: "outside", label: "pages.example.com", ...cloudflare() }] }),
    row("machine-removed.example.org", { content: "198.51.100.8", end: "outside", reason: "address_unknown", was: { node_id: "node_098", label: "edge-05-old", until: ago(40 * DAY) }, hops: [{ kind: "outside", label: "198.51.100.8", ...cloudflare() }] }),
    arrived("no_rule", "machine"),
    ...["rule_by_wildcard", "rule_unnamed", "front_not_listening"].map((reason) => arrived(reason)),
    ...["permission", "part_failed", "part_cut", "part_old", "never", "address_shared", "address_private", "name_parent", "delegated", "zone_not_served", "loop", "too_many_ways"].map((reason) => bare(reason)),
    // The first two are also reasons of a machine below, so these names have two ways and two reasons.
    ...["withheld", "node_silent", "field_missing", "not_visible"].map((reason) => bare(reason)),
    ...["tunnel_file", "tunnel_proxy", "connector_unknown", "unix_socket"].map((reason) => inTunnel(reason)),
    ...["name_private", "port_shared", "node_silent", "source_silent", "list_cut", "listen_cut", "withheld", "no_units_listed"].map((reason) => arrived(reason)),
    row("forbidden.example.org", { ...viaTunnel, end: "not_known", reason: "forbidden", hops: [{ kind: "tunnel", ...cloudflare() }, { kind: "hidden" }] }),
    row("tunnel-not-proxied.example.org", { ...viaTunnel, proxied: false, doubt: ["tunnel_not_proxied"], hops: [tunnel(), edge({ port: 7001 }), bark({ ...cloudflare() })] }),
    row("front-not-running.example.org", { proxied: true, doubt: ["proxied", "front_not_running"], hops: [edge(), nginx(), bark()] }),
    ...(["permission", "never", "part_failed", "part_cut", "part_old", "worker_app", "chain_proxied", "app_unclear", "wildcard_name", "zone_not_served"].map((reason) => row(`access-${reason.replace(/_/g, "-")}.example.org`, { proxied: true, access: { state: "not_known", reason }, hops: [edge(), nginx(), bark()] }))),
  ];
}

const LABEL = "a-label-as-long-as-a-label-of-a-hostname-can-be-which-is-63-xxx";
/** 253 characters, as long as a name can be. */
const LONG_NAME = `${LABEL}.${LABEL}.${LABEL}.${"b".repeat(253 - 3 * 64 - ".example.org".length)}.example.org`;
const LONG_PATH = "^/(?:api|internal|webhooks)/v[0-9]+/(?<tenant>[a-z0-9-]{1,63})/(?:notifications|subscriptions|deliveries)(?:/[0-9a-f]{8}-[0-9a-f]{4})?(?:\\?.*)?$|<b>not markup</b>";
function longNames(): NameRow[] {
  const chain = Array.from({ length: 6 }, (_, index): ServiceHop => ({ kind: "name", label: `step-${index + 1}.example.net`, record: "CNAME", proxied: false, ...cloudflare() }));
  const longApp: NameAccess = { state: "bypass", app: '<img src=x onerror="alert(1)"> Example Organization internal platform, production, Europe West {name} | @:x', host: `*.${LABEL}.example.org`, decisions: ["allow", "deny", "non_identity", "bypass"], paths: Array.from({ length: 9 }, (_, index) => `${LABEL}.example.org/internal/path-${index + 1}/*`) };
  return [
    row(LONG_NAME, { proxied: true, type: "CNAME", content: LONG_NAME.replace("example.org", "example.net"), access: longApp, hops: [edge(), nginx({ listen: "[2001:db8:85a3:8d3:1319:8a2e:370:7348]:8443" }), bark()] }),
    ...Array.from({ length: 12 }, (_, index) => row("twelve.example.org", { proxied: true, hops: [edge(), nginx(), { kind: "service", id: `service:node_001/systemd/target-${index + 1}.service`, label: `target-${index + 1}`, port: 9001 + index, ...configured() }] })),
    row("regular.example.org", { ...viaTunnel, url_path: LONG_PATH, hops: [tunnel({ label: LABEL }), edge({ port: 7001 }), bark({ ...cloudflare() })] }),
    row("regular.example.org", { ...viaTunnel, end: "nowhere", reason: "tunnel_answers", hops: [tunnel({ label: LABEL })] }),
    row("*.example.org", { proxied: true, end: "machine", reason: "no_rule", hops: [edge()] }),
    row("answered.example.org", { proxied: true, wildcard: "*.example.org", hops: [edge(), nginx(), bark()] }),
    row("chain.example.org", { type: "CNAME", content: "step-1.example.net", hops: [...chain, edge(), nginx(), bark()] }),
    ...mixedNames(),
    ...realNames(),
  ];
}

/** Names that work for a part of their requests: by path, by record, and where nothing tells the parts apart. */
function mixedNames(): NameRow[] {
  const works = [edge(), nginx(), bark()];
  return [
    row("mixed-rest.example.org", { ...viaTunnel, url_path: "^/api", hops: [tunnel(), edge({ port: 7001 }), bark({ ...cloudflare() })] }),
    row("mixed-rest.example.org", { ...viaTunnel, end: "nowhere", reason: "tunnel_answers", hops: [tunnel()] }),
    row("mixed-types.example.org", { hops: works }),
    row("mixed-types.example.org", { type: "AAAA", content: "2001:db8::10", end: "not_known", reason: "front_not_listening", hops: [edge()] }),
    row("mixed-records.example.org", { hops: works }),
    row("mixed-records.example.org", { content: "198.51.100.7", end: "nowhere", reason: "address_released", was: { node_id: "node_009", label: "edge-09", until: ago(23 * DAY) } }),
    row("mixed-targets.example.org", { hops: works }),
    row("mixed-targets.example.org", { end: "not_known", reason: "port_shared", hops: [edge(), nginx()] }),
  ];
}

function codeNames(): NameRow[] {
  return [
    row("end.example.org", { end: "a_new_end", reason: "a_new_reason" }),
    row("reason.example.org", { end: "not_known", reason: "a_new_reason" }),
    row("bare.example.org", { end: "nowhere" }),
    row("hop.example.org", { doubt: ["a_new_doubt"], hops: [{ kind: "a_new_kind", label: "something new", how: "a_new_source", at: ago(MINUTE) }, edge(), bark()] }),
    row("access.example.org", { proxied: true, access: { state: "a_new_access" }, hops: [edge(), bark()] }),
    row("why.example.org", { proxied: true, access: { state: "not_known", reason: "a_new_reason" }, hops: [edge(), bark()] }),
  ];
}

const WANTED = Number(NAMES_SWITCHES.get("count") ?? 0);
function filled(rows: NameRow[]): NameRow[] {
  const missing = Math.max(0, WANTED - new Set(rows.map((entry) => entry.name)).size);
  const kinds: ((name: string) => NameRow)[] = [
    (name) => row(name, { proxied: true, hops: [edge(), nginx(), bark()] }),
    (name) => row(name, { end: "machine", reason: "no_rule", hops: [machine("node_003", "edge-03")] }),
    (name) => row(name, { type: "CNAME", content: "pages.example.com", end: "outside", reason: "host_elsewhere", hops: [{ kind: "outside", label: "pages.example.com", ...cloudflare() }] }),
    (name) => row(name, { ...viaTunnel, hops: [tunnel(), edge({ port: 7001 }), bark({ ...cloudflare() })] }),
  ];
  return [...rows, ...Array.from({ length: missing }, (_, index) => (index % 211 === 0 ? row(`tenant-${index + 1}.example.org`, { ...viaTunnel, end: "nowhere", reason: "tunnel_no_rule", hops: [tunnel()] }) : kinds[index % kinds.length]!(`tenant-${index + 1}.example.org`)))];
}

/** Rules by path whose expressions overlap: /api/public works, /api answers itself, and the rest works or not. */
function overlapNames(): NameRow[] {
  const works = [tunnel(), edge({ port: 7001 }), bark({ ...cloudflare() })];
  const answers: Given = { ...viaTunnel, end: "nowhere", reason: "tunnel_answers", hops: [tunnel()] };
  return [
    row("overlap.example.org", { ...viaTunnel, url_path: "/api/public", hops: works }),
    row("overlap.example.org", { ...answers, url_path: "/api" }),
    row("overlap.example.org", { ...viaTunnel, hops: works }),
    row("overlap-rest.example.org", { ...viaTunnel, url_path: "/api/public", hops: works }),
    row("overlap-rest.example.org", { ...answers, url_path: "/api" }),
    row("overlap-rest.example.org", answers),
    row("overlap-unknown.example.org", { ...viaTunnel, url_path: "/api/public", hops: works }),
    row("overlap-unknown.example.org", { ...viaTunnel, url_path: "/api", end: "not_known", reason: "port_shared", hops: [tunnel(), edge({ port: 8080 })] }),
    row("overlap-unknown.example.org", { ...viaTunnel, hops: works }),
  ];
}

const SHAPES: Readonly<Record<string, () => NameRow[]>> = { ends: everyEnd, long: longNames, overlap: overlapNames, codes: codeNames, empty: () => [] };
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const NO_NODES = NAMES_SWITCHES.get("role") === "nonodes";
/** As the server answers an account without node:read: no machine, no tunnel, and no record that names one. */
function withoutNodes({ service_id: _service, node_id: _node, was: _was, ...entry }: NameRow): NameRow {
  const at = entry.path.findIndex((hop) => hop.kind === "machine");
  const path = (at < 0 ? entry.path : [...entry.path.slice(0, at), { kind: "hidden" }]).map((hop): ServiceHop => (hop.kind === "tunnel" ? { kind: "tunnel", how: hop.how, at: hop.at } : hop));
  return { ...entry, path, ...(at >= 0 && { end: "not_known", reason: "forbidden" }), ...(entry.content.endsWith(".cfargotunnel.com") && { content: "" }) };
}

/** The rows in the order of the server. `reads` counts the reads for `?moving=1`: every other one turns a name around, takes one away and adds one. */
export function nameRows(reads: number): NameRow[] {
  if (["off", "never"].includes(IMPORT) || (IMPORT === "failed" && CODE === "empty")) return [];
  let rows = filled((SHAPES[SHAPE ?? ""] ?? realNames)());
  if (NAMES_SWITCHES.has("moving") && reads % 2 === 0) {
    rows = rows.filter((entry) => entry.name !== "vps.example.net").map((entry) => (entry.name === "app-9.example.org" ? row(entry.name, { end: "nowhere", reason: "no_record" }) : entry));
    rows.push(row("aaa-new.example.org", { end: "nowhere", reason: "no_record" }));
  }
  if (NO_NODES) rows = rows.map(withoutNodes);
  return rows.sort((a, b) => byText(a.name, b.name) || byText(a.type, b.type) || byText(a.content, b.content) || byText(a.url_path ?? "", b.url_path ?? ""));
}

/** The names that end at each service, as the index of the palette has them. */
export function namesByService(): Map<string, string[]> {
  const found = new Map<string, Set<string>>();
  for (const { service_id, name } of nameRows(1)) if (service_id) found.set(service_id, (found.get(service_id) ?? new Set()).add(name));
  return new Map([...found].map(([id, names]) => [id, [...names]]));
}

/* ---------------------------------- import --------------------------------- */

const ZONES = ["example.net", "example.org"];
const zones: NamesImportPart = { part: "zones", status: "ok", count: 2 };
const parts = (readAt: string): NamesImportPart[] =>
  [
    zones,
    { part: "records", zones: ["example.org"], status: "ok", count: 41 },
    { part: "records", zones: ["example.net"], status: "ok", count: 12 },
    { part: "tunnels", zones: ZONES, status: "ok", count: 1 },
    { part: "tunnel_rules", zones: ZONES, tunnel: HOME, status: "ok", count: 3 },
    { part: "tunnel_connectors", zones: ZONES, tunnel: HOME, status: "ok", count: 1 },
    { part: "access", zones: ZONES, status: "ok", count: 4 },
  ].map((part) => ({ ...part, read_at: readAt }));

/** Each state of the import, and what it is for. */
export const IMPORTS: Readonly<Record<string, string>> = {
  ok: "all well: one quiet line",
  off: "no token; &code=not_configured (default), token_file_missing, token_file_empty",
  refused: "the token file is not used; &code=token_file_mode (default), token_file_owner, token_file_unreadable, token_file_invalid",
  never: "the first read has not ended",
  partial: "one part refused, one failed and old, one cut, one old, one never read",
  many: "a note for each of nine parts, so they fold, and forty tunnels in one",
  denied: "only Access is refused: the token without that permission",
  failed: "the list of zones was refused; &code=empty: and nothing was read before",
  waiting: "Cloudflare asked to wait",
  running: "a read that does not end",
  codes: "codes the console has no words for",
  bare: "partial, and no part says why",
  zones: "the list of zones is cut",
};

export function importState(readAt: number, running: boolean): NamesImport {
  const state = stateOf(readAt, running);
  return NO_NODES && state.parts ? { ...state, parts: state.parts.map(({ tunnel: _tunnel, ...part }) => part) } : state;
}
function stateOf(readAt: number, running: boolean): NamesImport {
  const at = new Date(readAt).toISOString();
  const base: NamesImport = { status: "ok", running, read_at: at, ...(!running && { next_at: ago(-6 * MINUTE) }), parts: parts(at) };
  const change = (over: Record<number, Partial<NamesImportPart>>) => base.parts!.map((part, index) => ({ ...part, ...over[index] }));
  const denied: Partial<NamesImportPart> = { status: "denied", read_at: undefined, tried_at: at, count: 0, code: 10000, message: "Authentication error" };
  switch (IMPORT) {
    case "off":
      return { status: "off", code: CODE ?? "not_configured", running: false };
    case "refused":
      return { ...base, status: "refused", code: CODE ?? "token_file_mode", running: false, next_at: undefined, read_at: ago(3 * HOUR), parts: base.parts!.map((part) => ({ ...part, read_at: ago(3 * HOUR), old: true })) };
    case "never":
      return { status: "never", running: true };
    case "partial":
      return { ...base, status: "partial", parts: [...change({ 1: { status: "cut", count: 5000 }, 2: { status: "failed", read_at: ago(70 * MINUTE), tried_at: at, old: true, code: 502, message: "status 502, undecodable body" }, 3: { old: true, read_at: ago(50 * MINUTE) }, 6: denied }), { part: "tunnel_rules", zones: ZONES, tunnel: { id: "t2", label: "garage" }, status: "never" }] };
    case "many":
      return {
        ...base,
        status: "partial",
        parts: [
          { ...zones, read_at: at },
          ...Array.from({ length: 8 }, (_, index): NamesImportPart => ({ part: "records", zones: [`zone-${index + 1}.example.org`], status: "failed", tried_at: at, count: 0, code: 500 + index, message: `<b>error ${index + 1}</b>, quoted as text` })),
          ...Array.from({ length: 40 }, (_, index): NamesImportPart => ({ part: "tunnel_rules", zones: ZONES, tunnel: { id: `t${index}`, label: `tunnel-${index + 1}` }, ...denied, status: "denied" })),
        ],
      };
    case "denied":
      return { ...base, status: "partial", parts: change({ 6: denied }) };
    case "failed":
      return { ...base, status: "failed", read_at: CODE === "empty" ? undefined : ago(2 * HOUR), parts: CODE === "empty" ? [{ ...zones, ...denied, status: "denied", code: 9109, message: "Invalid access token" }] : change({ 0: { status: "failed", read_at: ago(2 * HOUR), tried_at: at, old: true, code: 503, message: "Service temporarily unavailable" } }) };
    case "waiting":
      return { ...base, wait_until: ago(-4 * MINUTE), next_at: ago(-4 * MINUTE) };
    case "running":
      return { ...base, running: true };
    case "bare":
      return { ...base, status: "partial", parts: undefined };
    case "zones":
      return { ...base, status: "partial", parts: change({ 0: { status: "cut", count: 50 } }) };
    case "codes":
      return { ...base, status: "a_new_status", parts: [...base.parts!, { part: "a_new_part", status: "a_new_problem", code: 1, message: "something new" }] };
    default:
      return base;
  }
}

/* ------------------------- the page of a service ------------------------- */

const WAYS: Readonly<Record<string, () => { paths: ServicePath[]; names?: ServiceItem["incidents"] }>> = {
  /** A chain, a wildcard record, a tunnel, and each answer of Access. */
  names: () => ({
    paths: [
      { name: "push.example.org", end: "service", doubt: ["proxied"], hops: [{ kind: "name", label: "push.example.org", record: "A", proxied: true, access: { state: "app", app: "Phones", host: "*.example.org", decisions: ["allow"], paths: ["push.example.org/health"] } }, edge(), nginx(), bark()] },
      { name: "alerts.example.org", end: "service", doubt: ["proxied", "tunnel_not_proxied"], hops: [{ kind: "name", label: "alerts.example.org", record: "CNAME", proxied: true, wildcard: "*.example.org", access: { state: "bypass", app: "Hooks", decisions: ["bypass"] } }, { kind: "name", label: "in.example.net", record: "CNAME", proxied: false, ...cloudflare() }, tunnel(), edge({ port: 7001 }), bark({ ...cloudflare() })] },
      { name: "bark.example.org", end: "service", hops: [{ kind: "name", label: "bark.example.org", record: "A", proxied: false, access: { state: "no_effect" } }, edge(), nginx(), bark()] },
      { name: "paths.example.org", end: "service", doubt: ["proxied"], hops: [{ kind: "name", label: "paths.example.org", record: "A", proxied: true, access: { state: "paths", paths: ["paths.example.org/admin"] } }, edge(), nginx(), bark()] },
      { name: "none.example.org", end: "service", doubt: ["proxied"], hops: [{ kind: "name", label: "none.example.org", record: "A", proxied: true, access: { state: "none" } }, edge(), nginx(), bark()] },
    ],
    names: { state: "ok" },
  }),
  /** Names of nginx that do not provably lead here, and names that are not whole. */
  gaps: () => ({
    paths: ["address_unknown", "unfollowed", "rule_unnamed", "dns_elsewhere", "no_record", "withheld", "node_silent", "not_visible", "delegated", "confined", "dns_not_read"].map((reason) => ({ name: `${reason.replace(/_/g, "-")}.example.org`, end: "service", hops: [{ kind: "name", label: `${reason.replace(/_/g, "-")}.example.org` }, { kind: "machine", id: "node_001", label: "edge-01", reason }, nginx(), bark()] })),
    names: { state: "not_known", reason: NAMES_SWITCHES.get("reason") ?? "unfollowed" },
  }),
  refused: () => ({ paths: [{ name: "push.example.org", end: "service", hops: [{ kind: "name", label: "push.example.org" }, { kind: "machine", id: "node_001", label: "edge-01", reason: "dns_not_read" }, nginx(), bark()] }], names: { state: "refused", scope: "inventory:read" } }),
};

/** The page of Bark with the fields of the import. */
export function withNames(item: ServiceItem): ServiceItem {
  const ways = WAYS[NAMES_SWITCHES.get("item") ?? "names"]?.();
  return ways && item.service.id === BARK ? { ...item, reached_by: { ...item.reached_by, state: "ok", paths: ways.paths, names: ways.names } } : item;
}
