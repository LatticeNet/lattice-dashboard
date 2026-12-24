<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch, type Component } from "vue";
import { useRouter, type RouteLocationRaw } from "vue-router";
import { useI18n } from "vue-i18n";
import {
  DialogRoot,
  DialogPortal,
  DialogOverlay,
  DialogContent,
  DialogTitle,
  DialogDescription,
  ComboboxRoot,
  ComboboxInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxLabel,
  ComboboxItem,
  VisuallyHidden,
} from "reka-ui";
import { AppWindow, ArrowRight, CalendarCheck, Globe, Keyboard, Link2, ListChecks, List, OctagonPause, Play, Search, Server, Share2, ShieldCheck, UserPlus, UserRound, Zap } from "lucide-vue-next";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth";
import { useOrderBlock } from "@/composables/useOrderBlock";
import { useOrderStopsStore } from "@/stores/orderStops";
import type { NavItem } from "@/router/nav";
import { api, beginOrder, isActionablePendingApproval, isOrderNotSent, unwrap, type ApprovalView, type Node, type ServiceIndexEntry } from "@/lib/api";
import { usePaletteRequests } from "@/composables/usePaletteRequest";
import { sha256Hex } from "@/lib/crypto";
import { approvalRawLabel, approvalTitleMessage } from "@/lib/approvalKind";
import { notSentReason, partitionBatchResults, runWithConcurrency } from "@/views/operations/approvalsModel";
import { approvalDigest } from "@/views/operations/approvalsListModel";
import { useConsoleNavigation } from "@/layout/useConsoleNavigation";
import { shortcutsHelpOpen } from "@/layout/useKeyboardShortcuts";
import { isRouteMissing, noteNoServicePages, servicePagesHere, servicePath } from "@/components/services/serviceRoutes";
import { localNameOf } from "@/components/services/serviceRosterModel";
import { serviceRowTarget } from "@/views/fleet/attentionModel";
import { destinations, nameEntries as groupNames, onlyService, type NameEntry } from "@/components/services/names/namesModel";
import { mayReadNames, nameRowTarget, readNames } from "@/components/services/names/namesRoutes";
import { endText } from "@/components/services/names/namesWords";
import { PALETTE_NAMES, nameHits, nameListOf } from "./paletteNames";
import { PALETTE_SERVICES, isPortQuery, serviceHits, serviceListOf } from "./paletteServices";
import {
  StaleLoadError,
  VPN_CORE_PLUGIN_ID,
  VPN_USERS_PAGE,
  VPN_USERS_SERVICE,
  createPrincipalCache,
  filterPendingSystemApprovals,
  objectState,
  paletteIdentities,
  paletteIdJump,
  paletteJumpLocation,
  paletteListAccess,
  paletteShares,
  paletteTermsKey,
  pushRecentObject,
  rankPaletteEntries,
  readRecentObjects,
  serializeRecentObjects,
  wantsIdentityList,
  type PaletteEntry,
  type PaletteGroup,
  type PaletteIdentity,
  type PaletteShare,
  type RecentObject,
} from "./commandPaletteModel";

/**
 * Cmd/Ctrl+K command palette.
 *
 * It reaches what an operator comes to do, not only the page titles: every
 * page the sidebar lists (the official plugins' pages in their console
 * sections and third-party ones under Extensions, from the same
 * useConsoleNavigation the sidebar reads, so it can never offer a page the
 * principal may not open), nodes by name, id, address and tag, services by
 * port and name (paletteServices), names from Cloudflare (paletteNames), the approvals waiting, VPN identities by address and name, subscription shares
 * by name, a pasted approval, task or node id, and a few actions ("approve",
 * "renew", "add VPN user", "share subscription"). Verbs and synonyms find
 * pages through the locales' search words.
 *
 * Nodes, pending approvals and shares are read when the palette opens, each
 * behind a 30 s cache, and the last answer stays on screen while a refresh
 * runs, so opening it never waits on the network. Identities are read on the
 * first keystroke of an opening instead (or on open when a recent identity
 * needs its words), behind a five-minute cache, because each read is an
 * audited plugin call that answers every identity
 * (commandPaletteModel.wantsIdentityList). The services are read on the first
 * keystroke too, behind the 30 s cache; a server from before design 35 S4 has
 * no such list, and the group is then not there and not asked for again. The
 * names are read the same way, and are not there for an account that may not
 * read them (namesRoutes). Each list is read only when the
 * page that opens its objects is one the principal may open (the same gate
 * as the sidebar): identities through vpn-core's own users/list method on
 * the plugin call path, when vpn-core's Users page is listed; shares through
 * the share list Publishing reads, with proxy:admin as Publishing requires.
 * The share list carries each share's token, which is its link;
 * commandPaletteModel.paletteShares drops it on receipt. Every cache belongs
 * to the principal that loaded it (commandPaletteModel.createPrincipalCache).
 * Ranking is a pure function (commandPaletteModel.rankPaletteEntries); the
 * Combobox's own filter is off. Built on reka-ui DialogRoot (focus trap,
 * Esc) wrapping a ComboboxRoot (arrows, Home, End, Enter).
 *
 * Recent pages keep nav names only. Recent objects keep a kind and an id,
 * for the principal that opened them, and take their words from the lists
 * read on open, so nothing sensitive sits in storage and an object the
 * principal can no longer read is not shown.
 */
