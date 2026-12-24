<script setup lang="ts">
/**
 * Every name of the zones the Cloudflare token can read, and where it leads.
 *
 *   Read from Cloudflare 9m ago. This token can read 2 zones.   [Read now]
 *   [All 60] [Nowhere 3] [Address not found 2] [Not known 4] ...
 *   [ search ]
 *   > old.example.org     Leads nowhere                Access has no effect
 *     A record            The address belonged to ...
 *
 * One row for a name, with all of its records and targets inside; opening it
 * shows each way as the path of a service's page, in place. What leads nowhere
 * comes first, then addresses that were not found, then what is not known. The
 * counts are of names.
 *
 * The list is read again under the reader: rows are keyed by the name, so what
 * is open stays open, and the focus and the place on the page are kept.
 *
 * The search is the list query (namesQuery has the fields); the chips are one
 * choice beside it and count what it keeps. `names.row=<name>` in the address
 * opens a row, clearing what hides it.
 */
import { computed, nextTick, onScopeDispose, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { ChevronRight, CircleHelp, Globe, Search, X } from "lucide-vue-next";

import { useKeptPlace } from "@/composables/useKeptPlace";
import { useListQuery, useQueryText } from "@/composables/useListQuery";
import { useOwnedRoute } from "@/composables/useOwnedRoute";
import { bindQueryParam } from "@/composables/useQueryParam";
import { rowSelector } from "@/composables/routeOpenModel";
import { formatCount } from "@/lib/format";
import { withoutSorts } from "@/lib/query/syntax";
import { joinTexts } from "@/lib/textGap";
import { cn } from "@/lib/utils";

import DataTable, { type DataTableColumn } from "@/components/common/DataTable.vue";
import EmptyState from "@/components/common/EmptyState.vue";
import ListQueryBar from "@/components/common/ListQueryBar.vue";
import { Button } from "@/components/ui/button";

import AccessNote from "../page/AccessNote.vue";
import NameEnds from "./NameEnds.vue";
import NamesImport from "./NamesImport.vue";
import NameWays from "./NameWays.vue";
import { NAME_CLASSES, accessesOf, classCounts, classRank, nameEntries, proxyOf, type NameClass, type NameEntry } from "./namesModel";
import { NAMES_SCHEMA, NAME_QUERY_EXAMPLES, NAME_QUERY_SAMPLES, nameClassCodec, nameRowCodec, nameSearchCodec } from "./namesQuery";
import { NAMES_PARAMS } from "./namesRoutes";
import type { NamesSource } from "./useNamesReport";

const props = defineProps<{ source: NamesSource }>();

const { t } = useI18n();
const { report } = props.source;

const root = ref<HTMLElement | null>(null);
const data = computed(() => report.data.value);
const now = computed(() => Date.parse(data.value?.as_of ?? "") || Date.now());

/* ---------------------------------- rows ---------------------------------- */

const PAGE_SIZE = 100;

const owned = useOwnedRoute();
const search = bindQueryParam(owned, NAMES_PARAMS.q, nameSearchCodec);
const end = bindQueryParam(owned, NAMES_PARAMS.end, nameClassCodec);
const linked = bindQueryParam(owned, NAMES_PARAMS.row, nameRowCodec);

/** Grouped and ordered once for each read, so a keystroke only filters. */
const all = computed(() => nameEntries(data.value?.names ?? []));
const queryText = useQueryText(search);
const query = useListQuery(all, NAMES_SCHEMA, queryText);
const counts = computed(() => classCounts(query.rows.value));
const rows = computed(() => (end.value === "all" ? query.rows.value : query.rows.value.filter((entry) => entry.ends.includes(end.value as NameClass))));
const chips = computed(() => NAME_CLASSES.filter((entry) => counts.value[entry] > 0 || end.value === entry));
const filtering = computed(() => query.filtering.value || end.value !== "all");
const staleRows = computed(() => query.invalid.value && rows.value.length > 0);
const anyProxied = computed(() => rows.value.some((entry) => entry.proxied));

function toggleEnd(next: NameClass): void {
  end.value = end.value === next ? "all" : next;
}
function clearFilters(): void {
  queryText.value = "";
  search.value = "";
  end.value = "all";
}
function clearAndFocus(): void {
  clearFilters();
  focusSearch();
}

const columns = computed<DataTableColumn<NameEntry>[]>(() => [
  { key: "name", label: t("names.columns.name"), sortable: true, value: (entry) => entry.name, class: "w-[40%] align-top" },
  { key: "end", label: t("names.columns.end"), sortable: true, value: (entry) => classRank(entry.ends[0]!), class: "w-[34%] align-top" },
  { key: "access", label: t("names.columns.access"), class: "align-top" },
]);
const SORT_COLUMN: Readonly<Record<string, string>> = { name: "name", end: "end" };
const sortMark = computed(() => {
  const first = query.active.value.sorts[0];
  const key = first && SORT_COLUMN[first.field.key];
  return key ? { key, dir: first.desc ? ("desc" as const) : ("asc" as const) } : null;
});

const recordsOf = (entry: NameEntry): string => t(`servicePage.reached.${proxyOf(entry)}`, { type: [...new Set(entry.ways.map((way) => way.type))].join(", ") });

const examples = computed(() => NAME_QUERY_EXAMPLES.map(({ key, query: text }) => ({ query: text, note: t(`names.query.examples.${key}`) })));
const help = computed(() => ({
  samples: NAME_QUERY_SAMPLES,
  word: t("names.query.word"),
  precedence: t("names.query.precedence"),
  missing: t("names.query.missing"),
}));

/** The names are there, or the server says for certain that there are none to show yet. Without a token an empty table would say that no name exists. */
const hasTable = computed(() => !data.value || all.value.length > 0 || !["off", "refused", "never"].includes(data.value.import.status));
const whole = computed(() => data.value?.import.status === "ok" && !data.value.cut);

/* --------------------------------- opening -------------------------------- */

/** By name, so it holds through every read. */
const opened = ref(new Set<string>());
function toggle(name: string): void {
  const next = new Set(opened.value);
  if (!next.delete(name)) next.add(name);
  opened.value = next;
}

const waysId = (layout: "table" | "card", name: string): string => `name-ways-${layout}-${name}`;

/** The table and the cards of a phone are both there, and one of them is not shown. */
function rowOnScreen(name: string): HTMLElement | undefined {
  return [...(root.value?.querySelectorAll<HTMLElement>(rowSelector(name)) ?? [])].find((row) => row.getClientRects().length > 0);
}
function focusSearch(): void {
  root.value?.querySelector<HTMLElement>("[data-testid=names-query-field]")?.focus({ preventScroll: true });
}

const table = shallowRef<{ revealRow: (key: string) => boolean } | null>(null);
const MARKED_MS = 6_000;
const marked = ref<string | null>(null);
let unmark: ReturnType<typeof setTimeout> | undefined;
onScopeDispose(() => clearTimeout(unmark));

async function show(name: string): Promise<void> {
  opened.value = new Set([...opened.value, name]);
  await nextTick();
  table.value?.revealRow(name);
  await nextTick();
  const row = rowOnScreen(name);
  if (!row) return;
  marked.value = name;
  row.scrollIntoView({ block: "start" });
  row.querySelector<HTMLElement>("[data-testid=name-toggle]")?.focus({ preventScroll: true });
  clearTimeout(unmark);
  unmark = setTimeout(endLink, MARKED_MS);
}
/** The key leaves the address with the mark, so coming back to this tab does not jump to the row again. */
function endLink(): void {
  clearTimeout(unmark);
  marked.value = null;
  linked.value = "";
}

/** The name of a link that is not in the list. */
const missing = ref("");
function closeMissing(): void {
  missing.value = "";
  endLink();
  focusSearch();
}
/** Another write can cancel a removal, so it is tried again, but not for ever. */
const CLEAR_TRIES = 3;
let clears = 0;
let done = "";
watch(
  [linked, data, rows, () => owned.settled()],
  ([name, current, kept, settled]) => {
    if (!name) {
      done = "";
      clears = 0;
      return;
    }
    if (name === done || !settled || !current) return;
    const entry = all.value.find((candidate) => candidate.name === name);
    if (entry && (query.stale.value || !kept.includes(entry)) && clears < CLEAR_TRIES) {
      clears += 1;
      clearFilters();
      return;
    }
    done = name;
    missing.value = entry ? "" : name;
    if (entry) void show(name);
  },
  { immediate: true, flush: "post" },
);

/** Enter in the search field opens the one row it left. */
function openOnlyRow(): void {
  const [only, another] = rows.value;
  if (only && !another && query.filtering.value && !query.error.value) void show(only.name);
}

/* ----------------------------- read again under the reader ----------------------------- */

useKeptPlace(root, data);
/** A row that changes its place is moved in the page, and the browser takes the focus from it. */
watch(
  data,
  () => {
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement) || !root.value?.contains(focused)) return;
    void nextTick(() => {
      if (document.activeElement === focused) return;
      if (focused.isConnected) focused.focus({ preventScroll: true });
      else if (document.activeElement === document.body) focusSearch();
    });
  },
  { flush: "pre" },
);

