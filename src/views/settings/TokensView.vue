<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { onBeforeRouteLeave } from "vue-router";
import { useI18n } from "vue-i18n";
import { toast } from "@/lib/toast";
import {
  Eye,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldOff,
  Trash2,
  TriangleAlert,
} from "lucide-vue-next";
import {
  api,
  serverBoundsOrders,
  type TokenCreateRequest,
  type TokenCreateResponse,
  type TokenView,
} from "@/lib/api";
import { useAsyncData } from "@/composables/useAsyncData";
import { useAuthStore } from "@/stores/auth";
import { formatDateTime, formatRelativeTime, shortId } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useListQuery, useQueryText } from "@/composables/useListQuery";
import { useOwnedRoute } from "@/composables/useOwnedRoute";
import { bindQueryParam } from "@/composables/useQueryParam";
import { withoutSorts } from "@/lib/query/syntax";
import ListQueryBar from "@/components/common/ListQueryBar.vue";
import ScopePicker from "@/components/settings/ScopePicker.vue";
import TokenBounds from "@/components/settings/TokenBounds.vue";
import { SCOPE_CATALOG } from "@/lib/scopes";

import ProofLine, { type ProofSegment } from "@/components/common/ProofLine.vue";
import RowMenu, { type RowMenuItem } from "@/components/common/RowMenu.vue";
import { useProof } from "@/composables/useProof";
import ConfirmDialog from "@/components/common/ConfirmDialog.vue";
import CopyButton from "@/components/common/CopyButton.vue";
import EmptyState from "@/components/common/EmptyState.vue";
import ObjectSheet from "@/components/common/ObjectSheet.vue";
import NodeLabel from "@/components/common/NodeLabel.vue";
import { useNodeDirectory } from "@/composables/useNodeDirectory";
import DataTable, { type DataTableColumn } from "@/components/common/DataTable.vue";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogScrollContent,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DEFAULT_TOKEN_LIFETIME,
  TOKEN_QUERY_EXAMPLES,
  TOKEN_QUERY_SAMPLES,
  endOrder,
  endlessBlockers,
  endlessCount,
  isRevoked,
  lifetimeFields,
  networkOrder,
  networksRefusal,
  parseNetworks,
  tokenEnd,
  tokenQuerySchema,
  tokenStatus,
  type TokenLifetime,
} from "./tokenModel";

const { t } = useI18n();

/** The Access page's node list, when it was read: a confined id it does not hold is named as unknown, in full. */
const nodeDirectory = useNodeDirectory();
function unknownNode(id: string): boolean {
  const list = nodeDirectory?.value;
  return !!list && !list.some((node) => node.id === id);
}
const auth = useAuthStore();
const canAdmin = computed(() => auth.can("token:admin"));
/** The server gives tokens an end and networks and says where they are used. An older one gets the page and the request it knows. */
const bounded = computed(() => serverBoundsOrders(auth.principal));

// BARE ARRAY endpoint: do NOT unwrap.
// Operator-only data changes only when an operator changes it, here or in
// another tab; it is read once and on Refresh, never polled (design 23,
// section 3.10).
const tokensQuery = useAsyncData((signal) => api.tokens.list({ signal }));
const tokens = computed(() => tokensQuery.data.value ?? []);

const sortedTokens = computed(() =>
  [...tokens.value].sort((a, b) => {
    const aRevoked = isRevoked(a);
    const bRevoked = isRevoked(b);
    if (aRevoked !== bRevoked) return aRevoked ? 1 : -1;
    return (b.created_at || "").localeCompare(a.created_at || "");
  }),
);

/* The query field over the list (src/lib/query), at ?tokens.q=, where the table's own search box kept its text. */
const querySchema = tokenQuerySchema({ nodeName: (id) => nodeDirectory?.value?.find((node) => node.id === id)?.name || id });
const boundText = bindQueryParam<string>(useOwnedRoute(), "tokens.q", {
  parse: (raw) => (typeof raw === "string" ? raw : ""),
  format: (value) => (value.trim() ? value : undefined),
});
// The server may turn out to give tokens an end while the page is open (useCapabilityRefresh).
const queryText = useQueryText(
  computed({
    get: () => (bounded.value ? boundText.value : ""),
    set: (value) => {
      if (bounded.value) boundText.value = value;
    },
  }),
);
const query = useListQuery(sortedTokens, querySchema, queryText);
const queryExamples = computed(() => TOKEN_QUERY_EXAMPLES.map(({ key, query: text }) => ({ query: text, note: t(`orders.tokens.query.examples.${key}`) })));
const queryHelp = computed(() => ({ samples: TOKEN_QUERY_SAMPLES, word: t("orders.tokens.query.word"), missing: t("orders.tokens.query.missing") }));