const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ (e: "update:open", value: boolean): void }>();

const router = useRouter();
const auth = useAuthStore();
const stops = useOrderStopsStore();
const { t } = useI18n();

const RECENTS_KEY = "lattice.ui.commandRecents";
const RECENT_OBJECTS_KEY = "lattice.ui.commandRecentObjects";
const RECENTS_MAX = 5;
const CACHE_MS = 30_000;
/**
 * The identity list rides vpn-core's users/list on the plugin call path, and
 * the server writes one plugin.call audit row per call. Identities change
 * rarely, so the palette rereads them at most every five minutes, and only
 * for an opening that searches (wantsIdentityList); a user added since is on
 * the Users page.
 */
const IDENTITY_CACHE_MS = 5 * 60_000;
const LIMITS: Partial<Record<PaletteGroup, number>> = { action: 5, approval: 6, node: 8, service: PALETTE_SERVICES + 1, name: PALETTE_NAMES + 1, identity: 8, share: 6, page: 12 };

const search = ref("");
const query = computed(() => search.value.trim());

const isOpen = computed({
  get: () => props.open,
  set: (v: boolean) => emit("update:open", v),
});

type ActionId = "approve-system-events" | "keyboard-shortcuts" | "stop-orders";
type Payload =
  | { type: "nav"; item: NavItem; icon: Component }
  | { type: "go"; to: RouteLocationRaw; icon: Component; object?: RecentObject }
  | { type: "action"; id: ActionId; icon: Component };
type Entry = PaletteEntry<Payload>;

// ── Pages ─────────────────────────────────────────────────────────────────

const { consoleSections, extensionItems } = useConsoleNavigation();

interface PageGroup {
  id: string;
  label: string;
  items: NavItem[];
}

const pageGroups = computed<PageGroup[]>(() => [
  ...consoleSections.value.map((section) => ({ id: section.id, label: t(`nav.sections.${section.id}`), items: section.items })),
  ...(extensionItems.value.length
    ? [{ id: "extensions", label: t("shell.sidebar.extensions"), items: extensionItems.value as NavItem[] }]
    : []),
]);

/** Every page the principal may open, by nav name (recents and actions resolve through it). */
const itemsByName = computed(() => {
  const map = new Map<string, NavItem>();
  for (const group of pageGroups.value) for (const item of group.items) map.set(item.name, item);
  return map;
});

/** Which object lists this principal may read, by the gates of the pages that open them. */
const access = computed(() => paletteListAccess(itemsByName.value, (scope) => auth.can(scope)));

/** The principal each list cache belongs to (createPrincipalCache). */
const actorId = () => auth.principal?.actor_id;

function navLabel(item: NavItem): string {
  return item.plugin ? item.title : t(`nav.items.${item.name}`);
}

/** A locale's search words for `key`, and the English ones when they differ. */
function termsOf(key: string | null): string[] {
  if (!key) return [];
  const path = `shell.command.terms.${key}`;
  const local = t(path);
  const english = t(path, {}, { locale: "en" });
  return local === english ? [local] : [local, english];
}

function pageEntry(item: NavItem, group: PageGroup, withDetail: boolean): Entry {
  const route = (item as NavItem & { route?: string }).route;
  return {
    key: `page:${item.name}`,
    group: "page",
    label: navLabel(item),
    detail: withDetail ? (item.plugin ? `${group.label} · ${item.plugin.name}` : group.label) : undefined,
    terms: [...termsOf(paletteTermsKey({ name: item.name, plugin: item.plugin, route })), item.plugin?.name ?? "", item.path],
    payload: { type: "nav", item, icon: item.icon as Component },
  };
}

const pageEntries = computed<Entry[]>(() => pageGroups.value.flatMap((group) => group.items.map((item) => pageEntry(item, group, true))));

// ── Recents ───────────────────────────────────────────────────────────────

function readRecents(): string[] {
  try {
    const raw = localStorage.getItem(RECENTS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((n): n is string => typeof n === "string") : [];
  } catch {
    return [];
  }
}

const recentNames = ref<string[]>(readRecents());

/** Recent pages still visible under the current scopes. */
const recentEntries = computed<Entry[]>(() =>
  recentNames.value
    .map((name) => pageEntries.value.find((entry) => entry.key === `page:${name}`))
    .filter((entry): entry is Entry => entry !== undefined)
    .slice(0, RECENTS_MAX)
    .map((entry) => ({ ...entry, key: `recent:${entry.key}`, detail: undefined })),
);

function pushRecent(name: string) {
  const next = [name, ...recentNames.value.filter((n) => n !== name)].slice(0, RECENTS_MAX);
  recentNames.value = next;
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(next));
  } catch {
    /* ignore quota / disabled storage */
  }
}

