# Lattice Operations UI Guide

This document records the operator-facing interaction contracts for the fleet,
network, approval, and official vpn-core plugin surfaces. It is intentionally
practical: if a page can mutate infrastructure state, this guide describes what
is authoritative, what is display-only, and where the operator should go to make
the change deliberately.

## API errors and request IDs

The server error envelope is `{error:{code,message,request_id}}`. Dashboard
`ApiError.message` is display-ready for toast call sites and includes
`request_id` when present. Full-page and inline error states that render a
separate request-id row should use `ApiError.serverMessage` for the body text to
avoid duplicating the identifier.

## Dashboard home

The Overview KPI cards are drill-through summaries, not miniature reports.

- `Online` links to `/nodes?status=online`.
- The secondary status, for example `4 offline`, is displayed inline beside the
  primary count so all KPI cards keep the same visual height.
- Counts are derived from the normal node list API and inherit the caller's
  scopes and server allowlist.

## Nodes page

The Nodes page is the main fleet workbench. It is optimized for scan-many
operations first, with enrollment hidden behind a deliberate action.

### Enroll node

Enrollment is opened from the header `Enroll` button rather than shown as a
large default card at the top of the page. This keeps the node list, filters,
duplicate warnings, and live fleet stats above the fold for normal operation.

The enrollment panel still supports the full prior flow:

- operator-owned identity: name, optional node id, role, tags, comment
- optional WireGuard IP
- optional group membership at enrollment
- generated one-time enroll token and copyable Linux/manual command
- startup flags persisted into the installed service

The `comment` field is control-plane-only metadata. It is not sent to the
node-agent and must not be used as an authz, policy, or config source.

### Advanced startup config

Startup flags are behind `Agent launch profile` advanced config. Use this before
copying the enroll command when the installed service should start with
non-default capabilities:

- task execution: required for Tasks and read-only sing-box probes
- root execution: required only when root-owned host config must be mutated
- no-exec kill switch: forces task and terminal execution off
- browser terminal
- terminal transport
- ssh login alerts
- sing-box discovery
- sing-box binary path
- proxy usage file/URL/Xray API hints

The saved profile is desired startup state. It is useful for generating enroll
and reconfigure commands, but the control plane should not treat it as proof of
the currently running process flags until the agent reports matching runtime
state.

### Tags

Tags are normalized for stable display. The server trims, deduplicates, and sorts
tags when node metadata is updated; the dashboard also sorts before rendering so
older records remain stable.

### Expression filters

Nodes and task target pickers support a deliberately small expression language
for high-signal fleet filtering. It is not a SQL engine and intentionally has no
comparison operators yet.

Supported operators:

- `AND(a, b, ...)`
- `OR(a, b, ...)`
- `NOT(a)`
- bare tokens such as `linux`, `cd`, `exec`, or `vpn-lines`

Common examples:

- `AND(exec, root)`
- `AND(exec, NOT(terminal))`
- `OR(linux, darwin, amd64, arm64)`
- `AND(tag:cd, agent:exec, NOT(agent:terminal))`

Current limitations are intentional:

- no numeric comparisons such as `cpu>2`
- no inequality syntax such as `region != US`
- no quoted strings or regexes
- token matching is case-insensitive substring/prefix matching depending on the
  field

Capability tokens, and what happens to anything else:

The only capability tokens the evaluator understands are `exec`, `root`,
`terminal`, `stream`, and `poll` (`src/lib/nodeFilterExpressions.ts`,
`matchesCapability`). They read the node's reported agent profile.

Any other bare word is not an error. It falls through to a substring match over
the node's id, name, role, country, region, city, hostname, and tags. So a token
like `sing-box` selects nodes whose name or hostname happens to contain the text
"sing-box", not nodes with sing-box discovery enabled. A token with an
unrecognised namespace, such as `vpn:recorded`, matches nothing at all, silently.

This guide previously documented `sing-box` and `vpn-lines` as capability tokens
meaning "the agent has sing-box discovery enabled" and "vpn-core has recorded
line data for this node". Neither has ever been true of the evaluator, and
because unknown tokens degrade to a text search rather than an error, an
expression built on them looks like it works and quietly selects the wrong
nodes. Both were removed from the examples above.