/** The end of a token as the list says it. No end date is a quiet warning on every token; `note` says why an automation token may have none. */
function endView(token: TokenView): { text: string; warn: boolean; title?: string; note?: string } {
  const end = tokenEnd(token);
  switch (end.kind) {
    case "revoked":
      return { text: t("orders.tokens.list.revoked", { when: formatRelativeTime(end.at) }), warn: false, title: formatDateTime(end.at) };
    case "ended":
      return { text: t("orders.tokens.list.ended", { when: formatRelativeTime(end.at) }), warn: false, title: formatDateTime(end.at) };
    case "soon":
    case "date":
      return { text: formatRelativeTime(end.at), warn: end.kind === "soon", title: formatDateTime(end.at) };
    case "endless":
      return { text: t("orders.tokens.list.endless"), warn: true, ...(end.expected ? { note: t("orders.tokens.list.endlessAutomation") } : { title: t("orders.tokens.list.endlessHint") }) };
    default:
      return { text: t("common.misc.none"), warn: false };
  }
}

const callerScopes = computed(() => auth.scopes);
const isSuperuser = computed(() => callerScopes.value.includes("*"));

/**
 * The scopes this caller may grant: the full catalog when superuser, otherwise
 * the catalog intersected with what the caller may delegate. Legacy proxy
 * grants may migrate to equal-strength canonical scopes; the reverse is denied.
 */
const grantableScopes = computed(() => {
  if (isSuperuser.value) return [...SCOPE_CATALOG];
  return SCOPE_CATALOG.filter((scope) => auth.canGrant(scope));
});

const currentServerAllowlist = computed(() => auth.serverAllowlist.filter((nodeId) => nodeId !== "*"));
const displayedServerAllowlist = computed(() => currentServerAllowlist.value.slice(0, 6));
const remainingServerAllowlistCount = computed(() =>
  Math.max(currentServerAllowlist.value.length - displayedServerAllowlist.value.length, 0),
);
const serverAllowlistHintKey = computed(() =>
  currentServerAllowlist.value.length
    ? "settings.tokens.form.serverAllowlistRestrictedHint"
    : "settings.tokens.form.serverAllowlistHint",
);

// ── Create dialog ────────────────────────────────────────────────────────────
const formOpen = ref(false);
const saving = ref(false);
// Surfaces inline per-field errors only after a submit attempt.
const submitAttempted = ref(false);

const form = reactive({
  name: "",
  scopes: [] as string[],
  server_allowlist: "",
  lifetime: DEFAULT_TOKEN_LIFETIME as TokenLifetime,
  networks: "",
});
const networksTouched = ref(false);
/** The server's sentence about the networks as they were sent; an edit takes it away. */
const networksRefused = ref("");
watch(() => form.networks, () => (networksRefused.value = ""));

function resetForm() {
  form.lifetime = DEFAULT_TOKEN_LIFETIME;
  form.networks = "";
  networksTouched.value = false;
  form.name = "";
  form.scopes = [];
  form.server_allowlist = "";
  submitAttempted.value = false;
}

/**
 * The create dialog hosts a real scope-selection matrix; treat any started
 * input as unsaved work and gate an accidental dismiss behind a confirm.
 */
const isDirty = computed(
  () =>
    !!form.name.trim() ||
    form.scopes.length > 0 ||
    !!form.server_allowlist.trim() ||
    !!form.networks.trim(),
);
const discardOpen = ref(false);

function openCreate() {
  if (!canAdmin.value) return;
  resetForm();
  formOpen.value = true;
}

/** Intercept dialog dismiss attempts; confirm before discarding unsaved work. */
function onFormOpenChange(next: boolean) {
  if (next) {
    formOpen.value = true;
    return;
  }
  if (isDirty.value && !saving.value) {
    discardOpen.value = true;
    return;
  }
  formOpen.value = false;
}

function confirmDiscard() {
  discardOpen.value = false;
  formOpen.value = false;
  resetForm();
}

const nameError = computed(() =>
  submitAttempted.value && !form.name.trim()
    ? t("settings.tokens.form.nameRequired")
    : undefined,
);
const scopesError = computed(() =>
  submitAttempted.value && form.scopes.length === 0
    ? t("settings.tokens.form.scopesRequired")
    : undefined,
);

const boundsOk = computed(() => {
  if (!bounded.value) return true;
  if (form.lifetime === "endless" && endlessBlockers(form.scopes).length) return false;
  return !parseNetworks(form.networks).invalid.length;
});
const canSubmit = computed(() => !!form.name.trim() && form.scopes.length > 0);

// ── One-time reveal ──────────────────────────────────────────────────────────
// The plaintext is never re-fetchable, so dismissing this dialog destroys the
// only copy. Escape and overlay clicks are blocked and the close paths stay shut
// until the operator ticks the acknowledgement.
const revealed = ref<TokenCreateResponse | undefined>();
const revealAcknowledged = ref(false);

/**
 * Blocking the dialog's own dismissal was not enough: the sidebar is one click
 * away, and leaving the page unmounts the only copy of the plaintext. Any
 * navigation while an unacknowledged token is on screen is refused.
 */
