<script setup lang="ts">
/**
 * One page for both object stores.
 *
 * KV and Static were never two systems. The server has one kind-parameterised
 * store behind them: one bucket record, one binding, one access-token type,
 * one handler set under /api/storage, one normalizer. Only the console split
 * them, into two views that were 284 and 283 near-identical lines.
 *
 * Both of those views also opened a bucket literally named "default" and
 * offered a text box to type another one. That is why this page existed while
 * showing nothing: the store held Sub-Store's whole database and vpn-core's
 * line maps, none of it in a bucket called "default", and none of it named
 * anywhere an operator could see. The bucket list here comes from the server's
 * inventory, which reports every bucket that exists rather than only the ones
 * someone registered.
 */
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { toast } from "@/lib/toast";
import { Copy, Database, Eye, FolderOpen, Lock, Pencil, Plus, RefreshCw, Save, Search } from "lucide-vue-next";
import {
  api,
  type KVEntry,
  type StaticObject,
  type StorageBucketInventoryEntry,
  type StorageKind,
  type StorageTokenView,
} from "@/lib/api";
import { useAsyncData } from "@/composables/useAsyncData";
import { useRouteTab } from "@/composables/useRouteTab";
import { useAuthStore } from "@/stores/auth";
import { formatBytes, formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  bucketContentAvailable,
  bucketOwner,
  bucketOwnerNote,
  bucketPluginId,
  bucketTokenWriterNames,
  bucketWritable,
} from "./storeModel";

import PageHeader from "@/components/common/PageHeader.vue";
import ProofLine, { type ProofSegment } from "@/components/common/ProofLine.vue";
import RowMenu, { type RowMenuItem } from "@/components/common/RowMenu.vue";
import { proofReason } from "@/components/common/proofModel";
import LayerTabs, { type LayerTab } from "@/components/common/LayerTabs.vue";
import { useProof } from "@/composables/useProof";
import DataTable, { type DataTableColumn } from "@/components/common/DataTable.vue";
import DataState from "@/components/common/DataState.vue";
import EmptyState from "@/components/common/EmptyState.vue";
import ObjectSheet from "@/components/common/ObjectSheet.vue";
import PlaneGuide from "@/components/platform/PlaneGuide.vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogScrollContent,
  DialogTitle,
} from "@/components/ui/dialog";

const STORAGE_KINDS = ["kv", "static"] as const;
const FALLBACK_BUCKET = "default";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

// ── Which store, and which bucket, both live in the URL ──────────────────────
// A bucket an operator is looking at is exactly the thing they need to send to
// someone else, and the thing a reload should not lose.
const kind = useRouteTab<StorageKind>(
  () => STORAGE_KINDS,
  () => "kv",
  "kind",
);
const isStatic = computed(() => kind.value === "static");
const canRead = computed(() => auth.can(`${kind.value}:read`));
const canWrite = computed(() => auth.can(`${kind.value}:write`));
const readScope = computed(() => `${kind.value}:read`);
const writeScope = computed(() => `${kind.value}:write`);

const bucketParam = computed(() => {
  const raw = route.query.bucket;
  const value = Array.isArray(raw) ? raw.find((entry) => typeof entry === "string") : raw;
  return typeof value === "string" ? value.trim() : "";
});

function selectBucket(name: string) {
  if (name === bucketParam.value) return;
  router.push({ query: { ...route.query, bucket: name } }).catch(() => {});
}

// ── The bucket inventory ─────────────────────────────────────────────────────
const inventoryQuery = useAsyncData(
  (signal) => api.storage.buckets(kind.value, { signal }),
  { pollInterval: 0, immediate: false },
);

const inventory = computed<StorageBucketInventoryEntry[]>(() => {
  const res = inventoryQuery.data.value;
  if (!res) return [];
  if (res.inventory) return res.inventory;
  // A server without bucket enumeration only reports the registered records.
  // Projecting them keeps the page working; it cannot invent the buckets that
  // server does not report, so the count reads 0 rather than a wrong number.
  return res.buckets.map((bucket) => ({
    name: bucket.name,
    kind: bucket.kind,
    entries: 0,
    registered: true,
    reserved: false,
  }));
});

/**
 * Whether this store kind holds nothing at all, which is when the guide opens
 * on its own. A load that failed or has not returned is not evidence of an
 * empty store; the bucket list owns those states.
 */