## Node detail page

Node detail is the safest place to inspect one host. It separates display-only
facts from deliberate mutation forms.

### Identity and comment

The identity card edits name, role, tags, and comment. The comment is rendered
near the node header for all readers and is edited only by operators with
`node:admin`.

Recommended comment content:

- renewal or billing notes
- provider quirks
- rack/region/operator ownership
- migration context
- "do not delete" or rollback hints

## Agent updates

Agent updates are plan-bound host mutations. The dashboard defaults to official
release mode:

- `target_version=latest` means "resolve the current official release when the
  plan is created".
- An explicit target such as `0.2.8` or `v0.2.8` pins that release.
- Empty `binary_url` and `sha256` mean the server resolves the trusted
  `LatticeNet/lattice-node-agent` release, selects the target node OS/arch
  artifact, and reads `SHA256SUMS`.
- The approval plan records the concrete resolved version, URL, and SHA-256.
  The policy row records operator intent plus last planned/applied version.
- Custom artifact mode is available only when both URL and SHA-256 are provided.
  The binary URL must be HTTPS and must not contain userinfo, query strings, or
  fragments because the reviewed approval plan displays it.

The Agent Updates page fetches the current latest release once when the page
loads so operators can see what `latest` currently means. That display is
advisory; the approval plan remains authoritative because it is generated and
hashed server-side.

There are two different SHA-256 values in the approval flow:

- The `sha256:` line inside the plan is the downloaded agent binary digest. The
  node verifies the binary against this value before replacing `lattice-agent`.
- The digest shown near the approve controls is the **plan text SHA-256**. It
  binds the approval click to the exact plan bytes the operator reviewed; it is
  not the binary artifact digest.

If an `agentupdate` approval becomes stale, the Approvals page labels it and
offers **Create fresh plan** for operators with `node:admin` and `network:plan`.
Stale agent-update approvals are not counted as actionable pending approvals in
the Overview or Approvals KPIs, even if an older server response still reports
their raw status as `pending`.
When the node already reports the target version, the same page asks before
**Force fresh plan** creates a replacement pending approval. Force planning
does not approve, queue, or apply the update; it only re-rolls the reviewed plan.
The UI keys the no-op branch from the stable `agent_update_noop` API code, with
a narrow compatibility fallback for older servers; do not treat every HTTP 409
from planning as safe to force.

Compatibility rules for future updates:

- Dashboard must tolerate older node runtime reports and older server fields.
- Server must tolerate old agents until they heartbeat with new capabilities.
- Agent protocol additions should be additive whenever possible.
- Official plugins may add views/interfaces, but existing component keys and
  signed interface names must keep working until a documented migration.
- Breaking changes require an explicit version/capability gate and a rollback
  note.

Do not put secrets in comments.

### Network & IP

`Public IP` and `Public IPv6` are the routable addresses observed or configured
for the node. These are used for map lookup and operator display.

`Internal IP` and `Internal IPv6` are low-trust telemetry reported by the agent's
host introspection. On some VPS providers the primary interface address is the
same as the public address. When the internal value equals the public value, the
dashboard now displays `same as public / not separately reported` instead of
presenting it as a distinct LAN address.

This distinction matters:

- public IP is routability / GeoIP-oriented
- internal IP is informational host telemetry
- neither should be used as a sole node identity
- policy code should use stable node ids, WireGuard ids, or explicit policy
  endpoints rather than trusting host-reported internal addresses

### Host facts

Host facts are reported by the node-agent and sanitized server-side. They remain
advisory telemetry.

The kernel field is read from `kernel_version`; older dashboard code used
`kernel`, which made Linux kernels appear missing even when the agent had
reported them. The dashboard keeps `kernel` as a backward-compatible fallback.

Swap is displayed from `swap_total`. A zero value means the agent reported no
swap or the host has no swap configured; it is not an error by itself.

### Groups

The node detail Groups card is read-only. Clicking a group chip deep-links to
the Groups page with that group selected.