onBeforeRouteLeave(() => {
  if (!revealed.value || revealAcknowledged.value) return true;
  toast.warning(t("settings.tokens.reveal.blockedNavigation"));
  return false;
});

async function submitForm() {
  submitAttempted.value = true;
  if (!canSubmit.value || !boundsOk.value || !canAdmin.value) return;
  saving.value = true;
  networksRefused.value = "";
  try {
    const allowlist = form.server_allowlist
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    const req: TokenCreateRequest = {
      name: form.name.trim(),
      scopes: [...form.scopes],
    };
    if (allowlist.length) req.server_allowlist = allowlist;
    if (bounded.value) {
      Object.assign(req, lifetimeFields(form.lifetime));
      const { networks } = parseNetworks(form.networks);
      if (networks.length) req.allowed_networks = networks;
    }

    const created = await api.tokens.create(req);
    formOpen.value = false;
    revealAcknowledged.value = false;
    revealed.value = created; // one-time reveal, never re-fetched.
    toast.success(t("settings.tokens.toast.created"));
    tokensQuery.refresh();
  } catch (error) {
    networksRefused.value = networksRefusal(error);
    if (!networksRefused.value) toast.error(error instanceof Error ? error.message : t("settings.tokens.toast.createFailed"));
  } finally {
    saving.value = false;
  }
}

function closeReveal() {
  revealed.value = undefined;
  revealAcknowledged.value = false;
}

/** Only an acknowledged reveal may close; every other dismissal is refused. */
function onRevealOpenChange(next: boolean) {
  if (next || !revealAcknowledged.value) return;
  closeReveal();
}

// ── Revoke confirmation ──────────────────────────────────────────────────────
const revokeTarget = ref<TokenView | undefined>();
const revoking = ref(false);
const deleteTarget = ref<TokenView | undefined>();
const deleting = ref(false);

async function confirmRevoke() {
  if (!revokeTarget.value) return;
  revoking.value = true;
  try {
    await api.tokens.revoke(revokeTarget.value.id);
    toast.success(t("settings.tokens.toast.revoked"));
    revokeTarget.value = undefined;
    tokensQuery.refresh();
  } catch (error) {
    toast.error(error instanceof Error ? error.message : t("settings.tokens.toast.revokeFailed"));
  } finally {
    revoking.value = false;
  }
}

async function confirmDelete() {
  if (!deleteTarget.value) return;
  deleting.value = true;
  try {
    await api.tokens.delete(deleteTarget.value.id);
    toast.success(t("settings.tokens.toast.deleted"));
    deleteTarget.value = undefined;
    tokensQuery.refresh();
  } catch (error) {
    toast.error(error instanceof Error ? error.message : t("settings.tokens.toast.deleteFailed"));
  } finally {
    deleting.value = false;
  }
}

const activeCount = computed(() => tokens.value.filter((token) => tokenStatus(token) === "active").length);

// Token status → shared visual treatment (active=online green, revoked=offline red).
/*
 * The normal state is the quiet one (design 23, section 4.5's rule for
 * Publishing, applied here): an active token is what a token is, and a
 * revoked one no longer opens anything, so neither earns a state colour.
 */
function tokenBadge(token: TokenView): "outline" | "secondary" {
  return tokenStatus(token) === "active" ? "outline" : "secondary";
}
function statusText(token: TokenView): string {
  const status = tokenStatus(token);
  return status === "ended" ? t("orders.tokens.list.statusEnded") : t(`common.status.${status}`);
}

// DataTable columns. Cells are rendered via #cell-<key> slots so every existing
// column (name+id, actor, scope badges, allowlist, created, status, actions) and
// the revoke action are preserved.
const columns = computed<DataTableColumn<TokenView>[]>(() => (bounded.value ? boundedColumns.value : plainColumns.value));

/** With an end, networks and a last use to show; the creation date moves into the sheet and stays a query field. */
const boundedColumns = computed<DataTableColumn<TokenView>[]>(() => {
  const [name, actor, scopes, nodes] = plainColumns.value;
  return [
    name!,
    actor!,
    scopes!,
    nodes!,
    { key: "allowed_networks", label: t("orders.tokens.networks.column"), sortable: true, value: (row) => networkOrder(row) ?? "" },
    { key: "last_used_at", label: t("orders.tokens.list.lastUsed"), sortable: true, value: (row) => row.last_used_at ?? "" },
    { key: "ends", label: t("orders.tokens.list.ends"), sortable: true, value: (row) => endOrder(row) },
    { key: "actions", label: t("settings.tokens.list.actions"), align: "right" },
  ];
});