const storeEmpty = computed(
  () =>
    canRead.value &&
    inventoryQuery.data.value !== undefined &&
    !inventoryQuery.error.value &&
    inventory.value.length === 0,
);

/**
 * The bucket the page is showing. The URL wins so a link is honoured even for
 * a bucket the inventory has not loaded yet; otherwise the first bucket that
 * actually exists, and only when the store really is empty does this fall back
 * to the name the old pages hard-coded.
 */
const activeBucket = computed(() => {
  if (bucketParam.value) return bucketParam.value;
  return inventory.value[0]?.name ?? FALLBACK_BUCKET;
});
const activeInventory = computed(() =>
  inventory.value.find((entry) => entry.name === activeBucket.value),
);
const activeReserved = computed(() => activeInventory.value?.reserved ?? false);

/**
 * Who wrote the bucket the page is showing, and what may be done with it.
 *
 * The inventory reports names and counts; it does not say that
 * plugin:latticenet.sub-store is a plugin's private database, that vpnmeta/*
 * is the server's line identity map, or that agent-releases holds binaries
 * nodes install as root. An operator looking at 479 keys they did not write
 * needs that before anything else on the page is useful.
 *
 * A bucket the inventory has not returned yet (a deep link, mid-load) is
 * treated as an operator bucket named by the URL, which is what it will be in
 * the common case and what the write controls already assumed.
 */
const activeFacts = computed(() => ({
  name: activeBucket.value,
  kind: kind.value,
  reserved: activeReserved.value,
}));
/**
 * The storage tokens for this kind, when the operator may read them.
 *
 * They answer the half of "who writes here" the bucket name cannot: a bucket
 * published through a binding is written by any caller holding a write-scoped
 * token for it, and the console used to tell the operator nothing but itself
 * writes there. Reading the list needs kv:admin or static:admin, so it is only
 * asked for when the operator holds it, and its absence is reported as "cannot
 * tell" rather than filled in with a guess.
 */
const canAdmin = computed(() => auth.can(`${kind.value}:admin`));
const adminScope = computed(() => `${kind.value}:admin`);
const tokensQuery = useAsyncData(
  (signal) => api.storage.tokens(kind.value, { signal }).then((res) => res.tokens ?? []),
  { pollInterval: 0, immediate: false },
);
const knownTokens = computed<StorageTokenView[] | undefined>(() =>
  canAdmin.value && !tokensQuery.error.value ? tokensQuery.data.value : undefined,
);

// A reserved bucket states its own case in the card body and gets no owner
// note: two sentences on one card, one of them derived from a name rule that
// never saw this bucket, is how the page came to answer "who wrote this"
// wrongly on the buckets holding VPN user secrets.
const activeOwnerNote = computed(() => bucketOwnerNote(activeFacts.value, knownTokens.value));
// A token the operator never named still writes the bucket, so the sentence is
// still true and only its quotation changes.
const activeTokenWriters = computed(
  () =>
    bucketTokenWriterNames(activeFacts.value, knownTokens.value ?? []).join(", ") ||
    t("platform.store.unnamedToken"),
);
const activePluginId = computed(() => bucketPluginId(activeFacts.value));
const activeWritable = computed(() => canWrite.value && bucketWritable(activeFacts.value));
const activeContentAvailable = computed(() => bucketContentAvailable(activeFacts.value));

// ── Entries in the active bucket ─────────────────────────────────────────────
// Each read carries the kind and bucket it loaded. Switching kind keeps the
// last good rows in the composable, and rendering KV entries through the
// static columns would show an empty table over real data (or throw sorting
// them by path), so the table only trusts rows whose kind and bucket still
// match what the page is asking for. The labels travel with the rows: set
// apart from them, a render could land between the label and the rows and
// sort the old kind's rows as the new kind's.
interface EntriesRead {
  kind: StorageKind;
  bucket: string;
  rows: KVEntry[] | StaticObject[];
}
const entriesQuery = useAsyncData<EntriesRead>(
  async (signal) => {
    const forKind = kind.value;
    const forBucket = activeBucket.value;
    const rows =
      forKind === "static"
        ? await api.static.list(forBucket, { signal })
        : await api.kv.list(forBucket, { signal });
    return { kind: forKind, bucket: forBucket, rows };
  },
  { pollInterval: 0, immediate: false },
);

const rowsFresh = computed(
  () => entriesQuery.data.value?.kind === kind.value && entriesQuery.data.value?.bucket === activeBucket.value,
);