Membership changes are intentionally made from the Groups page only. This avoids
accidental one-click group membership changes from a node detail sidebar and
keeps the canonical group membership workflow in one place.

## Groups page

Groups are operator-owned organization and policy inputs.

There are two membership concepts:

- explicit members: canonical, policy-relevant membership
- smart selector: display/preview helper based on tags, roles, country, or
  continent

The former `Generate from tags` action created many groups in one click and made
review awkward. That action is no longer shown in the header.

Instead, the group editor provides `Quick select by tag` in the explicit members
section. Select a tag and click `Select matching nodes`; matching nodes are added
to the current form only. The operator still reviews the form and clicks Save
before the group is persisted.

## Fleet Map

The map behaves like a small operations canvas, not a static image:

- pinch/`ctrl` wheel zooms around the cursor position
- two-finger scroll pans the current viewport
- click-drag pans the current viewport
- `+`, `-`, and `reset` remain available for mouse-only operators

Region Rollup and Unlocated lists are constrained to internal scroll containers
so a long region list does not stretch the main map card and leave a large empty
column under the map. Marker hover cards use the transformed viewport
coordinates, so tooltips stay attached to nodes while panning and zooming.

The Location Editor is collapsed by default. The compact strip shows the
selected node, current coordinate summary, lookup IP, and source badge. `Use IP
lookup` remains available without expanding the editor; the full latitude,
longitude, country, region, city, provider, ASN, and AS organization fields are
revealed only when the operator expands the editor. This keeps the map page
focused on the canvas while preserving manual authoritative edits.

## Services, incidents and leftovers

An incident about a service, a certificate or a protection says what it affects
and has one link. A service opens its row in the node's Services tab. A
certificate opens a service that was seen using it; without one, the list says
that a certificate has no row there. The SSH gate opens SSH Guard with only that node listed, and
the inbound firewall opens the node's network tab. "What depends on it is not
known" is not "nothing depends on it": only the server says the second. An
account that may not read the node's services sees that something is wrong, and
where, without the name.

The search of the service list, under All services and in a node's Services
tab, is the query language of the other lists. The help beside the field names
the fields. `name:nginx -node:edge sort:node` answers which machines run nginx,
leaving out the edge machines. Notes on what a query finds:

- A plain word is a part of a name, unit, program or image, and a number is also
  a port. `:7001` is only a port. Broken services keep the lead unless the query
  sorts.
- `port:` looks inside ranges. Each comparison asks whether any port of the
  service meets it, so `port>=20000 port<21000` can be met by two ports.
- What the machine did not report matches no comparison, and a negation keeps
  it. A restart count of zero is not reported.
- `tag`, `group`, `region` and `provider` come from the node record and `node` is
  the machine; a node's own tab has none of them.
- There is no field for a hostname or a certificate. The server does not send
  them with a service.
- The server leaves system parts out until they are asked for, except the signed
  ones. A query such as
  `is:system` says that they are hidden and offers to show them.

The chips, the category and the grouping apply to what the query keeps, and the
counts on the chips count that.

`services.row=<id>` in the address names the row to show. The list turns on
system parts, clears the query and the filters, opens the group and turns the
page when one of them hides the row, then drops the key. A query that does not
read hides every row.

### Signing what should run

An operator signs a service as it runs now, and the list says from then on
whether it still does. The words are the same everywhere: Signed, Changed,
Missing, Back again, Not signed, Not known, Retire and Baseline. The server's
own words (`drifted`, `gone`, `returned`, `undeclared`) appear only in the query
language, which takes both.

- What differs follows the broken services in the list. Its state cell names the
  first difference (`port 8080 is new`) and counts the others; pressing it opens
  the two versions side by side. Failed and restarting services stay first. On a
  phone the state stands under the name.
- A dialog keeps the values it opened with and sends their hash. When something
  else runs by then, the server signs nothing (409), and the dialog shows the
  new values. Signing several answers for each one: what worked stays, and every
  service that was not signed is named with the reason.
