<script setup lang="ts">
/** What the service leads on to, as far as a configuration says it. */
import { computed, ref, toRef } from "vue";
import { useI18n } from "vue-i18n";
import { ArrowRight, ChevronDown } from "lucide-vue-next";
import { RouterLink } from "vue-router";

import type { ServiceItem, ServiceReach } from "@/lib/api";
import { formatCount } from "@/lib/format";
import { cn } from "@/lib/utils";

import { HOP_KINDS, isKnown, keyed, notVisible, sectionView } from "../servicePageModel";
import NotVisible from "./NotVisible.vue";
import PageSection from "./PageSection.vue";
import SectionNote from "./SectionNote.vue";
import ServerCode from "./ServerCode.vue";
import SourceLabel from "./SourceLabel.vue";
import { FOLD_BUTTON, TEXT_LINK } from "./foldButton";
import { useServicePageWords } from "./useServicePageWords";

const props = defineProps<{ reaches?: ServiceItem["reaches"]; now: number }>();

const { t } = useI18n();
const words = useServicePageWords(toRef(props, "now"));

const SHOWN = 6;
const open = ref(false);
const items = computed(() => props.reaches?.items ?? []);
const view = computed(() => sectionView(props.reaches, items.value.length > 0));
const folds = computed(() => items.value.length > SHOWN + 1);
const shown = computed(() => keyed(folds.value && !open.value ? items.value.slice(0, SHOWN) : items.value, (item) => [item.kind, item.id ?? item.label, item.port]));

const targetOf = (item: ServiceReach) => (!item.id || item.kind === "hidden" ? undefined : item.kind === "machine" ? words.machineTarget(item.id) : item.kind === "service" ? words.serviceTarget(item.id) : undefined);
const nameOf = (item: ServiceReach): string => (item.kind === "hidden" ? t("servicePage.reached.hidden") : item.label || item.id || item.kind);
</script>

<template>
  <PageSection :title="t('servicePage.reaches.title')" data-section="reaches">
    <SectionNote :view="view" :none="t('servicePage.reaches.none')" :sentences="{ not_visible: t('servicePage.reaches.notSeen') }" :now="now" />
    <template v-if="view.state === 'ok'">
      <ul class="space-y-1.5 text-sm" data-testid="service-reaches">
        <li v-for="{ entry: item, key } in shown" :key="key" class="flex flex-wrap items-center gap-x-2 rounded-md border border-border/70 bg-card/50 px-3 py-1.5 pointer-coarse:min-h-11">
          <ArrowRight class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <RouterLink v-if="targetOf(item)" :to="targetOf(item)!" :class="cn(TEXT_LINK, 'min-w-0 font-medium')">{{ nameOf(item) }}</RouterLink>
          <span v-else class="min-w-0 [overflow-wrap:anywhere]">{{ nameOf(item) }}</span>
          <span v-if="item.port" class="rounded border border-border/80 bg-muted/60 px-1.5 py-0.5 font-mono text-xs tabular">:{{ item.port }}</span>
          <span v-if="item.lines" class="text-xs text-muted-foreground">{{ t("servicePage.reached.lines", { n: formatCount(item.lines) }, item.lines) }}</span>
          <span v-if="!isKnown(HOP_KINDS, item.kind)" class="text-xs text-muted-foreground"><ServerCode kind="kind" :code="item.kind" /></span>
          <SourceLabel v-if="item.how" :source="{ how: item.how, at: item.at, within_s: item.within_s }" :now="now" />
        </li>
      </ul>
      <button v-if="folds" type="button" :class="FOLD_BUTTON" :aria-expanded="open" @click="open = !open">
        {{ open ? t("servicePage.reaches.showFewer", { n: SHOWN }) : t("servicePage.reaches.showAll", { n: formatCount(items.length) }) }}
        <ChevronDown :class="cn('size-3.5 transition-transform', open && 'rotate-180')" aria-hidden="true" />
      </button>
    </template>
    <NotVisible v-if="view.state !== 'refused'" :codes="notVisible('reaches', reaches)" />
  </PageSection>
</template>
