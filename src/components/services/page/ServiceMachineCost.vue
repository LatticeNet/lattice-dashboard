<script setup lang="ts">
/** The machine it runs on and what that costs. The cost is the machine's and is never split over its services. */
import { computed, toRef } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink } from "vue-router";

import type { ServiceItem } from "@/lib/api";
import { formatCount, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

import { formatServiceUsage, sectionView } from "../servicePageModel";
import PageSection from "./PageSection.vue";
import SectionNote from "./SectionNote.vue";
import SourceLabel from "./SourceLabel.vue";
import { TEXT_LINK } from "./foldButton";
import { useServicePageWords } from "./useServicePageWords";

const props = defineProps<{ item: ServiceItem; now: number }>();

const { t, locale } = useI18n();
const words = useServicePageWords(toRef(props, "now"));

const machine = computed(() => props.item.machine ?? { node_id: props.item.service.node_id, name: props.item.service.node_name });
const cost = computed(() => props.item.machine?.cost);
const parts = computed(() => {
  const { monthly_cents: cents, currency, next_renewal: renewal } = cost.value ?? {};
  const out: string[] = [];
  if (cents !== undefined) out.push(t("servicePage.cost.monthly", { amount: formatMoney(cents, currency) }));
  // A renewal is a calendar day without a zone.
  const day = /^(\d{4})-(\d{2})-(\d{2})/.exec(renewal ?? "");
  if (day) out.push(t("servicePage.cost.renewal", { date: new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).toLocaleDateString(locale.value, { year: "numeric", month: "short", day: "numeric" }) }));
  return out;
});
const view = computed(() => sectionView(cost.value, parts.value.length > 0));
const usage = computed(() => formatServiceUsage(props.item.service.usage));
const usageParts = computed(() => {
  const u = usage.value;
  if (!u) return [];
  const out = [
    t("servicePage.cost.usageMemory", { mem: u.memText }),
    t("servicePage.cost.usageCpu", { cpu: u.cpuPercentText }),
  ];
  if (u.ioRateText) out.push(t("servicePage.cost.usageIo", { io: u.ioRateText }));
  return out;
});
</script>

<template>
  <PageSection :title="t('servicePage.cost.title')" data-section="machine">
    <p class="flex flex-wrap items-center gap-x-2" data-testid="service-machine">
      <RouterLink :to="words.machineTarget(machine.node_id)" :class="cn(TEXT_LINK, 'min-w-0 font-medium')">{{ machine.name || machine.node_id }}</RouterLink>
      <span v-if="machine.online !== undefined" :class="cn('text-muted-foreground', !machine.online && 'font-medium text-destructive')">{{ t(machine.online ? "servicePage.cost.online" : "servicePage.cost.offline") }}</span>
      <span v-if="machine.services !== undefined" class="tabular text-muted-foreground">{{ t("servicePage.cost.services", { n: formatCount(machine.services) }, machine.services) }}</span>
    </p>
    <div v-if="usage" class="flex flex-wrap items-center gap-x-2" data-testid="service-usage">
      <span class="text-muted-foreground">{{ t("servicePage.cost.usageLabel") }}{{ t("fleet.services.signing.colon") }}</span>
      <span class="font-mono text-xs tabular text-foreground">{{ usageParts.join(" · ") }}</span>
      <SourceLabel :source="{ how: 'seen', at: usage.at }" :now="now" />
    </div>
    <div class="flex flex-wrap items-center gap-x-2" data-testid="service-cost">
      <span v-if="view.state !== 'ok'" class="text-muted-foreground">{{ t("servicePage.cost.label") }}{{ t("fleet.services.signing.colon") }}</span>
      <SectionNote :view="view" :none="t('servicePage.cost.none')" :sentences="{ not_entered: t('servicePage.cost.notEntered'), free: t('servicePage.cost.free'), one_time: t('servicePage.cost.oneTime') }" :now="now" />
      <template v-if="view.state === 'ok'">
        <span class="tabular">{{ parts.join(t("fleet.services.listJoin")) }}</span>
        <SourceLabel :source="{ how: cost?.how ?? 'stated' }" :now="now" />
      </template>
    </div>
  </PageSection>
</template>