// ── Nodes ─────────────────────────────────────────────────────────────────

const nodesCache = createPrincipalCache<Node[]>(CACHE_MS, actorId);
const nodes = ref<Node[]>([]);

async function refreshNodes(): Promise<void> {
  if (!access.value.nodes) {
    nodes.value = [];
    return;
  }
  try {
    nodes.value = await nodesCache.load(() => api.nodes.list().then((r) => unwrap(r, "nodes")));
  } catch {
    // Keep the last list: a node that existed thirty seconds ago is still
    // the right place to jump to, and its page says if it is gone. A stale
    // load lands here too, after the principal watcher emptied the list.
  }
}

const nodeNames = computed(() => new Map(nodes.value.map((node) => [node.id, node.name])));

const nodeEntries = computed<Entry[]>(() =>
  nodes.value.map((node) => {
    const address = node.public_ip || node.internal_ip || node.public_ipv6 || "";
    return {
      key: `node:${node.id}`,
      group: "node",
      label: node.name || node.id,
      detail: [address, ...(node.tags ?? []).slice(0, 3)].filter(Boolean).join(" · ") || node.id,
      terms: [
        node.id,
        node.public_ip ?? "",
        node.public_ipv6 ?? "",
        node.internal_ip ?? "",
        node.internal_ipv6 ?? "",
        ...(node.tags ?? []),
        node.role ?? "",
        node.geo?.city ?? "",
        node.geo?.country ?? "",
        node.geo?.provider ?? "",
      ].filter(Boolean),
      payload: { type: "go", to: { name: "node-detail", params: { id: node.id } }, icon: Server, object: { kind: "node", id: node.id } },
    };
  }),
);

// ── Services ──────────────────────────────────────────────────────────────

const servicesCache = createPrincipalCache<ServiceIndexEntry[]>(CACHE_MS, actorId);
const services = ref<ServiceIndexEntry[]>([]);

async function refreshServices(): Promise<void> {
  if (!servicePagesHere.value || !auth.can("node:read")) {
    services.value = [];
    return;
  }
  try {
    services.value = await servicesCache.load(() => api.services.index().then((answer) => answer.services ?? []));
  } catch (error) {
    // Keep the last list, as for nodes. A server without the route is not asked again.
    if (isRouteMissing(error)) noteNoServicePages();
  }
}

/** As for the identities: once per opening, when there is something to look for. */
let servicesAsked = false;
function askServices(): void {
  if (servicesAsked || !query.value) return;
  servicesAsked = true;
  void refreshServices();
}

const serviceEntries = computed<Entry[]>(() => {
  const hits = servicePagesHere.value ? serviceHits(services.value, query.value) : [];
  const score = Math.max(0, ...hits.map((hit) => hit.score));
  const entries = hits.slice(0, PALETTE_SERVICES).map(({ service, label }): Entry => {
    const broken = service.health === "failed" || service.health === "flapping";
    const own = localNameOf(service.id) || service.name;
    return {
      key: `service:${service.id}`,
      group: "service",
      label,
      detail: [
        label === service.title ? "" : service.title,
        service.node_name || service.node_id,
        broken ? t(`fleet.services.health.${service.health}`) : "",
        [label, service.title].some((line) => line.toLowerCase() === own.toLowerCase()) ? "" : own,
        service.ports.slice(0, 3).map((port) => port.slice(port.indexOf("/") + 1)).join(", "),
      ].filter(Boolean).join(" · "),
      score,
      payload: { type: "go", to: servicePath(service.id) ?? serviceRowTarget(service.node_id, service.id), icon: AppWindow },
    };
  });
  const list = serviceListOf(hits, query.value);
  if (list) {
    entries.push({
      key: "service:list",
      group: "service",
      label: t("shell.command.servicesInList", { n: list.count }),
      score,
      payload: { type: "go", to: list.to, icon: List },
    });
  }
  return entries;
});

// ── Names ─────────────────────────────────────────────────────────────────

const namesCache = createPrincipalCache<NameEntry[]>(CACHE_MS, actorId);
const names = shallowRef<NameEntry[]>([]);

async function refreshNames(): Promise<void> {
  if (!mayReadNames(auth)) {
    names.value = [];
    return;
  }
  try {
    names.value = await namesCache.load(() => readNames(actorId()).then((report) => groupNames(report.names)));
  } catch {
    // Keep the last list, as for nodes. A server or an account without names is remembered by readNames.
  }
}

/** As for the services. A port is not part of a name. */
let namesAsked = false;
function askNames(): void {
  if (namesAsked || !query.value || isPortQuery(query.value)) return;
  namesAsked = true;
  void refreshNames();
}