- What gets signed can be read before it is signed: every value, and each port
  with its exact address. In a list of several the short line counts the port
  entries it leaves out, and a button shows them all. The differences are the
  server's own. The console never says that the rest is as it was signed, because
  the server skips what it cannot compare, such as the ports of a stopped
  service.
- Missing means that a complete, current list of the machine no longer has the
  service. The server does not send when it was last seen, so the row says when
  it was signed and how old that list is.
- Not known is never a change, and never a match either. The row says why: the
  machine is silent, its list was cut, or the unit is one that something else
  starts. Home says that no change was found and leads to these rows, because the
  totals do not count them.
- Retiring says that a service should not run any more. It stops nothing: until
  the operator does, the service shows as back again.
- A baseline signs everything a machine runs apart from its system parts. From
  then on a port beyond the machine that nobody signed opens an incident. The
  dialog names every service that listens beyond the machine, because that is
  what the baseline compares with, and names apart the ones whose port list the
  machine cut short. It is set on the node page, in a row's menu, or in the
  header of a machine when the list is grouped by machine. A baseline can be
  removed also while its machine is silent.
- The tab, the first chip and the share of signed services count the same rows:
  missing services and signed system parts are in, other system parts are not.
- The chips are one choice: a state or a balance. The query combines them
  (`is:failed balance:changed`).
- Signing needs `workload:admin` on the machine, also for an account confined to
  some machines. Without it the same dialogs open and have no action.

A server from before signing sends none of this. The console sees that by the
shape of its report and shows the list, the query and the Home card as they were,
without a control or a word about signatures.

Nothing here changes a machine. The old workload records are read-only under
Workloads, where each says whether it was taken over or why not yet.

`Possible leftovers` under All services lists certificates that expired, exited
containers and processes outside any service. It is a hint. Lattice cannot see
every use, so the console never says that something is unused and offers no
action there.

`Retire the gate` in an SSH Guard row records that a confirmed gate was given up
on purpose. Nothing is sent to the node. It stops the alert for the missing gate
until the node is armed again or someone presses `Watch again`.

## Node agent updates

Platform -> Agent Updates is a primary navigation item again
(`src/router/nav.ts`, `platform-agent-updates`, gated on `node:admin`). This
section used to say it had been demoted; that is no longer true. Agent update
state is also shown where operators make node decisions:

- Nodes table/card: compact update mode (`auto-update`, `manual update`, or no
  policy)
- Node detail: current agent version, target/latest release, last planned and
  applied versions, last error, auto-update toggle, and `Plan official update`

The simplified UI intentionally does not expose binary URL, SHA-256, install
path, or service name fields. Leaving `binary_url` and `sha256` empty asks the
server to resolve the official `LatticeNet/lattice-node-agent` GitHub release:
it resolves `latest` to the release tag, picks the node's OS/arch artifact, reads
`SHA256SUMS`, and pins the generated update task to that exact URL and digest.

The safety boundary is unchanged: planning creates an Approval, approval binds
the plan hash, and the node must run an exec/root-exec enabled agent before the
task can replace the binary and restart the service.

Node detail update controls preserve local drafts across heartbeat refreshes. If
an operator edits `Target version` or toggles `Auto-update`, the 5-second node
poll and the 15-second update-policy poll continue refreshing read-only display
data but do not overwrite the unsaved draft. The draft is re-seeded only after a
node switch or a successful save/plan refresh.

`Last applied task` is task metadata, not the live version proof. The live proof
is the node's reported `Version`. If the latest successful update task says one
version but the node still reports another, the dashboard shows a mismatch
warning. Common causes are legacy services that run the agent from a different
path, a delayed/rejected restart, or an update task that installed the candidate
binary somewhere other than the active systemd unit's `ExecStart`.

The server-side update script treats the default install path/service as
auto-detectable. Before replacing the binary it inspects the running agent parent
process and its systemd cgroup. If the policy is using the default target, the
script updates the currently running `lattice-agent` binary path and restarts the
detected `*.service` unit. This preserves compatibility with both current
installer layouts (`/opt/lattice/lattice-agent`, `lattice-agent.service`) and
older custom layouts such as `/opt/lattice/node-agent/lattice-agent` plus
`lattice-node-agent.service`.

