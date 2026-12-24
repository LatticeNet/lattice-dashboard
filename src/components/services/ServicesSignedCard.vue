<script setup lang="ts">
/**
 * Home's answer to "is everything still as I left it": what changed, is
 * missing, came back or opened a port nobody signed, each leading to its rows.
 * Nothing of that is one quiet line. It says plainly that nothing changed only
 * when every signed service could be compared; otherwise it says how many could
 * not, and leads to them. A count that was not read is never a zero, and
 * neither is a machine that does not report.
 */
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink } from "vue-router";
import { Cloud } from "lucide-vue-next";

import type { Incident, ServiceReport } from "@/lib/api";
import type { AsyncData } from "@/composables/useAsyncData";
import { useProof } from "@/composables/useProof";
import { formatAge, formatCount } from "@/lib/format";
import { cn } from "@/lib/utils";

import { unexpectedServices } from "@/views/fleet/attentionModel";

import { homeCounts, signingOf } from "./serviceBalanceModel";
import { serviceListParams, summarizeCoverage } from "./serviceRosterModel";
import { SERVICES_PATH } from "./serviceRoutes";

const props = defineProps<{
  report: AsyncData<ServiceReport>;
  /** The active incidents, read as the list reads them. Left out for a session that may not. */
  incidents?: AsyncData<Incident[]>;
  /** Projected spend a month, already formatted. */
  spend?: string;
  now: number;
}>();

const { t, locale } = useI18n();

const LIST = SERVICES_PATH;
const proof = useProof(props.report);
const incidentsProof = props.incidents && useProof(props.incidents);
const totals = computed(() => signingOf(props.report.data.value)?.totals);
const signed = computed(() => totals.value?.declared ?? 0);
/** A retired service that runs again counts although nothing else is signed. */
const unexpected = computed(() => props.incidents?.data.value && unexpectedServices(props.incidents.data.value).size);
const counts = computed(() => (totals.value ? homeCounts(totals.value, unexpected.value, "services") : []));
/** Signed, and nobody can say now whether they run as signed. */
const notKnown = computed(() => totals.value?.declared_unknown ?? 0);
const quiet = computed(() => {
  const compared = signed.value - notKnown.value;
  if (!notKnown.value) return t("fleet.services.signing.home.quiet", { n: formatCount(signed.value) }, signed.value);
  return compared > 0 ? t("fleet.services.signing.home.quietCompared", { n: formatCount(compared) }, compared) : "";
});
const NOT_KNOWN = { path: LIST, query: { [serviceListParams("services").balance]: "unknown" } };
const loud = computed(() => counts.value.some((entry) => entry.count > 0));
const silent = computed(() => summarizeCoverage(props.report.data.value?.coverage ?? []).silent.length);

const notes = computed(() => {
  const lines: string[] = [];
  const { state, error, observedAt } = proof.value;
  if (totals.value && (state === "failed" || state === "stale")) lines.push(t("fleet.services.signing.home.stale", { age: formatAge(props.now - (observedAt ?? props.now), locale.value) }));
  else if (!totals.value && props.report.error.value) lines.push(t("fleet.services.signing.home.unread", { reason: error ?? props.report.error.value.message }));
  if (totals.value && silent.value && signed.value) lines.push(t("fleet.services.signing.home.silent", { n: formatCount(silent.value) }, silent.value));
  const exposures = incidentsProof?.value;
  if (totals.value && exposures && !props.incidents?.data.value && props.incidents?.error.value) lines.push(t("fleet.services.signing.home.unexpectedUnread", { reason: exposures.error ?? props.incidents.error.value.message }));
  else if (totals.value && exposures && (exposures.state === "failed" || exposures.state === "stale")) lines.push(t("fleet.services.signing.home.unexpectedStale", { age: formatAge(props.now - (exposures.observedAt ?? props.now), locale.value) }));
  return lines;
});
</script>

<template>
  <section class="flex min-w-0 flex-col justify-between gap-3 rounded-lg border border-border bg-card p-4" aria-labelledby="home-services" data-testid="home-services">
    <header class="flex flex-wrap items-start justify-between gap-2">
      <div class="min-w-0 space-y-0.5">
        <p class="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-primary">
          <Cloud class="size-3.5 shrink-0" aria-hidden="true" />
          {{ $t("overview.perspectives.servicesTag") }}
        </p>
        <h2 id="home-services" class="text-base font-semibold text-foreground">
          <RouterLink :to="LIST" class="rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{{ t("fleet.services.signing.home.title") }}</RouterLink>
        </h2>
      </div>
      <span v-if="spend" class="shrink-0 whitespace-nowrap rounded border border-border bg-muted/40 px-2 py-0.5 font-mono text-xs tabular text-foreground">{{ t("fleet.inventory.spend.perMonth", { amount: spend }) }}</span>
    </header>

    <div class="space-y-2 border-t border-border/70 pt-3">
      <ul v-if="loud" class="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="home-services-counts">
        <li v-for="entry in counts" :key="entry.key">
          <RouterLink
            :to="{ path: LIST, query: entry.query }"
            class="group block rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
            :data-count="entry.key"
          >
            <span class="block text-[11px] text-muted-foreground group-hover:underline">{{ t(`fleet.services.signing.home.${entry.key}`) }}</span>
            <span :class="cn('mt-0.5 block text-lg font-semibold tabular', entry.count ? 'text-warning-text' : 'text-muted-foreground')">{{ formatCount(entry.count) }}</span>
          </RouterLink>
        </li>
      </ul>
      <p v-else-if="quiet && signed" class="text-sm text-muted-foreground" data-testid="home-services-quiet">{{ quiet }}</p>
      <p v-else-if="totals && !signed" class="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground" data-testid="home-services-none">
        {{ t("fleet.services.signing.home.none") }}
        <RouterLink :to="LIST" class="inline-flex min-h-6 items-center rounded-sm text-foreground underline decoration-dotted underline-offset-2 outline-none hover:decoration-solid focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11">{{ t("fleet.services.signing.home.open") }}</RouterLink>
      </p>
      <p v-else-if="!totals && !report.error.value" class="text-sm text-muted-foreground">{{ t("fleet.services.signing.home.reading") }}</p>
      <p v-if="notKnown" class="text-sm text-muted-foreground" data-testid="home-services-unknown">
        {{ t("fleet.services.signing.home.notCompared", { n: formatCount(notKnown) }, notKnown) }}
        <RouterLink :to="NOT_KNOWN" class="rounded-sm text-foreground underline decoration-dotted underline-offset-2 outline-none hover:decoration-solid focus-visible:ring-2 focus-visible:ring-ring">{{ t("fleet.services.signing.home.showUnknown") }}</RouterLink>
      </p>
      <p v-for="note in notes" :key="note" class="text-xs text-muted-foreground [overflow-wrap:anywhere]">{{ note }}</p>
    </div>
  </section>
</template>