/** Where a name leads, for the second line. */
function placeOf(entry: NameEntry): string {
  const [place, ...others] = destinations(entry);
  if (!place) return "";
  const where =
    place.end === "service" && place.service
      ? [place.service.label, place.machine?.label].filter(Boolean).join(" · ")
      : place.end === "machine" && place.machine
        ? place.machine.label
        : place.end === "outside" && place.outside
          ? place.outside
          : endText(t, place);
  return others.length ? `${where} · ${t("names.morePlaces", { n: others.length }, others.length)}` : where;
}

const nameEntries = computed<Entry[]>(() => {
  const hits = mayReadNames(auth) ? nameHits(names.value, query.value) : [];
  const score = Math.max(0, ...hits.slice(0, 1).map((hit) => hit.score));
  const entries = hits.slice(0, PALETTE_NAMES).map(({ entry }): Entry => {
    // A name with another way as well opens its row, which shows them all.
    const service = onlyService(entry);
    return {
      key: `name:${entry.name}`,
      group: "name",
      label: entry.name,
      detail: placeOf(entry),
      score,
      payload: { type: "go", to: service ? serviceRowTarget(entry.ways[0]!.node_id ?? "", service) : nameRowTarget(entry.name), icon: Globe },
    };
  });
  const list = nameListOf(hits, query.value);
  if (list) entries.push({ key: "name:list", group: "name", label: t("names.palette.all", { n: list.count }), score, payload: { type: "go", to: list.to, icon: List } });
  return entries;
});

// ── Approvals ─────────────────────────────────────────────────────────────
// The server proposes its own plans (fleet upgrades, metadata syncs) stamped
// with the lattice-server actor. When any are pending, the palette offers one
// batch action that runs the exact event-card path from the Approvals inbox,
// same plan-digest binding, same single-item approve endpoint, same
// concurrency cap. Every other pending approval is listed to open in its
// sheet, read only: the palette never decides a plan the operator has not
// seen. The list is fetched on open behind a 30s cache; a failed fetch keeps
// the last answer and hides the batch action until the next open.

const approvalsCache = createPrincipalCache<ApprovalView[]>(CACHE_MS, actorId);
const pendingApprovals = ref<ApprovalView[]>([]);
const pendingSystemApprovals = ref<ApprovalView[]>([]);
const systemActionRunning = ref(false);

async function refreshApprovals(): Promise<void> {
  if (!access.value.approvals) {
    pendingApprovals.value = [];
    pendingSystemApprovals.value = [];
    return;
  }
  try {
    const approvals = await approvalsCache.load(() => api.approvals.list({ status: "pending" }).then((r) => unwrap(r, "approvals")));
    pendingApprovals.value = approvals.filter((item) => item.status === "pending");
    // Stale plans would fail server-side, so the batch counts only the items
    // the Approvals event cards would also act on.
    pendingSystemApprovals.value = filterPendingSystemApprovals(approvals).filter(isActionablePendingApproval);
  } catch (error) {
    // A stale load was overtaken by whoever invalidated (the principal
    // watcher, or the batch action that set the remainder itself), and that
    // code already wrote the right state.
    if (!(error instanceof StaleLoadError)) pendingSystemApprovals.value = [];
  }
}

const orderBlock = useOrderBlock();
/** The plans whose machine can take them now. The others stay pending, and the inbox says why. */
const sendable = (items: readonly ApprovalView[]): ApprovalView[] => items.filter((item) => !orderBlock.blockOf(orderBlock.target(item.node_id, nodes.value)));
const sendableSystemApprovals = computed(() => sendable(pendingSystemApprovals.value));
const showSystemApproveAction = computed(() => sendableSystemApprovals.value.length > 0 && auth.can("network:apply"));

function approvalTitle(approval: ApprovalView): string {
  const message = approvalTitleMessage(approval);
  return t(message.key, message.params);
}

const approvalEntries = computed<Entry[]>(() =>
  pendingApprovals.value.map((approval) => ({
    key: `approval:${approval.id}`,
    group: "approval",
    label: approvalTitle(approval),
    detail: t("shell.command.approvalDetail", {
      node: nodeNames.value.get(approval.node_id) ?? approval.node_id,
      raw: approvalRawLabel(approval),
    }),
    terms: [approval.id, approval.node_id, nodeNames.value.get(approval.node_id) ?? "", ...termsOf("approvals")],
    payload: { type: "go", to: { path: "/approvals", query: { open: approval.id } }, icon: ShieldCheck, object: { kind: "approval", id: approval.id } },
  })),
);

// ── VPN identities ────────────────────────────────────────────────────────
// Read through vpn-core's users/list, the method its Users page reads, on
// the plugin call path the server gates by the manifest's scope
// (vpncore:read). Offered only while vpn-core's Users page is one this
// principal may open, and an identity opens in that page's panel (`open` is
// vpn-core's page-state key for the open object).

const identitiesCache = createPrincipalCache<PaletteIdentity[]>(IDENTITY_CACHE_MS, actorId);
const identities = ref<PaletteIdentity[]>([]);