const plainColumns = computed<DataTableColumn<TokenView>[]>(() => [
  {
    key: "name",
    label: t("settings.tokens.list.name"),
    sortable: true,
    searchable: true,
    value: (row) => row.name || row.id,
  },
  {
    key: "actor",
    label: t("settings.tokens.list.actor"),
    sortable: true,
    searchable: true,
    value: (row) => row.actor_id,
  },
  { key: "scopes", label: t("settings.tokens.list.scopes") },
  { key: "server_allowlist", label: t("settings.tokens.list.serverAllowlist") },
  {
    key: "created_at",
    label: t("settings.tokens.list.created"),
    sortable: true,
    align: "right",
    class: "tabular",
  },
  {
    key: "status",
    label: t("settings.tokens.list.status"),
    sortable: true,
    value: (row) => ["active", "ended", "revoked"].indexOf(tokenStatus(row)),
  },
  { key: "actions", label: t("settings.tokens.list.actions"), align: "right" },
]);

/* The proof line (design 23, section 3.1): read once, so no age promise. */
const proof = useProof(tokensQuery);
const proofSegments = computed<ProofSegment[]>(() => {
  const n = tokens.value.length;
  const parts: ProofSegment[] = [{ key: "tokens", text: t("settings.access.proof.tokens", { n }, n) }];
  if (n) parts.push({ key: "active", text: t("settings.access.proof.active", { n: activeCount.value }) });
  const endless = bounded.value ? endlessCount(tokens.value) : 0;
  if (endless) parts.push({ key: "endless", text: t("orders.tokens.list.proofEndless", { n: endless }), tone: "warning" });
  return parts;
});

const detailToken = ref<TokenView | undefined>();

function summarizeTokenScopes(scopes: readonly string[]): {
  primary: string[];
  overflowCount: number;
  domains: [string, string[]][];
} {
  if (scopes.includes("*")) {
    return { primary: ["*"], overflowCount: 0, domains: [["*", ["*"]]] };
  }
  const byDomain = new Map<string, string[]>();
  for (const sc of scopes) {
    const domain = sc.includes(":") ? sc.split(":")[0]! : sc;
    const list = byDomain.get(domain) ?? [];
    list.push(sc);
    byDomain.set(domain, list);
  }
  const domains = [...byDomain.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  if (scopes.length <= 2) {
    return { primary: [...scopes], overflowCount: 0, domains };
  }
  // The row names the domains the token reaches deepest into; the drawer lists them all.
  const widest = [...domains].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).slice(0, 2);
  const summaryPills = widest.map(([dom, list]) => `${dom} (${list.length})`);
  const shownCount = widest.reduce((acc, [, list]) => acc + list.length, 0);
  return {
    primary: summaryPills,
    overflowCount: Math.max(0, scopes.length - shownCount),
    domains,
  };
}

function menuFor(token: (typeof tokens.value)[number]): RowMenuItem[] {
  return [
    { key: "inspect", label: t("platform.static.preview"), icon: Eye, run: () => (detailToken.value = token) },
    { key: "revoke", label: t("settings.tokens.list.revoke"), icon: ShieldOff, danger: true, hidden: !canAdmin.value || isRevoked(token), run: () => (revokeTarget.value = token) },
    { key: "delete", label: t("common.actions.delete"), icon: Trash2, danger: true, hidden: !canAdmin.value || !isRevoked(token), run: () => (deleteTarget.value = token) },
  ];
}
</script>

