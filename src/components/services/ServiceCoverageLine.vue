<script setup lang="ts">
/**
 * Whether the service list can be trusted to be whole (design 35, section 1:
 * each source reports its own coverage and age).
 *
 * One quiet line while every machine reports. When some do not, the line
 * turns to the warning ink, says how many are missing, and opens to the
 * machines with the reason in words, so a list that lacks three machines
 * never reads as the whole fleet. On a node's own page the line speaks about
 * that machine only.
 */
import { computed, ref, useId } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink } from "vue-router";
import { ChevronDown, TriangleAlert } from "lucide-vue-next";

import { formatAge } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth";

import { SERVICE_AGENT_FLOOR, type CoverageGap, type CoverageSummary } from "./serviceRosterModel";

const props = defineProps<{
  coverage: CoverageSummary;
  /** "node" on a node's own page: one machine, spoken about as "this machine". */
  scope: "fleet" | "node";
  /** The session reads some nodes only. */
  confined: boolean;
  /** The time the ages are counted to. */
  now: number;
}>();

const { t, locale } = useI18n();
const auth = useAuthStore();

const open = ref(false);
const listId = useId();

function age(at: string | undefined): string {
  return at ? formatAge(props.now - Date.parse(at), locale.value) : "";
}

function reason(gap: CoverageGap): string {
  switch (gap.kind) {
    case "never":
      return t("fleet.services.coverage.never", { version: SERVICE_AGENT_FLOOR });
    case "partial":
      return t("fleet.services.coverage.partial");
    case "withheld":
      return t("orders.withheld.services");
    default: {
      const ago = age(gap.observedAt);
      if (!ago) return t("fleet.services.coverage.staleBare");
      return gap.source === "containers" ? t("fleet.services.coverage.staleContainers", { age: ago }) : t("fleet.services.coverage.stale", { age: ago });
    }
  }
}

/** What the account may read, also machines that withhold their services: those are in no other count. */
const readable = computed(() => props.coverage.machines + props.coverage.withheld.length);
const listed = computed(() => [...props.coverage.silent, ...props.coverage.cut, ...props.coverage.withheld]);
const anyNever = computed(() => props.coverage.silent.some((machine) => machine.gaps.some((gap) => gap.kind === "never")));
const canUpdateAgents = computed(() => auth.can("node:admin"));

/** The node page's one sentence: the worst thing true of this machine. */
const nodeLine = computed(() => {
  const machine = listed.value[0];
  const gap = machine?.gaps[0];
  if (!gap) return props.coverage.oldest ? t("fleet.services.coverage.node.fresh", { age: age(props.coverage.oldest) }) : "";
  if (gap.kind === "never") return t("fleet.services.coverage.node.never", { version: SERVICE_AGENT_FLOOR });
  if (gap.kind === "partial") return t("fleet.services.coverage.node.partial");
  if (gap.kind === "withheld") return t("orders.withheld.services");
  const ago = age(gap.observedAt);
  if (!ago) return t("fleet.services.coverage.node.staleBare");
  return gap.source === "containers" ? t("fleet.services.coverage.node.staleContainers", { age: ago }) : t("fleet.services.coverage.node.stale", { age: ago });
});
</script>

<template>
  <div v-if="coverage.machines > 0 || coverage.withheld.length" class="space-y-2 text-xs" data-testid="service-coverage" :data-complete="coverage.complete">
    <!-- One node -->
    <p v-if="scope === 'node'" :class="cn('flex items-start gap-1.5 leading-5', coverage.complete ? 'text-muted-foreground' : 'text-warning-text')">
      <TriangleAlert v-if="!coverage.complete" class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <span>{{ nodeLine }}</span>
    </p>

    <!-- The fleet -->
    <template v-else>
      <!-- Running text, not a row of boxes: at 375 px the sentences wrap as one paragraph instead of taking a line each. -->
      <p class="leading-6 text-muted-foreground [&>*]:me-2">
        <span v-if="coverage.complete && coverage.oldest">
          {{ t("fleet.services.coverage.reportingOldest", { reporting: coverage.reporting, machines: coverage.machines, age: age(coverage.oldest) }) }}
        </span>
        <span v-else-if="coverage.machines > 0" :class="cn(!coverage.complete && 'font-medium text-warning-text')">
          <TriangleAlert v-if="!coverage.complete" class="me-1 inline size-3.5 align-[-2px]" aria-hidden="true" />{{ t("fleet.services.coverage.reporting", { reporting: coverage.reporting, machines: coverage.machines }) }}
        </span>
        <!-- The count carries the warning; the sentences after it explain in the line's own grey. -->
        <span v-if="coverage.silent.length && coverage.reporting > 0">{{ t("fleet.services.coverage.missing", { n: coverage.silent.length }, coverage.silent.length) }}</span>
        <span v-if="coverage.cut.length">{{ t("fleet.services.coverage.cut", { n: coverage.cut.length }, coverage.cut.length) }}</span>
        <span v-if="coverage.withheld.length" data-withheld>{{ t("orders.withheld.servicesFleet", { n: coverage.withheld.length }, coverage.withheld.length) }}</span>
        <span v-if="confined">{{ t("fleet.services.coverage.confined", { n: readable }, readable) }}</span>
        <button
          v-if="listed.length"
          type="button"
          class="inline-flex min-h-6 items-center gap-1 rounded-sm align-middle text-foreground underline decoration-dotted underline-offset-2 outline-none hover:decoration-solid focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
          :aria-expanded="open"
          :aria-controls="listId"
          @click="open = !open"
        >
          {{ open ? t("fleet.services.coverage.hide") : t("fleet.services.coverage.show") }}
          <ChevronDown :class="cn('size-3.5 transition-transform', open && 'rotate-180')" aria-hidden="true" />
        </button>
      </p>

      <div v-if="open && listed.length" :id="listId" class="rounded-md border border-border">
        <ul class="divide-y divide-border">
          <li v-for="machine in listed" :key="machine.nodeId" class="grid gap-x-4 gap-y-0.5 px-3 py-2 sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
            <RouterLink
              :to="{ path: `/nodes/${encodeURIComponent(machine.nodeId)}`, query: { view: 'services' } }"
              class="min-w-0 truncate rounded-sm font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              :title="machine.nodeName"
            >
              {{ machine.nodeName }}
            </RouterLink>
            <span class="min-w-0 text-muted-foreground">{{ machine.gaps.map(reason).join(" ") }}</span>
          </li>
        </ul>
        <p v-if="anyNever && canUpdateAgents" class="border-t border-border px-3 py-2 text-muted-foreground">
          <RouterLink to="/platform/agent-updates" class="rounded-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
            {{ t("fleet.services.coverage.updateAgents") }}
          </RouterLink>
        </p>
      </div>
    </template>
  </div>
</template>