async function refreshIdentities(): Promise<void> {
  if (!access.value.identities) {
    identities.value = [];
    return;
  }
  try {
    identities.value = await identitiesCache.load(() =>
      api.plugins.call(VPN_CORE_PLUGIN_ID, VPN_USERS_SERVICE, "list").then(paletteIdentities),
    );
  } catch {
    // Keep the last list, as for nodes: the Users page says if one is gone.
  }
}

/**
 * Whether this opening has asked for the identity list: at most once per
 * opening (a failed read is retried by the next opening, not by the next
 * keystroke), and only once the opening has a use for it.
 */
let identitiesAsked = false;

function askIdentities(): void {
  if (identitiesAsked || !wantsIdentityList(query.value, recentObjects.value)) return;
  identitiesAsked = true;
  void refreshIdentities();
}

const identityEntries = computed<Entry[]>(() => {
  const users = itemsByName.value.get(VPN_USERS_PAGE);
  if (!users) return [];
  const now = Date.now();
  return identities.value.map((identity) => {
    const state = objectState(identity, now);
    return {
      key: `identity:${identity.id}`,
      group: "identity",
      label: identity.email,
      detail: [identity.name, identity.group, state === "on" ? "" : t(`shell.command.objectState.${state}`)].filter(Boolean).join(" · ") || t("shell.command.identityDetail"),
      terms: [identity.id, identity.name ?? "", identity.group ?? "", ...termsOf("vpnUsers")].filter(Boolean),
      payload: { type: "go", to: { path: users.path, query: { open: identity.id } }, icon: UserRound, object: { kind: "identity", id: identity.id } },
    };
  });
});

// ── Subscription shares ───────────────────────────────────────────────────
// The list Publishing reads, behind the scope Publishing asks for it
// (proxy:admin). The projection keeps the name and the state and drops the
// token, so the palette never holds a link; a share opens in Publishing's
// sheet, which reads it itself.

const sharesCache = createPrincipalCache<PaletteShare[]>(CACHE_MS, actorId);
const shares = ref<PaletteShare[]>([]);

async function refreshShares(): Promise<void> {
  if (!access.value.shares) {
    shares.value = [];
    return;
  }
  try {
    shares.value = await sharesCache.load(() => api.subscriptionShares.list().then(paletteShares));
  } catch {
    // Keep the last list; Publishing says if a share is gone.
  }
}

const shareEntries = computed<Entry[]>(() => {
  if (!access.value.shares) return [];
  const now = Date.now();
  return shares.value.map((share) => {
    const state = objectState(share, now);
    return {
      key: `share:${share.id}`,
      group: "share",
      label: share.slug,
      detail: [t("shell.command.shareDetail"), state === "on" ? "" : t(`shell.command.objectState.${state}`)].filter(Boolean).join(" · "),
      terms: [share.id, ...termsOf("publishing")],
      payload: { type: "go", to: { path: "/platform/publishing", query: { open: share.id } }, icon: Link2, object: { kind: "share", id: share.id } },
    };
  });
});

// A list read for one principal is not served to the next one that signs in.
watch(
  () => auth.principal?.actor_id,
  () => {
    nodesCache.invalidate();
    servicesCache.invalidate();
    namesCache.invalidate();
    approvalsCache.invalidate();
    identitiesCache.invalidate();
    sharesCache.invalidate();
    nodes.value = [];
    services.value = [];
    servicesAsked = false;
    names.value = [];
    namesAsked = false;
    pendingApprovals.value = [];
    pendingSystemApprovals.value = [];
    identities.value = [];
    shares.value = [];
    recentObjects.value = readStoredRecentObjects();
    identitiesAsked = false;
  },
);

// ── Recent objects ────────────────────────────────────────────────────────

function readStoredRecentObjects(): RecentObject[] {
  try {
    return readRecentObjects(localStorage.getItem(RECENT_OBJECTS_KEY), auth.principal?.actor_id);
  } catch {
    return [];
  }
}

const recentObjects = ref<RecentObject[]>(readStoredRecentObjects());

function pushRecentObjectFor(object: RecentObject) {
  const owner = auth.principal?.actor_id;
  if (!owner) return;
  const next = pushRecentObject(readStoredRecentObjects(), object);
  recentObjects.value = next;
  try {
    localStorage.setItem(RECENT_OBJECTS_KEY, serializeRecentObjects(owner, next));
  } catch {
    /* ignore quota / disabled storage */
  }
}

/** Recent objects that are in a list this principal read: the row's words come from there. */
const recentObjectEntries = computed<Entry[]>(() => {
  const byKey = new Map<string, Entry>();
  for (const entry of [...nodeEntries.value, ...approvalEntries.value, ...identityEntries.value, ...shareEntries.value]) byKey.set(entry.key, entry);
  return recentObjects.value
    .map((object) => byKey.get(`${object.kind}:${object.id}`))
    .filter((entry): entry is Entry => entry !== undefined)
    .map((entry) => ({ ...entry, key: `recent:${entry.key}` }));
});