The Agent launch profile behaves the same way: startup flag drafts are seeded
when entering a node detail page, then protected from routine heartbeat updates.
This prevents `Allow task execution`, `Allow terminal`, `sing-box discovery`,
usage source fields, and similar reconfigure inputs from snapping back while an
operator is preparing a command.

## Terminal

The Terminal page has two transports:

- `stream` is the preferred path for modern agents. The browser opens a
  same-origin WebSocket to the server, the server splices it to an outbound
  WebSocket dialed by the node-agent, and the agent binds that stream to a PTY.
  It supports low-latency input, resize control frames, reconnect backoff, and a
  node-side replay ring for short disconnects.
- `poll` is the legacy HTTP store-and-forward path. It is slower because input,
  resize, and output travel as bounded JSON requests, but it remains useful for
  older agents and emergency fallback.

`Auto by node runtime` should be the normal dashboard setting. It uses `stream`
only when the selected node reports `agent_runtime.allow_terminal=true` and
`agent_runtime.terminal_transport=stream`; otherwise it falls back to `poll`.
Manual `stream` and `poll` overrides are browser-local troubleshooting levers.

Clicking `Close` on a stream session sends an explicit close control frame to the
agent before the server marks the session closed. This avoids the dangerous
state where the dashboard thinks a session is closed but the node-side PTY keeps
running until detach cleanup.

This gives the convenience of tag-based bulk selection without converting every
fleet tag into a persistent group automatically.

## Fleet Map

The Fleet Map is a geographic visibility tool. It is not a policy topology
compiler.

### Layout

The map card and right-hand rollups are independent in height. The region and
unlocated cards no longer stretch the map card, so the map does not accumulate a
large blank area beneath the SVG.

Top stat cards are intentionally compact:

- coverage
- online/offline
- regions/countries
- auto/manual location source split

### Marker hover and zoom

Map markers support hover and keyboard focus details:

- node name/id
- location label
- online/offline
- lookup IP
- location source
- coordinates

The viewport is stateful (`scale`, `x`, and `y`). Pointer drag and two-finger
scroll pan the canvas; pinch or `ctrl`/`cmd` wheel zooms around the cursor
position instead of snapping back to the center. The map still uses bundled
geometry and no external map tiles, so this remains lightweight and deterministic
while behaving like an operations canvas.

### Authoritative data

`NodeGeo` is operator-owned display metadata. Auto lookup can fill it, and manual
edits can override it. It must not be used as identity, authorization input, or
firewall compilation input.

## Network Guard inputs dialog

`New guard inputs` creates or updates per-node baseline inputs for the Network
Guard nftables renderer.

Fields:

- `Node`: the node these inputs belong to
- `Interface name`: the public/network interface to guard, for example `eth0`
- `WireGuard CIDR`: the mesh CIDR used for peer allow/deny composition
- `Public TCP ports`: TCP ports intentionally reachable on the public interface
- `Public UDP ports`: UDP ports intentionally reachable on the public interface
- `WireGuard TCP ports`: TCP ports reachable only from WireGuard peers
- `WireGuard UDP ports`: UDP ports reachable only from WireGuard peers

Ports are comma-separated. The server normalizes, deduplicates, validates
`1..65535`, and sorts before storing.

These inputs are not the same as vpn-core sing-box lines. They describe the
baseline firewall shape for a node. Network policy and DNS/self-hosting flows can
compose into this same guard model, but mutation still goes through plan,
approval, and apply rather than direct dashboard writes.

## Network policy page

`/network/policy` is the operator intent layer for network reachability rules.

The topology view is region-oriented because it answers "where will traffic
flow?" and "which geographic clusters are affected?" from the current node geo
metadata and policy endpoints. It is not meant to mirror the Groups page exactly.

Groups still matter in network policy:

- a policy endpoint can target a group
- group membership resolves to nodes when the graph/plan is built
- group edits happen in Groups

