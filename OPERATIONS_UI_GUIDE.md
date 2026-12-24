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

## Orders

An order is a request that makes a machine run something or hands out standing
access: a task, a terminal, an approval that queues its apply, an enrollment or
machine token, an address script, a user, a console token.

### Second factor

When the server answers an order `step_up_required`, one dialog asks for the
passkey or a code and the same request goes out again, once. Only one other
answer is followed by a second request: a body the server could not read because
it carried the remembered check, which a server rolled back meanwhile does not
know; it goes out once without. The shared client (`src/lib/api/client.ts`)
does this for every request that changes something, so a new endpoint needs
nothing in the console. The exceptions are marked `once` in
`src/lib/api/index.ts`: signing in and out, the check itself, turning the
authenticator off (its code works once), terminal keystrokes and size, and the two calls whose page asks in its own words (plugin calls and
the sign-in provider). The answer to the dialog covers further
orders until `order_expires_at`, in the memory of this tab only. Closing the
dialog leaves the form as it was and says that nothing was sent.

An order goes out only while the same person is signed in and nobody pressed
cancel, and one given on a page only while that page is there. Cancel and signing
out end every order that waits, and an answer that arrives later is thrown away.
Leaving the page and the browser's back button end the orders of that page, and a
batch stops where it is. What is given outside every page belongs to the session
(`origin: "session"`) and goes on: the batch the command palette starts, and
turning the switch on. On a server that does not ask before orders, a batch of
the Approvals page goes on as well. Pages do not
handle any of this: `src/lib/api/orders.ts` does, and a plugin page gets it from
the host without seeing the answer.

An account without a second factor is not asked. The Security page says so and
leads to enrolling one. An older server asks for a few things all the same; the
console then says what is missing and leads there.

### Stop all orders

The switch is on the Security page and in the command palette; each machine has
one of its own under Settings on its page. Turning it on is one confirmation
with an optional reason. Turning it off asks for the second factor. Machines,
their services, their reports and sign-in go on. While the switch for all
machines is on, every page shows a banner, and a button that would send an order
is off and says why. Signing services is no order and goes on working. A switch set on the server itself can only be lifted there.

When the server counts the tasks that wait (`waiting_tasks`), turning a switch
off first asks what becomes of them: cancel them, which is chosen, or let them
run. With none waiting there is no question; when the number is not known the
question says so and stays. The result says how many were cancelled or run, and
whose tasks go on waiting behind a switch of their own. Such a server also
refuses resolvers, static addresses, checks and beacon settings while a switch
is on; those controls are off with the same reason as an order (the `setting`
need in `src/lib/orderTarget.ts`).

The page says on, off or not known. Off needs a read that succeeded in the last
75 seconds; without one the state is not known, a retry is offered, and stopping
stays possible. Turning the switch on is judged by the state read afterwards, not
by the answer alone, and one that did not work stays on every page until it is
retried or closed. Turning it off is judged the same way after an error: still
on, off all the same, or not known.

`src/lib/orderTarget.ts` decides whether an order can go to a machine: the switch
for all, the switch of the machine, orders stopped on the machine, and its level.
Every button, menu, confirmation and handler asks it through `useOrderBlock`.

### Console tokens

A new token ends after 7, 30 (the default) or 90 days; only the automation tier
may have no end date. It can be limited to networks. The list shows the end, the
networks and where a token was last used. Changing a password or a user's rights
offers to revoke that account's tokens in the same step. That is chosen by
default for a password and for rights that only go; when some go and others come,
it is offered and not chosen.

### What a machine sets for itself

A machine can take no orders (`Observe only`) or report only that it is online
(`Private`). The console shows this and cannot change it. An item the machine
does not report reads `Withheld`: neutral, in no count of healthy or broken
machines, and never replaced by an older reading. Buttons for orders the machine
would refuse are off with the reason. When it withholds more than was accepted,
its page lists the items with one action that accepts exactly that list.

A server that has none of this sends none of its fields, and the console then
shows none of it.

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
- bare tokens such as `linux`, `team-a`, `exec`, or `vpn-lines`

Common examples:

- `AND(exec, root)`
- `AND(exec, NOT(terminal))`
- `OR(linux, darwin, amd64, arm64)`
- `AND(tag:team-a, agent:exec, NOT(agent:terminal))`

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

The map shows where the machines are, what they provide and how they are
linked. It is a picture for orientation, not a policy topology compiler, and
no location on it is an identity, an authorization input or a firewall input.

### Space

The map takes the whole main region at every size and the page does not scroll.
The flat map is Web Mercator from 78 N to 58 S; an area taller than that shows
ocean past it, never an empty band. A machine farther north or south can still be
brought into the clear part of the map; its surroundings are then ocean. The
small map on Home cannot be moved: it draws such a machine at its edge and says
so in the mark's name. The world repeats sideways without end. Each mark is drawn
once, in the copy that is on screen and beside the panel, and a line ends at its
marks or at the edge of the map.