// ── Actions ───────────────────────────────────────────────────────────────

const actionEntries = computed<Entry[]>(() => {
  const out: Entry[] = [];
  if (showSystemApproveAction.value) {
    out.push({
      key: "action:approve-system-events",
      group: "action",
      label: t("shell.command.approveSystemEvents"),
      detail: String(sendableSystemApprovals.value.length),
      terms: termsOf("reviewNext"),
      payload: { type: "action", id: "approve-system-events", icon: Zap },
    });
  }
  // Next in the inbox's order: the actionable ones first, as the inbox asks.
  const next = pendingApprovals.value.find(isActionablePendingApproval) ?? pendingApprovals.value[0];
  if (next) {
    out.push({
      key: "action:review-next",
      group: "action",
      label: t("shell.command.reviewNext"),
      detail: t("shell.command.reviewNextDetail", { n: pendingApprovals.value.length }, pendingApprovals.value.length),
      terms: termsOf("reviewNext"),
      payload: { type: "go", to: { path: "/approvals", query: { open: next.id } }, icon: ListChecks },
    });
  }
  // vpn-core's page state key `create=1` opens New identity (vpn-core
  // 0.11.0-alpha.1), so the action lands on the form. An older vpn-core
  // ignores the key and the operator lands on Users, one click from it.
  const vpnUsers = itemsByName.value.get(VPN_USERS_PAGE);
  if (vpnUsers?.plugin) {
    out.push({
      key: "action:add-vpn-user",
      group: "action",
      label: t("shell.command.addVpnUser"),
      detail: t("shell.command.addVpnUserDetail"),
      terms: termsOf("addVpnUser"),
      payload: { type: "go", to: { path: vpnUsers.path, query: { create: "1" } }, icon: UserPlus },
    });
  }
  if (access.value.shares) {
    out.push({
      key: "action:share-subscription",
      group: "action",
      label: t("shell.command.shareSubscription"),
      detail: t("shell.command.shareSubscriptionDetail"),
      terms: termsOf("shareSubscription"),
      // The share pane's own deep link: it opens the create form, consumes the key, and writes nothing.
      payload: { type: "go", to: { path: "/platform/publishing", query: { create: "1" } }, icon: Share2 },
    });
  }
  const upcoming = itemsByName.value.get("upcoming");
  if (upcoming) {
    out.push({
      key: "action:record-renewal",
      group: "action",
      label: t("shell.command.recordRenewal"),
      detail: t("shell.command.recordRenewalDetail"),
      terms: termsOf("recordRenewal"),
      payload: { type: "nav", item: upcoming, icon: CalendarCheck },
    });
  }
  // One of the two: stop, or the way to the switch that is on.
  if (stops.canStopFleet) {
    // Known for certain; while it is not, stopping is what is offered.
    const stopped = stops.stateOf() === "on" && stops.sure;
    const words = [t("orders.stop.paletteTerms"), t("orders.stop.paletteTerms", {}, { locale: "en" }), t("orders.stop.stopAll", {}, { locale: "en" })];
    out.push({
      key: "action:stop-orders",
      group: "action",
      label: stopped ? t("orders.stop.allow") : t("orders.stop.stopAll"),
      detail: stopped ? t("orders.stop.paletteAllowDetail") : t("orders.stop.paletteDetail"),
      terms: words,
      payload: stopped
        ? { type: "go", to: { name: "settings-security", hash: "#stop-orders" }, icon: Play }
        : { type: "action", id: "stop-orders", icon: OctagonPause },
    });
  }
  out.push({
    key: "action:keyboard-shortcuts",
    group: "action",
    label: t("shell.command.keyboardShortcuts"),
    detail: "?",
    terms: termsOf("keyboardShortcuts"),
    payload: { type: "action", id: "keyboard-shortcuts", icon: Keyboard },
  });
  return out;
});

// ── A pasted id ───────────────────────────────────────────────────────────

const jumpEntry = computed<Entry | null>(() => {
  const jump = paletteIdJump(query.value);
  if (!jump) return null;
  const page = jump.kind === "approval" ? "approvals" : jump.kind === "task" ? "tasks" : "nodes";
  if (!itemsByName.value.has(page)) return null;
  const key = jump.kind === "approval" ? "jumpApproval" : jump.kind === "task" ? "jumpTask" : "jumpNode";
  return {
    key: `jump:${jump.id}`,
    group: "jump",
    label: t(`shell.command.${key}`, { id: jump.id }),
    terms: [jump.id],
    payload: { type: "go", to: paletteJumpLocation(jump), icon: ArrowRight },
  };
});

// ── Ranking ───────────────────────────────────────────────────────────────