/**
 * The proof line (design 23, section 3.1). Store reads on demand rather than
 * polling, so the line states what was read without an age promise: the
 * buckets of this kind, and the entries of the bucket on screen.
 */
// The bucket list is the page's own read. The entries of the bucket on screen
// are a segment: a reserved bucket is never fetched, which is the server's
// rule rather than a failure, so it reads as a quiet fact with no retry, and
// a failed entries read is named without wiping the bucket count.
const proof = useProof(inventoryQuery);
const proofSegments = computed<ProofSegment[]>(() => {
  const parts: ProofSegment[] = [];
  if (inventoryQuery.data.value !== undefined) {
    parts.push({ key: "buckets", text: t("platform.store.proofBuckets", { n: inventory.value.length }, inventory.value.length) });
  }
  if (activeReserved.value) {
    parts.push({ key: "entries", text: t("platform.store.proofReserved", { bucket: activeBucket.value }) });
  } else if (entriesQuery.error.value && !entriesQuery.refreshing.value) {
    parts.push({ key: "entries", tone: "warning", text: t("platform.store.proofEntriesUnread", { bucket: activeBucket.value, reason: proofReason(entriesQuery.error.value) }) });
  } else if (rowsFresh.value && entriesQuery.data.value !== undefined) {
    const n = entriesQuery.data.value.rows.length;
    parts.push({
      key: "entries",
      text: t(isStatic.value ? "platform.store.proofObjects" : "platform.store.proofEntries", { n, bucket: activeBucket.value }, n),
    });
  }
  return parts;
});

/** KV and Static as the page's one tab row, the way Publishing's layers read. */
const kindTabs = computed<LayerTab<StorageKind>[]>(() =>
  STORAGE_KINDS.map((value) => ({ value, label: value === "static" ? t("platform.store.kindStatic") : t("platform.store.kindKv") })),
);
const rows = computed(() => (rowsFresh.value ? (entriesQuery.data.value?.rows ?? []) : []));

const kvRows = computed<KVEntry[]>(() =>
  isStatic.value
    ? []
    : [...(rows.value as KVEntry[])].sort((a, b) => a.key.localeCompare(b.key)),
);
const staticRows = computed<StaticObject[]>(() =>
  isStatic.value
    ? [...(rows.value as StaticObject[])].sort((a, b) => a.path.localeCompare(b.path))
    : [],
);

function reload() {
  if (!canRead.value) return;
  inventoryQuery.refresh();
  if (!activeReserved.value) entriesQuery.refresh();
}

watch(
  [kind, canRead, canAdmin],
  () => {
    if (canRead.value) inventoryQuery.refresh();
    if (canAdmin.value) tokensQuery.refresh();
  },
  { immediate: true },
);

watch(
  [kind, activeBucket, canRead, activeReserved, () => inventoryQuery.loading.value],
  () => {
    // A reserved bucket is listed by name and never fetched. The server would
    // refuse it anyway; asking would only turn a deliberate refusal into an
    // error panel that reads like a fault. Whether a bucket is reserved comes
    // from the inventory, so a deep link waits for that read first.
    if (!canRead.value || activeReserved.value || inventoryQuery.loading.value) return;
    entriesQuery.refresh();
  },
  { immediate: true },
);

// ── Columns ──────────────────────────────────────────────────────────────────
const kvColumns = computed<DataTableColumn<KVEntry>[]>(() => [
  { key: "key", label: t("platform.kv.colKey"), sortable: true, searchable: true, class: "font-mono text-xs" },
  { key: "value", label: t("platform.kv.colValue"), sortable: true, searchable: true },
  { key: "updated_at", label: t("platform.kv.colUpdated"), sortable: true, class: "text-xs text-muted-foreground" },
  { key: "actions", label: "", class: "w-12", pin: "end" },
]);

const staticColumns = computed<DataTableColumn<StaticObject>[]>(() => {
  const cols: DataTableColumn<StaticObject>[] = [
    { key: "path", label: t("platform.static.colPath"), sortable: true, searchable: true, class: "font-mono text-xs" },
    { key: "content_type", label: t("platform.static.colContentType"), sortable: true, searchable: true },
    { key: "size", label: t("platform.static.colSize"), sortable: true, align: "right" },
    { key: "updated_at", label: t("platform.static.colUpdated"), sortable: true, class: "text-xs text-muted-foreground" },
  ];
  // No column rather than a column of disabled controls. The agent release
  // bucket has neither action available: its listing carries no bytes to
  // preview and the server refuses a write. The card above says why once.
  if (activeContentAvailable.value) {
    cols.push({ key: "actions", label: "", class: "w-12", pin: "end" });
  }
  return cols;
});