The opening view, and "Show the whole fleet", hold every machine that has a
place in the part of the map the title and the panel leave free. The widest
stretch of longitude without a machine becomes the edge, so what lies under the
panel is ocean or a second copy of the world. In a small window beside the panel
the map zooms out further than elsewhere to hold them all. A phone is too narrow for a fleet
on every side of the world: it opens on the stretch that holds the most.

The title, how fresh the node list is, the filters and the layers lie over the
map. Regions, machines without a place, service totals, the legend and the list
of cables are in one panel, which remembers whether it was closed (this browser
only). On a phone it is a sheet from the bottom, closed at first. The map keeps
its own view clear of whatever covers it. The full screen button hides the
console around the map; Escape leaves it. The warning about an unofficial
publisher or an unsigned plugin stays.

### Moving

- a drag pans, the wheel or a pinch zooms at the pointer, a double click zooms in (with Shift, out)
- `+`, `-` and `0` zoom and fit the fleet; the arrow keys go from mark to mark and bring the next one into view
- `Page Down` and `Page Up` go through every mark in one order, on the globe the far side's too
- a region in the panel brings itself into view and opens to its machines; each of them puts itself on the map, in focus and with its own card, also where it shares a mark
- a cable in the panel brings itself into view
- in a page nobody sees, and with reduced motion, a move is at its end at once
- until someone moves the map it follows the fleet, the filters and the panel; fitting it hands it back

A finer coastline is loaded past 10 px per degree. The deepest zoom is 128 px
per degree: a GeoIP location is a city's point, so more would show nothing true.

### Marks

A mark has the colour of its worst machine and, where there are several, their
number inside. The red number says one thing: how many of its machines need a
hand, because they are not reporting or because a service on them failed or
keeps restarting. A machine with both counts once, and a lone machine that is
not reporting has no number, since its mark is red already.

From 8 px per degree on, a mark of one machine has its name and two or three
main services beside it. A name that would run into a mark or another name is
left out; machines that need a hand are placed first. The agent, SSH and
exporters are never named there.

A click opens one machine, zooms into
a group, or spreads machines on one spot around it. A group on the globe that no
zoom can part opens its list at the first click. On a touch screen the first
tap on a machine shows its card, and Open on the card opens the machine.

The card names a machine's main services: broken ones first, then proxies
(sing-box), databases and web servers, then the rest, with the agent, SSH and
exporters last. Each is a link to the service's page. The numbers
come from `GET /api/services`. A machine that never reported is said to have
never reported, and a server without the route is said to be one; neither reads
as zero.

### Lines

A machine's card lists the machines it has VPN lines with, how many each way,
how the server knows of them (committed, declared or inferred) and what is known
to have failed or drifted. A tap or a click on a line opens the line's own card.
A server without the topology route is drawn from its line chains, one line per
source line.

VPN lines between two marks are one line, 1 to 2 px wide by how many there are,
with the machines and both directions on its card. They rest at a fifth of full
strength, so two hundred of them leave the map readable. Pointing at a line,
pointing at or focusing a mark, or having a machine open, lights its lines and
dims the rest. The legend counts the lines
that are not drawn and says why. With Latency on, arcs from one source show the
last hour's p50.

A line is a straight connection between two points. It does not show the way
the traffic takes.

### How old it is

The title says how fresh the node list is. Services, incidents, latency and VPN
lines are read apart from it. When a newer read of one fails or is overdue, its
last answer stays on the map, and a line over the map names it with its age and
the reason. Reads of the same age and reason share a line, others have their own,
and one retry covers them all; the card and the panel give the age again beside the
numbers.

Whether a machine's service list is whole is the service list's own judgement. A
machine that never reported, went quiet, or sent a list cut short says so on its
card and in the panel, also when the number is zero.

### Submarine cables

A layer for orientation in the magenta sea charts use, on from 768 px and off on
a phone (`?cables=on|off` overrides both). A solid line is a route from
OpenStreetMap, which is incomplete; the panel says how much it holds. A dashed
line joins the landing points of a Pacific cable whose route is not known, and
its card says so. [docs/map-data.md](./docs/map-data.md) has the
license and the gaps. The credit in the corner is required while the layer is
on. The console does not know which cables any traffic uses, and no text may
suggest that it does.

### Address

`mode=3d` (the globe), `owner`, `group`, `layer=latency`, `cables`, and
`open=<node id>`.

### Locations

`NodeGeo` is operator-owned display metadata. A lookup can fill it and an
operator can override it on the node's Settings tab, which each machine without
a place links to.