const GROUP_LABEL: Record<PaletteGroup, string> = {
  jump: "shell.command.groupJump",
  action: "shell.command.actions",
  approval: "shell.command.groupApprovals",
  node: "shell.command.groupNodes",
  service: "shell.command.groupServices",
  name: "names.palette.group",
  identity: "shell.command.groupIdentities",
  share: "shell.command.groupShares",
  page: "shell.command.groupPages",
};

const rankedGroups = computed(() => {
  if (!query.value) return [];
  // ":7001" asks for a port and nothing else, unless this server cannot answer it.
  const entries = isPortQuery(query.value) && servicePagesHere.value ? serviceEntries.value : [
    ...(jumpEntry.value ? [jumpEntry.value] : []),
    ...actionEntries.value,
    ...approvalEntries.value,
    ...nodeEntries.value,
    ...serviceEntries.value,
    ...nameEntries.value,
    ...identityEntries.value,
    ...shareEntries.value,
    ...pageEntries.value,
  ];
  const ranked = rankPaletteEntries(entries, query.value, LIMITS);
  // A jump always shows for an id, even when its label is in another script.
  if (jumpEntry.value && !ranked.some((entry) => entry.key === jumpEntry.value?.key)) ranked.unshift(jumpEntry.value);
  const groups: { id: PaletteGroup; label: string; entries: Entry[] }[] = [];
  for (const entry of ranked) {
    let group = groups.find((candidate) => candidate.id === entry.group);
    if (!group) {
      group = { id: entry.group, label: t(GROUP_LABEL[entry.group]), entries: [] };
      groups.push(group);
    }
    group.entries.push(entry);
  }
  return groups;
});

/** Browsing (no query): recent pages and recent objects, the actions, then every page by section. */
const browseGroups = computed(() => [
  ...(recentEntries.value.length ? [{ id: "recent", label: t("shell.command.recent"), entries: recentEntries.value }] : []),
  ...(recentObjectEntries.value.length ? [{ id: "recent-objects", label: t("shell.command.recentObjects"), entries: recentObjectEntries.value }] : []),
  ...(actionEntries.value.length ? [{ id: "actions", label: t("shell.command.actions"), entries: actionEntries.value }] : []),
  ...pageGroups.value.map((group) => ({ id: `section-${group.id}`, label: group.label, entries: group.items.map((item) => pageEntry(item, group, false)) })),
]);

const shownGroups = computed(() => (query.value ? rankedGroups.value : browseGroups.value));

/**
 * The Combobox's own filter is off, so it does not move the highlight when
 * the list changes; keep it on the best match, where Enter lands.
 */
const combo = ref<{ highlightFirstItem?: () => void } | null>(null);
watch(
  () => shownGroups.value.map((group) => group.entries.map((entry) => entry.key).join(",")).join("|"),
  async () => {
    await nextTick();
    combo.value?.highlightFirstItem?.();
  },
);

function onPick(value: unknown) {
  const entry = value as Entry | null | undefined;
  const payload = entry?.payload;
  if (!payload) return;
  if (payload.type === "action") {
    if (payload.id === "approve-system-events") void runApproveSystemEvents();
    if (payload.id === "stop-orders") {
      isOpen.value = false;
      setTimeout(() => stops.ask({ scope: "fleet" }), 0);
    }
    if (payload.id === "keyboard-shortcuts") {
      isOpen.value = false;
      // After the palette has let go of focus, or its close would take it back.
      setTimeout(() => (shortcutsHelpOpen.value = true), 0);
    }
    return;
  }
  isOpen.value = false;
  if (payload.type === "nav") {
    pushRecent(payload.item.name);
    if (router.currentRoute.value.path !== payload.item.path) void router.push(payload.item.path);
    return;
  }
  if (payload.object) pushRecentObjectFor(payload.object);
  void router.push(payload.to);
}

async function runApproveSystemEvents(): Promise<void> {
  if (systemActionRunning.value) return;
  // Re-read before firing: the 30s probe cache keeps ⌘K instant, but a batch
  // decision must bind fresh membership. An item dispositioned elsewhere
  // since the probe would otherwise be toasted as this batch's success.
  // The palette is on no page, so the batch goes on when the operator opens another one.
  const order = beginOrder("session");
  const fresh = await api.approvals.list({ status: "pending" }).then((r) => unwrap(r, "approvals"));
  const actionable = filterPendingSystemApprovals(fresh).filter(isActionablePendingApproval);
  const targets = sendable(actionable);
  if (targets.length === 0) {
    approvalsCache.invalidate();
    pendingSystemApprovals.value = actionable;
    if (actionable.length) toast.error(orderBlock.reasonFor(actionable.map((item) => item.node_id), nodes.value));
    return;
  }
  systemActionRunning.value = true;
  isOpen.value = false;
  try {
    const results = await runWithConcurrency(targets, 4, async (item) => {
      // Same binding the Approvals event cards use: the plan text when the
      // row carries it, else the server's hash of it. The pending listing is
      // read without plan text now, so it is the hash.
      const digest = await approvalDigest(item, { hashPlan: (row) => sha256Hex(row.plan || ""), fetchFull: api.approvals.get });
      order.check();
      await api.approvals.approve(item.id, true, digest, { origin: "session" });
    }, undefined, isOrderNotSent);
    const notSent = notSentReason(results);
    const { succeeded, failed } = partitionBatchResults(targets, results);
    approvalsCache.invalidate();
    // After a partial failure the action stays offered with exactly the
    // remainder, mirroring the event-card shrink-to-failures behavior.
    pendingSystemApprovals.value = [...failed.map((entry) => entry.item), ...actionable.filter((item) => !targets.includes(item))];
    if (failed.length === 0) {
      toast.success(t("shell.command.approveSystemEventsDone", { count: succeeded.length }));
    } else if (notSent && !succeeded.length) {
      toast.info(notSent);
    } else {
      // Shell-scoped copy: the operations event-card text refers to "the
      // card", which does not exist in palette context. Here the honest
      // remainder is that the failures stay pending (and the action keeps
      // offering exactly them).
      toast.warning(
        t("shell.command.approveSystemEventsPartial", { done: succeeded.length, failed: failed.length }),
      );
    }
  } finally {
    systemActionRunning.value = false;
  }
}