Region topology is a visualization lens over the resolved graph. It helps spot
cross-region exposure, hub/spoke drift, and unexpected WAN paths. If an operator
expects business groups, use the rule endpoint details and Groups page; if an
operator expects traffic geography, use the policy topology.

## Approvals page

Approvals are the review gate for high-impact operations. A pending approval
captures a reviewed plan before an agent-side or host-risk mutation is queued.
The sidebar exposes the page to operators with any approval-producing domain
scope, while the server still filters the actual approval rows by the precise
per-plugin visibility rules.

Typical approval-backed operations:

- nft/network guard apply
- netpolicy apply
- DNS/CoreDNS deploy
- proxy/sing-box apply
- other host-risk plugin or system operations as they are added

The page is responsible for:

- showing pending plans and their target node/action
- accepting or rejecting the plan
- showing server-supplied rejection reasons when a stale/superseded approval is
  auto-closed or an approved task fails on the node
- disabling approval decisions unless the operator has `network:apply` and any
  plugin-specific admin scope required by the server
- preserving audit context
- preventing "button clicked means host mutated" ambiguity

Approvals are deliberately separate from Tasks. A Task is execution. An Approval
is authorization of a reviewed mutation plan before execution is allowed.

## Audit page

The Audit page has two jobs:

- query/export the loaded audit event page for investigations;
- verify the append-only audit WAL and expose the current WAL/anchor head.

`Verify` checks the server-side WAL chain and local sidecar anchor. When the
result is `OK` and `anchored`, use **Copy off-box anchor** or **Download anchor**
after setup and maintenance windows. Store that JSON outside the Lattice server
host. The local `state.json.audit-anchor` catches local tail truncation; an
off-host copy is the evidence that survives later host rollback or deletion of
both the WAL tail and local anchor.

## Plugins page

The Platform -> Plugins entry is visible to operators with any plugin-surface
scope. Registered plugin inventory requires `audit:read`, lifecycle transitions
require `plugin:admin`, and local manifest/artifact verification requires
`plugin:verify`. The page keeps those surfaces separate so a verify-only or
lifecycle-only operator can still reach the action they are allowed to perform.

## vpn-core plugin pages

The official `latticenet.vpn-core` plugin contributes VPN Manage pages:

- Lines
- Users
- Node Profiles
- Subscriptions
- Usage

These are plugin-owned pages rendered in the sandboxed plugin frame. The plugin
manifest supplies navigation and interface declarations, and the dashboard
mounts the plugin's own UI for them.

There is no builtin registry and no trusted first-party view path. An earlier
version of this section described one. `src/views/platform/__tests__/pluginIsolation.test.ts`
now asserts the opposite: `BUILTIN_COMPONENTS` and `component_key` must not
appear, no plugin-domain view file may exist in the host, and no
`/api/netguard/`, `/api/substore/` or `/api/proxy/` route may be reachable from
the dashboard. If you are looking for where to add a first-party view for a
plugin domain, the answer is that you do not: it goes in the plugin.

Important operational boundary:

- sing-box node config remains the source of truth on the node
- vpn-core is a control-plane tool entrypoint and backup/management surface
- writes to node sing-box config should preserve lattice metadata comments where
  applicable, for example `lattice_comment_<field>` style annotations, so future
  reads can map operator intent back to concrete sing-box config
- discovered-only lines should be treated as observed runtime/config facts until
  explicitly adopted or managed

For plugin-specific capability details, see `../lattice-plugin-vpn-core/README.md`.

## Sub-Store companion page

The official `latticenet.sub-store` companion imports live vpn-core node links
into an operator-owned Sub-Store backend. The backend URL includes the
operator's Sub-Store secret path, so the dashboard must treat it as a local
secret:

- never send it to server-side configuration storage
- retain it in `sessionStorage` by default, so it survives view navigation but
  not a long-lived browser profile
- only write it to `localStorage` after the operator explicitly enables the
  remember option on a trusted device

The plugin still validates the URL boundary before brokered HTTP egress: only
absolute `http(s)` URLs with a non-root secret path are accepted, and credentials,
query strings, fragments, invalid ports, and path traversal segments are
rejected before `http.do`.