const CHIP =
  "inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11";
</script>

<template>
  <section ref="root" class="space-y-4 [overflow-anchor:none]" :aria-label="t('names.label')" data-testid="names-roster">
    <NamesImport v-if="data" :report="data" :source="source" />

    <template v-if="data && all.length">
      <!-- On a phone one strip that scrolls inside itself, as over the list of services. -->
      <div
        class="flex items-center gap-1.5 max-sm:-mx-4 max-sm:w-screen max-sm:overflow-x-auto max-sm:px-4 max-sm:[scrollbar-width:none] sm:flex-wrap max-sm:[&::-webkit-scrollbar]:hidden"
        role="group"
        :aria-label="t('names.filterLabel')"
        data-lead
        data-testid="names-filter"
      >
        <button
          type="button"
          :class="cn(CHIP, end === 'all' ? 'border-foreground/25 bg-muted font-medium text-foreground' : 'border-border text-muted-foreground hover:text-foreground')"
          :aria-pressed="end === 'all'"
          data-class="all"
          @click="end = 'all'"
        >
          {{ t("names.class.all") }} <span class="tabular">{{ formatCount(query.rows.value.length) }}</span>
        </button>
        <button
          v-for="entry in chips"
          :key="entry"
          type="button"
          :class="cn(
            CHIP,
            end === entry ? 'border-foreground/25 bg-muted font-medium' : 'border-border hover:bg-muted/50',
            entry === 'nowhere' && counts[entry] > 0 ? 'font-medium text-warning-text' : end === entry ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
          )"
          :aria-pressed="end === entry"
          :data-class="entry"
          @click="toggleEnd(entry)"
        >
          {{ t(`names.class.${entry}`) }} <span class="tabular">{{ formatCount(counts[entry]) }}</span>
        </button>
      </div>

      <ListQueryBar
        v-model="queryText"
        storage-key="names"
        testid="names-query"
        :query="query"
        :count="filtering ? { shown: rows.length, total: all.length } : undefined"
        :label="t('names.query.label')"
        :placeholder="t('names.query.placeholder')"
        :examples="examples"
        :help="help"
        @enter="openOnlyRow"
      />
    </template>

    <p v-if="missing" class="flex items-start gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-foreground" role="status" data-testid="names-missing">
      <CircleHelp class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span class="min-w-0 flex-1 [overflow-wrap:anywhere]">{{ joinTexts(t("names.missing", { name: missing }), whole ? "" : t("servicePage.names.provesNothing")) }}</span>
      <button type="button" class="touch-target rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" :aria-label="t('names.dismiss')" @click="closeMissing">
        <X class="size-4" aria-hidden="true" />
      </button>
    </p>

    <DataTable
      v-if="hasTable"
      ref="table"
      state-key="names"
      narrow-layout="cards"
      :columns="columns"
      :rows="rows"
      :row-key="(entry) => entry.name"
      :loading="report.loading.value"
      :error="report.error.value ?? null"
      :has-data="!!data"
      :skeleton-rows="8"
      :page-size="rows.length > PAGE_SIZE ? PAGE_SIZE : 0"
      :show-summary="false"
      :active-row-id="marked"
      :row-expanded="(entry) => opened.has(entry.name)"
      :external-sort="query.sorted.value"
      :external-sort-mark="sortMark"
      :class="staleRows && 'opacity-50'"
      :inert="staleRows || undefined"
      @retry="report.refresh"
      @sort="queryText = withoutSorts(queryText)"
    >
      <template #empty>
        <EmptyState v-if="filtering && all.length > 0" :icon="Search" :title="t('names.empty.noMatchTitle')" :description="t('names.empty.noMatch')">
          <Button variant="outline" size="sm" type="button" @click="clearAndFocus">
            <X aria-hidden="true" />
            {{ t("fleet.services.clearFilters") }}
          </Button>
        </EmptyState>
        <EmptyState v-else :icon="Globe" :title="t(whole ? 'names.empty.noneTitle' : 'names.empty.notWholeTitle')" :description="t(whole ? 'names.empty.none' : 'names.empty.notWhole')" />
      </template>

      <template #cell-name="{ row }">
        <button
          type="button"
          class="group/name flex w-full items-start gap-1.5 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
          :aria-expanded="opened.has(row.name)" :aria-controls="opened.has(row.name) ? waysId('table', row.name) : undefined"
          data-place
          data-testid="name-toggle"
          @click="toggle(row.name)"
        >
          <ChevronRight :class="cn('mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none', opened.has(row.name) && 'rotate-90')" aria-hidden="true" />
          <span class="min-w-0">
            <span class="block font-mono text-sm text-foreground [overflow-wrap:anywhere] group-hover/name:underline group-hover/name:underline-offset-4">{{ row.name }}</span>
            <span class="block text-xs leading-5 text-muted-foreground">{{ recordsOf(row) }}</span>
          </span>
        </button>
      </template>
      <template #cell-end="{ row }"><NameEnds :entry="row" :now="now" /></template>
      <template #cell-access="{ row }">
        <div class="space-y-1 text-xs leading-5 text-muted-foreground"><AccessNote v-for="(access, index) in accessesOf(row)" :key="index" :access="access" brief :now="now" /></div>
      </template>
      <template #card="{ row }">
        <div class="space-y-2">
          <button
            type="button"
            class="flex min-h-11 w-full items-start gap-1.5 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
            :aria-expanded="opened.has(row.name)" :aria-controls="opened.has(row.name) ? waysId('card', row.name) : undefined"
            data-place
            data-testid="name-toggle"
            @click="toggle(row.name)"
          >
            <ChevronRight :class="cn('mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none', opened.has(row.name) && 'rotate-90')" aria-hidden="true" />
            <span class="min-w-0">
              <span class="block font-mono text-sm text-foreground [overflow-wrap:anywhere]">{{ row.name }}</span>
              <span class="block text-xs leading-5 text-muted-foreground">{{ recordsOf(row) }}</span>
            </span>
          </button>
          <div class="space-y-1.5 ps-[1.375rem] text-sm">
            <NameEnds :entry="row" :now="now" />
            <div class="text-xs leading-5 text-muted-foreground"><AccessNote v-for="(access, index) in accessesOf(row)" :key="index" :access="access" brief :now="now" /></div>
          </div>
        </div>
      </template>
      <template #row-detail="{ row, layout }"><NameWays :id="waysId(layout, row.name)" :entry="row" :now="now" /></template>
    </DataTable>

    <p v-if="anyProxied" class="max-w-prose text-xs leading-5 text-muted-foreground" data-testid="names-proxied">{{ t("servicePage.doubt.proxied") }}</p>
  </section>
</template>