## Services, incidents and leftovers

An incident about a service, a certificate or a protection says what it affects
and has one link. A service opens its page. A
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
- `host:` finds the services that a name from Cloudflare ends at. The list reads
  those names only when a query asks for them, and says so when it could not.
  An account that may not read names has no such field. There is none for a
  certificate.
- The server leaves system parts out until they are asked for, except the signed
  ones. A query such as
  `is:system` says that they are hidden and offers to show them.

The chips, the category and the grouping apply to what the query keeps, and the
counts on the chips count that.

A service's name leads to its page, and Enter in the search field does too when
the search left exactly one row. The list is at `/services`; `/platform/cloud`
leads there with its query.

`services.row=<id>` in the address names the row to show. The list turns on
system parts, clears the query and the filters, opens the group and turns the
page when one of them hides the row, then drops the key. A query that does not
read hides every row.

### The page of one service

`/services/<node>/<supervisor>/<name>` answers what a service is, how it is
reached, what protects it, what it costs and whether it is as it was signed. One
request fills the page, and it reads itself again every half minute. The header
says when the machine reported; how old the page itself is shows only when a read
failed or is late.

- **The path leads.** Each way from outside to the service is a line with a
  station for each step, and each step says where it was learned from: seen, from
  a configuration, from Cloudflare, or stated by you. Its age is shown when it is
  old, and on focus or press. Where nobody saw a step the line breaks and says
  why. A path that does not arrive says where it stops. Nothing on it is green or
  ticked: a source is where something was learned, not a proof.
- **Four answers.** A section is there, known to be empty, not known with the
  reason, or not for this account with the scope that is missing. An empty list
  that the server did not call empty reads as not known. "Not visible" says what
  Lattice cannot see at all, and is always printed.
- **Ports.** Ports with one address and one answer share a row. Rules are listed
  in the order they are tried. Until the machine reported the table that these
  rules make, every sentence says what the rules in Lattice would do, and not
  what the machine does: it may still run the rules from before. Firewall tables
  that Lattice did not make are named, because they can block what is allowed.
- **Signing** uses the dialogs of the list. What differs stands above the path.
  A change that arrives while the page is open shows in the header, and the
  section moves only when the page is opened again or a decision was made, so
  nothing moves under a reader.
- **Gone or not yours.** The server answers both with one 404, so the page says
  both. What was read stays, dimmed, and nothing can be signed on it until it is
  read again.
- **Codes.** A code the console has no words for is printed as it is, after a
  sentence that says it came from the server.

- **Names from Cloudflare.** A name that is an alias, a tunnel and a host outside
  are steps like the others, and a name without a record says which wildcard
  answers for it. Access is told as it was found: "No Access application covers
  it" is a fact and has no colour, and a policy that lets requests through is
  never said to let everybody through. While the names are not whole, the
  section says that a missing one proves nothing.

A server from before this page answers its address with a plain 404. The console
asks once for each server build, and names then lead to the row in the list.

The command palette finds services as well: `:7001` is a port and nothing else,
`7001` a port or a text, and a name counts by title, unit, then machine. The name
an operator signed counts as a title, and stands first when it is what matched. Broken
services come first and parts of the system last. Past eight, the last entry opens
the list with exactly the services it counted: `any:nginx` there finds by the rule
of the palette, a name of the service or its machine, or a port. The last entry in the menu of every list's search
field opens the palette with the text that was typed.

### Names

The layer Names of `/services` (`?view=names`) lists every A, AAAA and CNAME name
of the zones that the Cloudflare token can read, and where each leads. It is
there for an account with `inventory:read` on every machine, and on a server
that has the route. The console asks once and remembers a 404 until the server
shows another build, and a 403 for as long as that account is signed in.

- One row is one name, with all of its records, tunnel rules and targets inside,
  and every count is of names. A row opens its ways in place, each drawn as on
  the page of a service.
- What leads nowhere comes first, then addresses that were not found, then what
  is not known. A name with several ways stands where the first of them puts it,
  and counts under the chip of each.