/* One menu per row (design 23, section 3.6), in place of inline buttons and a pencil. */
function staticMenu(row: StaticObject): RowMenuItem[] {
  return [
    { key: "preview", label: t("platform.static.preview"), icon: Eye, run: () => (previewTarget.value = row) },
    { key: "edit", label: t("common.actions.edit"), icon: Pencil, hidden: !activeWritable.value, run: () => openEditStatic(row) },
  ];
}
const bucketFilterQuery = ref("");
const filteredInventory = computed(() => {
  const q = bucketFilterQuery.value.trim().toLowerCase();
  if (!q) return inventory.value;
  return inventory.value.filter(
    (entry) => entry.name.toLowerCase().includes(q) || bucketOwner(entry).toLowerCase().includes(q),
  );
});

const groupedInventory = computed(() => {
  const order = ["plugin", "operator", "agent", "server"] as const;
  const groups = new Map<string, StorageBucketInventoryEntry[]>();
  for (const entry of filteredInventory.value) {
    const ow = bucketOwner(entry);
    const list = groups.get(ow) ?? [];
    list.push(entry);
    groups.set(ow, list);
  }
  return [...groups.entries()].sort((a, b) => {
    const ia = order.indexOf(a[0] as (typeof order)[number]);
    const ib = order.indexOf(b[0] as (typeof order)[number]);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
});

const inspectKVEntry = ref<KVEntry | undefined>();

function classifyValueShape(raw: string): { kind: "json" | "uuid" | "empty" | "text"; pretty: string; summary: string } {
  if (!raw) return { kind: "empty", pretty: "", summary: "" };
  const trimmed = raw.trim();
  if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
    try {
      const parsed = JSON.parse(trimmed);
      const keys = Array.isArray(parsed)
        ? `${parsed.length} items`
        : `${Object.keys(parsed as Record<string, unknown>).length} keys`;
      return { kind: "json", pretty: JSON.stringify(parsed, null, 2), summary: keys };
    } catch {
      // fall through
    }
  }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) {
    return { kind: "uuid", pretty: trimmed, summary: trimmed };
  }
  return { kind: "text", pretty: raw, summary: trimmed.slice(0, 96) };
}

async function copyText(val: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(val);
    toast.success(t("common.actions.copied"));
  } catch {
    // ignore
  }
}

function kvMenu(row: KVEntry): RowMenuItem[] {
  const items: RowMenuItem[] = [
    { key: "inspect", label: t("platform.static.preview"), icon: Eye, run: () => (inspectKVEntry.value = row) },
  ];
  if (activeWritable.value) {
    items.push({ key: "edit", label: t("common.actions.edit"), icon: Pencil, run: () => openEditKV(row) });
  }
  return items;
}

// ── Static content preview ───────────────────────────────────────────────────
const previewTarget = ref<StaticObject | undefined>(undefined);

// ── Put dialog ───────────────────────────────────────────────────────────────
const putOpen = ref(false);
const saving = ref(false);
const editing = ref(false);
const putKey = ref("");
const putValue = ref("");
const putContentType = ref("text/plain");

function openCreate() {
  editing.value = false;
  putKey.value = "";
  putValue.value = "";
  putContentType.value = "text/plain";
  putOpen.value = true;
}

function openEditKV(entry: KVEntry) {
  editing.value = true;
  putKey.value = entry.key;
  putValue.value = entry.value;
  putOpen.value = true;
}

function openEditStatic(object: StaticObject) {
  editing.value = true;
  putKey.value = object.path;
  putValue.value = object.content;
  putContentType.value = object.content_type || "text/plain";
  putOpen.value = true;
}

const canSubmit = computed(() => {
  if (!activeWritable.value || !putKey.value.trim()) return false;
  return !isStatic.value || !!putContentType.value.trim();
});

