<script setup lang="ts">
/**
 * The ways of one name, opened in its row: for each record, rule or target the
 * path that a service's page draws (PathLine), under the record it starts from
 * and the requests it is for: an end is the end of those, not of the name.
 */
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { ChevronDown } from "lucide-vue-next";

import { formatCount } from "@/lib/format";
import { cn } from "@/lib/utils";

import { FOLD_BUTTON } from "../page/foldButton";
import PathLine from "../page/PathLine.vue";
import ServerCode from "../page/ServerCode.vue";
import { DOUBTS, PATHS_SHOWN, columnsOf, isAnyProxied, isKnown, ownDoubts } from "../servicePageModel";
import { drawnWays, type DrawnWay, type NameEntry } from "./namesModel";
import { listed } from "./namesWords";

const props = defineProps<{ entry: NameEntry; now: number }>();

const { t } = useI18n();

const all = computed(() => drawnWays(props.entry));
const open = ref(false);
const folds = computed(() => all.value.length > PATHS_SHOWN);
const shown = computed(() => (folds.value && !open.value ? all.value.slice(0, PATHS_SHOWN) : all.value));
const columns = computed(() => columnsOf(shown.value));

/** Which of the requests to the name go this way, as far as the ways differ in it. */
function limitsOf(way: DrawnWay): string[] {
  return [
    ...(way.except.length ? [t("names.exceptPaths", { what: listed(t, way.except) })] : []),
    ...(way.preceded ? [t("names.earlierRule")] : []),
    ...(way.shared ? [t("names.sharedRequests")] : []),
  ];
}
/** Spoken, the paths of one name differ as well. */
function labelOf(way: DrawnWay): string {
  const path = t("servicePage.reached.pathOf", { name: props.entry.name });
  if (all.value.length < 2) return path;
  const record = [t("servicePage.reached.record", { type: way.row.type }), way.row.content].filter(Boolean).join(" ");
  const which = [record, way.row.url_path ? `${t("names.urlPath")} ${way.row.url_path}` : "", ...limitsOf(way)].filter(Boolean).join(t("servicePage.notVisible.join"));
  return t("names.wayLabel", { path, which });
}
</script>

<template>
  <!-- The path turns by the width of the container of this name, as on a service's page. -->
  <div class="@container/service-page space-y-3 border-l-2 border-border/70 py-1.5 pl-4" data-testid="name-ways">
    <ul class="space-y-4" :aria-label="t('names.waysOf', { name: entry.name })">
      <li v-for="way in shown" :key="way.key" class="space-y-2.5 rounded-lg border border-border/80 bg-card/60 p-3">
        <p class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]" data-testid="name-record">
          <span class="inline-flex items-center rounded border border-border/80 bg-muted/60 px-1.5 py-0.5 text-[11px] font-medium leading-4 text-foreground">{{ t("servicePage.reached.record", { type: way.row.type }) }}</span><template v-if="way.row.content">{{ " " }}<span class="rounded bg-muted/50 px-1.5 py-0.5 font-mono text-xs text-foreground">{{ way.row.content }}</span></template><template v-else>{{ t("names.contentHidden") }}</template>
          <span v-if="way.row.url_path" class="block basis-full text-muted-foreground">{{ t("names.urlPath") }} <span class="rounded border border-border/70 bg-muted/50 px-1.5 py-0.5 font-mono text-foreground">{{ way.row.url_path }}</span></span>
          <span v-for="limit in limitsOf(way)" :key="limit" class="block basis-full text-muted-foreground" data-testid="name-limit">{{ limit }}</span>
        </p>
        <PathLine :steps="way.steps" :columns="columns" :label="labelOf(way)" :now="now" hide-simple-access />
        <p v-for="doubt in ownDoubts(way)" :key="doubt" class="text-xs leading-5 text-warning-text" data-testid="service-doubt">
          <template v-if="isKnown(DOUBTS, doubt)">{{ t(`servicePage.doubt.${doubt}`) }}</template>
          <ServerCode v-else kind="doubt" :code="doubt" />
        </p>
      </li>
    </ul>
    <button v-if="folds" type="button" :class="FOLD_BUTTON" :aria-expanded="open" data-testid="name-ways-all" @click="open = !open">
      {{ open ? t("servicePage.reached.showFewer", { n: PATHS_SHOWN }) : t("servicePage.reached.showAll", { n: formatCount(all.length) }) }}
      <ChevronDown :class="cn('size-3.5 transition-transform', open && 'rotate-180')" aria-hidden="true" />
    </button>
    <p v-if="isAnyProxied(all)" class="max-w-prose rounded-md border border-border/70 bg-muted/30 px-2.5 py-1.5 text-xs leading-5 text-muted-foreground" data-testid="service-doubt">{{ t("servicePage.doubt.proxied") }}</p>
  </div>
</template>