- An end that is not a service always has its reason. "Not known" is never told
  as nowhere, and an end that the console does not know counts as not known.
  Bare, "Leads nowhere" is only for a name without another end. When a name also
  works, the line says which requests or which record it is about ("Requests to
  ^/api lead nowhere", "Its AAAA record leads nowhere"), and "Some requests" when
  nothing tells them apart. A path is named only when every rule by path ends the
  same way and the rest otherwise: the rules of a tunnel are tried in an order
  that the server does not send, and one can take requests of another. The palette
  and the opened row do the same.
- An address counts as not found when no machine that tells its addresses has it. A
  machine can keep them to itself, so nothing says that no machine has it.
- An address that belonged to a machine which was removed from Lattice says so,
  and that the machine may still run and answer. Nothing suggests that a record
  can go.
- On the page of a service, a name whose record has an address that no machine is
  known to have says that it can be the address of this machine. It is not told
  as leading elsewhere.
- When names are missing from the index of the services, a `host:` query says so
  beside its result.
- A proxied name says so in its row, and what that leaves open stands under the
  list and in every opened row.
- Over the list stands how whole it is: one quiet line when all is well,
  otherwise one sentence for each part that was refused, failed, was cut or is
  old, and that a missing name proves nothing. An answer that does not hold every
  name says that too, and the count then ends in a plus. Parts that say the same share a
  sentence. What Cloudflare wrote is printed as text.
- Without a token that can be used there is no list and no `Read now`, but what to
  do. `Read now` needs `inventory:admin`. It does not wait: the list is read
  every few seconds until the new answer is there. When the server refuses it,
  the line says that Cloudflare was not asked; when the answer is lost or the
  server is at fault, that it is not known whether the reading began.
- The list is read again every minute while it is on screen, and never twice at a
  time. What is open, the focus and the place on the page stay.
- Without the route (404) or the right (403) there is no tab. After any other
  failure of the first read, or an answer that is no list of names, the tab is
  there with the failure in words and `Retry`.
- The search is the query language: `end:nowhere`, `zone:example.org`,
  `machine:edge`, `reason:address_unknown`, `access:none`, `is:proxied`. A name with several
  ways has the values of all of them, so `-end:service` leaves out every name
  that has one way to a service. `names.row=<name>` in the address opens a row
  and clears what hides it.

The command palette has a group for names. A name whose every way ends at the
same service opens that service, any other opens its row here. The palette looks
for names by themselves only; this list also searches what the records say and
the machines and services on the way.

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
  new values. They are judged as on a freshly opened row, so the button can be
  off. When someone else signed, retired or removed the signature meanwhile, the
  decision is over: the dialog says so and offers only to open it again from fresh
  data, without the note that was typed. Signing several answers for each one:
  what worked stays, and every service that was not signed is named with the
  reason.
- What gets signed can be read before it is signed: every value, and each port
  with its exact address. In a list of several the short line counts the port
  entries it leaves out, and a button shows them all. The values are the
  server's proposal, never put together by the console. Those of a stopped
  service that nobody can see now read `kept from the last signature, not visible
  now`, and a port that only one report had reads `seen once, not signed`.
  When such a port is all that changed, there is nothing to accept yet, and the
  dialog says so.
- A signed service shows what was signed, also when it is missing.
- A service that cannot be signed says why, in the menu and while selecting, and
  cannot be selected. The server gives the reason as a code, and each code has one
  sentence, which the row, the dialogs and the baseline share.
- Missing means that a complete, current list of the machine no longer has the
  service. The server does not send when it was last seen, so the row says when
  it was signed and how old that list is.
- Not known is never a change, and never a match either. The row says why. Home
  says that nothing changed only when every signed service could be compared;
  otherwise it says how many could not, and leads to them.
- On a machine that withholds its services, the signed ones read `Withheld`:
  neither missing nor changed, and in no count of states. It cannot get a
  baseline; one it has can be removed.
- Retiring says that a service should not run any more. It stops nothing: until
  the operator does, the service shows as back again.
- A baseline signs everything a machine runs apart from its system parts. From
  then on a port beyond the machine that nobody signed opens an incident. The
  dialog names every port beyond the machine that the baseline stores, because
  that is what it compares with. Ports that are open and not stored, such as one
  seen once, stand apart, and it says that nothing listens only when there is
  none of either. It names what is left out with the reason, also a service that
  does not run and was never signed or one that is not listed now, and the retired
  services it signs again. What was signed about a service that is left out stays,
  and the dialog says so. It is set on the node page, in a row's menu, or in the header of
  a machine when the list is grouped by machine. A baseline can be removed also
  while its machine is silent.
- The tab, the first chip and the share of signed services count the same rows:
  missing services and signed system parts are in, other system parts are not.
- The chips are one choice: a state or a balance. The query combines them
  (`is:failed balance:changed`).
- Signing needs `workload:admin` on the machine, also for an account confined to
  some machines. Without it the same dialogs open and have no action.

A server from before signing sends none of this. The console sees that by the
shape of its report and shows the list, the query and the Home card as they were,
without a control or a word about signatures.

Nothing here changes a machine. The old workload records sign nothing by
themselves. While an operator has not decided on some, a short list above the
services asks for it: it opens the dialog for several with exactly the ones that
can be signed, and names the others with the reason. A record whose service
cannot be signed can be removed from the list, after one confirmation, and does
not come back. Under Workloads the records are read-only, and each says whether
its service is signed.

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