async function submitPut() {
  if (!canSubmit.value) return;
  saving.value = true;
  try {
    if (isStatic.value) {
      await api.static.put({
        bucket: activeBucket.value,
        path: putKey.value.trim(),
        content: putValue.value,
        content_type: putContentType.value.trim(),
      });
      toast.success(
        editing.value ? t("platform.static.objectUpdated") : t("platform.static.objectCreated"),
      );
    } else {
      await api.kv.put({
        bucket: activeBucket.value,
        key: putKey.value.trim(),
        value: putValue.value,
      });
      toast.success(editing.value ? t("platform.kv.entryUpdated") : t("platform.kv.entryCreated"));
    }
    putOpen.value = false;
    reload();
  } catch (error) {
    const fallback = isStatic.value
      ? t("platform.static.writeFailed")
      : t("platform.kv.writeFailed");
    toast.error(error instanceof Error ? error.message : fallback);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="p-4 sm:p-6 space-y-6">
    <PageHeader :title="$t('platform.store.title')">
      <template #description>
        <p class="text-sm text-muted-foreground">{{ $t('platform.store.description') }}</p>
        <ProofLine v-if="canRead" v-bind="proof" :segments="proofSegments" @retry="reload" />
      </template>
      <template #actions>
        <Button
          v-if="canRead"
          variant="outline"
          size="sm"
          :disabled="inventoryQuery.refreshing.value || entriesQuery.refreshing.value"
          @click="reload"
        >
          <RefreshCw
            aria-hidden="true"
            :class="cn('size-4', (inventoryQuery.refreshing.value || entriesQuery.refreshing.value) && 'animate-spin')"
          />
          {{ $t('common.actions.refresh') }}
        </Button>
        <Button v-if="canWrite" size="sm" :disabled="!activeWritable" @click="openCreate">
          <Plus aria-hidden="true" class="size-4" />
          {{ isStatic ? $t('platform.static.newObject') : $t('platform.kv.newEntry') }}
        </Button>
      </template>
    </PageHeader>

    <PlaneGuide
      page="store"
      :plane-empty="storeEmpty"
      :title="$t('platform.store.guide.title')"
      :what="$t('platform.store.guide.what')"
    />

    <!-- Which store. One tab row, because the two are one store server-side. -->
    <LayerTabs v-model="kind" :tabs="kindTabs" :label="$t('platform.store.kindLabel')" />

    <div v-if="canRead" class="grid grid-cols-1 min-w-0 gap-6 lg:grid-cols-[minmax(240px,300px)_1fr] lg:items-start">
      <!-- ── Buckets that actually exist ──────────────────────────────────── -->
      <Card>
        <CardHeader class="pb-3">
          <div class="flex items-center justify-between gap-2">
            <CardTitle class="text-base">{{ $t('platform.store.bucketsTitle') }}</CardTitle>
            <Badge variant="outline" class="font-mono text-[11px] tabular">{{ inventory.length }}</Badge>
          </div>
          <CardDescription>{{ $t('platform.store.bucketsDescription') }}</CardDescription>
          <div v-if="inventory.length > 3" class="relative pt-1">
            <Search class="pointer-events-none absolute start-2.5 top-3.5 size-3.5 text-muted-foreground" aria-hidden="true" />
            <Input
              v-model="bucketFilterQuery"
              class="h-8 ps-8 text-xs"
              :placeholder="$t('common.actions.search')"
            />
          </div>
        </CardHeader>
        <CardContent>
          <DataState
            :loading="inventoryQuery.loading.value"
            :error="inventoryQuery.error.value"
            :is-empty="inventory.length === 0"
            :has-data="inventory.length > 0"
            :empty-title="$t('platform.store.noBucketsTitle')"
            :empty-description="$t('platform.store.noBucketsDescription')"
            :skeleton-rows="4"
            @retry="inventoryQuery.refresh"
          >
            <div class="space-y-3">
              <div v-for="[ownerKey, groupEntries] in groupedInventory" :key="ownerKey" class="space-y-1">
                <div class="px-1 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
                  {{ $t(`platform.store.owner.${ownerKey}`) }} ({{ groupEntries.length }})
                </div>
                <ul class="space-y-1">
                  <li v-for="entry in groupEntries" :key="entry.name">
                    <button
                      type="button"
                      :class="cn(
                        'w-full rounded-md border px-2.5 py-2 text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
                        entry.name === activeBucket
                          ? 'border-primary/40 bg-primary/8 shadow-2xs'
                          : 'border-transparent hover:bg-muted/50',
                      )"
                      :aria-current="entry.name === activeBucket ? 'true' : undefined"
                      @click="selectBucket(entry.name)"
                    >
                      <span class="flex items-center justify-between gap-2">
                        <span class="flex min-w-0 items-center gap-1.5">
                          <Lock v-if="entry.reserved" aria-hidden="true" class="size-3.5 shrink-0 text-muted-foreground" />
                          <span class="truncate font-mono text-xs font-medium" :title="entry.name">{{ entry.name }}</span>
                        </span>
                        <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] tabular text-muted-foreground">
                          {{ entry.entries }}
                        </span>
                      </span>
                      <span v-if="entry.reserved || !entry.registered" class="mt-1 flex flex-wrap items-center gap-1">
                        <Badge v-if="entry.reserved" variant="outline" class="text-[10px]">{{ $t('platform.store.reserved') }}</Badge>
                        <Badge v-else-if="!entry.registered" variant="outline" class="text-[10px]">{{ $t('platform.store.unregistered') }}</Badge>
                      </span>
                    </button>
                  </li>
                </ul>
              </div>
            </div>
          </DataState>
        </CardContent>
      </Card>

      <!-- ── The active bucket ────────────────────────────────────────────── -->
      <!-- min-w-0: a grid item's automatic minimum is its content width, which
           for a wide table is wider than the column, and the whole page would
           scroll sideways instead of the table. -->
      <Card class="min-w-0">
        <CardHeader>
          <CardTitle class="flex items-center gap-2 text-base">
            <component :is="isStatic ? FolderOpen : Database" aria-hidden="true" class="size-4 text-muted-foreground" />
            <span class="break-all font-mono">{{ activeBucket }}</span>
          </CardTitle>
          <CardDescription>
            <i18n-t
              :keypath="isStatic ? 'platform.static.objectsIn' : 'platform.kv.entriesIn'"
              tag="span"
              scope="global"
            >
              <template #bucket><span class="font-mono">{{ activeBucket }}</span></template>
            </i18n-t>
            <span v-if="!canWrite" class="text-muted-foreground">
              <i18n-t
                :keypath="isStatic ? 'platform.static.readOnlyHint' : 'platform.kv.readOnlyHint'"
                tag="span"
                scope="global"
              >
                <template #scope>{{ writeScope }}</template>
              </i18n-t>
            </span>
          </CardDescription>
          <!--
            Who writes here. Everything this store holds on production was
            written by a machine except one leftover key, and a page that lists
            it without saying so reads as "some keys, origin unknown".
          -->
          <p v-if="activeOwnerNote" class="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <i18n-t
              v-if="activeOwnerNote === 'plugin'"
              keypath="platform.store.ownerNote.plugin"
              tag="span"
              scope="global"
            >
              <template #plugin><span class="font-mono">{{ activePluginId }}</span></template>
            </i18n-t>
            <i18n-t
              v-else-if="activeOwnerNote === 'operatorToken'"
              keypath="platform.store.ownerNote.operatorToken"
              tag="span"
              scope="global"
            >
              <template #tokens><span class="font-mono">{{ activeTokenWriters }}</span></template>
            </i18n-t>
            <i18n-t
              v-else-if="activeOwnerNote === 'operatorUnknown'"
              keypath="platform.store.ownerNote.operatorUnknown"
              tag="span"
              scope="global"
            >
              <template #scope><span class="font-mono">{{ adminScope }}</span></template>
            </i18n-t>
            <span v-else>{{ $t(`platform.store.ownerNote.${activeOwnerNote}`) }}</span>
            <RouterLink
              v-if="activeOwnerNote === 'agent'"
              to="/platform/agent-updates"
              class="rounded-sm text-primary outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >{{ $t('platform.store.openAgentUpdates') }}</RouterLink>
          </p>
        </CardHeader>
        <CardContent>
          <!-- A reserved bucket is named, never opened. -->
          <EmptyState
            v-if="activeReserved"
            :icon="Lock"
            :title="$t('platform.store.reservedTitle')"
            :description="$t('platform.store.reservedDescription')"
          />

          <DataTable
            v-else-if="isStatic"
            state-key="store"
            :columns="staticColumns"
            :rows="staticRows"
            :row-key="(object) => object.path"
            :loading="entriesQuery.loading.value"
            :error="entriesQuery.error.value"
            :page-size="50"
            searchable
            :expression-filter="false"
            :search-placeholder="$t('platform.shared.searchPaths')"
            :empty-title="$t('platform.static.emptyTitle')"
            :empty-description="$t('platform.static.emptyDescription')"
            :no-match-title="$t('platform.shared.noMatchesTitle')"
            :no-match-description="$t('platform.shared.noMatchesDescription')"
            @retry="entriesQuery.refresh"
          >
            <template #cell-path="{ row }">
              <!-- break-all: an agent release path is one unbroken token with
                   a 64-char digest in it, and the stacked mobile row has no
                   width for it. -->
              <span class="font-mono text-xs break-all">{{ row.path }}</span>
            </template>
            <template #cell-content_type="{ row }">
              <Badge variant="outline">{{ row.content_type || $t('common.misc.none') }}</Badge>
            </template>
            <template #cell-size="{ row }">
              <span class="font-mono text-xs tabular text-muted-foreground">{{ formatBytes(row.size) }}</span>
            </template>
            <template #cell-updated_at="{ row }">
              <span class="text-xs text-muted-foreground">{{ formatDateTime(row.updated_at) }}</span>
            </template>
            <template #cell-actions="{ row }">
              <RowMenu :name="row.path" :items="staticMenu(row)" />
            </template>
          </DataTable>

          <DataTable
            v-else
            state-key="store"
            :columns="kvColumns"
            :rows="kvRows"
            :row-key="(entry) => entry.key"
            :loading="entriesQuery.loading.value"
            :error="entriesQuery.error.value"
            :page-size="50"
            searchable
            :expression-filter="false"
            :search-placeholder="$t('platform.shared.searchKeys')"
            :empty-title="$t('platform.kv.emptyTitle')"
            :empty-description="$t('platform.kv.emptyDescription')"
            :no-match-title="$t('platform.shared.noMatchesTitle')"
            :no-match-description="$t('platform.shared.noMatchesDescription')"
            @retry="entriesQuery.refresh"
          >
            <template #cell-key="{ row }">
              <button
                type="button"
                class="text-left font-mono text-xs font-medium text-foreground hover:text-primary hover:underline"
                @click="inspectKVEntry = row"
              >
                {{ row.key }}
              </button>
            </template>
            <template #cell-value="{ row }">
              <div class="flex max-w-[440px] items-center gap-2">
                <Badge
                  v-if="classifyValueShape(row.value).kind === 'json'"
                  variant="outline"
                  class="shrink-0 font-mono text-[10px]"
                >
                  JSON · {{ classifyValueShape(row.value).summary }}
                </Badge>
                <Badge
                  v-else-if="classifyValueShape(row.value).kind === 'uuid'"
                  variant="secondary"
                  class="shrink-0 font-mono text-[10px]"
                >
                  UUID
                </Badge>
                <span
                  class="min-w-0 truncate font-mono text-xs text-muted-foreground"
                  :title="row.value"
                >
                  {{ row.value || $t('common.misc.none') }}
                </span>
              </div>
            </template>
            <template #cell-updated_at="{ row }">
              <span class="text-xs text-muted-foreground">{{ formatDateTime(row.updated_at) }}</span>
            </template>
            <template #cell-actions="{ row }">
              <RowMenu :name="row.key" :items="kvMenu(row)" />
            </template>
          </DataTable>
        </CardContent>
      </Card>
    </div>

    <p v-else class="text-sm text-muted-foreground">
      <i18n-t keypath="platform.store.readScopeRequired" tag="span" scope="global">
        <template #scope><code class="font-mono">{{ readScope }}</code></template>
      </i18n-t>
    </p>

    <!-- KV Entry Inspector Drawer -->
    <ObjectSheet
      :open="!!inspectKVEntry"
      :title="inspectKVEntry?.key ?? ''"
      :subtitle="`${activeBucket} · ${inspectKVEntry ? formatDateTime(inspectKVEntry.updated_at) : ''}`"
      @close="inspectKVEntry = undefined"
    >
      <div v-if="inspectKVEntry" class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/20 px-3 py-2 text-xs">
          <div class="flex items-center gap-2">
            <Badge variant="outline" class="font-mono uppercase">{{ classifyValueShape(inspectKVEntry.value).kind }}</Badge>
            <span class="font-mono tabular text-muted-foreground">{{ formatBytes(inspectKVEntry.value.length) }}</span>
          </div>
          <div class="flex items-center gap-1.5">
            <Button variant="outline" size="sm" type="button" class="h-7 px-2 text-xs" @click="copyText(inspectKVEntry.key)">
              <Copy class="size-3" aria-hidden="true" />
              {{ $t('platform.kv.colKey') }}
            </Button>
            <Button variant="outline" size="sm" type="button" class="h-7 px-2 text-xs" @click="copyText(inspectKVEntry.value)">
              <Copy class="size-3" aria-hidden="true" />
              {{ $t('platform.kv.colValue') }}
            </Button>
            <Button
              v-if="activeWritable"
              variant="default"
              size="sm"
              type="button"
              class="h-7 px-2.5 text-xs"
              @click="openEditKV(inspectKVEntry); inspectKVEntry = undefined"
            >
              <Pencil class="size-3" aria-hidden="true" />
              {{ $t('common.actions.edit') }}
            </Button>
          </div>
        </div>
        <pre class="max-h-[62vh] overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-muted/30 p-3 font-mono text-xs leading-relaxed">{{ classifyValueShape(inspectKVEntry.value).pretty || $t('common.misc.none') }}</pre>
      </div>
    </ObjectSheet>

    <!-- Static content preview -->
    <Dialog :open="!!previewTarget" @update:open="(v) => { if (!v) previewTarget = undefined; }">
      <DialogScrollContent class="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle class="break-all font-mono text-base">{{ previewTarget?.path }}</DialogTitle>
          <DialogDescription>{{ previewTarget?.content_type || $t('common.misc.none') }}</DialogDescription>
        </DialogHeader>
        <pre class="max-h-[420px] relative overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted/30 p-3 font-mono text-xs leading-relaxed">{{ previewTarget?.content }}</pre>
        <DialogFooter>
          <Button type="button" variant="outline" @click="previewTarget = undefined">
            {{ $t('common.actions.close') }}
          </Button>
        </DialogFooter>
      </DialogScrollContent>
    </Dialog>

    <!-- Put dialog -->
    <Dialog v-model:open="putOpen">
      <DialogScrollContent :class="isStatic ? 'sm:max-w-2xl' : 'sm:max-w-xl'">
        <DialogHeader>
          <DialogTitle>
            <template v-if="isStatic">
              {{ editing ? $t('platform.static.editObject') : $t('platform.static.newObject') }}
            </template>
            <template v-else>
              {{ editing ? $t('platform.kv.editEntry') : $t('platform.kv.newEntry') }}
            </template>
          </DialogTitle>
          <DialogDescription>
            <i18n-t
              :keypath="isStatic ? 'platform.static.writingToBucketHint' : 'platform.kv.writingToBucket'"
              tag="span"
              scope="global"
            >
              <template #bucket><span class="font-mono">{{ activeBucket }}</span></template>
            </i18n-t>
          </DialogDescription>
        </DialogHeader>
        <form class="space-y-4" @submit.prevent="submitPut">
          <div :class="isStatic ? 'grid gap-3 sm:grid-cols-2' : 'grid gap-2'">
            <div class="grid gap-2">
              <Label for="store-key">
                {{ isStatic ? $t('platform.static.pathLabel') : $t('platform.kv.keyLabel') }}
              </Label>
              <Input
                id="store-key"
                v-model="putKey"
                required
                :disabled="editing"
                :title="editing ? (isStatic ? $t('platform.static.pathImmutable') : $t('platform.kv.keyImmutable')) : undefined"
                :placeholder="isStatic ? 'assets/index.html' : 'my-key'"
              />
              <p v-if="editing" class="text-xs text-muted-foreground">
                {{ isStatic ? $t('platform.static.pathImmutable') : $t('platform.kv.keyImmutable') }}
              </p>
            </div>
            <div v-if="isStatic" class="grid gap-2">
              <Label for="store-content-type">{{ $t('platform.static.contentTypeLabel') }}</Label>
              <Input id="store-content-type" v-model="putContentType" required placeholder="text/plain" />
            </div>
          </div>
          <div class="grid gap-2">
            <Label for="store-value">
              {{ isStatic ? $t('platform.static.contentLabel') : $t('platform.kv.valueLabel') }}
            </Label>
            <Textarea
              id="store-value"
              v-model="putValue"
              :rows="isStatic ? 10 : 6"
              spellcheck="false"
              class="font-mono text-xs"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" @click="putOpen = false">
              {{ $t('common.actions.cancel') }}
            </Button>
            <Button type="submit" :disabled="!canSubmit || saving">
              <RefreshCw v-if="saving" aria-hidden="true" class="size-4 animate-spin" />
              <Save v-else aria-hidden="true" class="size-4" />
              {{ editing ? $t('common.actions.save') : $t('common.actions.create') }}
            </Button>
          </DialogFooter>
        </form>
      </DialogScrollContent>
    </Dialog>
  </div>
</template>