<template>
  <!-- One layer of the Access page (design 23, section 4.6): the page owns the heading and the tab row. -->
  <section class="space-y-4">
    <div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div class="min-w-0 space-y-1">
        <p class="max-w-prose text-sm text-muted-foreground">{{ $t("settings.tokens.explainer.body") }}</p>
        <ProofLine v-bind="proof" :segments="proofSegments" @retry="tokensQuery.refresh" />
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" :disabled="tokensQuery.refreshing.value" @click="tokensQuery.refresh">
          <RefreshCw :class="cn('size-4', tokensQuery.refreshing.value && 'animate-spin')" aria-hidden="true" />
          {{ $t("common.actions.refresh") }}
        </Button>
        <Button v-if="canAdmin && tokens.length" size="sm" @click="openCreate">
          <Plus class="size-4" aria-hidden="true" />
          {{ $t("settings.tokens.newToken") }}
        </Button>
      </div>
    </div>

    <ListQueryBar
      v-if="bounded && (tokens.length > 1 || queryText)"
      v-model="queryText"
      class="max-w-3xl"
      storage-key="tokens"
      testid="tokens-query"
      :query="query"
      :count="query.filtering.value ? { shown: query.rows.value.length, total: tokens.length } : undefined"
      :label="$t('orders.tokens.query.label')"
      :placeholder="$t('orders.tokens.query.placeholder')"
      :examples="queryExamples"
      :help="queryHelp"
    />

    <DataTable
      state-key="tokens"
      :class="cn(bounded && query.staleRows.value && 'opacity-50')"
      :inert="(bounded && query.staleRows.value) || undefined"
      :external-sort="bounded && query.sorted.value"
      :columns="columns"
      :rows="bounded ? query.rows.value : sortedTokens"
      :row-key="(token) => token.id"
      :loading="tokensQuery.loading.value"
      :error="tokensQuery.error.value"
      :has-data="tokensQuery.data.value !== undefined"
      :searchable="!bounded && tokens.length > 6"
      :expression-filter="false"
      :search-placeholder="$t('common.actions.search')"
      :empty-title="$t('settings.tokens.list.emptyTitle')"
      :empty-description="$t('settings.tokens.list.emptyDescription')"
      @retry="tokensQuery.refresh"
      @sort="queryText = withoutSorts(queryText)"
    >
      <template #empty>
        <EmptyState v-if="bounded && tokens.length" :icon="KeyRound" :title="$t('common.table.noMatchTitle')" :description="$t('common.table.noMatchDescription')">
          <Button variant="outline" size="sm" @click="queryText = ''">{{ $t("common.table.clearSearch") }}</Button>
        </EmptyState>
        <EmptyState v-else :icon="KeyRound" :title="$t('settings.tokens.list.emptyTitle')" :description="$t('settings.tokens.list.emptyDescription')">
          <Button v-if="canAdmin" size="sm" @click="openCreate">
            <Plus class="size-4" aria-hidden="true" />
            {{ $t("settings.tokens.newToken") }}
          </Button>
        </EmptyState>
      </template>

      <template #cell-name="{ row }">
        <button
          type="button"
          class="text-left font-medium text-foreground hover:text-primary hover:underline"
          @click="detailToken = row"
        >
          {{ row.name || row.id }}
        </button>
        <div class="font-mono text-xs text-muted-foreground">{{ shortId(row.id, 16) }}</div>
      </template>

      <template #cell-actor="{ row }">
        <span class="whitespace-nowrap font-mono text-xs text-muted-foreground">{{ row.actor_id }}</span>
      </template>

      <template #cell-scopes="{ row }">
        <button
          type="button"
          class="flex flex-wrap items-center gap-1 text-left"
          @click="detailToken = row"
        >
          <Badge
            v-for="pill in summarizeTokenScopes(row.scopes).primary"
            :key="pill"
            variant="outline"
            class="font-mono text-xs"
          >
            {{ pill }}
          </Badge>
          <Badge
            v-if="summarizeTokenScopes(row.scopes).overflowCount > 0"
            variant="secondary"
            class="font-mono text-xs tabular"
          >
            +{{ summarizeTokenScopes(row.scopes).overflowCount }}
          </Badge>
        </button>
      </template>

      <template #cell-server_allowlist="{ row }">
        <button
          v-if="row.server_allowlist?.length"
          type="button"
          class="flex flex-wrap items-center gap-1 text-left"
          @click="detailToken = row"
        >
          <Badge v-for="node in row.server_allowlist.slice(0, 2)" :key="node" variant="secondary" class="max-w-[160px]">
            <span v-if="unknownNode(node)" class="truncate font-mono text-destructive" :title="node">{{ $t('settings.access.unknownNode', { id: node }) }}</span>
            <NodeLabel v-else :id="node" />
          </Badge>
          <Badge v-if="row.server_allowlist.length > 2" variant="outline" class="font-mono text-xs tabular">
            +{{ row.server_allowlist.length - 2 }}
          </Badge>
        </button>
        <span v-else class="text-xs text-muted-foreground">{{ $t("common.misc.all") }}</span>
      </template>

      <template #cell-allowed_networks="{ row }">
        <button v-if="row.allowed_networks?.length" type="button" class="flex flex-wrap items-center gap-1 text-left" @click="detailToken = row">
          <Badge v-for="network in row.allowed_networks.slice(0, 2)" :key="network" variant="secondary" class="font-mono text-xs">{{ network }}</Badge>
          <Badge v-if="row.allowed_networks.length > 2" variant="outline" class="font-mono text-xs tabular">+{{ row.allowed_networks.length - 2 }}</Badge>
        </button>
        <span v-else class="text-xs text-muted-foreground">{{ $t("orders.tokens.networks.everywhere") }}</span>
      </template>

      <template #cell-last_used_at="{ row }">
        <div v-if="row.last_used_at" class="whitespace-nowrap text-xs" :title="formatDateTime(row.last_used_at)">
          <div class="tabular">{{ formatRelativeTime(row.last_used_at) }}</div>
          <div v-if="row.last_used_address" class="font-mono text-muted-foreground">{{ row.last_used_address }}</div>
        </div>
        <span v-else class="text-xs text-muted-foreground">{{ $t("orders.tokens.list.never") }}</span>
      </template>

      <template #cell-ends="{ row }">
        <span class="whitespace-nowrap text-xs tabular" :class="endView(row).warn ? 'text-warning-text' : 'text-muted-foreground'" :title="endView(row).title">{{ endView(row).text }}</span>
        <div v-if="endView(row).note" class="max-w-48 text-xs text-muted-foreground">{{ endView(row).note }}</div>
      </template>

      <template #cell-created_at="{ row }">
        <span class="whitespace-nowrap tabular text-xs text-muted-foreground">
          {{ row.created_at ? formatDateTime(row.created_at) : $t("common.misc.none") }}
        </span>
      </template>

      <template #cell-status="{ row }">
        <Badge :variant="tokenBadge(row)">
          {{ statusText(row) }}
        </Badge>
      </template>

      <template #cell-actions="{ row }">
        <RowMenu :name="row.name || row.id" :items="menuFor(row)" />
      </template>
    </DataTable>

    <!-- Token Detail Drawer (Cloudflare-style compact row -> full permissions sheet) -->
    <ObjectSheet
      :open="!!detailToken"
      :title="detailToken?.name || detailToken?.id || ''"
      :subtitle="detailToken?.id ?? ''"
      @close="detailToken = undefined"
    >
      <div v-if="detailToken" class="space-y-4 text-xs">
        <div class="grid grid-cols-2 gap-3 rounded-lg border border-border bg-muted/20 p-3">
          <div>
            <div class="text-muted-foreground">{{ $t("settings.tokens.list.status") }}</div>
            <div class="mt-1">
              <Badge :variant="tokenBadge(detailToken)">
                {{ statusText(detailToken) }}
              </Badge>
            </div>
          </div>
          <div>
            <div class="text-muted-foreground">{{ $t("settings.tokens.list.actor") }}</div>
            <div class="mt-1 break-all font-mono">{{ detailToken.actor_id }}</div>
          </div>
          <div>
            <div class="text-muted-foreground">{{ $t("settings.tokens.list.created") }}</div>
            <div class="mt-1 tabular">{{ detailToken.created_at ? formatDateTime(detailToken.created_at) : $t("common.misc.none") }}</div>
          </div>
          <div>
            <div class="text-muted-foreground">{{ $t("settings.tokens.list.scopes") }}</div>
            <div class="mt-1 font-mono font-medium tabular">{{ detailToken.scopes.length }}</div>
          </div>
          <template v-if="bounded">
            <div>
              <div class="text-muted-foreground">{{ $t("orders.tokens.list.ends") }}</div>
              <div class="mt-1 tabular" :class="endView(detailToken).warn && 'text-warning-text'">{{ endView(detailToken).text }}</div>
              <div v-if="endView(detailToken).title || endView(detailToken).note" class="mt-0.5 text-muted-foreground tabular">{{ endView(detailToken).title || endView(detailToken).note }}</div>
            </div>
            <div>
              <div class="text-muted-foreground">{{ $t("orders.tokens.list.lastUsed") }}</div>
              <div class="mt-1 tabular">{{ detailToken.last_used_at ? formatDateTime(detailToken.last_used_at) : $t("orders.tokens.list.never") }}</div>
              <div v-if="detailToken.last_used_address" class="mt-0.5 break-all text-muted-foreground">{{ $t("orders.tokens.list.from", { address: detailToken.last_used_address }) }}</div>
            </div>
          </template>
        </div>

        <div class="space-y-2">
          <div class="font-medium text-foreground">{{ $t("settings.tokens.list.scopes") }}</div>
          <div class="space-y-2">
            <div
              v-for="[domain, domainScopes] in summarizeTokenScopes(detailToken.scopes).domains"
              :key="domain"
              class="rounded-md border border-border bg-card p-2.5"
            >
              <div class="mb-1.5 flex items-center justify-between">
                <span class="font-mono text-[11px] font-semibold uppercase text-muted-foreground">{{ domain }}</span>
                <span class="font-mono text-[11px] tabular text-muted-foreground">{{ domainScopes.length }}</span>
              </div>
              <div class="flex flex-wrap gap-1">
                <Badge v-for="sc in domainScopes" :key="sc" variant="outline" class="font-mono text-xs">
                  {{ sc }}
                </Badge>
              </div>
            </div>
          </div>
        </div>

        <div class="space-y-2">
          <div class="font-medium text-foreground">{{ $t("settings.tokens.list.serverAllowlist") }}</div>
          <div v-if="detailToken.server_allowlist?.length" class="flex flex-wrap gap-1.5 rounded-md border border-border bg-card p-2.5">
            <Badge v-for="node in detailToken.server_allowlist" :key="node" variant="secondary">
              <span v-if="unknownNode(node)" class="font-mono text-destructive">{{ $t('settings.access.unknownNode', { id: node }) }}</span>
              <NodeLabel v-else :id="node" />
            </Badge>
          </div>
          <div v-else class="rounded-md border border-border bg-muted/15 px-3 py-2 text-muted-foreground">
            {{ $t("common.misc.all") }}
          </div>
        </div>

        <div v-if="bounded" class="space-y-2">
          <div class="font-medium text-foreground">{{ $t("orders.tokens.networks.column") }}</div>
          <div v-if="detailToken.allowed_networks?.length" class="flex flex-wrap gap-1.5 rounded-md border border-border bg-card p-2.5">
            <Badge v-for="network in detailToken.allowed_networks" :key="network" variant="secondary" class="font-mono">{{ network }}</Badge>
          </div>
          <div v-else class="rounded-md border border-border bg-muted/15 px-3 py-2 text-muted-foreground">{{ $t("orders.tokens.networks.everywhere") }}</div>
        </div>

        <div v-if="canAdmin" class="flex justify-end gap-2 border-t border-border pt-3">
          <Button
            v-if="!isRevoked(detailToken)"
            variant="destructive"
            size="sm"
            type="button"
            @click="revokeTarget = detailToken; detailToken = undefined"
          >
            <ShieldOff class="size-3.5" aria-hidden="true" />
            {{ $t("settings.tokens.list.revoke") }}
          </Button>
          <Button
            v-else
            variant="destructive"
            size="sm"
            type="button"
            @click="deleteTarget = detailToken; detailToken = undefined"
          >
            <Trash2 class="size-3.5" aria-hidden="true" />
            {{ $t("common.actions.delete") }}
          </Button>
        </div>
      </div>
    </ObjectSheet>

    <!-- Create dialog -->
    <Dialog :open="formOpen" @update:open="onFormOpenChange">
      <DialogScrollContent class="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{{ $t("settings.tokens.form.title") }}</DialogTitle>
          <DialogDescription>
            {{ $t("settings.tokens.form.description") }}
          </DialogDescription>
        </DialogHeader>

        <form class="space-y-4" @submit.prevent="submitForm">
          <div class="grid gap-2">
            <Label for="token-name">{{ $t("settings.tokens.form.name") }}</Label>
            <Input
              id="token-name"
              v-model="form.name"
              required
              placeholder="ci-deploy-bot"
              :aria-invalid="!!nameError"
              :class="cn(nameError && 'border-destructive')"
            />
            <p v-if="nameError" class="text-xs text-destructive">{{ nameError }}</p>
          </div>

          <div class="grid gap-2">
            <div class="flex items-center justify-between">
              <Label>{{ $t("settings.tokens.form.scopes") }}</Label>
              <span class="text-xs text-muted-foreground">{{ $t("settings.tokens.form.selected", { count: form.scopes.length }) }}</span>
            </div>
            <p class="text-xs text-muted-foreground">
              <template v-if="isSuperuser">
                <i18n-t keypath="settings.tokens.form.superuserHint" scope="global">
                  <template #star><code class="font-mono">*</code></template>
                </i18n-t>
              </template>
              <template v-else>
                {{ $t("settings.tokens.form.scopedHint") }}
              </template>
            </p>
            <p class="text-xs text-muted-foreground">{{ $t("settings.scopeMigrationHint") }}</p>
            <p
              v-if="grantableScopes.length === 0"
              class="rounded-md border border-border px-2 py-1.5 text-xs text-muted-foreground"
            >
              {{ $t("settings.tokens.form.noGrantableScopes") }}
            </p>
            <ScopePicker
              v-else
              v-model="form.scopes"
              :grantable="grantableScopes"
              :invalid="!!scopesError"
            />
            <p v-if="scopesError" class="text-xs text-destructive">{{ scopesError }}</p>
          </div>

          <div class="grid gap-2">
            <Label for="token-allowlist">{{ $t("settings.tokens.form.serverAllowlist") }}</Label>
            <Input id="token-allowlist" v-model="form.server_allowlist" placeholder="node_a1b2, node_c3d4" />
            <p class="text-xs text-muted-foreground">
              {{ $t(serverAllowlistHintKey) }}
            </p>
            <p v-if="currentServerAllowlist.length" class="text-xs text-muted-foreground">
              {{ $t("settings.tokens.form.yourServerAllowlist") }}
              <code class="font-mono">{{ displayedServerAllowlist.join(", ") }}</code>
              <span v-if="remainingServerAllowlistCount">
                {{ $t("settings.tokens.form.moreNodes", { count: remainingServerAllowlistCount }) }}
              </span>
            </p>
          </div>

          <TokenBounds
            v-if="bounded"
            v-model:lifetime="form.lifetime"
            v-model:networks="form.networks"
            v-model:touched="networksTouched"
            :scopes="form.scopes"
            :submit-attempted="submitAttempted"
            :refused="networksRefused"
          />

          <DialogFooter>
            <Button type="button" variant="outline" :disabled="saving" @click="onFormOpenChange(false)">
              {{ $t("common.actions.cancel") }}
            </Button>
            <Button type="submit" :disabled="saving || !canSubmit">
              <RefreshCw v-if="saving" class="size-4 animate-spin" aria-hidden="true" />
              <Plus v-else class="size-4" aria-hidden="true" />
              {{ $t("settings.tokens.form.submit") }}
            </Button>
          </DialogFooter>
        </form>
      </DialogScrollContent>
    </Dialog>

    <!-- Discard unsaved-changes guard for the create dialog -->
    <ConfirmDialog
      :open="discardOpen"
      :title="$t('settings.tokens.discardTitle')"
      :description="$t('settings.tokens.discardDescription')"
      :confirm-label="$t('settings.tokens.discardConfirm')"
      :cancel-label="$t('common.actions.cancel')"
      @update:open="(v) => { if (!v) discardOpen = false; }"
      @confirm="confirmDiscard"
    />

    <!-- One-time reveal -->
    <Dialog :open="!!revealed" @update:open="onRevealOpenChange">
      <DialogContent
        class="sm:max-w-xl"
        @escape-key-down.prevent
        @interact-outside.prevent
      >
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2">
            <TriangleAlert class="size-5 text-warning" aria-hidden="true" />
            {{ $t("settings.tokens.reveal.title") }}
          </DialogTitle>
          <DialogDescription>
            {{ $t("settings.tokens.reveal.description") }}
          </DialogDescription>
        </DialogHeader>

        <div class="space-y-4">
          <div class="space-y-2 rounded-md border border-warning/40 bg-warning/5 p-4">
            <div class="flex items-center justify-between gap-3">
              <Label>{{ $t("settings.tokens.reveal.tokenLabel", { format: "<id>.<secret>" }) }}</Label>
              <CopyButton v-if="revealed" :value="revealed.token" :label="$t('common.actions.copy')" />
            </div>
            <code class="block break-all font-mono text-xs text-foreground">
              {{ revealed?.token }}
            </code>
            <p class="text-xs text-muted-foreground">
              {{ $t("settings.tokens.reveal.copyOnce") }}
            </p>
          </div>

          <Separator />

          <div class="grid gap-3 text-sm">
            <div class="grid gap-1">
              <span class="text-xs font-medium uppercase text-muted-foreground">{{ $t("settings.tokens.reveal.name") }}</span>
              <span>{{ revealed?.view.name }}</span>
            </div>
            <div class="grid gap-1">
              <span class="text-xs font-medium uppercase text-muted-foreground">{{ $t("settings.tokens.reveal.scopes") }}</span>
              <div class="flex flex-wrap gap-1">
                <Badge
                  v-for="scope in revealed?.view.scopes ?? []"
                  :key="scope"
                  variant="outline"
                  class="font-mono"
                >
                  {{ scope }}
                </Badge>
              </div>
            </div>
            <template v-if="bounded && revealed">
              <div class="grid gap-1">
                <span class="text-xs font-medium uppercase text-muted-foreground">{{ $t("orders.tokens.list.ends") }}</span>
                <span class="tabular">{{ revealed.view.expires_at ? formatDateTime(revealed.view.expires_at) : $t("orders.tokens.list.endless") }}</span>
              </div>
              <div class="grid gap-1">
                <span class="text-xs font-medium uppercase text-muted-foreground">{{ $t("orders.tokens.networks.column") }}</span>
                <div v-if="revealed.view.allowed_networks?.length" class="flex flex-wrap gap-1">
                  <Badge v-for="network in revealed.view.allowed_networks" :key="network" variant="outline" class="font-mono">{{ network }}</Badge>
                </div>
                <span v-else>{{ $t("orders.tokens.networks.everywhere") }}</span>
              </div>
            </template>
          </div>
        </div>

        <label class="flex cursor-pointer items-start gap-2 rounded-md border border-warning/40 p-3 text-sm">
          <Checkbox v-model="revealAcknowledged" class="mt-0.5" />
          <span>{{ $t("settings.tokens.reveal.acknowledge") }}</span>
        </label>

        <DialogFooter>
          <Button type="button" :disabled="!revealAcknowledged" @click="closeReveal">
            {{ $t("common.actions.done") }}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- Revoke confirmation -->
    <ConfirmDialog
      :open="!!revokeTarget"
      :title="$t('settings.tokens.revokeTitle')"
      :description="$t('settings.tokens.revokeDescription', { name: revokeTarget?.name || revokeTarget?.id })"
      :impact="[$t('settings.tokens.revokeImpact')]"
      :typed-confirm="revokeTarget?.name || revokeTarget?.id"
      :confirm-label="$t('settings.tokens.list.revoke')"
      :cancel-label="$t('common.actions.cancel')"
      :pending="revoking"
      @update:open="(v) => { if (!v) revokeTarget = undefined; }"
      @confirm="confirmRevoke"
    />

    <!-- Delete revoked token confirmation -->
    <ConfirmDialog
      :open="!!deleteTarget"
      :title="$t('settings.tokens.deleteTitle')"
      :description="$t('settings.tokens.deleteDescription', { name: deleteTarget?.name || deleteTarget?.id })"
      :confirm-label="$t('common.actions.delete')"
      :cancel-label="$t('common.actions.cancel')"
      :pending="deleting"
      @update:open="(v) => { if (!v) deleteTarget = undefined; }"
      @confirm="confirmDelete"
    />
  </section>
</template>