// Reset the query and refresh recents each time the palette opens; the input
// auto-focuses on mount (reka-ui `autoFocus`). Nodes, approvals and shares
// ride the same open event, behind their caches; identities wait for the
// first keystroke unless a recent identity needs its words now, and services
// always do. A request from a page (usePaletteRequest) brings its own query.
let openWith = "";
usePaletteRequests((text) => {
  openWith = text;
  isOpen.value = true;
});
watch(isOpen, (open) => {
  if (open) {
    search.value = openWith;
    openWith = "";
    recentNames.value = readRecents();
    recentObjects.value = readStoredRecentObjects();
    identitiesAsked = false;
    servicesAsked = false;
    namesAsked = false;
    void refreshApprovals();
    void refreshNodes();
    void refreshShares();
    askIdentities();
    askServices();
    askNames();
  }
});

watch(query, () => {
  if (!isOpen.value) return;
  askIdentities();
  askServices();
  askNames();
});

const rowClass = cn(
  "flex cursor-default items-center gap-2.5 rounded-md px-2 py-2 text-sm outline-none pointer-coarse:min-h-11",
  "data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground",
);
</script>

<template>
  <DialogRoot v-model:open="isOpen">
    <DialogPortal>
      <DialogOverlay
        class="fixed inset-0 z-50 bg-black/50 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0"
      />
      <DialogContent
        class="fixed left-[50%] top-[15%] z-50 w-[calc(100%-2rem)] max-w-lg translate-x-[-50%] overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-lg outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95"
      >
        <VisuallyHidden>
          <DialogTitle>{{ t('shell.command.title') }}</DialogTitle>
          <DialogDescription>{{ t('shell.command.description') }}</DialogDescription>
        </VisuallyHidden>

        <!-- Left to reset its text, it would clear the query a page opened the palette with. -->
        <ComboboxRoot ref="combo" :open="true" ignore-filter :reset-search-term-on-select="false" class="flex flex-col" @update:model-value="onPick">
          <div class="flex items-center gap-2 border-b px-3">
            <Search class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <ComboboxInput
              v-model="search"
              auto-focus
              :placeholder="t('shell.command.placeholder')"
              :display-value="() => ''"
              class="h-11 w-full bg-transparent py-3 text-sm outline-none placeholder:text-muted-foreground"
            />
          </div>

          <ComboboxContent
            position="inline"
            class="max-h-[min(24rem,60vh)] overflow-y-auto overscroll-contain p-1"
            @escape-key-down="isOpen = false"
          >
            <ComboboxEmpty class="py-6 text-center text-sm text-muted-foreground">
              {{ t('shell.command.empty') }}
            </ComboboxEmpty>

            <ComboboxGroup v-for="group in shownGroups" :key="group.id" class="px-1 py-1" :data-palette-group="group.id">
              <ComboboxLabel
                class="px-2 py-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground"
              >
                {{ group.label }}
              </ComboboxLabel>
              <ComboboxItem
                v-for="entry in group.entries"
                :key="entry.key"
                :value="entry"
                :text-value="entry.label"
                :class="rowClass"
                :data-palette-key="entry.key"
              >
                <component :is="entry.payload.icon" class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span class="min-w-0 flex-1">
                  <span class="block truncate">{{ entry.label }}</span>
                  <span
                    v-if="entry.detail && entry.payload.type !== 'action'"
                    class="block truncate text-xs text-muted-foreground"
                  >{{ entry.detail }}</span>
                </span>
                <span
                  v-if="entry.detail && entry.payload.type === 'action'"
                  class="ml-auto shrink-0 truncate text-xs text-muted-foreground"
                >{{ entry.detail }}</span>
              </ComboboxItem>
            </ComboboxGroup>
          </ComboboxContent>
        </ComboboxRoot>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
