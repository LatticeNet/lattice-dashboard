<script setup lang="ts">
/** The checks that are aimed at the service, by its port or by a name that leads to it, with their last result. */
import { computed, toRef } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink } from "vue-router";

import type { ServiceCheck, ServiceItem } from "@/lib/api";
import { cn } from "@/lib/utils";

import { sectionView } from "../servicePageModel";
import PageSection from "./PageSection.vue";
import SectionNote from "./SectionNote.vue";
import { TEXT_LINK } from "./foldButton";
import { useServicePageWords } from "./useServicePageWords";

const props = defineProps<{ checks: ServiceItem["checks"]; now: number }>();

const { t } = useI18n();
const words = useServicePageWords(toRef(props, "now"));

const items = computed(() => props.checks?.items ?? []);
const view = computed(() => sectionView(props.checks, items.value.length > 0));

function result(check: ServiceCheck): string {
  if (check.up === undefined) return t("servicePage.checks.noResult");
  const age = words.age(check.at);
  return t(`servicePage.checks.${check.up ? "up" : "down"}${age ? "" : "Bare"}`, { age });
}
const matched = (check: ServiceCheck): string => (check.matched === "name" ? t("servicePage.checks.byName") : check.matched === "port" ? t("servicePage.checks.byPort") : `${t("servicePage.checks.matched")} ${check.matched}`);
</script>

<template>
  <PageSection :title="t('servicePage.checks.title')" data-section="checks">
    <SectionNote :view="view" :none="t('servicePage.checks.none')" :sentences="{ dns_not_read: t('servicePage.checks.dnsNotRead') }" :now="now" />
    <ul v-if="view.state === 'ok'" class="divide-y divide-border" data-testid="service-checks">
      <li v-for="check in items" :key="check.id" class="grid gap-x-8 py-2 first:pt-0 last:pb-0 @4xl/service-page:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" data-place>
        <p class="flex min-w-0 flex-wrap items-center gap-x-2">
          <RouterLink :to="{ path: '/monitoring', query: { view: 'checks', open: check.id } }" :class="cn(TEXT_LINK, 'min-w-0 font-medium')">{{ check.name || check.id }}</RouterLink>
          <span :class="cn('text-muted-foreground', check.up === false && 'font-medium text-destructive')">{{ result(check) }}</span>
        </p>
        <p class="min-w-0 text-xs leading-5 text-muted-foreground"><span class="font-mono text-foreground [overflow-wrap:anywhere]">{{ check.type }} {{ check.target }}</span> {{ matched(check) }}</p>
      </li>
    </ul>
  </PageSection>
</template>
